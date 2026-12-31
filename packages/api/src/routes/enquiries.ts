import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq, and, desc, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import {
  CLOSED_ENQUIRY_STATES,
  ENQUIRY_FUNNEL_FIELDS,
  ENQUIRY_REPLY_ALARM_DEFAULT_HOURS,
  ENQUIRY_REPLY_ALARM_FROM,
  ENQUIRY_REPLY_ALARM_LIST_LIMIT,
  ENQUIRY_REPLY_AWAITING_STATES,
  FIRST_RESPONSE_BACKDATING_ROLES,
  FIRST_RESPONSE_FUTURE_SKEW_MS,
  FIRST_RESPONSE_REPORT_WINDOW_DAYS,
  GUEST_ENQUIRY_LIMITS,
  NON_BOOKING_ENQUIRY_TYPES,
  RecordFirstResponseSchema,
  isCalendarDate,
  type EnquiryEventResult,
  type RecordFirstResponseResult,
  type ReplyAlarm,
  type ReplyAlarmEnquiry,
} from "@omnitwin/types";
import { enquiries, enquiryStatusHistory, configurations, generalAuditLog, pricingRules, users } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, isPlatformAdmin, type JwtUser } from "../middleware/auth.js";
import { paginate } from "../utils/pagination.js";
import { canAccessResource, canManageCommercial, canManageVenue, isVenueCommercialMember } from "../utils/query.js";
import { canTransition, enquiryKind, ENQUIRY_STATES, isCustomerMove } from "../state-machines/enquiry.js";
import { calculatePrice, type PricingRuleInput } from "../services/price-calculator.js";
import { enquiryAddress } from "../services/enquiry-contact.js";
import { tellDecisionBeside, untoldEnquiries } from "../services/enquiry-decision-email.js";
import { lockFirstResponse, stampFirstResponse } from "../services/enquiry-funnel.js";
import { ensureEnquiryEvent, type EnquiryEventRefusal } from "../services/enquiry-event.js";
import { followEnquiryName } from "../services/people-erasure.js";
import type { PeopleTx } from "../services/people-records.js";
import { outsideTestVenues } from "../services/test-venue.js";
import { outerColumn } from "../utils/outer-column.js";

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });

// The day and the guest count of an enquiry somebody signed in writes are held
// to what the public form takes (GuestEnquirySchema): a day the calendar has,
// and no larger party. A draft may have neither yet, and an edit is judged by
// what it sends, not by what the draft already holds.
const CreateEnquiryBody = z.object({
  configurationId: z.uuid(),
  venueId: z.uuid(),
  spaceId: z.uuid(),
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().check(z.email()).max(255),
  eventType: z.string().trim().max(100).nullable().optional(),
  preferredDate: z.string().refine(isCalendarDate, "Not a calendar date").nullable().optional(),
  estimatedGuests: z.number().int().nonnegative().max(GUEST_ENQUIRY_LIMITS.guestCount).nullable().optional(),
  message: z.string().max(2000).nullable().optional(),
});

const UpdateEnquiryBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().check(z.email()).max(255).optional(),
  eventType: z.string().trim().max(100).nullable().optional(),
  preferredDate: z.string().refine(isCalendarDate, "Not a calendar date").nullable().optional(),
  estimatedGuests: z.number().int().nonnegative().max(GUEST_ENQUIRY_LIMITS.guestCount).nullable().optional(),
  message: z.string().max(2000).nullable().optional(),
});

const TransitionBody = z.object({
  status: z.enum(ENQUIRY_STATES),
  note: z.string().max(1000).nullable().optional(),
  /** The status the person decided from, as their screen showed it. A move
   *  from any other is refused: a screen read before a colleague's decision
   *  never decides the enquiry again. */
  from: z.enum(ENQUIRY_STATES).optional(),
  /** Said where the screen showed no address, so that the note was written
   *  for the team: a refusal that would email it to the client is not made. */
  noteFor: z.literal("team").optional(),
});

/** How long a decision's answer waits to say whether its email went. */
const DECISION_ANSWER_MS = 6_000;

/** Refused because the enquiry moved on after the screen deciding it read it. */
const ENQUIRY_STATUS_CHANGED = {
  error: "The enquiry changed after this screen read it, so nothing was done. Reload it to see where it stands.",
  code: "ENQUIRY_STATUS_CHANGED",
} as const;

// `states` (comma-separated) and `order=created_desc` let one bounded page
// hold exactly the states a caller shows, newest first — the Diary tray.
// The staff dashboard pages the same order with limit/offset. `venueId`
// only narrows the caller's existing scope. Without these parameters the
// list keeps its original contract: every visible state, least recently
// updated first, 20 per page. `meta.order` echoes the order applied; an API
// that predates `order` strips the parameter and omits the echo.
const ENQUIRY_LIST_ORDERS = ["updated_asc", "created_desc"] as const;

const EnquiryStatesParam = z.string()
  .transform((value) => [...new Set(value.split(","))])
  .pipe(z.array(z.enum(ENQUIRY_STATES)).min(1).max(ENQUIRY_STATES.length));

