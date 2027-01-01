import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, exists, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  CreateActivitySchema,
  CreateFollowUpTaskSchema,
  CreateOpportunitySchema,
  OPPORTUNITY_CHANGED_SINCE_SEEN,
  OPPORTUNITY_ID_TAKEN,
  OPPORTUNITY_SEEN_FIELDS,
  OPPORTUNITY_STAGES,
  UpdateFollowUpTaskSchema,
  UpdateOpportunitySchema,
  isValidOpportunityStageTransition,
  opportunityFieldsChangedSinceSeen,
  type OpportunityLostTo,
  type OpportunitySeenField,
  type OpportunitySeenValue,
  type OpportunityStage,
  type UpdateOpportunity,
} from "@omnitwin/types";
import {
  activities,
  clientAccounts,
  competitorLosses,
  competitorVenues,
  contacts,
  enquiries,
  followUpTasks,
  opportunities,
  opportunityStatusHistory,
  proposalVersions,
  proposals,
  quotes,
  spaces,
  users,
  venueBillingDetails,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, isPlatformAdmin, type JwtUser } from "../middleware/auth.js";
import { outerColumn } from "../utils/outer-column.js";
import { paginate } from "../utils/pagination.js";
import { canManageCommercial } from "../utils/query.js";
import { lockConflictOf, RETRY_ANSWER, sqlStateOf } from "../utils/sql-state.js";
import { followUpTitle, nextActionForStage } from "../services/deal-next-action.js";
import {
  EVENT_HAS_OPEN_DEAL,
  EventHasOpenDeal,
  REOPENED_BESIDE_OPEN_DEAL,
  enquiryFollowsDeal,
  eventForNewDeal,
  isOpenDealConflict,
  lockEnquiriesOfEdit,
  openDealAnswer,
  openDealBeside,
  openDealRefusedFor,
  type DealEnquiry,
} from "../services/event-links.js";
import { followRecordsEnquiry } from "../services/people-erasure.js";
import { keepWhoseItWas } from "../services/records-given-on.js";
import { isNoteRefusal, keepNote, type NoteRow } from "../services/notes.js";
import type { PeopleConn, PeopleTx } from "../services/people-records.js";
import { mergedPerson } from "./people.js";
import { lostToRefusal, recordLoss } from "../services/competitor-watch-data.js";
import { LIVE_QUOTE_STATUSES } from "../services/commercial-pipeline.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { outsideTestVenues } from "../services/test-venue.js";
import { ASSIGNEE_ELSEWHERE, VENUE_NOT_FOUND, mayBeGiven, venueStands } from "../services/venue-stands.js";

const IdParam = z.object({ id: z.uuid() });
const TaskParam = z.object({ id: z.uuid(), taskId: z.uuid() });

/** A deal's note as it is answered to whoever writes one here. What else a
 *  note may be on is the notes' own route's to say (routes/notes.ts). */
const DEAL_NOTE = {
  id: activities.id,
  opportunityId: activities.opportunityId,
  type: activities.type,
  body: activities.body,
  createdBy: activities.createdBy,
  createdAt: activities.createdAt,
} as const;

/** The same as the deal's timeline reads it (T-1103): with whose it is, and
 *  which way a call went. The writer's name is null once their account has gone. */
const DEAL_TIMELINE_NOTE = { ...DEAL_NOTE, direction: activities.direction, createdByName: userDisplayName } as const;

function dealNoteOf(row: NoteRow): Pick<NoteRow, keyof typeof DEAL_NOTE> {
  return { id: row.id, opportunityId: row.opportunityId, type: row.type, body: row.body, createdBy: row.createdBy, createdAt: row.createdAt };
}

