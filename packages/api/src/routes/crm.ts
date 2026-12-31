import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, getTableColumns, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  OPPORTUNITY_STAGES,
  ROTA_DEFAULT_TIME_ZONE,
  isBookingEnquiry,
  occasionLabel,
  type OpportunityStage,
} from "@omnitwin/types";
import {
  activities,
  contacts,
  enquiries,
  followUpTasks,
  opportunities,
  opportunityStatusHistory,
  venues,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { outerColumn } from "../utils/outer-column.js";
import { authenticate, isPlatformAdmin, type JwtUser } from "../middleware/auth.js";
import { canManageCommercial } from "../utils/query.js";
import { OPEN_PIPELINE_STAGES, PIPELINE_VALUE_CURRENCY, loadPipelineValueMinor } from "../services/commercial-pipeline.js";
import { ensureEnquiryPerson, ensurePrimaryAccount } from "../services/people-link.js";
import { isCommercialMember } from "../services/people-records.js";
import { clipped } from "../services/client-answer-notice.js";
import { tomorrowAtNoon } from "../services/deal-next-action.js";
import { isPhoneNumberAlone } from "../services/enquiry-contact.js";
import { EVENT_HAS_OPEN_DEAL, EventHasOpenDeal, eventForNewDeal, openDealAnswer, openDealRefusedFor } from "../services/event-links.js";
import { RETRY_ANSWER } from "../utils/sql-state.js";
import { outsideTestVenues } from "../services/test-venue.js";
import { readVenueZone } from "../services/venue-operating-settings.js";

/** What opportunities.title holds (varchar(200)). */
const OPPORTUNITY_TITLE_MAX = 200;

/** Why no opportunity is made from an enquiry (422), as its team reads it. */
const NO_OPPORTUNITY = {
  ENQUIRY_NOT_SENT: {
    error: "This enquiry has not been sent yet, so it cannot become an opportunity.",
    code: "ENQUIRY_NOT_SENT",
  },
  NOT_A_BOOKING_ENQUIRY: {
    error: "This request asks to book nothing, so no opportunity is made from it.",
    code: "NOT_A_BOOKING_ENQUIRY",
  },
} as const;

const IdParam = {
  schema: {
    params: {
      type: "object",
      required: ["enquiryId"],
      properties: { enquiryId: { type: "string", format: "uuid" } },
    },
  },
} as const;

/**
 * Resolve the venue this actor may read the commercial board for: null means
 * platform-wide. The local predicate this replaces admitted `staff` only, so
 * a venue's own ADMIN was 403'd on their own pipeline. Authority now comes
 * from the shared capability helper, which is the one place a role is added.
 */
function commercialScope(user: JwtUser): { ok: true; venueId: string | null } | { ok: false } {
  if (isPlatformAdmin(user)) return { ok: true, venueId: null };
  if (user.venueId !== null && canManageCommercial(user, user.venueId)) {
    return { ok: true, venueId: user.venueId };
  }
  return { ok: false };
}

// Real pagination for the pipeline board: a bounded page plus the unbounded
// total, so the client can say "50 of 312" instead of silently truncating at
// a hard-coded 200 as this route used to.
const PipelineQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  taskLimit: z.coerce.number().int().min(1).max(200).default(50),
  taskOffset: z.coerce.number().int().min(0).default(0),
  // "recent": every deal, newest first (the board's order). "due": the
  // pipeline desk's (roadmap X1): open deals by when their next step is due,
  // those with no date after them, then won and lost deals, most recently
  // closed first. Archived deals are done with and left out of "due".
  order: z.enum(["recent", "due"]).default("recent"),
  /** One stage only, as the desk's stage counts filter it. */
  stage: z.enum(OPPORTUNITY_STAGES).optional(),
});

/** Folds a SQL `GROUP BY stage` result into the full stage vocabulary, so a
 *  stage with no rows still reports 0 rather than being absent. */
function buildStageCounts(rows: readonly { stage: string; count: number }[]): Record<OpportunityStage, number> {
  const counts = Object.fromEntries(OPPORTUNITY_STAGES.map((stage) => [stage, 0])) as Record<OpportunityStage, number>;
  for (const row of rows) {
    if ((OPPORTUNITY_STAGES as readonly string[]).includes(row.stage)) {
      counts[row.stage as OpportunityStage] += row.count;
    }
  }
  return counts;
}

/** What the deals at each stage are estimated at, in minor units of the
 *  pipeline's currency, over the whole pipeline (like the counts). */
function buildStageValues(rows: readonly { stage: string; value: number }[]): Record<OpportunityStage, number> {
  const values = Object.fromEntries(OPPORTUNITY_STAGES.map((stage) => [stage, 0])) as Record<OpportunityStage, number>;
  for (const row of rows) {
    if ((OPPORTUNITY_STAGES as readonly string[]).includes(row.stage)) {
      values[row.stage as OpportunityStage] += row.value;
    }
  }
  return values;
}