const StatusFilterQuery = z.object({
  status: z.enum(ENQUIRY_STATES).optional(),
  states: EnquiryStatesParam.optional(),
  order: z.enum(ENQUIRY_LIST_ORDERS).default("updated_asc"),
  venueId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
}).refine((query) => query.status === undefined || query.states === undefined, {
  message: "Use either status or states, not both",
  path: ["states"],
});

/**
 * Who may open an enquiry, read its timeline and move it: its
 * owner, or anyone the venue inbox admits for its venue (the floor, and the
 * commercial roles that own the pipeline). Kept equal to the list's scope, so
 * a role that can list an enquiry can open and move it; sales could list the
 * inbox and was then refused each enquiry in it.
 */
function canWorkEnquiry(user: JwtUser, enquiry: { readonly userId: string | null; readonly venueId: string }): boolean {
  return canAccessResource(user, enquiry.userId, enquiry.venueId) || canManageCommercial(user, enquiry.venueId);
}

type EnquiryRow = typeof enquiries.$inferSelect;
/** The venue's own fields: the funnel's measurements (0100), the event it filed the enquiry under (the spine's links migration, `*_event_spine_links`), and which colleague wrote a call down (0120). */
const VENUE_ONLY_FIELDS = [...ENQUIRY_FUNNEL_FIELDS, "eventId", "loggedByUserId"] as const satisfies readonly (keyof EnquiryRow)[];
type TeamEnquiry = Omit<EnquiryRow, "idempotencyKey">;
type CustomerEnquiry = Omit<TeamEnquiry, (typeof VENUE_ONLY_FIELDS)[number]>;

const WITHHELD_FIELDS: ReadonlySet<string> = new Set(VENUE_ONLY_FIELDS);

/** Whether someone reads an enquiry as the venue that answers it (its team,
 *  or a Venviewer admin), rather than as the customer who sent it. */
function readsAsTheVenue(user: JwtUser, venueId: string): boolean {
  return isPlatformAdmin(user) || canManageVenue(user, venueId) || canManageCommercial(user, venueId);
}

/**
 * An enquiry as its reader may see it. When and how the venue first replied,
 * and where the person was found, are the venue's own measurements (migration
 * 0100), and the event it is filed under is the venue's own record (the spine's links migration, `*_event_spine_links`):
 * its team and Venviewer's admins read them, and the enquiry's customer reads
 * it without them. The press that logged a call is nobody's to read.
 */
function asSeenBy(user: JwtUser, row: EnquiryRow): TeamEnquiry | CustomerEnquiry {
  const { idempotencyKey: _press, ...seen } = row;
  if (readsAsTheVenue(user, row.venueId)) return seen;
  return Object.fromEntries(Object.entries(seen).filter(([field]) => !WITHHELD_FIELDS.has(field))) as CustomerEnquiry;
}

/**
 * The enquiries that are a caller's to read, as conditions: the list and the
 * counts ask by the same ones. The venue inbox is read by everyone who works
 * the venue's day (canManageVenue, which keeps the hallkeeper read pinned by
 * enquiry-inbox-authority.test.ts) plus the commercial roles that own the
 * pipeline. Decision 6b takes the hallkeeper's edit on venue, spaces and
 * pricing — not this read. Everyone else sees only their own enquiries. A venue
 * that is asked for is a filter, never a grant: it is ANDed with that scope.
 */
function inboxOf(user: JwtUser, venueId: string | undefined): readonly SQL[] {
  const asked = venueId === undefined ? [] : [eq(enquiries.venueId, venueId)];
  if (isPlatformAdmin(user)) {
    // Every venue's, and a test venue's only when it is the venue asked for.
    return venueId === undefined ? [outsideTestVenues(enquiries.venueId)] : asked;
  }
  if (user.venueId !== null && (canManageVenue(user, user.venueId) || canManageCommercial(user, user.venueId))) {
    return [...asked, eq(enquiries.venueId, user.venueId)];
  }
  return [...asked, eq(enquiries.userId, user.id)];
}

type EnquiryMove = typeof enquiryStatusHistory.$inferSelect;

/**
 * An enquiry's moves as their reader may see them. The desk tells the team
 * that only they see a note, so the enquiry's customer reads every move and
 * none of the team's notes, but for the two they already have: a note on
 * declining it, which was emailed to them, and one they wrote themselves.
 */
function movesAsSeenBy(user: JwtUser, venueId: string, moves: readonly EnquiryMove[]): readonly EnquiryMove[] {
  if (readsAsTheVenue(user, venueId)) return moves;
  return moves.map((move) => move.toStatus === "rejected" || move.changedBy === user.id ? move : { ...move, note: null });
}

/** An edit's columns, as set() writes them. A name among them is text: the
 *  edit's lock and the join's copies key off it (writeEnquiryEdit). */
export type EnquiryEdit = Record<string, unknown> & { name?: string };