const ListQuery = z.object({
  stage: z.enum(OPPORTUNITY_STAGES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * Resolve the venue this actor may list opportunities for: null means
 * platform-wide. The local predicate this replaces admitted `staff` only, so
 * a venue's own ADMIN was 403'd on their own opportunities. Authority now
 * comes from the shared capability helper in utils/query.ts.
 */
function commercialScope(user: JwtUser): { ok: true; venueId: string | null } | { ok: false } {
  if (isPlatformAdmin(user)) return { ok: true, venueId: null };
  if (user.venueId !== null && canManageCommercial(user, user.venueId)) {
    return { ok: true, venueId: user.venueId };
  }
  return { ok: false };
}

/** A deal closes as won or lost only with the reason it did: the pipeline's
 *  history is what a team learns from (roadmap X1). */
const CLOSING_STAGES: ReadonlySet<OpportunityStage> = new Set<OpportunityStage>(["won", "lost"]);

/** Refused because the deal's stage moved on after the request read it. */
const STAGE_CHANGED = {
  error: "The deal changed after this screen read it, so nothing was done. Reload it to see where it stands.",
  code: "OPPORTUNITY_STAGE_CHANGED",
} as const;

/** Refused because someone else changed a field this change changes after
 *  the person's screen read it: the Diary's words, for a deal. */
const CHANGED_SINCE_SEEN_WORDS = "This deal was changed elsewhere after it was opened here, so nothing was saved.";

/** A deal's fields as the API answers them, to judge what a person saw. */
function seenFormOf(row: typeof opportunities.$inferSelect): Record<OpportunitySeenField, OpportunitySeenValue> {
  return {
    title: row.title,
    clientAccountId: row.clientAccountId,
    primaryContactId: row.primaryContactId,
    sourceEnquiryId: row.sourceEnquiryId,
    eventType: row.eventType,
    preferredDate: row.preferredDate,
    guestCount: row.guestCount,
    estimatedValueMinor: row.estimatedValueMinor,
    currency: row.currency,
    nextAction: row.nextAction,
    nextActionDueAt: row.nextActionDueAt === null ? null : row.nextActionDueAt.toISOString(),
  };
}

/** What a change sets, of the fields a person can say they saw. */
function settingOf(patch: UpdateOpportunity): Partial<Record<OpportunitySeenField, OpportunitySeenValue>> {
  return Object.fromEntries(OPPORTUNITY_SEEN_FIELDS.map((field) => [field, patch[field]]));
}

/**
 * Whether the deal's newest line of history is this very closing: this
 * person's move to this stage, for this reason and with this winner. Their
 * first press then landed and only its answer was lost. Space around the
 * reason aside, any other word, person, venue or figure is another closing.
 */
async function isClosingOnRecord(tx: PeopleTx, opportunityId: string, closing: {
  readonly stage: OpportunityStage;
  readonly actorId: string;
  readonly note: string | null | undefined;
  readonly lostTo: OpportunityLostTo | undefined;
}): Promise<boolean> {
  const [last] = await tx.select({
    toStage: opportunityStatusHistory.toStage,
    changedBy: opportunityStatusHistory.changedBy,
    note: opportunityStatusHistory.note,
    competitorId: competitorLosses.competitorId,
    otherName: competitorLosses.otherName,
    clientFigureMinor: competitorLosses.clientFigureMinor,
    clientFigureBasis: competitorLosses.clientFigureBasis,
  })
    .from(opportunityStatusHistory)
    .leftJoin(competitorLosses, eq(competitorLosses.statusHistoryId, opportunityStatusHistory.id))
    .where(eq(opportunityStatusHistory.opportunityId, opportunityId))
    .orderBy(desc(opportunityStatusHistory.createdAt), desc(opportunityStatusHistory.id))
    .limit(1);
  return last !== undefined
    && last.toStage === closing.stage
    && last.changedBy === closing.actorId
    && (last.note ?? "").trim() === (closing.note ?? "").trim()
    && last.competitorId === (closing.lostTo?.competitorId ?? null)
    && last.otherName === (closing.lostTo?.otherName ?? null)
    && last.clientFigureMinor === (closing.lostTo?.clientFigureMinor ?? null)
    && last.clientFigureBasis === (closing.lostTo?.clientFigureBasis ?? null);
}

function isoToDate(value: string | null | undefined): Date | null {
  if (value === undefined || value === null) return null;
  return new Date(value);
}

async function linkedRecordVenue(
  db: PeopleConn,
  kind: "clientAccount" | "contact" | "enquiry",
  id: string,
): Promise<string | null> {
  if (kind === "clientAccount") {
    const [row] = await db.select({ venueId: clientAccounts.venueId })
      .from(clientAccounts)
      .where(and(eq(clientAccounts.id, id), isNull(clientAccounts.deletedAt)))
      .limit(1);
    return row?.venueId ?? null;
  }
  if (kind === "contact") {
    const [row] = await db.select({ venueId: contacts.venueId })
      .from(contacts)
      .where(and(eq(contacts.id, id), isNull(contacts.deletedAt)))
      .limit(1);
    return row?.venueId ?? null;
  }
  const [row] = await db.select({ venueId: enquiries.venueId })
    .from(enquiries)
    .where(eq(enquiries.id, id))
    .limit(1);
  return row?.venueId ?? null;
}

async function validateOptionalLink(
  db: PeopleConn,
  value: string | null | undefined,
  venueId: string,
  kind: "clientAccount" | "contact" | "enquiry",
): Promise<"ok" | "not_found" | "venue_mismatch"> {
  if (value === undefined || value === null) return "ok";
  const linkedVenue = await linkedRecordVenue(db, kind, value);
  if (linkedVenue === null) return "not_found";
  return linkedVenue === venueId ? "ok" : "venue_mismatch";
}

type ContactHold = "ok" | "not_found" | "venue_mismatch" | { mergedIntoId: string };

/**
 * The person a deal is about to name, taken FOR KEY SHARE at the deal's venue
 * and then looked at again: live (deleted_at, merged_into_id and erased_at
 * all null), a tombstone answering where they went, or not found.
 *
 * The global lock order is advisory locks, then people, then the rows that
 * point at them. A merge or undo holds `people-merge:<venue>`, then both
 * people FOR UPDATE (lower id first), then moves the deals that name them.
 * A deal write takes its person here, before it writes or locks any deal
 * row, so it never holds a deal while it waits for a person: it waits for a
 * merge already holding the person, and once that merge commits this read
 * sees the tombstone; a merge that comes after waits until the deal is
 * written. KEY SHARE (what the deal's foreign key takes anyway) does not
 * block another deal naming the same person.
 */
async function holdContact(tx: PeopleTx, contactId: string, venueId: string): Promise<ContactHold> {
  const [held] = await tx.select({ deletedAt: contacts.deletedAt, mergedIntoId: contacts.mergedIntoId, erasedAt: contacts.erasedAt })
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.venueId, venueId)))
    .limit(1)
    .for("key share");
  // Not at this venue: another venue's live person is a mismatch, anyone else
  // not found, as before.
  if (held === undefined) return validateOptionalLink(tx, contactId, venueId, "contact");
  if (held.erasedAt !== null) return "not_found";
  // A tombstone is deleted too, so it is asked about before deleted.
  if (held.mergedIntoId !== null) return { mergedIntoId: held.mergedIntoId };
  if (held.deletedAt !== null) return "not_found";
  return "ok";
}

/** Why a deal's links refuse a write, as the answer says it. */
type LinkRefusal =
  | { status: 404; body: { error: string; code: "NOT_FOUND" } }
  | { status: 422; body: { error: string; code: "VENUE_MISMATCH" } }
  | { status: 409; body: ReturnType<typeof mergedPerson> };