export async function crmRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  server.post("/from-enquiry/:enquiryId", { preHandler: [authenticate], ...IdParam }, async (request, reply) => {
    const params = request.params as { enquiryId: string };

    const [enquiry] = await db.select().from(enquiries).where(eq(enquiries.id, params.enquiryId)).limit(1);
    if (enquiry === undefined) {
      return reply.status(404).send({ error: "Enquiry not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, enquiry.venueId)) {
      return reply.status(403).send({ error: "Only the venue commercial team can create opportunities from enquiries", code: "FORBIDDEN" });
    }

    const clientName = enquiry.guestName ?? enquiry.name;
    const clientEmail = enquiry.guestEmail ?? enquiry.email;
    const clientPhone = enquiry.guestPhone;
    const eventLabel = occasionLabel(enquiry.eventType) ?? "Event";
    // opportunities.title holds 200 characters; the occasion (up to 100)
    // and the guest's name (up to 200) together can be longer. A caller who
    // gave no name is filed under their number, and the deal is not named by
    // it: its title goes on to the proposal, the contract and the payment.
    const title = clipped(isPhoneNumberAlone(clientName, clientPhone) ? eventLabel : `${eventLabel} — ${clientName}`, OPPORTUNITY_TITLE_MAX);
    // The event the deal was to join, for naming an open deal the
    // one-open-deal index met after the transaction has rolled back.
    const joining: { eventId: string | null } = { eventId: null };

    const press = () => db.transaction(async (tx) => {
      // One deal per enquiry. A second press, another tab or a colleague
      // pressing at the same moment waits here, then finds the deal the
      // first made and lands on it.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`crm-from-enquiry:${enquiry.id}`}, 0))`);
      const [existing] = await tx.select()
        .from(opportunities)
        .where(and(eq(opportunities.sourceEnquiryId, enquiry.id), isNull(opportunities.deletedAt)))
        .limit(1);
      if (existing !== undefined) return { existing };
      // A deal it already has is landed on whatever the enquiry is; a new one
      // is made only of an enquiry that was sent and asks to book. Judged on
      // the row read above, which is not locked here (its turn is below), and
      // before anything is written.
      if (enquiry.state === "draft") return { refused: NO_OPPORTUNITY.ENQUIRY_NOT_SENT };
      if (!isBookingEnquiry(enquiry.eventType)) return { refused: NO_OPPORTUNITY.NOT_A_BOOKING_ENQUIRY };

      // The person and household the venue already knows (T-665), rather
      // than a new account and contact on every press. The locks after the
      // one above, in order: the enquiry email's, the person, the enquiry,
      // then the organisation (services/people-link.ts). Anyone new is owned
      // by the presser when they are on the venue's commercial team.
      const ownerUserId = await isCommercialMember(tx, enquiry.venueId, request.user.id) ? request.user.id : null;
      const person = await ensureEnquiryPerson(tx, {
        id: enquiry.id,
        venueId: enquiry.venueId,
        contactId: enquiry.contactId,
        email: clientEmail,
        name: clientName,
        phone: clientPhone,
      }, ownerUserId);
      // The deal's event (services/event-links.ts): its enquiry taken next,
      // after the person and before the organisation the deal joins, as the
      // order above has it. A refusal rolls the whole press back. The deal's
      // id is chosen first: an event made for the deal records it.
      const dealId = randomUUID();
      const linked = await eventForNewDeal(tx, {
        id: dealId,
        venueId: enquiry.venueId,
        sourceEnquiryId: enquiry.id,
        title,
        eventType: enquiry.eventType,
        createdBy: request.user.id,
      });
      if (!linked.ok) throw new EventHasOpenDeal(linked.dealId);
      joining.eventId = linked.eventId;
      const [named] = await tx.select({ name: contacts.name }).from(contacts)
        .where(and(eq(contacts.id, person.contactId), eq(contacts.venueId, enquiry.venueId)))
        .limit(1);
      if (named === undefined) throw new Error("The enquiry's person could not be read back");
      const { account } = await ensurePrimaryAccount(
        tx,
        { id: person.contactId, venueId: enquiry.venueId, name: named.name },
        { sourceEnquiryId: enquiry.id, createdBy: request.user.id, ownerUserId },
      );
      // The person as the response shows them: after the mirror refresh,
      // their last contact brought forward to this deal.
      const [contact] = await tx.update(contacts)
        .set({ lastContactAt: sql`GREATEST(${contacts.lastContactAt}, now())` })
        .where(and(eq(contacts.id, person.contactId), eq(contacts.venueId, enquiry.venueId)))
        .returning();
      if (contact === undefined) throw new Error("The enquiry's person could not be updated");

      // The deal's first step and its task are due at one and the same moment.
      const [venue] = await tx.select({ timezone: venues.timezone }).from(venues)
        .where(eq(venues.id, enquiry.venueId))
        .limit(1);
      const firstStepDueAt = tomorrowAtNoon(Date.now(), venue?.timezone);

      const [opportunity] = await tx.insert(opportunities).values({
        id: dealId,
        venueId: enquiry.venueId,
        clientAccountId: account.id,
        primaryContactId: contact.id,
        sourceEnquiryId: enquiry.id,
        ownerUserId: request.user.id,
        title,
        stage: "new",
        eventId: linked.eventId,
        eventType: enquiry.eventType,
        preferredDate: enquiry.preferredDate,
        guestCount: enquiry.estimatedGuests,
        estimatedValueMinor: 0,
        currency: "GBP",
        nextAction: "Prepare a proposal draft and confirm room, date, and guest-count assumptions with the client.",
        nextActionDueAt: firstStepDueAt,
      }).returning();
      if (opportunity === undefined) throw new Error("opportunity insert returned no row");

      await tx.insert(activities).values({
        venueId: enquiry.venueId,
        opportunityId: opportunity.id,
        type: "system",
        body: "Opportunity created from enquiry. Planning details still require venue-team review.",
        createdBy: request.user.id,
      });

      await tx.insert(opportunityStatusHistory).values({
        opportunityId: opportunity.id,
        fromStage: "new",
        toStage: "new",
        changedBy: request.user.id,
        note: "Created from enquiry",
      });

      const [followUpTask] = await tx.insert(followUpTasks).values({
        opportunityId: opportunity.id,
        assignedTo: request.user.id,
        title: "Draft proposal and confirm planning assumptions",
        dueAt: firstStepDueAt,
        status: "open",
      }).returning();
      if (followUpTask === undefined) throw new Error("follow-up task insert returned no row");

      return { account, contact, opportunity, followUpTask };
    });

    let created: Awaited<ReturnType<typeof press>>;
    try {
      created = await press();
    } catch (error) {
      // The deal's event already has an open deal: refused by the check, or,
      // when another writer put one there at the same moment, by the index.
      const openDeal = await openDealRefusedFor(db, error, joining.eventId);
      if (openDeal === undefined) throw error;
      return reply.status(409).send(openDeal === null ? RETRY_ANSWER : openDealAnswer(EVENT_HAS_OPEN_DEAL, openDeal));
    }

    if ("refused" in created) return reply.status(422).send(created.refused);
    if ("existing" in created) {
      return {
        data: {
          created: false,
          opportunity: created.existing,
          clientAccount: null,
          contact: null,
          followUpTask: null,
        },
      };
    }

    return reply.status(201).send({
      data: {
        created: true,
        opportunity: created.opportunity,
        clientAccount: created.account,
        contact: created.contact,
        followUpTask: created.followUpTask,
      },
    });
  });

  server.get("/pipeline", { preHandler: [authenticate] }, async (request, reply) => {
    const scope = commercialScope(request.user);
    if (!scope.ok) {
      return reply.status(403).send({ error: "Only the venue commercial team can view the CRM pipeline", code: "FORBIDDEN" });
    }
    const query = PipelineQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: query.error.issues });
    }

    const where = and(
      scope.venueId === null ? outsideTestVenues(opportunities.venueId) : eq(opportunities.venueId, scope.venueId),
      isNull(opportunities.deletedAt),
    );
    const byDue = query.data.order === "due";
    const listed = and(
      where,
      byDue ? ne(opportunities.stage, "archived") : undefined,
      query.data.stage === undefined ? undefined : eq(opportunities.stage, query.data.stage),
    );

    // Stage counts come from the WHOLE pipeline, not the returned page. The
    // old code counted the (silently truncated) 200-row window, so a venue
    // past 200 open opportunities was shown stage totals that were simply
    // wrong. Counting in SQL keeps the header honest under pagination.
    const [totalRow] = await db.select({ count: sql<number>`count(*)::int` }).from(opportunities).where(listed);
    const stageRows = await db.select({
      stage: opportunities.stage,
      count: sql<number>`count(*)::int`,
      // Pounds only, as the board labels them; the count still has every deal.
      value: sql<number>`coalesce(sum(${opportunities.estimatedValueMinor}) FILTER (WHERE ${opportunities.currency} = ${PIPELINE_VALUE_CURRENCY}), 0)`.mapWith(Number),
    })
      .from(opportunities)
      .where(where)
      .groupBy(opportunities.stage);

    // How many open deals have a next step due today, or already past it, on
    // the venue's calendar, over the whole pipeline: the desk's first sentence.
    // The platform's own list is of many venues, and is read by its own clock.
    const timeZone = scope.venueId === null ? ROTA_DEFAULT_TIME_ZONE : await readVenueZone(db, scope.venueId);
    const dueDay = sql`(${opportunities.nextActionDueAt} AT TIME ZONE ${timeZone}::text)::date`;
    const today = sql`(now() AT TIME ZONE ${timeZone}::text)::date`;
    const [dueRow] = await db.select({
      overdue: sql<number>`count(*) FILTER (WHERE ${dueDay} < ${today})::int`,
      today: sql<number>`count(*) FILTER (WHERE ${dueDay} = ${today})::int`,
    })
      .from(opportunities)
      .where(and(where, inArray(opportunities.stage, [...OPEN_PIPELINE_STAGES])));

    const closed = sql`(${opportunities.stage} IN ('won', 'lost'))`;
    const rows = await db.select({
      ...getTableColumns(opportunities),
      // Who the deal is with, for its row; another venue's contact never.
      contactName: contacts.name,
    })
      .from(opportunities)
      .leftJoin(contacts, and(
        eq(contacts.id, opportunities.primaryContactId),
        eq(contacts.venueId, opportunities.venueId),
        isNull(contacts.deletedAt),
      ))
      .where(listed)
      .orderBy(...(byDue
        ? [
          asc(closed),
          sql`CASE WHEN ${closed} THEN NULL ELSE ${opportunities.nextActionDueAt} END ASC NULLS LAST`,
          sql`${opportunities.closedAt} DESC NULLS LAST`,
          desc(opportunities.createdAt),
          desc(opportunities.id),
        ]
        : [desc(opportunities.createdAt), desc(opportunities.id)]))
      .limit(query.data.limit)
      .offset(query.data.offset);

    // Open follow-ups are scoped to the VENUE's opportunities rather than to
    // the current page, so paging the board never hides a due task. They stay
    // in due-date order — this strip is the urgency queue, not a feed — with
    // createdAt/id as the tiebreak so its own paging is a total order too.
    // A deal that was archived has been put away, and what was owed on it with
    // it: the board does not list it, so neither does this strip.
    const listedVenueOpportunityIds = db.select({ id: opportunities.id }).from(opportunities)
      .where(and(where, ne(opportunities.stage, "archived")));
    const taskWhere = and(
      inArray(followUpTasks.opportunityId, listedVenueOpportunityIds),
      eq(followUpTasks.status, "open"),
    );
    const [taskTotalRow] = await db.select({ count: sql<number>`count(*)::int` }).from(followUpTasks).where(taskWhere);
    const tasks = await db.select({
      ...getTableColumns(followUpTasks),
      // The deal each is for, so a follow-up can be read on its own.
      opportunityTitle: sql<string | null>`(SELECT o.title FROM opportunities o WHERE o.id = ${outerColumn(followUpTasks.opportunityId)})`,
    })
      .from(followUpTasks)
      .where(taskWhere)
      .orderBy(asc(followUpTasks.dueAt), desc(followUpTasks.createdAt), desc(followUpTasks.id))
      .limit(query.data.taskLimit)
      .offset(query.data.taskOffset);

    return {
      data: {
        opportunities: rows,
        todayTasks: tasks,
        stageCounts: buildStageCounts(stageRows),
        stageValues: buildStageValues(stageRows),
        due: { overdue: dueRow?.overdue ?? 0, today: dueRow?.today ?? 0 },
        // Served, not summed client-side: a page of rows cannot be summed
        // into a pipeline total, and this is the same figure Executive
        // Analytics reports (services/commercial-pipeline.ts).
        pipelineValueMinor: await loadPipelineValueMinor(db, scope.venueId),
        currency: PIPELINE_VALUE_CURRENCY,
        // INSIDE `data`, deliberately. The house `{ data, meta }` envelope is
        // for plain lists, and the shared web client unwraps `data` before any
        // caller sees the envelope — so a sibling `meta` is unreachable from
        // the board without re-contracting that client. The board NEEDS these
        // numbers: stage counts span the whole pipeline, so without the
        // unpaged total the header reads "qualified 312" above fifty cards
        // and offers no way to reach the rest.
        page: {
          total: totalRow?.count ?? 0,
          limit: query.data.limit,
          offset: query.data.offset,
          taskTotal: taskTotalRow?.count ?? 0,
          taskLimit: query.data.taskLimit,
          taskOffset: query.data.taskOffset,
        },
      },
    };
  });

  server.get("/pipeline/value", { preHandler: [authenticate] }, async (request, reply) => {
    const scope = commercialScope(request.user);
    if (!scope.ok) {
      return reply.status(403).send({ error: "Only the venue commercial team can view pipeline value", code: "FORBIDDEN" });
    }
    return {
      data: {
        totalMinor: await loadPipelineValueMinor(db, scope.venueId),
        currency: PIPELINE_VALUE_CURRENCY,
      },
    };
  });
}
