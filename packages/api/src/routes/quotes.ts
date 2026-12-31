import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq, and, inArray, isNull, sql } from "drizzle-orm";
import { CreateQuoteLineItemSchema, CreateQuoteSchema, isCalendarDate, MAX_MINOR_UNIT_AMOUNT } from "@omnitwin/types";
import { quotes, quoteLineItems, proposals, opportunities, enquiries, pricingRules, spaces } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, isPlatformAdmin } from "../middleware/auth.js";
import { paginate } from "../utils/pagination.js";
import { canManageCommercial } from "../utils/query.js";
import { QUOTE_STATES, canTransitionQuote } from "../state-machines/proposal.js";
import { multiplyMinor, sumMinor } from "../services/money.js";
import { QuoteRefused, TOO_MUCH, figuresWithLine, newQuoteFigures } from "../services/quote-money.js";
import { ensureEnquiryEvent } from "../services/enquiry-event.js";
import { outsideTestVenues } from "../services/test-venue.js";

// ---------------------------------------------------------------------------
// Quote routes — T-427 phase 2.
//
// Money: a total sent is never stored, only held against the one worked out in
// services/quote-money.ts: exact line totals (integer × integer), the VAT of
// each line, and their sums. The DB CHECKs (quote_line_items_total_exact and
// those on VAT) backstop the same.
//
// The venue's commercial roles (staff, admin, manager, sales) manage its quotes;
// platform admins retain their override.
// A replaced quote transitions to `superseded` and must point at its
// successor; the DB CHECKs quotes_superseded_coherent / _not_self enforce
// the referential shape.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });

const UpdateQuoteBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  notes: z.string().max(2000).nullable().optional(),
  validUntil: z.string().refine(isCalendarDate, "Use a real date, written YYYY-MM-DD.").nullable().optional(),
});

const TransitionBody = z.object({
  status: z.enum(QUOTE_STATES),
  note: z.string().max(1000).nullable().optional(),
  supersededByQuoteId: z.uuid().optional(),
});

// A replaced quote points at the quote that replaced it, and the database
// keeps that link only while the quote stays replaced
// (quotes_superseded_coherent), so no move takes it out of superseded. The
// refusal says why in plain words: the reason is the quote that replaced it,
// not the person's role. That quote need not be newer, nor open to change.
const REPLACED_QUOTE_STAYS = "This quote cannot change status because another quote replaced it.";

const ListQuery = z.object({
  status: z.enum(QUOTE_STATES).optional(),
  proposalId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});





async function validateOpportunityLink(db: Database, opportunityId: string | null | undefined, venueId: string): Promise<"ok" | "missing" | "mismatch"> {
  if (opportunityId === undefined || opportunityId === null) return "ok";
  const [opportunity] = await db.select({ venueId: opportunities.venueId })
    .from(opportunities)
    .where(and(eq(opportunities.id, opportunityId), isNull(opportunities.deletedAt)))
    .limit(1);
  if (opportunity === undefined) return "missing";
  return opportunity.venueId === venueId ? "ok" : "mismatch";
}

/** A line priced from the price list names the entry it came from, which must
 *  be a live entry of the quote's own venue. Another venue's entry is looked
 *  for only at this venue, so it is not found, exactly like a removed or
 *  unknown one: answering it differently would let one venue's staff learn
 *  which ids are in use at another venue. */
async function validatePricingRuleLinks(
  db: Database,
  lines: readonly { readonly pricingRuleId?: string | null }[],
  venueId: string,
): Promise<"ok" | "missing"> {
  // An id is one entry however its letters are cased, as PostgreSQL reads it.
  const ids = [...new Set(lines.flatMap((line) => line.pricingRuleId === undefined || line.pricingRuleId === null ? [] : [line.pricingRuleId.toLowerCase()]))];
  if (ids.length === 0) return "ok";
  const rules = await db.select({ id: pricingRules.id })
    .from(pricingRules)
    .where(and(inArray(pricingRules.id, ids), eq(pricingRules.venueId, venueId), isNull(pricingRules.deletedAt)));
  return rules.length === ids.length ? "ok" : "missing";
}

