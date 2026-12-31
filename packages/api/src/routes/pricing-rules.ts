import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { eq, and, isNotNull, isNull } from "drizzle-orm";
import {
  CreatePricingRuleSchema,
  PRICING_RULE_CHANGED_SINCE_SEEN,
  PRICING_RULE_SEEN_FIELDS,
  PricingAdviceKeySchema,
  PricingRuleSeenSchema,
  SavedPriceSchema,
  pricingRuleFieldsChangedSinceSeen,
  pricingRuleFieldsToSay,
  sameReplaces,
  whyRateCannotReplace,
  type PricingRuleSeen,
  type PricingRuleSeenField,
  type RateReplaces,
} from "@omnitwin/types";
import { pricingRules, spaces, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { canAdministerVenue, canManageCommercial, canWritePricing } from "../utils/query.js";
import { poundsToMinor } from "../services/money.js";
import { calculatePrice } from "../services/price-calculator.js";
import type { PricingRuleInput } from "../services/price-calculator.js";
import {
  findRateAddedFromAdvice,
  holdSuggestion,
  listPricingRuleHistory,
  pricingWriteRefusal,
  recordPricingRuleChange,
  suggestionRateWasAddedFrom,
  type PricingRuleRow,
} from "../services/pricing-rule-audit.js";
import {
  RATE_CANNOT_REPLACE, holdRates, replacesColumns, replacesOf, saidRule, whyNotInItsPlace, whyNotOnTheList,
} from "../services/rate-replaces.js";

/** A write by someone outside PRICING_WRITE_ROLES. The words say who can. */
function refusePricingWrite(reply: FastifyReply): FastifyReply {
  return reply.status(403).send({ error: pricingWriteRefusal(), code: "FORBIDDEN" });
}

// Reading a price (Blake, 17 October 2026): the venue's prices, and above all
// a dated rate born from a Pricing desk suggestion, are the venue's own
// commercial team's (canManageCommercial: admin, manager, staff, sales; a
// platform admin too). Suggestions are advice, never exposed; a visitor is
// asked to enquire for a quote and never shown a price. The refusal names no
// rule, amount or date, and comes before any lookup, so it says nothing about
// whether the venue or the rule exists.
const PRICE_READ_REFUSAL = "The price list is kept by the venue's own team.";

function refusePricingRead(reply: FastifyReply): FastifyReply {
  return reply.status(403).send({ error: PRICE_READ_REFUSAL, code: "FORBIDDEN" });
}

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

/** An id as PostgreSQL writes it, in lower case. PostgreSQL reads an id the
 *  same however its letters are cased, and so does this route: one venue is
 *  one suggestion to hold, and one room is one room to compare and to price. */
const Id = z.uuid().transform((id) => id.toLowerCase());

const VenueIdParam = z.object({ venueId: Id });
const RuleIdParam = z.object({ venueId: Id, id: Id });

// A tier's price is a price: whole pence, and no more than the most a price
// can be, as the rule's own amount.
const TierSchema = z.object({ upTo: z.number().positive(), amount: SavedPriceSchema });

/**
 * A calendar date that exists and a PostgreSQL date can hold: "2027-02-30",
 * "2027-13-01" and year 0000 are refused here with a 400, not by Postgres. An
 * impossible month or day is an Invalid Date, whose toISOString() throws.
 */
function isStorableCalendarDate(value: string): boolean {
  const at = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(at.getTime()) || at.getUTCFullYear() < 1) return false;
  return at.toISOString().slice(0, 10) === value;
}
const CalendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isStorableCalendarDate, { message: "Not a calendar date" });

/** "HH:MM" on a 24-hour clock, 00:00 to 23:59. */
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const EstimateBody = z.object({
  spaceId: Id,
  eventDate: CalendarDate,
  startTime: z.string().regex(CLOCK_TIME),
  // An event that ends at midnight is asked for as 24:00 of its own day
  // (the web's when-ribbon-price.ts): the one end that is not on the clock.
  endTime: z.string().regex(new RegExp(`${CLOCK_TIME.source}|^24:00$`)),
  guestCount: z.number().int().min(1).max(10000),
});