/**
 * The links a deal write names, checked in their order (organisation,
 * person, enquiry) inside the write's own transaction, the person held as
 * holdContact says. The first refusal, or null when every link may be made.
 */
async function refuseLinks(
  tx: PeopleTx,
  venueId: string,
  links: { clientAccountId?: string | null; primaryContactId?: string | null; sourceEnquiryId?: string | null },
): Promise<LinkRefusal | null> {
  for (const [kind, value] of [
    ["clientAccount", links.clientAccountId],
    ["contact", links.primaryContactId],
    ["enquiry", links.sourceEnquiryId],
  ] as const) {
    if (value === undefined || value === null) continue;
    const link = kind === "contact" ? await holdContact(tx, value, venueId) : await validateOptionalLink(tx, value, venueId, kind);
    if (link === "ok") continue;
    if (link === "not_found") return { status: 404, body: { error: `${kind} not found`, code: "NOT_FOUND" } };
    if (link === "venue_mismatch") return { status: 422, body: { error: `${kind} belongs to a different venue`, code: "VENUE_MISMATCH" } };
    return { status: 409, body: mergedPerson(link.mergedIntoId) };
  }
  return null;
}

type NewDealAnswer = {
  opportunity: typeof opportunities.$inferSelect;
  task: typeof followUpTasks.$inferSelect | null;
  /** Made by an earlier press of the same form: this one made nothing. */
  alreadyOpened: boolean;
};

/**
 * What a new deal's id answers when a deal already has it: that deal as it
 * stands, with the follow-up it was given first, or "taken" when it is
 * another venue's or has been removed. Undefined when no deal has the id.
 */
async function openedBefore(db: Database, id: string, venueId: string): Promise<NewDealAnswer | "taken" | undefined> {
  const [opportunity] = await db.select().from(opportunities).where(eq(opportunities.id, id)).limit(1);
  if (opportunity === undefined) return undefined;
  if (opportunity.venueId !== venueId || opportunity.deletedAt !== null) return "taken";
  const [task] = await db.select().from(followUpTasks)
    .where(eq(followUpTasks.opportunityId, id))
    .orderBy(asc(followUpTasks.createdAt), asc(followUpTasks.id))
    .limit(1);
  return { opportunity, task: task ?? null, alreadyOpened: true };
}

const ID_TAKEN_ANSWER = {
  error: "A deal already has this id, and it is not one of this venue's open here. Nothing was made.",
  code: OPPORTUNITY_ID_TAKEN,
} as const;