/**
 * An edit's writes, in the caller's transaction: only a transaction can be
 * given, so the lock below lasts until the edit commits. When the changes give
 * a name, the enquiry row is locked FOR NO KEY UPDATE first, as the writers
 * take an enquiry before any of its events, and the name it holds is read
 * under that lock; once the row is written, the events named from the old
 * name (by a live writer or by the join of old records) follow the new one
 * while they still hold a copy of the old one (followEnquiryName). The name is read from the changes it writes, so no
 * caller writes a name without the lock and the copies. `onlyWhile` is what must
 * still be true of the enquiry for the edit to be written, and stands in the
 * write itself because the enquiry can be sent after the caller read it: when it
 * no longer holds, nothing is written and nothing is returned. Exported for the
 * cases that hold an edit open beside the join or another edit.
 */
export async function writeEnquiryEdit(
  tx: PeopleTx,
  enquiryId: string,
  changes: EnquiryEdit,
  onlyWhile?: SQL,
): Promise<EnquiryRow | undefined> {
  const name = changes.name;
  const [held] = name === undefined ? [] : await tx.select({ name: enquiries.name, email: enquiries.email, guestPhone: enquiries.guestPhone }).from(enquiries)
    .where(eq(enquiries.id, enquiryId)).for("no key update");
  const [row] = await tx.update(enquiries).set(changes).where(and(eq(enquiries.id, enquiryId), onlyWhile)).returning();
  if (held !== undefined && row !== undefined && held.name !== row.name) {
    await followEnquiryName(tx, { enquiryId: row.id, venueId: row.venueId, from: held, to: row });
  }
  return row;
}

/** Who may date a reported reply further back than the report window. */
const BACKDATING_ROLES: ReadonlySet<string> = new Set(FIRST_RESPONSE_BACKDATING_ROLES);
const DAY_MS = 86_400_000;

/** Enquiry states in which no further work is expected (event-spine.ts). */
const CLOSED_STATES: ReadonlySet<string> = new Set(CLOSED_ENQUIRY_STATES);