/** What a transaction made, or why its figures were refused: then nothing of it stays. */
async function unlessRefused<T>(made: Promise<T>): Promise<T | QuoteRefused> {
  try {
    return await made;
  } catch (error: unknown) {
    if (error instanceof QuoteRefused) return error;
    throw error;
  }
}

export async function quoteRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // GET /quotes — authenticated, role-filtered, paginated
  server.get("/", { preHandler: [authenticate] }, async (request, reply) => {
    const query = ListQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: query.error.issues });
    }

    const user = request.user;
    const whereConditions = [isNull(quotes.deletedAt)];
    if (query.data.status !== undefined) {
      whereConditions.push(eq(quotes.status, query.data.status));
    }
    if (query.data.proposalId !== undefined) {
      whereConditions.push(eq(quotes.proposalId, query.data.proposalId));
    }

    // The venue's commercial roles see the venue's quotes, and a platform
    // admin every venue's. This must match the create and change gates below,
    // or a role could manage a quote it cannot find in its own list. Anyone
    // else is refused, as on opening one: a quote is money on a page, and who
    // made it grants nothing.
    if (isPlatformAdmin(user)) {
      // Every venue's, and a test venue's only for the proposal asked for.
      if (query.data.proposalId === undefined) whereConditions.push(outsideTestVenues(quotes.venueId));
    } else if (user.venueId !== null && canManageCommercial(user, user.venueId)) {
      whereConditions.push(eq(quotes.venueId, user.venueId));
    } else {
      return reply.status(403).send({ error: "Only the venue commercial team can view quotes", code: "FORBIDDEN" });
    }

    const where = and(...whereConditions);

    const [countResult] = await db.select({ count: sql<number>`count(*)::int` })
      .from(quotes)
      .where(where);
    const total = countResult?.count ?? 0;

    const rows = await db.select()
      .from(quotes)
      .where(where)
      .limit(query.data.limit)
      .offset(query.data.offset)
      .orderBy(quotes.updatedAt);

    return paginate(rows, total, { limit: query.data.limit, offset: query.data.offset });
  });

  // POST /quotes — the venue's commercial roles or a platform admin; totals computed server-side
  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = CreateQuoteSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    if (!canManageCommercial(request.user, parsed.data.venueId)) {
      return reply.status(403).send({ error: "Only venue staff or admin can create quotes for this venue", code: "FORBIDDEN" });
    }

    // Lines past the ceiling are refused before anything is looked up; what
    // the VAT takes past it, once the venue's answers are held below.
    if (sumMinor(parsed.data.lineItems.map((item) => multiplyMinor(item.unitAmountMinor, item.quantity))) > MAX_MINOR_UNIT_AMOUNT) {
      return reply.status(422).send(TOO_MUCH);
    }

    // Linked records must exist and belong to the same venue.
    const opportunityStatus = await validateOpportunityLink(db, parsed.data.opportunityId, parsed.data.venueId);
    if (opportunityStatus === "missing") {
      return reply.status(404).send({ error: "Opportunity not found", code: "NOT_FOUND" });
    }
    if (opportunityStatus === "mismatch") {
      return reply.status(422).send({ error: "Opportunity belongs to a different venue", code: "VENUE_MISMATCH" });
    }

    if (parsed.data.proposalId !== undefined && parsed.data.proposalId !== null) {
      const [proposal] = await db.select({ venueId: proposals.venueId, opportunityId: proposals.opportunityId })
        .from(proposals)
        .where(and(eq(proposals.id, parsed.data.proposalId), isNull(proposals.deletedAt)))
        .limit(1);
      if (proposal === undefined) {
        return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
      }
      if (proposal.venueId !== parsed.data.venueId) {
        return reply.status(422).send({ error: "Proposal belongs to a different venue", code: "VENUE_MISMATCH" });
      }
      // A quote for a proposal is for the proposal's deal, if it names one.
      const namedDeal = parsed.data.opportunityId ?? null;
      if (namedDeal !== null && namedDeal !== proposal.opportunityId) {
        return reply.status(422).send({ error: "The quote names a deal that is not its proposal's", code: "LINK_MISMATCH" });
      }
    }
    if (parsed.data.enquiryId !== undefined && parsed.data.enquiryId !== null) {
      const [enquiry] = await db.select({ venueId: enquiries.venueId })
        .from(enquiries).where(eq(enquiries.id, parsed.data.enquiryId)).limit(1);
      if (enquiry === undefined) {
        return reply.status(404).send({ error: "Enquiry not found", code: "NOT_FOUND" });
      }
      if (enquiry.venueId !== parsed.data.venueId) {
        return reply.status(422).send({ error: "Enquiry belongs to a different venue", code: "VENUE_MISMATCH" });
      }
    }
    if (parsed.data.spaceId !== undefined && parsed.data.spaceId !== null) {
      const [space] = await db.select({ venueId: spaces.venueId })
        .from(spaces)
        .where(and(eq(spaces.id, parsed.data.spaceId), isNull(spaces.deletedAt)))
        .limit(1);
      if (space === undefined) {
        return reply.status(404).send({ error: "Space not found", code: "NOT_FOUND" });
      }
      if (space.venueId !== parsed.data.venueId) {
        return reply.status(422).send({ error: "Space belongs to a different venue", code: "VENUE_MISMATCH" });
      }
    }
    if (await validatePricingRuleLinks(db, parsed.data.lineItems, parsed.data.venueId) === "missing") {
      return reply.status(404).send({ error: "Price list entry not found", code: "NOT_FOUND" });
    }

    // Quote + line items in one transaction — no orphan headers.
    const created = await unlessRefused(db.transaction(async (tx) => {
      // Pricing an enquiry works it: the enquiry gets its event now, locked
      // before the quote that references it is written, whether or not the
      // quote also names a deal (services/enquiry-event.ts). A refusal is no
      // error: the quote is made. A proposal it names is taken first, as the
      // lock order has it (a proposal, then its enquiry): sending a proposal
      // holds the proposal, then stamps its enquiry's first reply. The venue's
      // VAT answers are held last.
      const proposalId = parsed.data.proposalId ?? null;
      if (proposalId !== null) await tx.select({ id: proposals.id }).from(proposals).where(eq(proposals.id, proposalId)).for("key share");
      const enquiryId = parsed.data.enquiryId ?? null;
      if (enquiryId !== null) await ensureEnquiryEvent(tx, enquiryId, request.user.id);
      const figures = await newQuoteFigures(tx, parsed.data);
      const [quote] = await tx.insert(quotes).values({
        venueId: parsed.data.venueId,
        opportunityId: parsed.data.opportunityId ?? null,
        proposalId: parsed.data.proposalId ?? null,
        enquiryId: parsed.data.enquiryId ?? null,
        spaceId: parsed.data.spaceId ?? null,
        name: parsed.data.name,
        status: "draft",
        currency: parsed.data.currency,
        ...figures.quote,
        validUntil: parsed.data.validUntil ?? null,
        notes: parsed.data.notes ?? null,
        createdBy: request.user.id,
      }).returning();
      if (quote === undefined) {
        throw new Error("quote insert returned no row");
      }

      const lineRows = await tx.insert(quoteLineItems).values(
        figures.lines.map(({ sent, ...its }, index) => ({
          quoteId: quote.id,
          pricingRuleId: sent.pricingRuleId ?? null,
          description: sent.description,
          quantity: sent.quantity,
          unitAmountMinor: sent.unitAmountMinor,
          ...its,
          sortOrder: index,
        })),
      ).returning();

      // A deal with no value yet takes its first quote's total, so nobody
      // types the figure twice (roadmap X1). A value already set is left
      // alone: the deal panel offers a newer quote's total instead. A
      // proposal's quote gives its figure once a version carrying it is saved
      // (POST /proposals/:id/versions): one made for a version that did not
      // save is not the deal's figure.
      const forProposal = parsed.data.proposalId !== undefined && parsed.data.proposalId !== null;
      const dealId = forProposal ? null : parsed.data.opportunityId ?? null;
      if (dealId !== null) {
        await tx.update(opportunities)
          .set({ estimatedValueMinor: figures.quote.totalMinor, updatedAt: new Date() })
          .where(and(
            eq(opportunities.id, dealId),
            eq(opportunities.venueId, parsed.data.venueId),
            isNull(opportunities.deletedAt),
            eq(opportunities.estimatedValueMinor, 0),
            eq(opportunities.currency, parsed.data.currency),
          ));
      }

      return { quote, lineItems: lineRows };
    }));
    if (created instanceof QuoteRefused) return reply.status(created.refusal.status).send(created.refusal.body);

    return reply.status(201).send({ data: { ...created.quote, lineItems: created.lineItems } });
  });

  // GET /quotes/:id — quote with ordered line items
  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [quote] = await db.select().from(quotes)
      .where(and(eq(quotes.id, params.data.id), isNull(quotes.deletedAt)))
      .limit(1);
    if (quote === undefined) {
      return reply.status(404).send({ error: "Quote not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, quote.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const lineItems = await db.select().from(quoteLineItems)
      .where(eq(quoteLineItems.quoteId, params.data.id))
      .orderBy(quoteLineItems.sortOrder);

    return { data: { ...quote, lineItems } };
  });

  // PATCH /quotes/:id — metadata edits while draft (admin may edit anytime)
  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const parsed = UpdateQuoteBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [quote] = await db.select().from(quotes)
      .where(and(eq(quotes.id, params.data.id), isNull(quotes.deletedAt)))
      .limit(1);
    if (quote === undefined) {
      return reply.status(404).send({ error: "Quote not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, quote.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (!isPlatformAdmin(request.user) && quote.status !== "draft") {
      return reply.status(422).send({ error: "Only draft quotes can be edited — supersede an issued quote instead", code: "NOT_EDITABLE" });
    }

    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.name !== undefined) updateData["name"] = parsed.data.name;
    if (parsed.data.notes !== undefined) updateData["notes"] = parsed.data.notes;
    if (parsed.data.validUntil !== undefined) updateData["validUntil"] = parsed.data.validUntil;

    const isAdmin = isPlatformAdmin(request.user);
    const [updated] = await db.update(quotes)
      .set(updateData)
      // Recheck eligibility if issuance/deletion wins the row lock first.
      .where(and(
        eq(quotes.id, params.data.id),
        isNull(quotes.deletedAt),
        isAdmin ? undefined : eq(quotes.status, "draft"),
        isAdmin ? undefined : eq(quotes.venueId, quote.venueId),
      ))
      .returning();

    if (updated === undefined) {
      const [current] = await db.select({ venueId: quotes.venueId }).from(quotes)
        .where(and(eq(quotes.id, params.data.id), isNull(quotes.deletedAt)))
        .limit(1);
      if (current === undefined) {
        return reply.status(404).send({ error: "Quote not found", code: "NOT_FOUND" });
      }
      if (!canManageCommercial(request.user, current.venueId)) {
        return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
      }
      return reply.status(422).send({ error: "Only draft quotes can be edited — supersede an issued quote instead", code: "NOT_EDITABLE" });
    }

    return { data: updated };
  });

  // POST /quotes/:id/line-items — append a draft line and recompute exact totals
  server.post("/:id/line-items", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const parsed = CreateQuoteLineItemSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [quote] = await db.select().from(quotes)
      .where(and(eq(quotes.id, params.data.id), isNull(quotes.deletedAt)))
      .limit(1);
    if (quote === undefined) {
      return reply.status(404).send({ error: "Quote not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, quote.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (!isPlatformAdmin(request.user) && quote.status !== "draft") {
      return reply.status(422).send({ error: "Only draft quotes can be edited — supersede an issued quote instead", code: "NOT_EDITABLE" });
    }

    if (await validatePricingRuleLinks(db, [parsed.data], quote.venueId) === "missing") {
      return reply.status(404).send({ error: "Price list entry not found", code: "NOT_FOUND" });
    }

    const created = await unlessRefused(db.transaction(async (tx) => {
      // Serialize appenders before reading the lines used for totals/order.
      // A concurrent issue/delete may have completed since the initial lookup.
      const [current] = await tx.select().from(quotes)
        .where(and(eq(quotes.id, quote.id), isNull(quotes.deletedAt)))
        .for("update");
      if (current === undefined) return "QUOTE_NOT_FOUND" as const;
      if (!canManageCommercial(request.user, current.venueId)) return "QUOTE_FORBIDDEN" as const;
      if (!isPlatformAdmin(request.user) && current.status !== "draft") return "QUOTE_NOT_EDITABLE" as const;

      const existingLines = await tx.select().from(quoteLineItems)
        .where(eq(quoteLineItems.quoteId, quote.id))
        .orderBy(quoteLineItems.sortOrder);
      // Held to the ceiling before the write, as POST /quotes is: a line past
      // it can be past what the integer line_total_minor column holds, and
      // the database would refuse the insert with a server error.
      const figures = await figuresWithLine(tx, current, existingLines, parsed.data);
      const [lineItem] = await tx.insert(quoteLineItems).values({
        quoteId: quote.id,
        pricingRuleId: parsed.data.pricingRuleId ?? null,
        description: parsed.data.description,
        quantity: parsed.data.quantity,
        unitAmountMinor: parsed.data.unitAmountMinor,
        ...figures.line,
        sortOrder: existingLines.length,
      }).returning();
      if (lineItem === undefined) throw new Error("quote line item insert returned no row");

      const lineItems = [...existingLines, lineItem];
      const [updatedQuote] = await tx.update(quotes)
        .set({ ...figures.quote, updatedAt: new Date() })
        .where(eq(quotes.id, quote.id))
        .returning();
      if (updatedQuote === undefined) throw new Error("quote update returned no row");
      return { quote: updatedQuote, lineItems };
    }));

    if (created instanceof QuoteRefused) return reply.status(created.refusal.status).send(created.refusal.body);
    if (created === "QUOTE_NOT_FOUND") {
      return reply.status(404).send({ error: "Quote not found", code: "NOT_FOUND" });
    }
    if (created === "QUOTE_FORBIDDEN") {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (created === "QUOTE_NOT_EDITABLE") {
      return reply.status(422).send({ error: "Only draft quotes can be edited — supersede an issued quote instead", code: "NOT_EDITABLE" });
    }

    return reply.status(201).send({ data: { ...created.quote, lineItems: created.lineItems } });
  });

  // DELETE /quotes/:id — soft delete drafts (admin may delete any)
  server.delete("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [quote] = await db.select().from(quotes)
      .where(and(eq(quotes.id, params.data.id), isNull(quotes.deletedAt)))
      .limit(1);
    if (quote === undefined) {
      return reply.status(404).send({ error: "Quote not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, quote.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const isAdmin = isPlatformAdmin(request.user);
    if (quote.status !== "draft" && !isAdmin) {
      return reply.status(422).send({ error: "Issued quotes are a commercial record — supersede or expire them instead", code: "QUOTE_ISSUED_LOCKED" });
    }

    const [deleted] = await db.update(quotes)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      // Recheck eligibility if an issue or a delete wins the row lock first:
      // an issued quote is a commercial record and is never deleted here.
      .where(and(
        eq(quotes.id, params.data.id),
        isNull(quotes.deletedAt),
        isAdmin ? undefined : eq(quotes.status, "draft"),
        isAdmin ? undefined : eq(quotes.venueId, quote.venueId),
      ))
      .returning({ id: quotes.id });

    if (deleted === undefined) {
      const [current] = await db.select({ venueId: quotes.venueId }).from(quotes)
        .where(and(eq(quotes.id, params.data.id), isNull(quotes.deletedAt)))
        .limit(1);
      if (current === undefined) {
        return reply.status(404).send({ error: "Quote not found", code: "NOT_FOUND" });
      }
      if (!canManageCommercial(request.user, current.venueId)) {
        return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
      }
      return reply.status(422).send({ error: "Issued quotes are a commercial record — supersede or expire them instead", code: "QUOTE_ISSUED_LOCKED" });
    }

    return reply.status(204).send();
  });

  // POST /quotes/:id/transition — state machine; superseded requires successor
  server.post("/:id/transition", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const parsed = TransitionBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }
    if (parsed.data.status !== "superseded" && parsed.data.supersededByQuoteId !== undefined) {
      return reply.status(400).send({
        error: "supersededByQuoteId is only valid when transitioning to 'superseded'",
        code: "VALIDATION_ERROR",
      });
    }

    const [quote] = await db.select().from(quotes)
      .where(and(eq(quotes.id, params.data.id), isNull(quotes.deletedAt)))
      .limit(1);
    if (quote === undefined) {
      return reply.status(404).send({ error: "Quote not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, quote.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (!canTransitionQuote(quote.status, parsed.data.status, request.user.role, isPlatformAdmin(request.user))) {
      return reply.status(422).send({
        error: quote.status === "superseded"
          ? REPLACED_QUOTE_STAYS
          : `Cannot transition from '${quote.status}' to '${parsed.data.status}' with role '${request.user.role}'`,
        code: "INVALID_TRANSITION",
      });
    }

    const updateData: Record<string, unknown> = {
      status: parsed.data.status,
      updatedAt: new Date(),
    };

    if (parsed.data.status === "superseded") {
      // DB CHECKs quotes_superseded_coherent / _not_self mirror these guards.
      if (parsed.data.supersededByQuoteId === undefined) {
        return reply.status(422).send({
          error: "A superseded quote must reference its successor",
          code: "SUPERSEDED_REQUIRES_SUCCESSOR",
        });
      }
      // One id however its letters are cased, as PostgreSQL reads it and
      // quotes_superseded_not_self compares it.
      if (parsed.data.supersededByQuoteId.toLowerCase() === params.data.id.toLowerCase()) {
        return reply.status(422).send({ error: "A quote cannot supersede itself", code: "SUPERSEDED_SELF" });
      }
      const [successor] = await db.select({ venueId: quotes.venueId })
        .from(quotes)
        .where(and(eq(quotes.id, parsed.data.supersededByQuoteId), isNull(quotes.deletedAt)))
        .limit(1);
      if (successor === undefined) {
        return reply.status(404).send({ error: "Successor quote not found", code: "NOT_FOUND" });
      }
      if (successor.venueId !== quote.venueId) {
        return reply.status(422).send({ error: "Successor quote belongs to a different venue", code: "VENUE_MISMATCH" });
      }
      updateData["supersededByQuoteId"] = parsed.data.supersededByQuoteId;
    }

    // The move commits only from the status it was judged from, as a
    // proposal's does: a move that landed meanwhile (the client's answer, a
    // colleague's) stands rather than being overwritten.
    const moved = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(quotes)
        .where(and(eq(quotes.id, params.data.id), isNull(quotes.deletedAt)))
        .for("update");
      if (current === undefined) return "QUOTE_NOT_FOUND" as const;
      if (!canManageCommercial(request.user, current.venueId)) return "QUOTE_FORBIDDEN" as const;
      if (current.status !== quote.status) return "QUOTE_STATUS_CHANGED" as const;
      const [row] = await tx.update(quotes)
        .set(updateData)
        .where(eq(quotes.id, current.id))
        .returning();
      if (row === undefined) throw new Error("quote transition returned no row");
      return row;
    });

    if (moved === "QUOTE_NOT_FOUND") {
      return reply.status(404).send({ error: "Quote not found", code: "NOT_FOUND" });
    }
    if (moved === "QUOTE_FORBIDDEN") {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (moved === "QUOTE_STATUS_CHANGED") {
      return reply.status(409).send({
        error: "The quote changed while this was on its way. Reload it to see where it stands.",
        code: "QUOTE_STATUS_CHANGED",
      });
    }

    return { data: moved };
  });
}