// A rule's fields and their limits are the shared contract's
// (@omnitwin/types CreatePricingRuleSchema): pounds only, and an amount,
// least hours and least guests no greater than their columns hold. A write
// past them is refused here with the field named, never by PostgreSQL. The
// route adds what is its own: at most 50 tiers, dates that exist, the time of
// day, and the suggestion a rate follows.
const CreateRuleBody = CreatePricingRuleSchema.extend({
  spaceId: Id.nullable().optional(),
  tiers: z.array(TierSchema).max(50).nullable().optional(),
  validFrom: CalendarDate.nullable().optional(),
  validTo: CalendarDate.nullable().optional(),
  // The time of day the rule is for (0089): "HH:MM", both or neither. An
  // until not after its from runs past midnight ("19:00" to "00:30").
  appliesFrom: z.string().regex(CLOCK_TIME).nullable().optional(),
  appliesUntil: z.string().regex(CLOCK_TIME).nullable().optional(),
  // The Pricing desk's suggestion this rate follows, if any: kept in the
  // change's record, never stored on the rule.
  adviceKey: PricingAdviceKeySchema.nullable().optional(),
});
const DATE_ORDER_MESSAGE = "validFrom comes on or before validTo";
function datesInOrder(body: { validFrom?: string | null; validTo?: string | null }): boolean {
  const from = body.validFrom ?? null;
  const to = body.validTo ?? null;
  return from === null || to === null || from <= to;
}
const WINDOW_PAIR_MESSAGE = "appliesFrom and appliesUntil go together: both, or neither";
function windowIsPaired(body: { appliesFrom?: string | null; appliesUntil?: string | null }): boolean {
  return ((body.appliesFrom ?? null) === null) === ((body.appliesUntil ?? null) === null);
}
const CreateRuleBodyChecked = CreateRuleBody
  .refine(windowIsPaired, { message: WINDOW_PAIR_MESSAGE, path: ["appliesUntil"] })
  .refine(datesInOrder, { message: DATE_ORDER_MESSAGE, path: ["validTo"] });

/** A suggestion's key names one of this venue's rates, or it is not kept. */
async function adviceKeyIsThisVenues(db: Database, venueId: string, adviceKey: string | null | undefined): Promise<boolean> {
  if (adviceKey === null || adviceKey === undefined) return true;
  const ruleId = adviceKey.slice(0, 36);
  const [rule] = await db.select({ id: pricingRules.id }).from(pricingRules)
    .where(and(eq(pricingRules.id, ruleId), eq(pricingRules.venueId, venueId)))
    .limit(1);
  return rule !== undefined;
}
const ADVICE_KEY_MESSAGE = "That suggestion is not one of this venue's";

// One rate from one suggestion. Accepting a suggestion adds a rate for its
// date; accepting it again would add a second, and both would be charged.
// A repeat that asks for the rate already there is answered with that rate; a
// repeat that asks for anything else is refused, with the rate that stands
// named, so nobody is told a different price was saved.
const SUGGESTION_ALREADY_FOLLOWED = "SUGGESTION_ALREADY_FOLLOWED";
function alreadyFollowedWords(standing: PricingRuleRow): string {
  return `“${standing.name}” is already on the price list from this suggestion, so nothing was added. Change that rate if it should be different.`;
}
/** An Undo of a rate whose suggestion has been accepted again since. */
function notBroughtBackWords(standing: PricingRuleRow): string {
  return `“${standing.name}” is on the price list from the same suggestion, so this rate was not brought back. Change that rate if it should be different.`;
}

/** The fields a person sets on a new rule, as the insert writes them. */
type NewRuleFields = Pick<typeof pricingRules.$inferInsert,
  "spaceId" | "name" | "type" | "currency" | "minHours" | "minGuests" | "tiers" | "dayOfWeekModifiers"
  | "seasonalModifiers" | "validFrom" | "validTo" | "isActive" | "appliesFrom" | "appliesUntil"> & { readonly amount: number };