/** Why an enquiry is not opened as an event (POST /enquiries/:id/event), as its team reads it. */
const ENQUIRY_EVENT_REFUSALS = {
  ENQUIRY_NOT_FOUND: { status: 404, error: "Enquiry not found", code: "NOT_FOUND" },
  ENQUIRY_NOT_SENT: {
    status: 422,
    error: "This enquiry has not been sent yet, so it cannot be opened as an event.",
    code: "ENQUIRY_NOT_SENT",
  },
  NOT_A_BOOKING_ENQUIRY: { status: 422, error: "This request asks to book nothing, so it has no event.", code: "NOT_A_BOOKING_ENQUIRY" },
  ENQUIRY_CLOSED: { status: 422, error: "This enquiry is closed, so it is not opened as an event.", code: "ENQUIRY_CLOSED" },
  ENQUIRY_REACHES_SEVERAL_EVENTS: {
    status: 409,
    error: "This enquiry's dates, deals, proposals or floor plan already reach more than one event, so a person needs to choose which. It will be on the list of joins to check.",
    code: "ENQUIRY_REACHES_SEVERAL_EVENTS",
  },
  ENQUIRY_EVENT_WAITS_ON_A_DEAL: {
    status: 409,
    error: "This enquiry's event waits on a deal that has no event yet: an open deal of the enquiry's own, or the deal one of its proposals sits under. The nightly join of old records settles that deal, and this enquiry with it.",
    code: "ENQUIRY_EVENT_WAITS_ON_A_DEAL",
  },
} as const satisfies Record<EnquiryEventRefusal, { readonly status: number; readonly error: string; readonly code: string }>;

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export async function enquiryRoutes(
  server: FastifyInstance,
  opts: {
    db: Database;
    /** The first arrival the reply-time alarm flags; tests move it, since the
     *  default (ENQUIRY_REPLY_ALARM_FROM) is a fixed date. */
    replyAlarmFrom?: string;
  },
): Promise<void> {
  const { db } = opts;
  const replyAlarmFrom = opts.replyAlarmFrom ?? ENQUIRY_REPLY_ALARM_FROM;

  // GET /enquiries — authenticated, role-filtered, paginated
  // GET /enquiries/counts — how many enquiries stand at each stage in the
  // caller's inbox, and the new one left untouched longest: the line of stages
  // on the Enquiries desk, in one question where the list answered six.
  server.get("/counts", { preHandler: [authenticate] }, async (request) => {
    const user = request.user;
    const inbox = inboxOf(user, undefined);
    const stages = await db.select({ state: enquiries.state, count: sql<number>`count(*)::int` })
      .from(enquiries)
      .where(and(...inbox))
      .groupBy(enquiries.state);
    const byState = Object.fromEntries(stages.map((stage) => [stage.state, stage.count]));
    const [longest] = (byState["submitted"] ?? 0) === 0 ? [] : await db.select()
      .from(enquiries)
      .where(and(eq(enquiries.state, "submitted"), ...inbox))
      .orderBy(enquiries.updatedAt)
      .limit(1);
    return { data: {
      all: stages.reduce((total, stage) => total + stage.count, 0),
      byState,
      longestWaiting: longest === undefined ? null : asSeenBy(user, longest),
    } };
  });

  server.get("/", { preHandler: [authenticate] }, async (request, reply) => {
    const query = StatusFilterQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Invalid query", code: "VALIDATION_ERROR", details: query.error.issues });
    }

    const user = request.user;
    const whereConditions = [];

    if (query.data.status !== undefined) {
      whereConditions.push(eq(enquiries.state, query.data.status));
    }
    if (query.data.states !== undefined) {
      whereConditions.push(inArray(enquiries.state, query.data.states));
    }
    whereConditions.push(...inboxOf(user, query.data.venueId));

    const where = whereConditions.length > 0 ? and(...whereConditions) : undefined;

    const [countResult] = await db.select({ count: sql<number>`count(*)::int` })
      .from(enquiries)
      .where(where);

    const total = countResult?.count ?? 0;

    const rows = await db.select()
      .from(enquiries)
      .where(where)
      .limit(query.data.limit)
      .offset(query.data.offset)
      .orderBy(...(query.data.order === "created_desc"
        ? [desc(enquiries.createdAt), desc(enquiries.id)]
        : [enquiries.updatedAt]));

    const page = paginate(rows.map((row) => asSeenBy(user, row)), total, { limit: query.data.limit, offset: query.data.offset });
    return { ...page, meta: { ...page.meta, order: query.data.order } };
  });

  // GET /enquiries/:id — authenticated, owner/hallkeeper/admin
  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [enquiry] = await db.select().from(enquiries)
      .where(eq(enquiries.id, params.data.id))
      .limit(1);

    if (enquiry === undefined) {
      return reply.status(404).send({ error: "Enquiry not found", code: "NOT_FOUND" });
    }

    if (!canWorkEnquiry(request.user, enquiry)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    return { data: asSeenBy(request.user, enquiry) };
  });

  // POST /enquiries — authenticated, create enquiry linked to configuration
  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = CreateEnquiryBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // Verify configuration exists and belongs to the user (or admin)
    const [config] = await db.select({
      userId: configurations.userId,
      venueId: configurations.venueId,
      spaceId: configurations.spaceId,
    })
      .from(configurations)
      .where(and(eq(configurations.id, parsed.data.configurationId), isNull(configurations.deletedAt)))
      .limit(1);

    if (config === undefined) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (config.userId !== request.user.id && !isPlatformAdmin(request.user)) {
      return reply.status(403).send({ error: "Configuration does not belong to you", code: "FORBIDDEN" });
    }

    // Derive venueId/spaceId from the verified configuration (don't trust client-supplied values)
    const [enquiry] = await db.insert(enquiries).values({
      configurationId: parsed.data.configurationId,
      venueId: config.venueId,
      spaceId: config.spaceId,
      userId: request.user.id,
      name: parsed.data.name,
      email: parsed.data.email,
      eventType: parsed.data.eventType ?? null,
      preferredDate: parsed.data.preferredDate ?? null,
      estimatedGuests: parsed.data.estimatedGuests ?? null,
      message: parsed.data.message ?? null,
      state: "draft",
    }).returning();

    return reply.status(201).send({ data: enquiry === undefined ? enquiry : asSeenBy(request.user, enquiry) });
  });

  // PATCH /enquiries/:id — owner (if draft) or admin
  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const parsed = UpdateEnquiryBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [enquiry] = await db.select().from(enquiries)
      .where(eq(enquiries.id, params.data.id))
      .limit(1);

    if (enquiry === undefined) {
      return reply.status(404).send({ error: "Enquiry not found", code: "NOT_FOUND" });
    }

    // Owner can only edit in draft state. Platform admin can edit anytime.
    if (!isPlatformAdmin(request.user)) {
      if (enquiry.userId !== request.user.id) {
        return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
      }
      if (enquiry.state !== "draft") {
        return reply.status(403).send({ error: "Can only edit draft enquiries", code: "FORBIDDEN" });
      }
    }

    const updateData: EnquiryEdit = { updatedAt: new Date() };
    if (parsed.data.name !== undefined) updateData.name = parsed.data.name;
    if (parsed.data.email !== undefined) updateData["email"] = parsed.data.email;
    if (parsed.data.eventType !== undefined) updateData["eventType"] = parsed.data.eventType;
    if (parsed.data.preferredDate !== undefined) updateData["preferredDate"] = parsed.data.preferredDate;
    if (parsed.data.estimatedGuests !== undefined) updateData["estimatedGuests"] = parsed.data.estimatedGuests;
    if (parsed.data.message !== undefined) updateData["message"] = parsed.data.message;

    // The owner may have sent it, or stopped being its owner, since it was read
    // above: their edit is written only while it is still their own draft.
    const stillTheirDraft = isPlatformAdmin(request.user)
      ? undefined
      : and(eq(enquiries.userId, request.user.id), eq(enquiries.state, "draft"));
    const updated = await db.transaction((tx) => writeEnquiryEdit(tx, params.data.id, updateData, stillTheirDraft));
    if (updated === undefined) {
      const [remaining] = await db.select({ id: enquiries.id }).from(enquiries)
        .where(eq(enquiries.id, params.data.id))
        .limit(1);
      if (remaining === undefined) return reply.status(404).send({ error: "Enquiry not found", code: "NOT_FOUND" });
      return reply.status(409).send(ENQUIRY_STATUS_CHANGED);
    }

    return { data: asSeenBy(request.user, updated) };
  });

  // POST /enquiries/:id/transition — state machine transition
  server.post("/:id/transition", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const parsed = TransitionBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [enquiry] = await db.select().from(enquiries)
      .where(eq(enquiries.id, params.data.id))
      .limit(1);

    if (enquiry === undefined) {
      return reply.status(404).send({ error: "Enquiry not found", code: "NOT_FOUND" });
    }

    // Check access: owner, venue hallkeeper/staff, or admin
    if (!canWorkEnquiry(request.user, enquiry)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (parsed.data.from !== undefined && parsed.data.from !== enquiry.state) {
      return reply.status(409).send(ENQUIRY_STATUS_CHANGED);
    }

    // An access request or an enquiry about Venviewer asked to book nothing,
    // and both decisions email the sender a booking outcome.
    const kind = enquiryKind(enquiry.eventType);
    if (kind === "request" && (parsed.data.status === "approved" || parsed.data.status === "rejected")) {
      return reply.status(422).send({
        error: "This request is not a booking, so it cannot be approved or declined. Mark it done instead.",
        code: "NOT_A_BOOKING",
      });
    }

    // Check transition is valid for this role
    if (!canTransition(enquiry.state, parsed.data.status, request.user.role, kind)) {
      return reply.status(422).send({
        error: `Cannot transition from '${enquiry.state}' to '${parsed.data.status}' with role '${request.user.role}'`,
        code: "INVALID_TRANSITION",
      });
    }

    // Owning an enquiry makes someone its customer, not the venue's team. The
    // customer's own moves (submit, withdraw) are the owner's wherever the
    // enquiry is; the venue's (review, decide, archive, reopen) are its own
    // team's alone, whatever role the owner holds elsewhere or with no venue
    // yet: a decision emails the venue's answer in the venue's name.
    if (!isCustomerMove(enquiry.state, parsed.data.status, kind)
      && !canManageVenue(request.user, enquiry.venueId)
      && !canManageCommercial(request.user, enquiry.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const fromStatus = enquiry.state;

    // Where the decision is emailed; null for a caller who gave only a phone
    // number. Nothing is sent to them, so nothing here says it was.
    const recipientEmail = enquiryAddress(enquiry);
    if (recipientEmail !== null && parsed.data.status === "rejected" && parsed.data.noteFor === "team") {
      return reply.status(409).send(ENQUIRY_STATUS_CHANGED);
    }

    // The move and its history commit together, and only from the status it
    // was judged from (the person's own screen's, when it says): a move that
    // landed first (a colleague's decision, the client's withdrawal) stands,
    // and no second decision is made or emailed on top of it.
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx.update(enquiries)
        .set({ state: parsed.data.status, updatedAt: new Date() })
        .where(and(eq(enquiries.id, params.data.id), eq(enquiries.state, fromStatus)))
        .returning();
      if (row === undefined) return null;
      await tx.insert(enquiryStatusHistory).values({
        enquiryId: params.data.id,
        fromStatus,
        toStatus: parsed.data.status,
        changedBy: request.user.id,
        note: parsed.data.note ?? null,
      });
      // The decision is not yet a reply: its client is told by the email below,
      // and that is the enquiry's first reply once it has gone
      // (services/enquiry-decision-email.ts).
      if (parsed.data.status !== "approved") return row;
      // An approval works the enquiry, whether or not its person has an
      // address the decision can go to: it gets its event now
      // (services/enquiry-event.ts; the row is already locked by the update
      // above). A turn-down makes none. A refusal is no error: the decision
      // stands.
      await ensureEnquiryEvent(tx, row.id, request.user.id);
      const [filed] = await tx.select().from(enquiries).where(eq(enquiries.id, row.id)).limit(1);
      return filed ?? row;
    });
    if (updated === null) return reply.status(409).send(ENQUIRY_STATUS_CHANGED);

    // The client is emailed a decision, and the answer says what became of that
    // email: sent, not sent, on its way, or that nobody can tell. The decision
    // is recorded above and is what the request is for, so nothing about its
    // email is ever answered as a decision that failed (a retry would be
    // refused, the decision having been made). A caller who gave no address is
    // sent nothing: the desk says so before the press.
    if (recipientEmail !== null && (parsed.data.status === "approved" || parsed.data.status === "rejected")) {
      const told = await tellDecisionBeside(db, request.log, {
        enquiry,
        decision: parsed.data.status,
        to: recipientEmail,
        note: parsed.data.note ?? null,
        // The venue's team replied; a Venviewer operator who decided for the
        // venue is not one of them, so the reply names nobody.
        byUserId: isVenueCommercialMember(request.user, enquiry.venueId) ? request.user.id : null,
      }, DECISION_ANSWER_MS);
      return { data: asSeenBy(request.user, told.enquiry ?? updated), email: told.email };
    }

    return { data: asSeenBy(request.user, updated), email: null };
  });

  // POST /enquiries/:id/first-response — someone on the venue's team reports
  // a reply made outside Venviewer (an email from the venue's own mailbox, a
  // call, a meeting): the enquiry's first reply when it is earlier than the
  // one recorded (migration 0100). `respondedAt` defaults to now and may not
  // be before the enquiry arrived or later than now; `respondedBy` defaults to
  // the person reporting and must be on the venue's team. Every report is kept
  // in the audit log, including one that changes nothing, so the stamp's
  // history can be read back even though only the earliest is on the enquiry.
  server.post("/:id/first-response", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const parsed = RecordFirstResponseSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [enquiry] = await db.select({
      id: enquiries.id,
      venueId: enquiries.venueId,
      state: enquiries.state,
      createdAt: enquiries.createdAt,
    }).from(enquiries).where(eq(enquiries.id, params.data.id)).limit(1);
    if (enquiry === undefined) {
      return reply.status(404).send({ error: "Enquiry not found", code: "NOT_FOUND" });
    }
    if (!isVenueCommercialMember(request.user, enquiry.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (enquiry.state === "draft") {
      return reply.status(422).send({
        error: "This enquiry has not been sent yet, so there is no reply to record.",
        code: "ENQUIRY_NOT_SENT",
      });
    }

    // The enquiry reached the venue when it was sent: a draft a customer kept
    // before sending it was not yet the venue's to answer.
    const [sent] = await db.select({ at: sql<string | null>`min(${enquiryStatusHistory.createdAt})` })
      .from(enquiryStatusHistory)
      .where(and(eq(enquiryStatusHistory.enquiryId, enquiry.id), eq(enquiryStatusHistory.toStatus, "submitted")));
    const sentAt = sent?.at ?? null;
    const arrivedAt = sentAt === null ? enquiry.createdAt : new Date(sentAt);

    const respondedAt = parsed.data.respondedAt === undefined ? null : new Date(parsed.data.respondedAt);
    if (respondedAt !== null && respondedAt.getTime() > Date.now() + FIRST_RESPONSE_FUTURE_SKEW_MS) {
      return reply.status(422).send({ error: "A reply cannot be later than now.", code: "FIRST_RESPONSE_IN_FUTURE" });
    }
    // Reply time is what the team is judged on, so a reply dated well into
    // the past is the venue's admin's or manager's to record.
    if (respondedAt !== null && Date.now() - respondedAt.getTime() > FIRST_RESPONSE_REPORT_WINDOW_DAYS * DAY_MS
      && !BACKDATING_ROLES.has(request.user.role)) {
      return reply.status(422).send({
        error: `A reply more than ${String(FIRST_RESPONSE_REPORT_WINDOW_DAYS)} days ago is recorded by the venue's admin or manager.`,
        code: "FIRST_RESPONSE_TOO_OLD",
      });
    }
    if (respondedAt !== null && respondedAt.getTime() < arrivedAt.getTime()) {
      return reply.status(422).send({
        error: "A reply cannot be earlier than the enquiry it answers.",
        code: "FIRST_RESPONSE_BEFORE_ENQUIRY",
      });
    }

    const respondedBy = parsed.data.respondedBy ?? request.user.id;
    if (respondedBy !== request.user.id) {
      const [person] = await db.select({ role: users.role, venueId: users.venueId })
        .from(users).where(eq(users.id, respondedBy)).limit(1);
      if (person === undefined || !isVenueCommercialMember(person, enquiry.venueId)) {
        return reply.status(422).send({
          error: "Name someone on this venue's team as the person who replied.",
          code: "RESPONDER_NOT_AT_VENUE",
        });
      }
    }

    const stamped = await db.transaction(async (tx) => {
      // The reply it may replace, read under the row's lock, so the audit
      // says exactly what this report displaced.
      const previous = await lockFirstResponse(tx, enquiry.id, enquiry.venueId);
      const result = await stampFirstResponse(tx, {
        enquiryId: enquiry.id,
        venueId: enquiry.venueId,
        at: respondedAt ?? "now",
        byUserId: respondedBy,
        channel: parsed.data.channel,
      });
      // A recorded reply works the enquiry, unless it is closed: it gets its
      // event now (services/enquiry-event.ts). Its state is read again under
      // the lock lockFirstResponse took, since a turn-down may have committed
      // after the read above. A refusal is no error: the reply is recorded.
      const [current] = await tx.select({ state: enquiries.state }).from(enquiries).where(eq(enquiries.id, enquiry.id)).limit(1);
      if (result.stamp !== null && current !== undefined && !CLOSED_STATES.has(current.state)) {
        await ensureEnquiryEvent(tx, enquiry.id, request.user.id);
      }
      await tx.insert(generalAuditLog).values({
        actorUserId: request.user.id,
        action: "enquiry.first_response_reported",
        targetType: "enquiry",
        targetId: enquiry.id,
        summary: result.changed
          ? "Recorded the enquiry's first reply."
          : "Reported a reply no earlier than the enquiry's first, which stands.",
        metadata: {
          channel: parsed.data.channel,
          respondedAt: respondedAt?.toISOString() ?? null,
          respondedBy,
          changed: result.changed,
          previous: previous === null ? null : {
            at: previous.at.toISOString(),
            byUserId: previous.byUserId,
            channel: previous.channel,
            recordedAt: previous.recordedAt.toISOString(),
          },
        },
      });
      return result;
    });
    // The enquiry was read at this venue, after it arrived, with a time no
    // earlier than its arrival, so it holds a reply now unless it moved away.
    if (stamped.stamp === null) {
      return reply.status(409).send({ error: "The enquiry changed while the reply was being recorded. Open it again.", code: "ENQUIRY_CHANGED" });
    }
    const data: RecordFirstResponseResult = {
      enquiryId: enquiry.id,
      firstResponse: {
        at: stamped.stamp.at.toISOString(),
        byUserId: stamped.stamp.byUserId,
        channel: stamped.stamp.channel,
        recordedAt: stamped.stamp.recordedAt.toISOString(),
      },
      changed: stamped.changed,
    };
    return { data };
  });

  // POST /enquiries/:id/event — the venue's commercial team opens an enquiry
  // as an event on purpose: its own event, or the one event its dates,
  // deals, proposals or floor plan already reach, or a new one
  // (services/enquiry-event.ts, which decides as the join of old records
  // decides). A second press answers with the same event. Refused when they
  // reach several events (the list of joins to check decides which), and for
  // a draft, a request that books nothing, or a closed enquiry with nothing to
  // join.
  server.post("/:id/event", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const [enquiry] = await db.select({ id: enquiries.id, venueId: enquiries.venueId })
      .from(enquiries).where(eq(enquiries.id, params.data.id)).limit(1);
    if (enquiry === undefined) {
      return reply.status(404).send({ error: "Enquiry not found", code: "NOT_FOUND" });
    }
    if (!canManageCommercial(request.user, enquiry.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const outcome = await db.transaction((tx) => ensureEnquiryEvent(tx, enquiry.id, request.user.id));
    if (!outcome.ok) {
      const refusal = ENQUIRY_EVENT_REFUSALS[outcome.code];
      return reply.status(refusal.status).send({ error: refusal.error, code: refusal.code });
    }
    const data: EnquiryEventResult = { enquiryId: enquiry.id, eventId: outcome.eventId, created: outcome.created };
    return { data };
  });

  // GET /enquiries/reply-alarm — the reply-time alarm (run-first item 3): the
  // booking enquiries of the caller's venue still waiting for a first reply
  // ENQUIRY_REPLY_ALARM_DEFAULT_HOURS after they were sent: how many, the one
  // waiting longest, the most recently flagged (as the desk lists them), and
  // when the next one will join them, so the desk asks again then rather than
  // polling. Read by the team that records replies (the venue's commercial
  // members). One that was decided waits too, answered before or not, until
  // its client has been told of the decision (untoldEnquiries), and is marked
  // `untold`. Seed fixtures, requests (marked done rather than answered) and
  // enquiries that arrived before ENQUIRY_REPLY_ALARM_FROM are left out.
  server.get("/reply-alarm", { preHandler: [authenticate] }, async (request, reply) => {
    const venueId = request.user.venueId;
    if (venueId === null || !isVenueCommercialMember(request.user, venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const thresholdHours = ENQUIRY_REPLY_ALARM_DEFAULT_HOURS;
    // The enquiry reached the venue when it was sent (as the report route reads
    // it). The outer row is named with its table: in a select list Drizzle
    // writes a column bare, and a bare "id" inside the subquery would be the
    // history's.
    const arrivedAt = sql`coalesce((SELECT min(h.created_at) FROM enquiry_status_history h
      WHERE h.enquiry_id = ${outerColumn(enquiries.id)} AND h.to_status = 'submitted'), ${outerColumn(enquiries.createdAt)})`
      .mapWith(enquiries.createdAt);
    const cutoff = sql`now() - make_interval(hours => ${thresholdHours})`;
    const waitingBeside = (untoldIds: readonly string[]) => and(
      eq(enquiries.venueId, venueId),
      or(and(inArray(enquiries.state, [...ENQUIRY_REPLY_AWAITING_STATES]), isNull(enquiries.firstResponseAt)),
        sql`${enquiries.id} = ANY(${sql.param(untoldIds)}::uuid[])`),
      isNull(enquiries.fixtureSource),
      or(isNull(enquiries.eventType), notInArray(sql`btrim(${enquiries.eventType})`, [...NON_BOOKING_ENQUIRY_TYPES])),
      sql`${arrivedAt} >= ${replyAlarmFrom}::timestamptz`,
    );
    // Of those that wait, the ones that were decided wait to be told of it.
    const decided = notInArray(enquiries.state, [...ENQUIRY_REPLY_AWAITING_STATES]);
    const untold = sql`${decided}`.mapWith(Boolean);
    const named = (row: { readonly id: string; readonly arrivedAt: Date; readonly untold: boolean }): ReplyAlarmEnquiry =>
      ({ id: row.id, arrivedAt: row.arrivedAt.toISOString(), ...(row.untold ? { untold: true } : {}) });

    // One read-only snapshot, so every statement reads the same now() and the
    // same rows: the count, the list, the longest and the next agree even
    // while a colleague records a reply or makes a decision.
    const data = await db.transaction(async (tx): Promise<ReplyAlarm> => {
      const [clock] = await tx.select({ now: sql`now()`.mapWith(enquiries.createdAt) }).from(sql`(SELECT 1) AS clock`);
      // Who was decided about and not told is read once, for the three reads below.
      const waiting = waitingBeside(await untoldEnquiries(tx, venueId));
      const overdue = and(waiting, sql`${arrivedAt} <= ${cutoff}`);
      const flagged = await tx.select({
        id: enquiries.id, arrivedAt, untold,
        total: sql<number>`count(*) OVER ()`.mapWith(Number),
        untoldInAll: sql<number>`count(*) FILTER (WHERE ${decided}) OVER ()`.mapWith(Number),
      })
        .from(enquiries)
        .where(overdue)
        .orderBy(desc(arrivedAt), desc(enquiries.id))
        .limit(ENQUIRY_REPLY_ALARM_LIST_LIMIT);
      const [longest] = await tx.select({ id: enquiries.id, arrivedAt, untold })
        .from(enquiries)
        .where(overdue)
        .orderBy(untold, arrivedAt, enquiries.id)
        .limit(1);
      const [next] = await tx.select({ arrivedAt })
        .from(enquiries)
        .where(and(waiting, sql`${arrivedAt} > ${cutoff}`))
        .orderBy(arrivedAt)
        .limit(1);
      if (clock === undefined) throw new Error("now() returned no row");
      return {
        thresholdHours,
        asOf: clock.now.toISOString(),
        overdue: flagged[0]?.total ?? 0,
        untold: flagged[0]?.untoldInAll ?? 0,
        longest: longest === undefined ? null : named(longest),
        enquiries: flagged.map(named),
        nextDueAt: next === undefined ? null : new Date(next.arrivedAt.getTime() + thresholdHours * 3_600_000).toISOString(),
      };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    return { data };
  });

  // GET /enquiries/:id/history — status change history
  server.get("/:id/history", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [enquiry] = await db.select().from(enquiries)
      .where(eq(enquiries.id, params.data.id))
      .limit(1);

    if (enquiry === undefined) {
      return reply.status(404).send({ error: "Enquiry not found", code: "NOT_FOUND" });
    }

    if (!canWorkEnquiry(request.user, enquiry)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const history = await db.select()
      .from(enquiryStatusHistory)
      .where(eq(enquiryStatusHistory.enquiryId, params.data.id))
      .orderBy(enquiryStatusHistory.createdAt);

    return { data: movesAsSeenBy(request.user, enquiry.venueId, history) };
  });

  // GET /enquiries/:id/quote — calculate price for an enquiry
  server.get("/:id/quote", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    const [enquiry] = await db.select().from(enquiries)
      .where(eq(enquiries.id, params.data.id))
      .limit(1);

    if (enquiry === undefined) {
      return reply.status(404).send({ error: "Enquiry not found", code: "NOT_FOUND" });
    }

    // A quote is a price worked from every active rule, dated and
    // suggestion-born rates included, so only the roles that work the pipeline
    // see it (Blake, 17 October 2026). The enquirer asks for a quote and the
    // venue's team sends one; owning the enquiry, whose date and guests its
    // owner may change while it is a draft, never turns this into a price
    // calculator. A hallkeeper, who can open the enquiry, does not see it
    // either (decision 6b).
    if (!canManageCommercial(request.user, enquiry.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Fetch active pricing rules for this venue
    const rules = await db.select().from(pricingRules)
      .where(and(
        eq(pricingRules.venueId, enquiry.venueId),
        eq(pricingRules.isActive, true),
        isNull(pricingRules.deletedAt),
      ));

    const ruleInputs: PricingRuleInput[] = rules.map((r) => ({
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
    }));

    const result = calculatePrice({
      rules: ruleInputs,
      spaceId: enquiry.spaceId,
      eventDate: enquiry.preferredDate ?? new Date().toISOString().split("T")[0] ?? "",
      startTime: "10:00",
      endTime: "22:00",
      guestCount: enquiry.estimatedGuests ?? 0,
    });

    reply.header("Cache-Control", "private, no-store");
    return { data: result };
  });

  // v1 per-enquiry hallkeeper-sheet routes removed. The new approval
  // workflow serves sheets from the snapshot service; see
  // packages/api/src/routes/configuration-reviews.ts for
  // GET /configurations/:configId/snapshot/latest.
}