export async function opportunityRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  server.get("/", { preHandler: [authenticate] }, async (request, reply) => {
    const scope = commercialScope(request.user);
    if (!scope.ok) {
      return reply.status(403).send({ error: "Only the venue commercial team can view opportunities", code: "FORBIDDEN" });
    }
    const parsed = ListQuery.safeParse(request.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const conditions = [isNull(opportunities.deletedAt)];
    conditions.push(scope.venueId === null ? outsideTestVenues(opportunities.venueId) : eq(opportunities.venueId, scope.venueId));
    if (parsed.data.stage !== undefined) conditions.push(eq(opportunities.stage, parsed.data.stage));
    const where = and(...conditions);

    const [countRow] = await db.select({ count: sql<number>`count(*)::int` }).from(opportunities).where(where);
    // Newest first with a total order (see enquiries.ts): `createdAt` ties are
    // broken by id so limit/offset paging cannot repeat or drop a row.
    const rows = await db.select()
      .from(opportunities)
      .where(where)
      .limit(parsed.data.limit)
      .offset(parsed.data.offset)
      .orderBy(desc(opportunities.createdAt), desc(opportunities.id));

    return paginate(rows, countRow?.count ?? 0, { limit: parsed.data.limit, offset: parsed.data.offset });
  });

  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = CreateOpportunitySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }
    if (!canManageCommercial(request.user, parsed.data.venueId)) {
      return reply.status(403).send({ error: "Only the venue commercial team can create opportunities for this venue", code: "FORBIDDEN" });
    }
    if (!(await venueStands(db, request.user, parsed.data.venueId))) return reply.status(404).send(VENUE_NOT_FOUND);

    // The same form pressed again: its deal, and no second one.
    const chosenId = parsed.data.id;
    const answerEarlier = async (): Promise<boolean> => {
      if (chosenId === undefined) return false;
      const earlier = await openedBefore(db, chosenId, parsed.data.venueId);
      if (earlier === undefined) return false;
      await (earlier === "taken" ? reply.status(409).send(ID_TAKEN_ANSWER) : reply.status(200).send({ data: earlier }));
      return true;
    };
    if (await answerEarlier()) return reply;

    type Created =
      | { kind: "refused"; refusal: LinkRefusal }
      | { kind: "created"; opportunity: typeof opportunities.$inferSelect; task: typeof followUpTasks.$inferSelect | null };
    // The event the deal was to join, for naming an open deal the
    // one-open-deal index met after the transaction has rolled back.
    const joining: { eventId: string | null } = { eventId: null };
    const write = async (tx: PeopleTx): Promise<Created> => {
      // The person first (refuseLinks → holdContact), then the enquiry
      // (eventForNewDeal), then the deal: see holdContact for the lock order.
      const refusal = await refuseLinks(tx, parsed.data.venueId, parsed.data);
      if (refusal !== null) return { kind: "refused", refusal };
      // Its event, in this transaction (services/event-links.ts); a refusal
      // rolls the whole write back. The deal's id is chosen first: an event
      // made for the deal records it.
      const dealId = chosenId ?? randomUUID();
      const linked = await eventForNewDeal(tx, {
        id: dealId,
        venueId: parsed.data.venueId,
        sourceEnquiryId: parsed.data.sourceEnquiryId ?? null,
        title: parsed.data.title,
        eventType: parsed.data.eventType ?? null,
        createdBy: request.user.id,
      });
      if (!linked.ok) throw new EventHasOpenDeal(linked.dealId);
      joining.eventId = linked.eventId;
      // Nothing given, or only spaces: what is owed on a new deal.
      const given = parsed.data.nextAction ?? "";
      const nextAction = given === "" ? nextActionForStage("new") : given;
      const [opportunity] = await tx.insert(opportunities).values({
        id: dealId,
        venueId: parsed.data.venueId,
        clientAccountId: parsed.data.clientAccountId ?? null,
        primaryContactId: parsed.data.primaryContactId ?? null,
        sourceEnquiryId: parsed.data.sourceEnquiryId ?? null,
        ownerUserId: request.user.id,
        title: parsed.data.title,
        stage: "new",
        eventId: linked.eventId,
        eventType: parsed.data.eventType ?? null,
        preferredDate: parsed.data.preferredDate ?? null,
        guestCount: parsed.data.guestCount ?? null,
        estimatedValueMinor: parsed.data.estimatedValueMinor ?? 0,
        currency: parsed.data.currency,
        nextAction,
        nextActionDueAt: isoToDate(parsed.data.nextActionDueAt),
      }).returning();
      if (opportunity === undefined) throw new Error("opportunity insert returned no row");

      await tx.insert(opportunityStatusHistory).values({
        opportunityId: opportunity.id,
        fromStage: "new",
        toStage: "new",
        changedBy: request.user.id,
        note: "Created manually",
      });

      const [task] = await tx.insert(followUpTasks).values({
        opportunityId: opportunity.id,
        assignedTo: request.user.id,
        title: followUpTitle(nextAction),
        dueAt: isoToDate(parsed.data.nextActionDueAt),
        status: "open",
      }).returning();

      return { kind: "created", opportunity, task: task ?? null };
    };

    let created: Created;
    try {
      created = await db.transaction(write);
    } catch (error) {
      // Two presses of one form at the same moment: the second met the first's
      // deal, by its id or as its enquiry's open deal, once that was written.
      if ((sqlStateOf(error) === "23505" || error instanceof EventHasOpenDeal) && await answerEarlier()) return reply;
      // The deal's event already has an open deal: refused by the check, or,
      // when another writer put one there at the same moment, by the index.
      const openDeal = await openDealRefusedFor(db, error, joining.eventId);
      if (openDeal !== undefined) {
        return reply.status(409).send(openDeal === null ? RETRY_ANSWER : openDealAnswer(EVENT_HAS_OPEN_DEAL, openDeal));
      }
      // A deadlock or serialisation failure rolled the whole write back.
      const pgCode = lockConflictOf(error);
      if (pgCode === null) throw error;
      request.log.warn(
        { event: "opportunities.create.retry", venueId: parsed.data.venueId, primaryContactId: parsed.data.primaryContactId ?? null, pgCode },
        "deal write met a lock conflict",
      );
      return reply.status(409).send(RETRY_ANSWER);
    }

    if (created.kind === "refused") return reply.status(created.refusal.status).send(created.refusal.body);
    const answer: NewDealAnswer = { opportunity: created.opportunity, task: created.task, alreadyOpened: false };
    return reply.status(201).send({ data: answer });
  });

  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });

    const [opportunity] = await db.select().from(opportunities)
      .where(and(eq(opportunities.id, params.data.id), isNull(opportunities.deletedAt)))
      .limit(1);
    if (opportunity === undefined) return reply.status(404).send({ error: "Opportunity not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, opportunity.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // The deal's venue is checked above, before anything of it is read. What
    // follows are its parts, none needing another, so they are read at once
    // rather than one round trip after another.
    const [opportunityActivities, tasks, linkedProposals, history, [contact], [source], [latestQuote]] = await Promise.all([
      // The newest hundred, answered oldest first: a long-running deal's
      // latest notes are the ones its timeline must never drop.
      db.select(DEAL_TIMELINE_NOTE)
        .from(activities)
        .leftJoin(users, eq(users.id, activities.createdBy))
        .where(eq(activities.opportunityId, opportunity.id))
        .orderBy(desc(activities.createdAt), desc(activities.id))
        .limit(100),
      // Follow-ups and linked proposals are newest-first under a total order,
      // matching the list endpoints so a staff member never sees one surface
      // ordered oldest-first and another newest-first for the same records.
      // Every follow-up still open is among them, however old: only those that
      // are done or cancelled stop at the newest hundred.
      db.select()
        .from(followUpTasks)
        .where(and(
          eq(followUpTasks.opportunityId, opportunity.id),
          or(
            eq(followUpTasks.status, "open"),
            inArray(followUpTasks.id, db.select({ id: followUpTasks.id })
              .from(followUpTasks)
              .where(and(eq(followUpTasks.opportunityId, opportunity.id), ne(followUpTasks.status, "open")))
              .orderBy(desc(followUpTasks.createdAt), desc(followUpTasks.id))
              .limit(100)),
          ),
        ))
        .orderBy(desc(followUpTasks.createdAt), desc(followUpTasks.id)),
      db.select()
        .from(proposals)
        .where(and(eq(proposals.opportunityId, opportunity.id), isNull(proposals.deletedAt)))
        .orderBy(desc(proposals.createdAt), desc(proposals.id))
        .limit(50),
      // Every move between stages, newest first, with who made it and why.
      // A move to lost carries who won, when it was said (the competitor
      // watch): a venue in the set, or another by name, with any figure the
      // client volunteered, which the timeline labels as theirs, unverified.
      db.select({
        id: opportunityStatusHistory.id,
        fromStage: opportunityStatusHistory.fromStage,
        toStage: opportunityStatusHistory.toStage,
        note: opportunityStatusHistory.note,
        changedByName: sql<string | null>`COALESCE(${users.displayName}, ${users.name})`,
        createdAt: opportunityStatusHistory.createdAt,
        lostToName: sql<string | null>`COALESCE(${competitorVenues.name}, ${competitorLosses.otherName})`,
        lostToCompetitorId: competitorLosses.competitorId,
        clientFigureMinor: competitorLosses.clientFigureMinor,
        clientFigureBasis: competitorLosses.clientFigureBasis,
        lossCurrency: competitorLosses.currency,
      })
        .from(opportunityStatusHistory)
        .leftJoin(users, eq(users.id, opportunityStatusHistory.changedBy))
        .leftJoin(competitorLosses, and(
          eq(competitorLosses.statusHistoryId, opportunityStatusHistory.id),
          eq(competitorLosses.venueId, opportunity.venueId),
        ))
        .leftJoin(competitorVenues, and(
          eq(competitorVenues.id, competitorLosses.competitorId),
          eq(competitorVenues.venueId, competitorLosses.venueId),
        ))
        .where(eq(opportunityStatusHistory.opportunityId, opportunity.id))
        .orderBy(desc(opportunityStatusHistory.createdAt), desc(opportunityStatusHistory.id))
        .limit(100)
        .then((rows) => rows.map(({ lostToName, lostToCompetitorId, clientFigureMinor, clientFigureBasis, lossCurrency, ...move }) => ({
          ...move,
          lostTo: lostToName === null ? null : {
            name: lostToName,
            competitorId: lostToCompetitorId,
            clientFigureMinor,
            clientFigureBasis,
            currency: lossCurrency ?? "GBP",
          },
        }))),
      // Who the deal is with, at this venue.
      opportunity.primaryContactId === null ? [] : db.select({
        id: contacts.id,
        name: contacts.name,
        email: contacts.email,
        phone: contacts.phone,
        accountName: clientAccounts.name,
      })
        .from(contacts)
        .leftJoin(clientAccounts, and(eq(clientAccounts.id, contacts.clientAccountId), isNull(clientAccounts.deletedAt)))
        .where(and(eq(contacts.id, opportunity.primaryContactId), eq(contacts.venueId, opportunity.venueId), isNull(contacts.deletedAt)))
        .limit(1),
      // The room the guest asked for; none where they named none (roomChosen
      // false files an enquiry under the venue's first room).
      opportunity.sourceEnquiryId === null ? [] : db.select({
        roomName: spaces.name,
        roomChosen: enquiries.roomChosen,
      })
        .from(enquiries)
        .leftJoin(spaces, eq(spaces.id, enquiries.spaceId))
        .where(and(eq(enquiries.id, opportunity.sourceEnquiryId), eq(enquiries.venueId, opportunity.venueId)))
        .limit(1),
      // The deal's newest live quote, made for the deal itself or for one of
      // its proposals: what its value can be filled from.
      db.select({
        id: quotes.id,
        name: quotes.name,
        status: quotes.status,
        currency: quotes.currency,
        totalMinor: quotes.totalMinor,
        createdAt: quotes.createdAt,
        // What of it is VAT, and whether it says nothing of VAT although the
        // venue is registered: also one from while it was not.
        vatBasis: quotes.vatBasis,
        vatMinor: quotes.vatMinor,
        vatUnstated: sql<boolean>`COALESCE(${outerColumn(quotes.vatBasis)}, 'not_registered') = 'not_registered' AND EXISTS (SELECT 1 FROM ${venueBillingDetails}
          WHERE ${outerColumn(venueBillingDetails.venueId)} = ${outerColumn(quotes.venueId)} AND ${outerColumn(venueBillingDetails.vatBasis)} IN ('included', 'added'))`,
      })
        .from(quotes)
        .where(and(
          eq(quotes.venueId, opportunity.venueId),
          isNull(quotes.deletedAt),
          inArray(quotes.status, [...LIVE_QUOTE_STATUSES]),
          // A proposal's draft quote is written just before the version that
          // carries it. One no version carries is a save that did not finish.
          or(
            ne(quotes.status, "draft"),
            isNull(quotes.proposalId),
            exists(db.select({ id: proposalVersions.id }).from(proposalVersions).where(and(
              eq(proposalVersions.proposalId, quotes.proposalId),
              sql`${proposalVersions.payload} #>> '{quote,quoteId}' = ${quotes.id}::text`,
            ))),
          ),
          or(
            eq(quotes.opportunityId, opportunity.id),
            inArray(quotes.proposalId, db.select({ id: proposals.id }).from(proposals)
              .where(and(eq(proposals.opportunityId, opportunity.id), isNull(proposals.deletedAt)))),
          ),
        ))
        .orderBy(desc(quotes.createdAt), desc(quotes.id))
        .limit(1),
    ]);

    return {
      data: {
        opportunity,
        activities: [...opportunityActivities].reverse(),
        tasks,
        proposals: linkedProposals,
        history,
        contact: contact ?? null,
        room: source === undefined || !source.roomChosen ? null : source.roomName,
        latestQuote: latestQuote ?? null,
      },
    };
  });

  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const parsed = UpdateOpportunitySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [opportunity] = await db.select().from(opportunities)
      .where(and(eq(opportunities.id, params.data.id), isNull(opportunities.deletedAt)))
      .limit(1);
    if (opportunity === undefined) return reply.status(404).send({ error: "Opportunity not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, opportunity.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Checked here, before the transaction, and answered after the links, as
    // before: a bad link is said first, then a bad stage move, then who won.
    // The write below holds the stage to this one, so what is checked here is
    // the move that is written, or nothing is.
    const fromStage = opportunity.stage as OpportunityStage;
    const toStage = parsed.data.stage;
    const lostTo = parsed.data.lostTo;
    type StageRefusal = {
      error: string;
      code: "INVALID_TRANSITION" | "REASON_REQUIRED" | "LOST_TO_WITHOUT_LOSS" | "COMPETITOR_NOT_IN_SET";
    };
    const refuseStage = async (): Promise<StageRefusal | null> => {
      if (toStage !== undefined && toStage !== fromStage && !isPlatformAdmin(request.user) && !isValidOpportunityStageTransition(fromStage, toStage)) {
        return { error: `Cannot transition opportunity from ${fromStage} to ${toStage}`, code: "INVALID_TRANSITION" };
      }
      if (toStage !== undefined && toStage !== fromStage && CLOSING_STAGES.has(toStage) && (parsed.data.note ?? "").trim() === "") {
        return { error: "Say why the deal was won or lost.", code: "REASON_REQUIRED" };
      }
      // Who won is said with the reason, on the move to lost and no other.
      if (lostTo !== undefined) {
        if (toStage !== "lost" || fromStage === "lost") {
          return { error: "Who won is recorded only as the deal is marked lost.", code: "LOST_TO_WITHOUT_LOSS" };
        }
        const refused = await lostToRefusal(db, opportunity.venueId, lostTo);
        if (refused !== null) return { error: refused, code: "COMPETITOR_NOT_IN_SET" };
      }
      return null;
    };
    const stageRefusal = await refuseStage();

    const updateData: Partial<typeof opportunities.$inferInsert> = { updatedAt: new Date() };
    if (parsed.data.title !== undefined) updateData.title = parsed.data.title;
    if (parsed.data.clientAccountId !== undefined) updateData.clientAccountId = parsed.data.clientAccountId;
    if (parsed.data.primaryContactId !== undefined) updateData.primaryContactId = parsed.data.primaryContactId;
    if (parsed.data.sourceEnquiryId !== undefined) updateData.sourceEnquiryId = parsed.data.sourceEnquiryId;
    if (parsed.data.eventType !== undefined) updateData.eventType = parsed.data.eventType;
    if (parsed.data.preferredDate !== undefined) updateData.preferredDate = parsed.data.preferredDate;
    if (parsed.data.guestCount !== undefined) updateData.guestCount = parsed.data.guestCount;
    if (parsed.data.estimatedValueMinor !== undefined) updateData.estimatedValueMinor = parsed.data.estimatedValueMinor;
    if (parsed.data.currency !== undefined) updateData.currency = parsed.data.currency;
    if (parsed.data.nextAction !== undefined) updateData.nextAction = parsed.data.nextAction;
    if (parsed.data.nextActionDueAt !== undefined) updateData.nextActionDueAt = isoToDate(parsed.data.nextActionDueAt);
    if (toStage !== undefined) updateData.stage = toStage;
    // What this change sets of the fields a person can say they saw.
    const setting = settingOf(parsed.data);
    // What a stage brings is written only on a real move: a save naming the
    // stage the deal already has keeps its step, its date and its closing date.
    if (toStage !== undefined && toStage !== fromStage) {
      if (toStage === "won" || toStage === "lost") updateData.closedAt = new Date();
      // The stage's own step replaces the old one, and the old step's date
      // goes with it unless the move names one: a deal only waiting on the
      // client is not overdue.
      if (parsed.data.nextAction === undefined) {
        updateData.nextAction = nextActionForStage(toStage);
        if (parsed.data.nextActionDueAt === undefined) updateData.nextActionDueAt = null;
      }
      // So a move sets the step and the date it writes, the stage's own and
      // none included: a colleague who left them as the move leaves them has
      // lost nothing to it, and one who set others has.
      setting.nextAction = updateData.nextAction;
      setting.nextActionDueAt = updateData.nextActionDueAt instanceof Date ? updateData.nextActionDueAt.toISOString() : updateData.nextActionDueAt;
    }

    type Updated =
      | { kind: "refused"; refusal: LinkRefusal }
      | { kind: "stage_refused"; refusal: StageRefusal }
      | { kind: "stage_changed"; opportunity?: typeof opportunities.$inferSelect }
      | { kind: "changed_since_seen"; fields: OpportunitySeenField[]; opportunity: typeof opportunities.$inferSelect }
      | { kind: "not_found" }
      | { kind: "retry" }
      | { kind: "updated"; opportunity: typeof opportunities.$inferSelect };
    // The deal, its stage move and who won are written together, or not at
    // all: a loss is never recorded without the reason it hangs on.
    const write = async (tx: PeopleTx): Promise<Updated> => {
      // The person a move names first (refuseLinks → holdContact), and only
      // then the deal row, by this UPDATE: never the deal before the person,
      // the reverse of a merge's order (see holdContact).
      const refusal = await refuseLinks(tx, opportunity.venueId, parsed.data);
      if (refusal !== null) return { kind: "refused", refusal };
      // An enquiry the edit names next, and the one it takes the deal from,
      // FOR NO KEY UPDATE, before the deal's row (the person, the enquiry, the
      // deal), so before either reading below that locks the deal: the named
      // one may take the deal's event, and the other's name leaves it. The
      // deal is then held, so its enquiry is the one just locked; when another
      // edit changed it in between, this one is to be tried again.
      const enquiryId = parsed.data.sourceEnquiryId;
      let namedEnquiry: DealEnquiry | undefined;
      let leftEnquiry: DealEnquiry | undefined;
      if (enquiryId !== undefined) {
        const enquiryOf = () => tx.select({ id: opportunities.sourceEnquiryId }).from(opportunities).where(eq(opportunities.id, opportunity.id)).limit(1);
        const [before] = await enquiryOf();
        if (before === undefined) return { kind: "not_found" };
        const held = await lockEnquiriesOfEdit(tx, [before.id, enquiryId], opportunity.venueId);
        const [now] = await enquiryOf().for("no key update");
        if (now === undefined) return { kind: "not_found" };
        if (now.id !== before.id) return { kind: "retry" };
        namedEnquiry = enquiryId === null ? undefined : held.get(enquiryId);
        leftEnquiry = now.id === null || now.id === enquiryId ? undefined : held.get(now.id);
      }
      // A deal closed already, being closed again with a reason or a winner:
      // saved when it is the very closing on record, and otherwise refused
      // with the deal as it stands, so nobody's reason is called saved and
      // thrown away. Before the stage's refusal, which would tell a person
      // whose first press landed that a winner cannot be named. A page from
      // before this says nothing of what it saw, and is answered as before.
      const seen = parsed.data.seen;
      if (seen !== undefined && toStage !== undefined && CLOSING_STAGES.has(toStage)
        && ((parsed.data.note ?? "").trim() !== "" || lostTo !== undefined)) {
        const [locked] = await tx.select().from(opportunities)
          .where(eq(opportunities.id, opportunity.id))
          .limit(1)
          .for("no key update");
        if (locked === undefined) return { kind: "not_found" };
        if (locked.stage === toStage) {
          const onRecord = await isClosingOnRecord(tx, locked.id, { stage: toStage, actorId: request.user.id, note: parsed.data.note, lostTo });
          if (!onRecord) return { kind: "stage_changed", opportunity: locked };
          // Anything else the change sets is still to be judged and written.
          if (Object.values(settingOf(parsed.data)).every((value) => value === undefined)) return { kind: "updated", opportunity: locked };
        }
      }
      if (stageRefusal !== null) return { kind: "stage_refused", refusal: stageRefusal };
      // What the person saw of the fields this changes, judged under the
      // deal's row lock: the lock the UPDATE below takes (FOR NO KEY UPDATE),
      // taken a few statements early at the same point, so the person is
      // still held before the deal. It waits for any other change to the deal
      // and makes every other change wait for it, but not a new follow-up,
      // note, move or quote that only names the deal. A field stored as neither
      // what they saw nor what they set was changed by someone else since:
      // nothing is written, and the deal is answered as it stands. A change
      // that says nothing of what it saw (a page from before this) is judged
      // as before. Only what the change writes is judged: a press on the stage
      // the deal already has writes neither step nor date, and so judges
      // neither, though it says what it saw of them.
      if (seen !== undefined) {
        const [locked] = await tx.select().from(opportunities)
          .where(eq(opportunities.id, opportunity.id))
          .limit(1)
          .for("no key update");
        if (locked === undefined) return { kind: "not_found" };
        // A move is judged against the stage it was judged from before its
        // step is: a deal that has left it is the stage's refusal, not a
        // colleague's step (the move that landed first replaced the step).
        if (toStage !== undefined && locked.stage !== fromStage) return { kind: "stage_changed" };
        const fields = opportunityFieldsChangedSinceSeen(seenFormOf(locked), seen, setting)
          .filter((field) => setting[field] !== undefined);
        if (fields.length > 0) return { kind: "changed_since_seen", fields, opportunity: locked };
      }
      // Whose the deal is as this change finds it, read under the same lock.
      const [whose] = enquiryId === undefined && parsed.data.primaryContactId === undefined ? [] : await tx
        .select({ enquiryId: opportunities.sourceEnquiryId, contactId: opportunities.primaryContactId }).from(opportunities)
        .where(eq(opportunities.id, opportunity.id)).limit(1).for("no key update");
      // A stage is written only over the stage it was judged from: a move
      // that landed since (a colleague's, or the client's acceptance) stands,
      // and this one writes nothing, neither its history nor who won.
      const [updated] = await tx.update(opportunities)
        .set(updateData)
        .where(and(
          eq(opportunities.id, opportunity.id),
          toStage === undefined ? undefined : eq(opportunities.stage, fromStage),
        ))
        .returning();
      if (updated === undefined) {
        if (toStage === undefined) return { kind: "not_found" };
        const [still] = await tx.select({ id: opportunities.id }).from(opportunities)
          .where(eq(opportunities.id, opportunity.id))
          .limit(1);
        return still === undefined ? { kind: "not_found" } : { kind: "stage_changed" };
      }
      // The deal's event stays where it is; an enquiry it now names with no
      // event takes it, as the join would (services/event-links.ts).
      if (namedEnquiry !== undefined) await enquiryFollowsDeal(tx, namedEnquiry, updated.eventId);
      // The client name on an event made for the deal follows the deal's enquiry.
      if (leftEnquiry !== undefined) {
        await followRecordsEnquiry(tx, {
          venueId: opportunity.venueId,
          record: { kind: "opportunity", id: updated.id, eventId: updated.eventId },
          from: leftEnquiry,
          to: namedEnquiry ?? null,
        });
      }
      // Given to another client, the deal keeps its title and its story: whose it was is kept beside it.
      if (whose !== undefined) {
        await keepWhoseItWas(tx, {
          venueId: opportunity.venueId, kind: "opportunity", id: updated.id, actorUserId: request.user.id,
          from: {
            enquiryId: whose.enquiryId === updated.sourceEnquiryId ? null : whose.enquiryId,
            contactId: whose.contactId === updated.primaryContactId ? null : whose.contactId,
          },
        });
      }

      if (toStage !== undefined && toStage !== fromStage) {
        const [move] = await tx.insert(opportunityStatusHistory).values({
          opportunityId: opportunity.id,
          fromStage,
          toStage,
          changedBy: request.user.id,
          note: parsed.data.note ?? null,
        }).returning({ id: opportunityStatusHistory.id });
        if (lostTo !== undefined && move !== undefined) {
          await recordLoss(tx, {
            venueId: opportunity.venueId,
            opportunityId: opportunity.id,
            statusHistoryId: move.id,
            lostTo,
            actorId: request.user.id,
          });
        }
      }
      return { kind: "updated", opportunity: updated };
    };

    let outcome: Updated;
    try {
      outcome = await db.transaction(write);
    } catch (error) {
      // A deal reopened beside another open deal on its event (a platform
      // admin may move a deal to any stage): the one-open-deal index refused
      // it, and the open deal is read afresh to name it.
      if (isOpenDealConflict(error)) {
        const openDeal = await openDealBeside(db, opportunity.id);
        return reply.status(409).send(openDeal === null ? RETRY_ANSWER : openDealAnswer(REOPENED_BESIDE_OPEN_DEAL, openDeal));
      }
      // A deadlock or serialisation failure rolled the whole write back.
      const pgCode = lockConflictOf(error);
      if (pgCode === null) throw error;
      request.log.warn({ event: "opportunities.update.retry", opportunityId: opportunity.id, pgCode }, "deal write met a lock conflict");
      return reply.status(409).send(RETRY_ANSWER);
    }

    switch (outcome.kind) {
      case "refused": return reply.status(outcome.refusal.status).send(outcome.refusal.body);
      case "stage_refused": return reply.status(422).send(outcome.refusal);
      case "stage_changed": return reply.status(409).send(outcome.opportunity === undefined ? STAGE_CHANGED
        : { ...STAGE_CHANGED, details: { opportunity: outcome.opportunity } });
      case "changed_since_seen": return reply.status(409).send({
        error: CHANGED_SINCE_SEEN_WORDS,
        code: OPPORTUNITY_CHANGED_SINCE_SEEN,
        details: { fields: outcome.fields, opportunity: outcome.opportunity },
      });
      case "not_found": return reply.status(404).send({ error: "Opportunity not found", code: "NOT_FOUND" });
      case "retry": return reply.status(409).send(RETRY_ANSWER);
      case "updated": return { data: outcome.opportunity };
    }
  });

  server.post("/:id/activities", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const parsed = CreateActivitySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [opportunity] = await db.select({ venueId: opportunities.venueId }).from(opportunities)
      .where(and(eq(opportunities.id, params.data.id), isNull(opportunities.deletedAt)))
      .limit(1);
    if (opportunity === undefined) return reply.status(404).send({ error: "Opportunity not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, opportunity.venueId)) return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });

    try {
      const kept = await keepNote(db, request.user, opportunity.venueId, {
        kind: parsed.data.type, direction: null, words: parsed.data.body, links: { deal: params.data.id },
      });
      // Deleted between the look and the write: as if it had never been found.
      if (isNoteRefusal(kept)) return await reply.status(404).send({ error: "Opportunity not found", code: "NOT_FOUND" });
      return await reply.status(201).send({ data: dealNoteOf(kept.row) });
    } catch (error) {
      const pgCode = lockConflictOf(error);
      if (pgCode === null) throw error;
      request.log.warn({ event: "opportunities.note.retry", opportunityId: params.data.id, pgCode }, "deal write met a lock conflict");
      return reply.status(409).send(RETRY_ANSWER);
    }
  });

  server.post("/:id/tasks", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const parsed = CreateFollowUpTaskSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [opportunity] = await db.select({ venueId: opportunities.venueId }).from(opportunities)
      .where(and(eq(opportunities.id, params.data.id), isNull(opportunities.deletedAt)))
      .limit(1);
    if (opportunity === undefined) return reply.status(404).send({ error: "Opportunity not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, opportunity.venueId)) return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });

    const assignedTo = parsed.data.assignedTo ?? request.user.id;
    if (assignedTo !== request.user.id && !(await mayBeGiven(db, assignedTo, { venueId: opportunity.venueId, by: request.user.id }))) {
      return reply.status(400).send(ASSIGNEE_ELSEWHERE);
    }

    const [task] = await db.insert(followUpTasks).values({
      opportunityId: params.data.id,
      assignedTo,
      title: parsed.data.title,
      dueAt: isoToDate(parsed.data.dueAt),
      status: "open",
    }).returning();
    return reply.status(201).send({ data: task });
  });

  server.patch("/:id/tasks/:taskId", { preHandler: [authenticate] }, async (request, reply) => {
    const params = TaskParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const parsed = UpdateFollowUpTaskSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });

    const [opportunity] = await db.select({ venueId: opportunities.venueId }).from(opportunities)
      .where(and(eq(opportunities.id, params.data.id), isNull(opportunities.deletedAt)))
      .limit(1);
    if (opportunity === undefined) return reply.status(404).send({ error: "Opportunity not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, opportunity.venueId)) return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });

    const completedAt = parsed.data.status === "done" ? new Date() : null;
    const [task] = await db.update(followUpTasks)
      .set({ status: parsed.data.status, completedAt, updatedAt: new Date() })
      .where(and(
        eq(followUpTasks.id, params.data.taskId),
        eq(followUpTasks.opportunityId, params.data.id),
        inArray(followUpTasks.status, ["open", "done", "cancelled"]),
      ))
      .returning();
    if (task === undefined) return reply.status(404).send({ error: "Task not found", code: "NOT_FOUND" });
    return { data: task };
  });
}