/** JSON with its keys in one order, so two objects that say the same compare equal. */
function inOneOrder(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inOneOrder).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${inOneOrder(inner)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** "19:00:00" as PostgreSQL holds a time, or "19:00" as it is sent. */
function clockFace(time: string | null | undefined): string | null {
  return time === null || time === undefined ? null : time.slice(0, 5);
}

/** Whether a rate on the list is the very rate a write asks for: every field
 *  a person sets, the amount to the penny, and what it takes the place of
 *  where the write says so. */
function isSameRate(standing: PricingRuleRow, asked: NewRuleFields, replaces: RateReplaces | null | undefined): boolean {
  return (replaces === undefined || sameReplaces(replacesOf(standing), replaces))
    && (standing.spaceId ?? null) === (asked.spaceId ?? null)
    && standing.name === asked.name
    && standing.type === asked.type
    && poundsToMinor(Number(standing.amount)) === poundsToMinor(asked.amount)
    && standing.currency === asked.currency
    && (standing.minHours ?? null) === (asked.minHours ?? null)
    && (standing.minGuests ?? null) === (asked.minGuests ?? null)
    && inOneOrder(standing.tiers) === inOneOrder(asked.tiers)
    && inOneOrder(standing.dayOfWeekModifiers) === inOneOrder(asked.dayOfWeekModifiers)
    && inOneOrder(standing.seasonalModifiers) === inOneOrder(asked.seasonalModifiers)
    && (standing.validFrom ?? null) === (asked.validFrom ?? null)
    && (standing.validTo ?? null) === (asked.validTo ?? null)
    && standing.isActive === asked.isActive
    && clockFace(standing.appliesFrom) === clockFace(asked.appliesFrom)
    && clockFace(standing.appliesUntil) === clockFace(asked.appliesUntil);
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * What a new rate takes the place of, and the name of that charge for the
 * record, or the words of the refusal.
 *
 * A write that says nothing (a page from before it could be said) says that
 * nobody has, but for one: a rate added from a suggestion was made for the rate
 * that the suggestion is about, and nobody need be asked. Where the two no
 * longer go together, because that rate has been retired or the form was
 * changed, nobody has said.
 */
async function placeOfNewRate(
  tx: Tx, venueId: string, asked: NewRuleFields, said: RateReplaces | null | undefined, adviceKey: string | null,
): Promise<{ readonly replaces: RateReplaces | null; readonly chargeName: string | null } | { readonly refused: string }> {
  const suggested = said === undefined && adviceKey !== null ? adviceKey.slice(0, 36) : null;
  const ruleId = said?.kind === "rate" ? said.ruleId : suggested;
  if (ruleId === null) return { replaces: said ?? null, chargeName: null };
  const charge = (await holdRates(tx, venueId, [ruleId])).get(ruleId.toLowerCase());
  const rate = {
    spaceId: asked.spaceId ?? null, type: asked.type, validFrom: asked.validFrom ?? null, validTo: asked.validTo ?? null,
    appliesFrom: asked.appliesFrom ?? null, appliesUntil: asked.appliesUntil ?? null,
  };
  if (suggested !== null && (charge === undefined || whyRateCannotReplace(rate, charge) !== null)) return { replaces: null, chargeName: null };
  if (charge === undefined) return { refused: await whyNotOnTheList(tx, venueId, ruleId) };
  const refused = whyNotInItsPlace(rate, charge);
  return refused === null ? { replaces: { kind: "rate", ruleId: charge.id }, chargeName: charge.name } : { refused };
}

// A patch may send one side when the other is already stored; the handler
// judges the pair as it will be stored.

// zod 4 applies a default inside .partial(): a patch that left these out would
// reset the currency to GBP and switch a disabled rule back on.
const RuleChanges = CreateRuleBody.partial().extend({
  currency: CreateRuleBody.shape.currency.unwrap().optional(),
  isActive: CreateRuleBody.shape.isActive.unwrap().optional(),
});
type RuleChange = z.infer<typeof RuleChanges>;

function changedFields(body: RuleChange): PricingRuleSeenField[] {
  return PRICING_RULE_SEEN_FIELDS.filter((field) => body[field] !== undefined);
}

// A change may say what was seen of the fields it changes, and of what each is
// read with. One that says nothing (a page from before `seen`, or a caller of
// the API's own) is written as it always was.
const UpdateRuleBody = RuleChanges.extend({ seen: PricingRuleSeenSchema.optional() })
  .refine(({ seen, ...changes }) => {
    if (seen === undefined) return true;
    const said = PRICING_RULE_SEEN_FIELDS.filter((field) => seen[field] !== undefined);
    return said.join() === pricingRuleFieldsToSay(changedFields(changes)).join();
  }, { message: "Say what was seen of exactly the fields this changes, and of what each is read with.", path: ["seen"] });

/** An end of a time or of a period is a value of its own: one a colleague has
 *  moved since stays theirs, beside the other end set here, unless the two no
 *  longer go together. */
const ENDS: ReadonlySet<PricingRuleSeenField> = new Set(["appliesFrom", "appliesUntil", "validFrom", "validTo"]);

/** What a colleague has changed since of the fields this change says it saw. */
function changedSinceSeen(existing: PricingRuleRow, seen: PricingRuleSeen | undefined, changes: RuleChange): PricingRuleSeenField[] {
  if (seen === undefined) return [];
  // A time is compared by its clock's face: PostgreSQL gives it with seconds.
  const onTheClock = (value: { readonly appliesFrom?: string | null; readonly appliesUntil?: string | null }) => ({
    ...(value.appliesFrom === undefined ? {} : { appliesFrom: clockFace(value.appliesFrom) }),
    ...(value.appliesUntil === undefined ? {} : { appliesUntil: clockFace(value.appliesUntil) }),
  });
  return pricingRuleFieldsChangedSinceSeen(
    { ...saidRule(existing), amount: Number(existing.amount), appliesFrom: clockFace(existing.appliesFrom), appliesUntil: clockFace(existing.appliesUntil) },
    { ...seen, ...onTheClock(seen) },
    { ...changes, ...onTheClock(changes) },
  );
}

// A delete marks the rule and switches it off; the admin's Undo sends back
// whether it was on.
const RestoreRuleBody = z.object({ isActive: z.boolean().default(true) });

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export async function pricingRuleRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // GET /venues/:venueId/pricing — the venue's commercial team only
  server.get("/", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid venue ID", code: "VALIDATION_ERROR" });
    }
    if (!canManageCommercial(request.user, params.data.venueId)) return refusePricingRead(reply);

    // Verify venue is active — prevents leaking pricing for soft-deleted venues
    const [venueCheck] = await db.select({ id: venues.id }).from(venues)
      .where(and(eq(venues.id, params.data.venueId), isNull(venues.deletedAt)))
      .limit(1);
    if (venueCheck === undefined) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }

    const rows = await db.select().from(pricingRules)
      .where(and(
        eq(pricingRules.venueId, params.data.venueId),
        eq(pricingRules.isActive, true),
        isNull(pricingRules.deletedAt),
      ))
      .orderBy(pricingRules.createdAt);

    reply.header("Cache-Control", "private, no-store");
    return { data: rows.map(saidRule) };
  });

  // GET /venues/:venueId/pricing/:id — the venue's commercial team only
  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = RuleIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }
    if (!canManageCommercial(request.user, params.data.venueId)) return refusePricingRead(reply);

    // Verify venue is active
    const [venueCheck] = await db.select({ id: venues.id }).from(venues)
      .where(and(eq(venues.id, params.data.venueId), isNull(venues.deletedAt)))
      .limit(1);
    if (venueCheck === undefined) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }

    const [rule] = await db.select().from(pricingRules)
      .where(and(
        eq(pricingRules.id, params.data.id),
        eq(pricingRules.venueId, params.data.venueId),
        isNull(pricingRules.deletedAt),
      ))
      .limit(1);

    if (rule === undefined) {
      return reply.status(404).send({ error: "Pricing rule not found", code: "NOT_FOUND" });
    }

    reply.header("Cache-Control", "private, no-store");
    return { data: saidRule(rule) };
  });

  // GET /venues/:venueId/pricing/:id/history — who changed this price, when,
  // and what. The venue's own administration reads it; the public does not.
  server.get("/:id/history", { preHandler: [authenticate] }, async (request, reply) => {
    const params = RuleIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }
    if (!canAdministerVenue(request.user, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    // Deleted rules keep their history; another venue's rule is not found.
    const [rule] = await db.select({ id: pricingRules.id }).from(pricingRules)
      .where(and(eq(pricingRules.id, params.data.id), eq(pricingRules.venueId, params.data.venueId)))
      .limit(1);
    if (rule === undefined) {
      return reply.status(404).send({ error: "Pricing rule not found", code: "NOT_FOUND" });
    }
    reply.header("Cache-Control", "private, no-store");
    return { data: await listPricingRuleHistory(db, rule.id) };
  });

  // POST /venues/:venueId/pricing — PRICING_WRITE_ROLES only
  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid venue ID", code: "VALIDATION_ERROR" });
    }

    if (!canWritePricing(request.user, params.data.venueId)) return refusePricingWrite(reply);

    const parsed = CreateRuleBodyChecked.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // Verify spaceId belongs to this venue (prevents cross-venue pricing rules)
    if (parsed.data.spaceId !== undefined && parsed.data.spaceId !== null) {
      const [space] = await db.select({ id: spaces.id }).from(spaces)
        .where(and(eq(spaces.id, parsed.data.spaceId), eq(spaces.venueId, params.data.venueId), isNull(spaces.deletedAt)))
        .limit(1);
      if (space === undefined) {
        return reply.status(404).send({ error: "Space not found in this venue", code: "NOT_FOUND" });
      }
    }
    if (!await adviceKeyIsThisVenues(db, params.data.venueId, parsed.data.adviceKey)) {
      return reply.status(400).send({ error: ADVICE_KEY_MESSAGE, code: "VALIDATION_ERROR" });
    }

    const asked: NewRuleFields = {
      spaceId: parsed.data.spaceId ?? null,
      name: parsed.data.name,
      type: parsed.data.type,
      amount: parsed.data.amount,
      currency: parsed.data.currency,
      minHours: parsed.data.minHours ?? null,
      minGuests: parsed.data.minGuests ?? null,
      tiers: parsed.data.tiers ?? null,
      dayOfWeekModifiers: parsed.data.dayOfWeekModifiers ?? null,
      seasonalModifiers: parsed.data.seasonalModifiers ?? null,
      validFrom: parsed.data.validFrom ?? null,
      validTo: parsed.data.validTo ?? null,
      isActive: parsed.data.isActive,
      appliesFrom: parsed.data.appliesFrom ?? null,
      appliesUntil: parsed.data.appliesUntil ?? null,
    };
    const adviceKey = parsed.data.adviceKey ?? null;

    const outcome = await db.transaction(async (tx) => {
      if (adviceKey !== null) {
        // A second press, another tab, or a colleague accepting the same
        // suggestion at the same moment waits here, then finds the rate the
        // first made.
        await holdSuggestion(tx, params.data.venueId, adviceKey);
        const standing = await findRateAddedFromAdvice(tx, params.data.venueId, adviceKey);
        if (standing !== undefined) {
          return isSameRate(standing, asked, parsed.data.replaces) ? { kind: "already" as const, rule: standing } : { kind: "differs" as const, rule: standing };
        }
      }
      const inPlaceOf = await placeOfNewRate(tx, params.data.venueId, asked, parsed.data.replaces, adviceKey);
      if ("refused" in inPlaceOf) return { kind: "cannot_replace" as const, words: inPlaceOf.refused };
      const [created] = await tx.insert(pricingRules)
        .values({ ...asked, ...replacesColumns(inPlaceOf.replaces), venueId: params.data.venueId, amount: String(asked.amount) })
        .returning();
      if (created === undefined) throw new Error("Pricing rule insert returned no row");
      await recordPricingRuleChange(tx, {
        kind: "created", actorUserId: request.user.id, before: null, after: created, adviceKey, chargeName: inPlaceOf.chargeName,
      });
      return { kind: "created" as const, rule: created };
    });

    if (outcome.kind === "cannot_replace") {
      return reply.status(409).send({ error: outcome.words, code: RATE_CANNOT_REPLACE });
    }
    if (outcome.kind === "differs") {
      return reply.status(409).send({ error: alreadyFollowedWords(outcome.rule), code: SUGGESTION_ALREADY_FOLLOWED });
    }
    return reply.status(outcome.kind === "created" ? 201 : 200).send({ data: saidRule(outcome.rule) });
  });

  // PATCH /venues/:venueId/pricing/:id — PRICING_WRITE_ROLES only
  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = RuleIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    if (!canWritePricing(request.user, params.data.venueId)) return refusePricingWrite(reply);

    const parsed = UpdateRuleBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // Verify spaceId belongs to this venue if being updated
    if (parsed.data.spaceId !== undefined && parsed.data.spaceId !== null) {
      const [space] = await db.select({ id: spaces.id }).from(spaces)
        .where(and(eq(spaces.id, parsed.data.spaceId), eq(spaces.venueId, params.data.venueId), isNull(spaces.deletedAt)))
        .limit(1);
      if (space === undefined) {
        return reply.status(404).send({ error: "Space not found in this venue", code: "NOT_FOUND" });
      }
    }
    if (!await adviceKeyIsThisVenues(db, params.data.venueId, parsed.data.adviceKey)) {
      return reply.status(400).send({ error: ADVICE_KEY_MESSAGE, code: "VALIDATION_ERROR" });
    }

    const { seen, ...changes } = parsed.data;
    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.spaceId !== undefined) updateData["spaceId"] = parsed.data.spaceId;
    if (parsed.data.name !== undefined) updateData["name"] = parsed.data.name;
    if (parsed.data.type !== undefined) updateData["type"] = parsed.data.type;
    if (parsed.data.amount !== undefined) updateData["amount"] = String(parsed.data.amount);
    if (parsed.data.currency !== undefined) updateData["currency"] = parsed.data.currency;
    if (parsed.data.minHours !== undefined) updateData["minHours"] = parsed.data.minHours;
    if (parsed.data.minGuests !== undefined) updateData["minGuests"] = parsed.data.minGuests;
    if (parsed.data.tiers !== undefined) updateData["tiers"] = parsed.data.tiers;
    if (parsed.data.dayOfWeekModifiers !== undefined) updateData["dayOfWeekModifiers"] = parsed.data.dayOfWeekModifiers;
    if (parsed.data.seasonalModifiers !== undefined) updateData["seasonalModifiers"] = parsed.data.seasonalModifiers;
    if (parsed.data.validFrom !== undefined) updateData["validFrom"] = parsed.data.validFrom;
    if (parsed.data.validTo !== undefined) updateData["validTo"] = parsed.data.validTo;
    if (parsed.data.isActive !== undefined) updateData["isActive"] = parsed.data.isActive;
    const replaces = parsed.data.replaces;

    // The rule is read and locked inside the write's transaction, so the
    // record's "before" is the rule this change actually replaced. A charge
    // that it names is locked with it: one that a colleague is retiring now is
    // retired before it can be named, or after.
    const outcome = await db.transaction(async (tx) => {
      // Verify rule exists AND belongs to the URL venue (prevents cross-venue updates)
      const held = await holdRates(tx, params.data.venueId, [params.data.id, ...(replaces?.kind === "rate" ? [replaces.ruleId] : [])]);
      const existing = held.get(params.data.id);
      if (existing === undefined) return "not_found" as const;
      const moved = changedSinceSeen(existing, seen, changes);
      const inTheWay = moved.filter((field) => !ENDS.has(field) || changes[field] !== undefined);
      if (inTheWay.length > 0) return { changedSince: inTheWay, rule: existing };
      if (parsed.data.appliesFrom !== undefined || parsed.data.appliesUntil !== undefined) {
        const next = {
          appliesFrom: parsed.data.appliesFrom === undefined ? existing.appliesFrom : parsed.data.appliesFrom,
          appliesUntil: parsed.data.appliesUntil === undefined ? existing.appliesUntil : parsed.data.appliesUntil,
        };
        if (!windowIsPaired(next)) return "unpaired_window" as const;
        updateData["appliesFrom"] = next.appliesFrom;
        updateData["appliesUntil"] = next.appliesUntil;
      }
      // The dates are judged as they will be stored, one side sent or both.
      const dates = {
        validFrom: parsed.data.validFrom === undefined ? existing.validFrom : parsed.data.validFrom,
        validTo: parsed.data.validTo === undefined ? existing.validTo : parsed.data.validTo,
      };
      if (!datesInOrder(dates)) {
        const since = moved.filter((field) => field === "validFrom" || field === "validTo");
        return since.length > 0 ? { changedSince: since, rule: existing } : "dates_out_of_order" as const;
      }
      // What it takes the place of is judged against the rate as it will be
      // stored, and only when this change says it anew: a change of anything
      // else is never refused for a charge that has since gone.
      let chargeName: string | null = null;
      if (replaces !== undefined && !sameReplaces(replacesOf(existing), replaces)) {
        if (replaces?.kind === "rate") {
          const charge = held.get(replaces.ruleId.toLowerCase());
          const refused = charge === undefined
            ? await whyNotOnTheList(tx, params.data.venueId, replaces.ruleId)
            : whyNotInItsPlace({
              id: existing.id, ...dates,
              spaceId: parsed.data.spaceId === undefined ? existing.spaceId : parsed.data.spaceId,
              type: parsed.data.type ?? existing.type,
              appliesFrom: parsed.data.appliesFrom === undefined ? existing.appliesFrom : parsed.data.appliesFrom,
              appliesUntil: parsed.data.appliesUntil === undefined ? existing.appliesUntil : parsed.data.appliesUntil,
            }, charge);
          if (refused !== null) {
            const answer: { readonly cannotReplace: string } = { cannotReplace: refused };
            return answer;
          }
          chargeName = charge?.name ?? null;
        }
        Object.assign(updateData, replacesColumns(replaces));
      }
      const [updated] = await tx.update(pricingRules)
        .set(updateData)
        .where(eq(pricingRules.id, existing.id))
        .returning();
      if (updated === undefined) throw new Error("Pricing rule update returned no row");
      await recordPricingRuleChange(tx, {
        kind: "updated", actorUserId: request.user.id, before: existing, after: updated, adviceKey: parsed.data.adviceKey ?? null, chargeName,
      });
      return updated;
    });

    if (outcome === "not_found") {
      return reply.status(404).send({ error: "This rate is no longer on the price list, so nothing was saved.", code: "NOT_FOUND" });
    }
    if (typeof outcome === "object" && "changedSince" in outcome) {
      return reply.status(409).send({
        error: "This rate was changed elsewhere after it was opened here, so nothing was saved.",
        code: PRICING_RULE_CHANGED_SINCE_SEEN,
        details: { fields: outcome.changedSince, rule: saidRule(outcome.rule) },
      });
    }
    if (typeof outcome === "object" && "cannotReplace" in outcome) {
      return reply.status(409).send({ error: outcome.cannotReplace, code: RATE_CANNOT_REPLACE });
    }
    if (outcome === "unpaired_window") {
      return reply.status(400).send({ error: WINDOW_PAIR_MESSAGE, code: "VALIDATION_ERROR" });
    }
    if (outcome === "dates_out_of_order") {
      return reply.status(400).send({ error: DATE_ORDER_MESSAGE, code: "VALIDATION_ERROR" });
    }
    return { data: saidRule(outcome) };
  });

  // DELETE /venues/:venueId/pricing/:id — PRICING_WRITE_ROLES only, soft delete
  server.delete("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = RuleIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    if (!canWritePricing(request.user, params.data.venueId)) return refusePricingWrite(reply);

    const deleted = await db.transaction(async (tx) => {
      // Verify rule belongs to the URL venue; the update re-checks it is live.
      const [existing] = await tx.select().from(pricingRules)
        .where(and(eq(pricingRules.id, params.data.id), eq(pricingRules.venueId, params.data.venueId), isNull(pricingRules.deletedAt)))
        .limit(1)
        .for("update");
      if (existing === undefined) return null;
      const now = new Date();
      const [marked] = await tx.update(pricingRules)
        .set({ deletedAt: now, updatedAt: now, isActive: false })
        .where(eq(pricingRules.id, existing.id))
        .returning();
      if (marked === undefined) throw new Error("Pricing rule delete returned no row");
      await recordPricingRuleChange(tx, { kind: "deleted", actorUserId: request.user.id, before: existing, after: marked });
      return marked;
    });
    if (deleted === null) {
      return reply.status(404).send({ error: "Pricing rule not found", code: "NOT_FOUND" });
    }

    return reply.status(204).send();
  });

  // POST /venues/:venueId/pricing/:id/restore — undo a delete. Only a rule
  // this venue deleted comes back; a live rule or another venue's is 404.
  server.post("/:id/restore", { preHandler: [authenticate] }, async (request, reply) => {
    const params = RuleIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    if (!canWritePricing(request.user, params.data.venueId)) return refusePricingWrite(reply);

    const parsed = RestoreRuleBody.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const restored = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(pricingRules)
        .where(and(
          eq(pricingRules.id, params.data.id),
          eq(pricingRules.venueId, params.data.venueId),
          isNotNull(pricingRules.deletedAt),
        ))
        .limit(1)
        .for("update");
      if (existing === undefined) return null;
      // A rate added from a suggestion comes back only while no other rate
      // from that suggestion is on the list: it may have been accepted again
      // since this rate was deleted, and both would be charged.
      const adviceKey = await suggestionRateWasAddedFrom(tx, existing.id);
      if (adviceKey !== null) {
        await holdSuggestion(tx, existing.venueId, adviceKey);
        const standing = await findRateAddedFromAdvice(tx, existing.venueId, adviceKey);
        if (standing !== undefined) return { kind: "followed_since" as const, rule: standing };
      }
      const [back] = await tx.update(pricingRules)
        .set({ deletedAt: null, isActive: parsed.data.isActive, updatedAt: new Date() })
        .where(eq(pricingRules.id, existing.id))
        .returning();
      if (back === undefined) throw new Error("Pricing rule restore returned no row");
      await recordPricingRuleChange(tx, { kind: "restored", actorUserId: request.user.id, before: existing, after: back });
      return { kind: "restored" as const, rule: back };
    });
    if (restored === null) {
      return reply.status(404).send({ error: "Deleted pricing rule not found", code: "NOT_FOUND" });
    }
    if (restored.kind === "followed_since") {
      return reply.status(409).send({ error: notBroughtBackWords(restored.rule), code: SUGGESTION_ALREADY_FOLLOWED });
    }

    return { data: saidRule(restored.rule) };
  });

  // POST /venues/:venueId/pricing/estimate — the venue's commercial team only.
  // It prices a window from every active rule, dated and suggestion-born rates
  // included, so stepping through dates would map the venue's high-demand
  // days and their raised totals. Its one caller is the staff planner's office
  // ribbon, which shows no price line when refused. A price a client may ever
  // see would be a deliberate projection without dated or suggested rates,
  // not this route.
  server.post("/estimate", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid venue ID", code: "VALIDATION_ERROR" });
    }
    if (!canManageCommercial(request.user, params.data.venueId)) return refusePricingRead(reply);

    const parsed = EstimateBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // Verify venue is active
    const [venueCheck] = await db.select({ id: venues.id }).from(venues)
      .where(and(eq(venues.id, params.data.venueId), isNull(venues.deletedAt)))
      .limit(1);
    if (venueCheck === undefined) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }

    // Verify spaceId belongs to this venue (prevents cross-entity estimation)
    const [space] = await db.select({ id: spaces.id }).from(spaces)
      .where(and(
        eq(spaces.id, parsed.data.spaceId),
        eq(spaces.venueId, params.data.venueId),
        isNull(spaces.deletedAt),
      ))
      .limit(1);
    if (space === undefined) {
      return reply.status(404).send({ error: "Space not found in this venue", code: "NOT_FOUND" });
    }

    // Reject inverted time ranges — computeHours would silently return 0
    if (parsed.data.startTime >= parsed.data.endTime) {
      return reply.status(400).send({ error: "startTime must be before endTime", code: "VALIDATION_ERROR" });
    }

    // Fetch active, non-deleted rules for this venue
    const rows = await db.select().from(pricingRules)
      .where(and(
        eq(pricingRules.venueId, params.data.venueId),
        eq(pricingRules.isActive, true),
        isNull(pricingRules.deletedAt),
      ));

    const rules: PricingRuleInput[] = rows.map((r) => ({
      name: r.name,
      type: r.type as PricingRuleInput["type"],
      amount: parseFloat(r.amount),
      currency: r.currency,
      minHours: r.minHours,
      minGuests: r.minGuests,
      tiers: r.tiers as PricingRuleInput["tiers"],
      dayOfWeekModifiers: r.dayOfWeekModifiers as PricingRuleInput["dayOfWeekModifiers"],
      seasonalModifiers: r.seasonalModifiers as PricingRuleInput["seasonalModifiers"],
      validFrom: r.validFrom,
      validTo: r.validTo,
      isActive: r.isActive,
      spaceId: r.spaceId,
      appliesFrom: r.appliesFrom,
      appliesUntil: r.appliesUntil,
      id: r.id,
      replaces: replacesOf(r),
    }));

    const result = calculatePrice({
      rules,
      spaceId: parsed.data.spaceId,
      eventDate: parsed.data.eventDate,
      startTime: parsed.data.startTime,
      endTime: parsed.data.endTime,
      guestCount: parsed.data.guestCount,
    });

    reply.header("Cache-Control", "private, no-store");
    return { data: result };
  });
}
