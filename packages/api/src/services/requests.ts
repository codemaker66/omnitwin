import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
  STAFF_AUDIENCE_ROLES,
  UserRoleSchema,
  dayBoardRequestPath,
  describeRequestKind,
  describeRequestOutcome,
  describeRequestUrgency,
  escalationWindowSeconds,
  isClientSideRole,
  isOfficeRole,
  nextRequestState,
  requestRoundStart,
  requestWaitingSince,
  summariseRequest,
  type ClientCreateRequest,
  type CreateVenueRequest,
  type EventClient,
  type RequestListQuery,
  type RequestState,
  type RequestTransition,
  type RequestsWaiting,
  type ThreadAudience,
  type VenueHandler,
  type VenueRequest,
} from "@omnitwin/types";
import {
  bookings,
  eventPlanNotifications,
  events,
  requestStatusHistory,
  requests,
  spaces,
  threads,
  users,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { isPlatformAdmin, type JwtUser } from "../middleware/auth.js";
import { captureBackgroundError } from "../observability/sentry.js";
import { clipName } from "../utils/clip-name.js";
import { outerColumn } from "../utils/outer-column.js";
import { canHandleRequests, canManageVenue } from "../utils/query.js";
import { createRequestThread, postStepWords, postSystemMessage, type MessageInThread } from "./conversations.js";
import { clientsOfEvent, letInToAnyOf, maySeeEvent } from "./event-participation.js";
import { sendEmail, type EmailPayload, type SendOptions } from "./email.js";
import { requestEscalation } from "./email-templates.js";
import { withinQuietHours } from "./escalation-clock.js";
import { holdRequestEvent, insertNotifications } from "./request-notices.js";
import { hasUnheardWords, unheardWordsFor } from "./unheard-words.js";
import { readOperatingSettings, readVenueZone } from "./venue-operating-settings.js";
import { pokeEscalationScheduler } from "./escalation-wake.js";

// ---------------------------------------------------------------------------
// Requests — the core (Ship Friday slice 10, widened by goal 19 S1).
//
// Everything that decides anything lives here; the route files parse, call,
// and shape a reply. The guarantees the routes cannot provide on their own:
//
//   TENANCY. Every read and every write is scoped by the venue on the ROW,
//   not by the venue the caller claims. `canManageVenue` is the same helper
//   the rest of the house uses, so a widened role list widens this with it.
//
//   THE AUDIENCE IS FIXED AT CREATION. It is written once, from the staff
//   roles the product knows at that moment, and no function here ever writes
//   that column again. Reads filter on the STORED list, so a role added to
//   the product next week cannot see a request made today. A client sees
//   only the requests they raised, through their own event and its link.
//
//   THE UNIQUE INDEX IS THE IDEMPOTENCY GUARD. Not a SELECT-then-INSERT: the
//   insert carries ON CONFLICT DO NOTHING against
//   requests(venue_id, idempotency_key), and a losing writer re-reads the
//   winner's committed row. The same press replayed on a flaky phone signal
//   gets the same request back, not a second one.
//
//   THE LADDER IS APPLIED IN THE UPDATE'S OWN WHERE CLAUSE. The state the
//   caller saw is part of the predicate, so if somebody else moved the
//   request in the meantime the update matches nothing and the caller is told
//   calmly rather than silently overwriting their colleague. Two accepts at
//   once leave exactly one owner, and the loser is told who has it.
//
//   EVERY REQUEST HAS A THREAD, made in the same transaction: staff-private
//   when the floor asked, client-facing when the client did, also by phone.
//   Every step is recorded there as a system message, so "Elaine has this"
//   reaches the person who asked without a second mechanism.
//
//   WHO ASKED AND WHO WROTE IT DOWN ARE TWO FACTS. What a client asked for by
//   phone is the client's request; its first step of history and the opening
//   words of its thread are signed by the person at the venue who wrote them.
//
// Escalation is DATA: the window comes from the venue's `venue_settings` row.
// A venue with no row never escalates — there is no fallback constant, by
// design, so the people matrix replaces data rather than code.
// ---------------------------------------------------------------------------

export type RequestActor = Pick<JwtUser, "id" | "name" | "role" | "venueId" | "platformRole">;

export interface RequestDeny {
  readonly ok: false;
  readonly status: number;
  readonly error: string;
  readonly code: string;
  /** On REQUEST_TAKEN and NOT_OWNER: who has it, so the screen can say so. */
  readonly ownerName?: string;
}

type RequestRow = typeof requests.$inferSelect;
type AudienceRole = typeof eventPlanNotifications.$inferInsert["audienceRole"];
/** The surface both a Database and a transaction expose. */
type Conn = Pick<Database, "select" | "insert" | "update">;
/** A database, or a transaction a caller already holds (L9: the command
 *  ledger takes a request step and records it in one transaction). */
export type RequestStepConn = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

function deny(status: number, code: string, error: string, ownerName?: string): RequestDeny {
  return ownerName === undefined ? { ok: false, status, code, error } : { ok: false, status, code, error, ownerName };
}

const FORBIDDEN = deny(403, "FORBIDDEN", "This request belongs to another venue's floor.");
const NOT_FOUND = deny(404, "NOT_FOUND", "That request no longer exists.");

/** ISO-8601 with offset, the wire format every instant uses here. */
function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

export function serializeRequest(row: RequestRow, roomName: string | null): VenueRequest {
  return {
    id: row.id,
    venueId: row.venueId,
    bookingId: row.bookingId,
    eventId: row.eventId,
    roomId: row.roomId,
    roomName,
    kind: row.kind,
    quantity: row.quantity,
    urgency: row.urgency,
    detail: row.detail,
    requestedByUserId: row.requestedByUserId,
    requestedByName: row.requestedByName,
    requestedByRole: row.requestedByRole,
    audienceRoles: [...row.audienceRoles] as VenueRequest["audienceRoles"],
    ownerUserId: row.ownerUserId,
    ownerName: row.ownerName,
    state: row.state,
    outcome: row.outcome ?? null,
    outcomeNote: row.outcomeNote,
    escalationDueAt: iso(row.escalationDueAt),
    escalatedAt: iso(row.escalatedAt),
    acknowledgedAt: iso(row.acknowledgedAt),
    acceptedAt: iso(row.acceptedAt),
    resolvedAt: iso(row.resolvedAt),
    threadId: row.threadId,
    handoverToUserId: row.handoverToUserId,
    handoverToName: row.handoverToName,
    handedOverAt: iso(row.handedOverAt),
    handoverDueAt: iso(row.handoverDueAt),
    underwayAt: iso(row.underwayAt),
    reopenedAt: iso(row.reopenedAt),
    roundStartedAt: requestRoundStart(row).toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Can this person see requests written for this audience? Platform admins
 *  read everything in the venue; everybody else must be IN the list that was
 *  fixed when the request was made. The client who asked sees their own. */
export function canSeeRequest(
  actor: RequestActor,
  row: Pick<RequestRow, "venueId" | "audienceRoles" | "requestedByUserId">,
): boolean {
  if (isPlatformAdmin(actor)) return true;
  if (isClientSideRole(actor.role)) return row.requestedByUserId === actor.id;
  if (!canManageVenue(actor, row.venueId)) return false;
  return row.audienceRoles.includes(actor.role);
}

/** The audience a new request is given: every staff role the product knows
 *  about right now, derived from USER_ROLES rather than hand-listed. */
export function audienceForNewRequest(): readonly string[] {
  return [...STAFF_AUDIENCE_ROLES];
}

async function roomNameFor(db: Conn, roomId: string): Promise<string | null> {
  const [room] = await db
    .select({ name: spaces.name })
    .from(spaces)
    .where(eq(spaces.id, roomId))
    .limit(1);
  return room?.name ?? null;
}

function requestNotificationBody(row: {
  readonly requestedByName: string;
  readonly urgency: RequestRow["urgency"];
  readonly detail: string | null;
}, byPhone = false): string {
  const head = `${row.requestedByName} asked${byPhone ? " by phone" : ""} · ${describeRequestUrgency(row.urgency)}`;
  return row.detail === null || row.detail.length === 0 ? head : `${head} — ${row.detail}`;
}

/** What the record says of a request a client made by phone, beside the name
 *  of whoever wrote it down. */
const BY_PHONE = "Asked by phone.";

/** The first message of a request's thread: the ask, in the asker's words. */
function requestOpeningBody(row: {
  readonly kind: RequestRow["kind"];
  readonly quantity: number | null;
  readonly urgency: RequestRow["urgency"];
  readonly detail: string | null;
}): string {
  const head = `${summariseRequest({ kind: row.kind, quantity: row.quantity })} · ${describeRequestUrgency(row.urgency)}`;
  return row.detail === null || row.detail.length === 0 ? head : `${head}\n${row.detail}`;
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface CreateRequestOk {
  readonly ok: true;
  /** True when the idempotency key had already been used: the SAME request
   *  comes back, nothing was written, and nothing is announced twice. */
  readonly replay: boolean;
  readonly request: VenueRequest;
  readonly notificationIds: readonly string[];
}

interface RequestSeed {
  readonly venueId: string;
  readonly roomId: string;
  readonly roomName: string;
  readonly bookingId: string | null;
  readonly eventId: string | null;
  readonly kind: RequestRow["kind"];
  readonly quantity: number | null;
  readonly urgency: RequestRow["urgency"];
  readonly detail: string | null;
  readonly idempotencyKey: string;
  readonly audience: ThreadAudience;
  /** The client who asked by phone, when the actor only writes it down. */
  readonly byPhoneFrom?: Pick<RequestActor, "id" | "name" | "role">;
}

/** The insert both doors share: the row, its first step of history, the
 *  inbox copies and the thread, in one transaction. */
async function insertRequest(db: Database, actor: RequestActor, seed: RequestSeed): Promise<CreateRequestOk | RequestDeny> {
  // Every urgency has its own window now (goal 19 S7); a venue with no
  // settings row still has none and never escalates.
  const settings = await readOperatingSettings(db, seed.venueId);
  const audienceRoles = audienceForNewRequest();
  const now = new Date();
  const byPhone = seed.byPhoneFrom !== undefined;
  const asker = seed.byPhoneFrom ?? actor;
  // The names as the request, its history and its thread keep them: a name
  // longer than their columns is kept to them, never refused.
  const actorName = clipName(actor.name);
  const escalationDueAt = settings === null
    ? null
    : new Date(now.getTime() + escalationWindowSeconds(settings, seed.urgency) * 1000);

  const outcome = await db.transaction(async (tx) => {
    const insertedRows = await tx
      .insert(requests)
      .values({
        venueId: seed.venueId,
        bookingId: seed.bookingId,
        eventId: seed.eventId,
        roomId: seed.roomId,
        kind: seed.kind,
        quantity: seed.quantity,
        urgency: seed.urgency,
        detail: seed.detail,
        requestedByUserId: asker.id,
        requestedByName: clipName(asker.name),
        requestedByRole: asker.role,
        audienceRoles,
        state: "sent",
        idempotencyKey: seed.idempotencyKey,
        escalationDueAt,
        createdAt: now,
        updatedAt: now,
      })
      // The index decides, not a prior read: a second press of the same
      // button writes nothing and reads the winner back.
      .onConflictDoNothing({ target: [requests.venueId, requests.idempotencyKey] })
      .returning();

    const fresh = insertedRows[0];
    if (fresh === undefined) {
      const [existing] = await tx
        .select()
        .from(requests)
        .where(and(eq(requests.venueId, seed.venueId), eq(requests.idempotencyKey, seed.idempotencyKey)))
        .limit(1);
      // The request that stands is in its own room, whichever this press named.
      const roomName = existing === undefined ? null : await roomNameFor(tx, existing.roomId);
      return { replay: true as const, row: existing ?? null, roomName, notificationIds: [] as readonly string[] };
    }

    await tx.insert(requestStatusHistory).values({
      requestId: fresh.id,
      fromState: null,
      toState: "sent",
      actorUserId: actor.id,
      actorName,
      actorRole: actor.role,
      note: byPhone ? BY_PHONE : null,
      at: now,
    });

    const title = summariseRequest({ kind: fresh.kind, quantity: fresh.quantity, roomName: seed.roomName });
    const notificationIds = await insertNotifications(tx, audienceRoles.map((role) => ({
      requestId: fresh.id,
      venueId: seed.venueId,
      eventId: fresh.eventId,
      audienceRole: role as AudienceRole,
      recipientUserId: null,
      title,
      body: requestNotificationBody(fresh, byPhone),
      severity: fresh.urgency === "now" ? "urgent" as const : "attention" as const,
    })));

    // The request's conversation, with the ask as its first message, signed
    // by whoever wrote it.
    const threadId = await createRequestThread(tx, {
      venueId: seed.venueId,
      audience: seed.audience,
      requestId: fresh.id,
      bookingId: fresh.bookingId,
      eventId: fresh.eventId,
      title,
      author: { userId: actor.id, name: actorName, role: actor.role },
      body: byPhone ? `${BY_PHONE}\n${requestOpeningBody(fresh)}` : requestOpeningBody(fresh),
      idempotencyKey: seed.idempotencyKey,
    });
    const [linked] = await tx
      .update(requests)
      .set({ threadId })
      .where(eq(requests.id, fresh.id))
      .returning();

    return { replay: false as const, row: linked ?? fresh, roomName: seed.roomName, notificationIds };
  });

  if (outcome.row === null) {
    // The conflicting row vanished between the insert and the re-read — only
    // possible if it was deleted in that instant. Say so rather than guess.
    return deny(409, "REQUEST_RACE", "That request could not be read back — try again.");
  }

  // A new window to wake for (S7); a replay changes nothing.
  if (!outcome.replay) pokeEscalationScheduler();
  return {
    ok: true,
    replay: outcome.replay,
    request: serializeRequest(outcome.row, outcome.roomName),
    notificationIds: outcome.notificationIds,
  };
}

/** The request that already stands under this key, if one does: the same press
 *  sent again is answered with what it made, whatever has changed since. */
async function standingRequest(db: Database, venueId: string, idempotencyKey: string): Promise<CreateRequestOk | null> {
  const [row] = await db
    .select({ request: requests, roomName: spaces.name })
    .from(requests)
    .leftJoin(spaces, eq(spaces.id, requests.roomId))
    .where(and(eq(requests.venueId, venueId), eq(requests.idempotencyKey, idempotencyKey)))
    .limit(1);
  return row === undefined ? null : { ok: true, replay: true, request: serializeRequest(row.request, row.roomName), notificationIds: [] };
}

/** The floor's door: a request raised by somebody who works the venue, their
 *  own or one that the event's client made by phone. */
export async function createRequestCore(
  db: Database,
  actor: RequestActor,
  venueId: string,
  input: CreateVenueRequest,
): Promise<CreateRequestOk | RequestDeny> {
  if (!canManageVenue(actor, venueId)) return FORBIDDEN;

  const [room] = await db
    .select({ id: spaces.id, name: spaces.name })
    .from(spaces)
    .where(and(eq(spaces.id, input.roomId), eq(spaces.venueId, venueId), isNull(spaces.deletedAt)))
    .limit(1);
  if (room === undefined) {
    return deny(400, "ROOM_NOT_IN_VENUE", "That room is not one of this venue's rooms.");
  }

  const forClientUserId = input.forClientUserId ?? null;
  // Written down for a client by the people who answer clients, and nobody else.
  if (forClientUserId !== null && !canHandleRequests(actor, venueId)) return FORBIDDEN;

  const bookingId = input.bookingId ?? null;
  let bookingEventId: string | null = null;
  if (bookingId !== null) {
    const [booking] = await db
      .select({ id: bookings.id, eventId: bookings.eventId, roomId: bookings.spaceId, roomName: spaces.name, deletedAt: bookings.deletedAt })
      .from(bookings)
      .leftJoin(spaces, eq(spaces.id, bookings.spaceId))
      .where(and(eq(bookings.id, bookingId), eq(bookings.venueId, venueId)))
      .limit(1);
    if (booking === undefined) {
      return deny(400, "BOOKING_NOT_IN_VENUE", "That booking is not in this venue's diary.");
    }
    // The room somebody asks from is the room their screen showed. The booking
    // may have moved since, or gone: the floor would be sent to an empty room.
    // The booking's own room is named, and nothing is sent, unless this very
    // press was already answered before the move.
    if (booking.deletedAt !== null || booking.roomId !== room.id) {
      const standing = await standingRequest(db, venueId, input.idempotencyKey);
      if (standing !== null) return standing;
      return booking.deletedAt !== null
        ? deny(409, "BOOKING_GONE", "This booking is no longer in the diary, so nothing was sent.")
        : deny(409, "BOOKING_ROOM_CHANGED", `This booking is in ${booking.roomName ?? "another room"} now, so nothing was sent. Ask again from there.`);
    }
    if (input.eventId !== undefined && input.eventId !== null && booking.eventId !== input.eventId) {
      return deny(400, "BOOKING_NOT_ON_EVENT", "That booking is not part of that event.");
    }
    bookingEventId = booking.eventId;
  }

  if (forClientUserId !== null) {
    // The client's own event, as the booking has it: never one this names.
    const client = bookingEventId === null ? undefined : (await clientsOfEvent(db, bookingEventId)).find((one) => one.id === forClientUserId);
    if (client === undefined) {
      return await standingRequest(db, venueId, input.idempotencyKey)
        ?? deny(409, "CLIENT_NOT_ON_EVENT", "That person’s account is not linked to this event now, so nothing was written down.");
    }
    return insertRequest(db, actor, {
      venueId,
      roomId: room.id,
      roomName: room.name,
      bookingId,
      eventId: bookingEventId,
      kind: input.kind,
      quantity: input.quantity ?? null,
      urgency: input.urgency,
      detail: input.detail ?? null,
      idempotencyKey: input.idempotencyKey,
      audience: "client-facing",
      byPhoneFrom: client,
    });
  }

  const eventId = input.eventId ?? null;
  if (eventId !== null) {
    const [event] = await db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.id, eventId), eq(events.venueId, venueId), isNull(events.deletedAt)))
      .limit(1);
    if (event === undefined) {
      return deny(400, "EVENT_NOT_IN_VENUE", "That event is not one of this venue's events.");
    }
  }

  return insertRequest(db, actor, {
    venueId,
    roomId: room.id,
    roomName: room.name,
    bookingId,
    eventId,
    kind: input.kind,
    quantity: input.quantity ?? null,
    urgency: input.urgency,
    detail: input.detail ?? null,
    idempotencyKey: input.idempotencyKey,
    audience: "staff-private",
  });
}

/** The clients a request on this booking can be written down for: those whose
 *  account is linked to its event. None where it has no event, or nobody on
 *  the client's side has an account there. */
export async function listBookingClients(
  db: Database,
  actor: RequestActor,
  venueId: string,
  bookingId: string,
): Promise<readonly EventClient[] | RequestDeny> {
  if (!canHandleRequests(actor, venueId)) {
    return deny(403, "FORBIDDEN", "Only the people who answer requests see whose event this is.");
  }
  const [booking] = await db
    .select({ eventId: bookings.eventId })
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.venueId, venueId), isNull(bookings.deletedAt)))
    .limit(1);
  if (booking === undefined) return deny(404, "BOOKING_NOT_IN_VENUE", "That booking is not in this venue's diary.");
  if (booking.eventId === null) return [];
  return (await clientsOfEvent(db, booking.eventId)).map((client) => ({ id: client.id, name: clipName(client.name) }));
}

/** The client's door: a request raised on their own event, about one of its
 *  slots. The room is the booking's; the venue is the booking's; that they may
 *  see the event is proved against the rows every time. */
export async function createClientRequestCore(
  db: Database,
  actor: RequestActor,
  eventId: string,
  input: ClientCreateRequest,
): Promise<CreateRequestOk | RequestDeny> {
  if (!isClientSideRole(actor.role) && !isPlatformAdmin(actor)) {
    return deny(403, "FORBIDDEN", "Only the event's client asks here.");
  }
  // Whose event it is comes first: what stands on it is said to nobody else.
  if (!isPlatformAdmin(actor) && !(await maySeeEvent(db, actor.id, eventId))) {
    return deny(403, "FORBIDDEN", "This event is not linked to your account.");
  }
  const [slot] = await db
    .select({ booking: bookings, roomName: spaces.name })
    .from(bookings)
    .innerJoin(spaces, eq(spaces.id, bookings.spaceId))
    .where(and(eq(bookings.id, input.bookingId), isNull(bookings.deletedAt)))
    .limit(1);
  if (slot === undefined || slot.booking.eventId !== eventId) {
    return deny(400, "BOOKING_NOT_ON_EVENT", "That booking is not part of your event.");
  }

  return insertRequest(db, actor, {
    venueId: slot.booking.venueId,
    roomId: slot.booking.spaceId,
    roomName: slot.roomName,
    bookingId: slot.booking.id,
    eventId,
    kind: input.kind,
    quantity: input.quantity ?? null,
    urgency: input.urgency,
    detail: input.detail ?? null,
    idempotencyKey: input.idempotencyKey,
    audience: "client-facing",
  });
}

// ---------------------------------------------------------------------------
// Move it along
// ---------------------------------------------------------------------------

export interface TransitionRequestOk {
  readonly ok: true;
  readonly request: VenueRequest;
  readonly fromState: RequestState;
  /** The inbox rows a reopening wrote for the floor; none for any other step. */
  readonly notificationIds: readonly string[];
  /** The message a reopening's own words became, in the request's thread. */
  readonly said: MessageInThread | null;
}

/** What the thread records for each step, in the words the client reads. */
function stepMessage(
  actor: RequestActor,
  transition: RequestTransition,
  targetName: string | null,
): string {
  switch (transition.to) {
    case "acknowledged": return `${actor.name} has seen this.`;
    case "accepted": return `${actor.name} has this.`;
    case "underway": return `${actor.name} is on it.`;
    case "handed-over": return `${actor.name} handed this to ${targetName ?? "a colleague"}.`;
    case "resolved": {
      const note = transition.note ?? null;
      return note === null ? `${describeRequestOutcome(transition.outcome)}.` : `${describeRequestOutcome(transition.outcome)}: ${note}`;
    }
    // What they wrote is a message of theirs, beside this line (postStepWords).
    case "reopened": return `Reopened by ${actor.name}.`;
    default: {
      const exhausted: never = transition;
      throw new Error(`Unhandled transition ${String(exhausted)}`);
    }
  }
}

function hasOwner(row: Pick<RequestRow, "state" | "ownerUserId" | "ownerName">): row is RequestRow & { readonly ownerName: string } {
  return row.ownerUserId !== null && row.ownerName !== null && (row.state === "accepted" || row.state === "underway");
}

export async function transitionRequestCore(
  db: RequestStepConn,
  actor: RequestActor,
  requestId: string,
  transition: RequestTransition,
  /** The key the step was sent under, which its words are kept under too. */
  key: string | null = null,
): Promise<TransitionRequestOk | RequestDeny> {
  const [row] = await db.select().from(requests).where(eq(requests.id, requestId)).limit(1);
  if (row === undefined) return NOT_FOUND;

  // Who may move it. The floor handles; the client who asked may reopen
  // their own, and only while they may see its event.
  if (isClientSideRole(actor.role) && !isPlatformAdmin(actor)) {
    if (transition.to !== "reopened" || row.requestedByUserId !== actor.id) return FORBIDDEN;
    if (row.eventId === null || !(await maySeeEvent(db, actor.id, row.eventId))) return FORBIDDEN;
  } else if (!isPlatformAdmin(actor)) {
    if (!canSeeRequest(actor, row) || !canHandleRequests(actor, row.venueId)) return FORBIDDEN;
  }

  // Somebody already has it: the second "I'll take this" is told who, by
  // name, whether it arrives a second or a minute after the first.
  if (transition.to === "accepted" && hasOwner(row) && row.ownerUserId !== actor.id) {
    return deny(409, "REQUEST_TAKEN", `${row.ownerName} has this.`, row.ownerName);
  }

  // A step pressed against a state the request has since left, or against
  // an owner it no longer has (the offline queue's replay, L9), is refused,
  // never applied to a request its sender did not see: a "Done" pressed with
  // no signal must not close work a colleague took up in the meantime, even
  // when the colleague's request reads "accepted" just as the sender's did.
  // Nor work the sender finished once already: finished, opened again and
  // taken by the same person, it reads as it did, and only its round differs.
  const movedOn = transition.expectedState !== undefined && row.state !== transition.expectedState;
  const changedHands = transition.expectedOwnerUserId !== undefined && row.ownerUserId !== transition.expectedOwnerUserId;
  const openedAgain = transition.expectedRoundStartedAt !== undefined
    && requestRoundStart(row).getTime() !== Date.parse(transition.expectedRoundStartedAt);
  if (movedOn || changedHands || openedAgain) {
    const holder = hasOwner(row) && row.ownerUserId !== actor.id ? row.ownerName : null;
    if (holder !== null) return deny(409, "REQUEST_STATE_CONFLICT", `${holder} has this now.`, holder);
    return deny(409, "REQUEST_STATE_CONFLICT", openedAgain
      ? "This request was finished and opened again before this step arrived."
      : "This request moved on before this step arrived.");
  }

  const check = nextRequestState(row.state, transition.to);
  if (!check.ok) return deny(409, "REQUEST_STATE_CONFLICT", check.reason);

  const senior = isPlatformAdmin(actor) || isOfficeRole(actor.role);
  const ownsIt = row.ownerUserId === actor.id;

  // Steps only the owner takes (or the office, on their behalf).
  if ((transition.to === "underway" || transition.to === "handed-over") && !ownsIt && !senior) {
    return deny(409, "NOT_OWNER", `${row.ownerName ?? "Somebody else"} has this.`, row.ownerName ?? undefined);
  }
  // A handover in flight may be accepted only by the person it was handed
  // to, or taken back by the owner of record when the relief never came.
  if (transition.to === "accepted" && row.state === "handed-over" && row.handoverToUserId !== actor.id && !ownsIt && !isPlatformAdmin(actor)) {
    return deny(
      409,
      "HANDOVER_NAMED_SOMEONE_ELSE",
      `This was handed to ${row.handoverToName ?? "a colleague"}; only they can take it.`,
      row.handoverToName ?? undefined,
    );
  }

  let target: { readonly id: string; readonly name: string } | null = null;
  if (transition.to === "handed-over") {
    if (transition.toUserId === actor.id) {
      return deny(400, "HANDOVER_TO_SELF", "You already have this.");
    }
    const [person] = await db
      .select({ id: users.id, name: users.name, role: users.role })
      .from(users)
      .where(and(eq(users.id, transition.toUserId), eq(users.venueId, row.venueId)))
      .limit(1);
    if (person === undefined || !canHandleRequests({ role: person.role, venueId: row.venueId, platformRole: "none" }, row.venueId)) {
      return deny(400, "HANDOVER_TARGET", "That person does not work this venue's floor.");
    }
    target = { id: person.id, name: person.name };
  }

  const now = new Date();
  // Who took the step, as the request and its history keep it: a name longer
  // than their columns is kept to them, never refused.
  const actorName = clipName(actor.name);
  const patch: Partial<typeof requests.$inferInsert> = { state: transition.to, updatedAt: now };
  switch (transition.to) {
    case "acknowledged":
      patch.acknowledgedAt = now;
      break;
    case "accepted":
      patch.acceptedAt = now;
      patch.ownerUserId = actor.id;
      patch.ownerName = actorName;
      patch.handoverToUserId = null;
      patch.handoverToName = null;
      patch.handoverDueAt = null;
      break;
    case "underway":
      patch.underwayAt = now;
      break;
    case "handed-over": {
      patch.handedOverAt = now;
      patch.handoverToUserId = target?.id ?? null;
      patch.handoverToName = target === null ? null : clipName(target.name);
      // The relief has the venue's window to take it, or it escalates (S7);
      // a venue with no settings row sets no deadline, as with every window.
      const settings = await readOperatingSettings(db, row.venueId);
      patch.handoverDueAt = settings === null ? null : new Date(now.getTime() + settings.handoverReliefSeconds * 1000);
      // An earlier escalation (while unowned, or an earlier relief) is spent:
      // an absent relief escalates this handover on its own (people matrix §2).
      patch.escalatedAt = null;
      patch.escalationEmailedAt = null;
      break;
    }
    case "resolved":
      patch.resolvedAt = now;
      patch.outcome = transition.outcome;
      patch.outcomeNote = transition.note ?? null;
      patch.handoverToUserId = null;
      patch.handoverToName = null;
      patch.handoverDueAt = null;
      if (row.ownerUserId === null) {
        patch.ownerUserId = actor.id;
        patch.ownerName = actorName;
      }
      break;
    case "reopened": {
      // The outcome is history now; the request needs an owner again, and
      // nobody has it, so it escalates like a new one if nobody takes it:
      // the venue's window for its urgency, from now. An earlier escalation
      // is spent, as on a handover; the email key is per escalation.
      const settings = await readOperatingSettings(db, row.venueId);
      patch.escalationDueAt = settings === null ? null : new Date(now.getTime() + escalationWindowSeconds(settings, row.urgency) * 1000);
      patch.escalatedAt = null;
      patch.escalationEmailedAt = null;
      patch.reopenedAt = now;
      patch.outcome = null;
      patch.outcomeNote = null;
      patch.ownerUserId = null;
      patch.ownerName = null;
      patch.acceptedAt = null;
      patch.underwayAt = null;
      patch.resolvedAt = null;
      patch.handoverToUserId = null;
      patch.handoverToName = null;
      patch.handoverDueAt = null;
      break;
    }
    default: {
      const exhausted: never = transition;
      throw new Error(`Unhandled transition ${String(exhausted)}`);
    }
  }

  const updated = await db.transaction(async (tx) => {
    // A reopening tells the inbox, so it takes the event before the request.
    if (transition.to === "reopened") await holdRequestEvent(tx, row.eventId);
    const rows = await tx
      .update(requests)
      .set(patch)
      // The state, the round, the owner and the relief the caller was judged
      // against are part of the predicate. A colleague who moved it first
      // wins, and this caller is told — never overwritten.
      .where(and(
        eq(requests.id, requestId),
        eq(requests.state, row.state),
        row.reopenedAt === null ? isNull(requests.reopenedAt) : eq(requests.reopenedAt, row.reopenedAt),
        row.ownerUserId === null ? isNull(requests.ownerUserId) : eq(requests.ownerUserId, row.ownerUserId),
        row.handoverToUserId === null ? isNull(requests.handoverToUserId) : eq(requests.handoverToUserId, row.handoverToUserId),
      ))
      .returning();

    const fresh = rows[0];
    if (fresh === undefined) return null;

    await tx.insert(requestStatusHistory).values({
      requestId,
      fromState: row.state,
      toState: transition.to,
      actorUserId: actor.id,
      actorName,
      actorRole: actor.role,
      outcome: transition.to === "resolved" ? transition.outcome : null,
      note: transition.to === "resolved" || transition.to === "reopened" ? transition.note ?? null : null,
      at: now,
    });
    const words = transition.to === "reopened" ? transition.note ?? null : null;
    let said: MessageInThread | null = null;
    if (fresh.threadId !== null) {
      await postSystemMessage(tx, fresh.threadId, stepMessage(actor, transition, target?.name ?? null));
      if (words !== null) said = await postStepWords(tx, fresh.threadId, actor, words, key);
    }
    // The room's name for the answer, read on the step's own connection. Read
    // after the commit, it could be refused in a full pool: the step stood but
    // was answered 503, and the screen's retry was told somebody else had moved
    // the request, when it was this person.
    const roomName = await roomNameFor(tx, fresh.roomId);
    // Asked for again, it is news to the floor as it was the first time, and
    // the inbox says so to everyone it was first asked of.
    const notificationIds = transition.to !== "reopened" ? [] : await insertNotifications(tx, fresh.audienceRoles.map((role) => ({
      requestId: fresh.id,
      venueId: fresh.venueId,
      eventId: fresh.eventId,
      audienceRole: role as AudienceRole,
      recipientUserId: null,
      title: `Asked for again: ${summariseRequest({ kind: fresh.kind, quantity: fresh.quantity, roomName })}`,
      body: words === null ? stepMessage(actor, transition, null) : `Reopened by ${actor.name}: ${words}`,
      severity: fresh.urgency === "now" ? "urgent" as const : "attention" as const,
    })));
    return { row: fresh, roomName, notificationIds, said };
  });

  if (updated === null) {
    // Somebody moved it first. If they took it, say who: the loser of a
    // double accept needs a name, not a shrug.
    const [current] = await db.select().from(requests).where(eq(requests.id, requestId)).limit(1);
    if (current !== undefined && hasOwner(current) && current.ownerUserId !== actor.id) {
      return transition.to === "accepted"
        ? deny(409, "REQUEST_TAKEN", `${current.ownerName} has this.`, current.ownerName)
        : deny(409, "REQUEST_STATE_CONFLICT", `${current.ownerName} has this now.`, current.ownerName);
    }
    return deny(
      409,
      "REQUEST_STATE_CONFLICT",
      "Somebody else moved this request a moment ago — open it again to see where it is.",
    );
  }

  // A handover sets a relief deadline to wake for (S7), a reopen a window.
  if (transition.to === "handed-over" || transition.to === "reopened") pokeEscalationScheduler();
  return {
    ok: true,
    request: serializeRequest(updated.row, updated.roomName),
    fromState: row.state,
    notificationIds: updated.notificationIds,
    said: updated.said,
  };
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export interface HandoverShiftOk {
  readonly ok: true;
  readonly handedOver: readonly VenueRequest[];
  /** Requests that had moved on between the reading and the step (a colleague
   *  resolved one, say); each is left as it is and the person is told. */
  readonly refused: number;
  readonly toName: string;
}

/** Refusals about one request rather than the handover itself. */
const PER_REQUEST_REFUSALS: ReadonlySet<string> = new Set(["REQUEST_STATE_CONFLICT", "REQUEST_TAKEN", "NOT_OWNER", "NOT_FOUND", "REQUEST_RACE"]);

/** Goal 19 S7: every open request the actor holds (accepted or underway)
 *  at the venue, handed to one named relief through the same step the slab
 *  takes one at a time, so every rule of that step holds here too: the
 *  relief must work this floor, each request stays the actor's until the
 *  relief takes it, and each escalates if the relief does not. All of them:
 *  one left out would stay with somebody who has gone home. A request that
 *  moved on meanwhile (taken over by a colleague, say) is no longer this
 *  person's to hand on: it is left as it is and counted; a refusal about the
 *  relief or the floor stops the handover there, which is before the first
 *  one unless the relief stops working this floor while it runs. */
export async function handoverShiftCore(
  db: Database,
  actor: RequestActor,
  venueId: string,
  toUserId: string,
): Promise<HandoverShiftOk | RequestDeny> {
  if (!isPlatformAdmin(actor) && !canHandleRequests(actor, venueId)) return FORBIDDEN;
  const held = await db
    .select({ id: requests.id, state: requests.state, createdAt: requests.createdAt, reopenedAt: requests.reopenedAt })
    .from(requests)
    .where(and(
      eq(requests.venueId, venueId),
      eq(requests.ownerUserId, actor.id),
      inArray(requests.state, ["accepted", "underway"]),
    ))
    .orderBy(asc(requests.createdAt), asc(requests.id));
  if (held.length === 0) return deny(400, "NOTHING_TO_HAND_OVER", "You hold no open request.");

  const handedOver: VenueRequest[] = [];
  let refused = 0;
  let toName: string | null = null;
  for (const request of held) {
    const moved = await transitionRequestCore(db, actor, request.id, {
      to: "handed-over",
      toUserId,
      expectedState: request.state,
      expectedOwnerUserId: actor.id,
      expectedRoundStartedAt: requestRoundStart(request).toISOString(),
    });
    if (!moved.ok) {
      if (!PER_REQUEST_REFUSALS.has(moved.code)) return moved;
      refused += 1;
      continue;
    }
    handedOver.push(moved.request);
    toName = moved.request.handoverToName ?? toName;
  }
  if (handedOver.length === 0) {
    return deny(400, "NOTHING_TO_HAND_OVER", "What you held had moved on by then, so nothing was handed over.");
  }
  return { ok: true, handedOver, refused, toName: toName ?? "a colleague" };
}

export async function listRequestsForVenue(
  db: Database,
  actor: RequestActor,
  venueId: string,
  query: RequestListQuery,
): Promise<readonly VenueRequest[] | RequestDeny> {
  if (!canManageVenue(actor, venueId)) return FORBIDDEN;

  // The next page begins after a request the reader has: a place in the list,
  // so a request made meanwhile moves nothing. One this venue does not have
  // has no place in it, and is refused rather than answered with "no more".
  if (query.olderThan !== undefined) {
    const [last] = await db
      .select({ id: requests.id })
      .from(requests)
      .where(and(eq(requests.id, query.olderThan), eq(requests.venueId, venueId)))
      .limit(1);
    if (last === undefined) return deny(400, "REQUEST_NOT_IN_VENUE", "That request is not one of this venue's.");
  }

  const rows = await db
    .select({ request: requests, roomName: spaces.name, threadAudience: threads.audience })
    .from(requests)
    .leftJoin(spaces, eq(spaces.id, requests.roomId))
    .leftJoin(threads, eq(threads.id, requests.threadId))
    .where(and(
      eq(requests.venueId, venueId),
      query.bookingId === undefined ? undefined : eq(requests.bookingId, query.bookingId),
      query.roomId === undefined ? undefined : eq(requests.roomId, query.roomId),
      // One that is finished waits again while its client's words are unheard.
      query.status === "open" ? sql`(${requests.state} <> 'resolved' or ${hasUnheardWords()})` : undefined,
      // Who may read it is asked before the page is cut, as canSeeRequest asks
      // it after: a page filled with requests this reader may not see would
      // come back short, and look like the last.
      isPlatformAdmin(actor) ? undefined : sql`${requests.audienceRoles} @> ${JSON.stringify([actor.role])}::jsonb`,
      query.olderThan === undefined ? undefined : sql`(${outerColumn(requests.createdAt)}, ${outerColumn(requests.id)}) < (
        select last_read.created_at, last_read.id from requests as last_read where last_read.id = ${query.olderThan})`,
    ))
    .orderBy(desc(requests.createdAt), desc(requests.id))
    .limit(query.limit);

  // Whether this reader is one of those the venue's escalations go to: asked
  // once, and only when something on the page has escalated.
  const escalationsReachMe = rows.some((row) => row.request.escalatedAt !== null)
    && (await dutyAdminsFor(db, venueId, await readOperatingSettings(db, venueId))).some((admin) => admin.id === actor.id);

  const wrote = await unheardWordsFor(db, rows.map((row) => row.request.id));
  // Who reads the answer: asked for the whole page at once.
  const askedByClient = (row: RequestRow): row is RequestRow & { readonly eventId: string } => row.eventId !== null && isClientSideRole(row.requestedByRole);
  const letIn = await letInToAnyOf(db, rows.flatMap((row) => (askedByClient(row.request) ? [row.request.eventId] : [])));

  // The audience list on each ROW is the filter — never the caller's claim.
  return rows
    .filter((row) => canSeeRequest(actor, row.request))
    .map((row) => ({
      ...serializeRequest(row.request, row.roomName),
      ...(row.threadAudience === null ? {} : { threadAudience: row.threadAudience }),
      ...(askedByClient(row.request) ? { clientCanRead: letIn.has(`${row.request.eventId}:${row.request.requestedByUserId ?? ""}`) } : {}),
      clientWrote: wrote.get(row.request.id) ?? null,
      escalatedToYou: row.request.escalatedAt !== null && escalationsReachMe,
    }));
}

/** How many requests at the reader's own venue wait for somebody to answer
 *  them, whichever day they are for: what `isWaitingFor` says of one. The venue
 *  is the session's, so there is none to name and no other to ask about. */
export async function countRequestsWaiting(db: Database, actor: RequestActor): Promise<number | RequestDeny> {
  if (actor.venueId === null || !canHandleRequests(actor, actor.venueId)) {
    return deny(403, "FORBIDDEN", "Only the people who answer requests see how many wait.");
  }
  const [row] = await db
    .select({ waiting: sql<number>`count(*)::int` })
    .from(requests)
    .where(and(
      eq(requests.venueId, actor.venueId),
      or(
        and(isNull(requests.ownerUserId), sql`${requests.state} not in ('resolved', 'handed-over')`),
        eq(requests.state, "reopened"),
        and(eq(requests.state, "handed-over"), eq(requests.handoverToUserId, actor.id)),
        hasUnheardWords(),
      ),
      theirAudience(actor),
    ));
  return row?.waiting ?? 0;
}

/** The stored audience decides, as it does for the list. */
function theirAudience(actor: RequestActor): SQL | undefined {
  return isPlatformAdmin(actor) ? undefined : sql`${requests.audienceRoles} @> ${JSON.stringify([actor.role])}::jsonb`;
}

/** What the first screen says of them: how many wait, and the client's words
 *  that have waited longest with nobody to hear them. */
export async function requestsWaiting(db: Database, actor: RequestActor): Promise<RequestsWaiting | RequestDeny> {
  const count = await countRequestsWaiting(db, actor);
  if (typeof count !== "number") return count;
  const rows = count === 0 || actor.venueId === null ? [] : await db
    .select({ id: requests.id, kind: requests.kind, quantity: requests.quantity, state: requests.state, roomName: spaces.name })
    .from(requests)
    .leftJoin(spaces, eq(spaces.id, requests.roomId))
    .where(and(eq(requests.venueId, actor.venueId), hasUnheardWords(), theirAudience(actor)))
    .limit(50);
  const words = await unheardWordsFor(db, rows.map((row) => row.id));
  const [first] = rows
    .flatMap((row) => { const said = words.get(row.id); return said === undefined ? [] : [{ row, said }]; })
    .sort((a, b) => Date.parse(a.said.at) - Date.parse(b.said.at));
  if (first === undefined) return { count, wrote: null };
  const { by, words: said, count: messages, at } = first.said;
  return { count, wrote: { requestId: first.row.id, about: summariseRequest(first.row), finished: first.row.state === "resolved", by, words: said, count: messages, at } };
}

/** A client's own asks on their event; the office sees every request on it. */
export async function listRequestsForClientEvent(
  db: Database,
  actor: RequestActor,
  eventId: string,
): Promise<readonly VenueRequest[] | RequestDeny> {
  const office = isPlatformAdmin(actor) || isOfficeRole(actor.role);
  if (!office) {
    if (!isClientSideRole(actor.role)) return FORBIDDEN;
    if (!(await maySeeEvent(db, actor.id, eventId))) return FORBIDDEN;
  }
  const rows = await db
    .select({ request: requests, roomName: spaces.name })
    .from(requests)
    .leftJoin(spaces, eq(spaces.id, requests.roomId))
    .where(and(
      eq(requests.eventId, eventId),
      office ? undefined : eq(requests.requestedByUserId, actor.id),
    ))
    .orderBy(desc(requests.createdAt))
    .limit(200);
  return rows
    .filter((row) => (office ? canSeeRequest(actor, row.request) : true))
    .map((row) => serializeRequest(row.request, row.roomName));
}

/**
 * The people a request can be handed to (goal 19 S4): everyone at the venue
 * whose role may handle one, by name and role only, for the picker on the
 * slab. Each row is admitted by the same test the handover applies to its
 * target, so the picker never offers a name the core would refuse. Only the
 * floor asks; a client never reads the staff list.
 */
export async function listRequestHandlers(
  db: Database,
  actor: RequestActor,
  venueId: string,
): Promise<readonly VenueHandler[] | RequestDeny> {
  if (!canHandleRequests(actor, venueId)) {
    return deny(403, "FORBIDDEN", "Only the floor sees who can take a request.");
  }
  const rows = await db
    .select({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .where(eq(users.venueId, venueId))
    .orderBy(asc(users.name), asc(users.id))
    .limit(200);
  const handlers: VenueHandler[] = [];
  for (const row of rows) {
    const role = UserRoleSchema.safeParse(row.role);
    if (!role.success) continue;
    if (!canHandleRequests({ role: role.data, venueId, platformRole: "none" }, venueId)) continue;
    // Kept to the picker's 160, as a handover keeps it: one long name must
    // not refuse the whole list.
    handlers.push({ id: row.id, name: clipName(row.name), role: role.data });
  }
  return handlers;
}

export async function readRequest(
  db: Database,
  actor: RequestActor,
  requestId: string,
): Promise<VenueRequest | RequestDeny> {
  const [row] = await db
    .select({ request: requests, roomName: spaces.name, bookingStartsAt: bookings.startsAt })
    .from(requests)
    .leftJoin(spaces, eq(spaces.id, requests.roomId))
    // One that has left the diary has no day to open.
    .leftJoin(bookings, and(eq(bookings.id, requests.bookingId), eq(bookings.venueId, requests.venueId), isNull(bookings.deletedAt)))
    .where(eq(requests.id, requestId))
    .limit(1);
  if (row === undefined) return NOT_FOUND;
  if (!canSeeRequest(actor, row.request)) return FORBIDDEN;
  // A client reads their own requests only while they may see the event, as
  // for every other step they take on it (transitionRequestCore).
  const clientSide = isClientSideRole(actor.role) && !isPlatformAdmin(actor);
  if (clientSide && (row.request.eventId === null || !(await maySeeEvent(db, actor.id, row.request.eventId)))) {
    return FORBIDDEN;
  }
  return {
    ...serializeRequest(row.request, row.roomName),
    ...(clientSide ? {} : { clientWrote: (await unheardWordsFor(db, [requestId])).get(requestId) ?? null }),
    bookingStartsAt: row.bookingStartsAt?.toISOString() ?? null,
  };
}

// ---------------------------------------------------------------------------
// Escalation — an unanswered "now" request reaches the venue administrator
// after the venue's own window.
//
// Pure selector first, so the rule is testable without a clock or a database;
// the pass then claims each row with a conditional UPDATE (escalated_at IS
// NULL), which means two API processes running the same sweep escalate once
// between them. The email service's own idempotency key does the same for the
// message. That is why a short in-process sweep is safe here where the hold
// reminders needed a cron: the WRITE, not the schedule, is the guard.
// ---------------------------------------------------------------------------

export interface EscalationCandidate {
  readonly id: string;
  readonly state: RequestState;
  readonly urgency: RequestRow["urgency"];
  readonly escalationDueAt: Date | null;
  readonly escalatedAt: Date | null;
  /** When a handed-over request's relief must have accepted by (S7). */
  readonly handoverDueAt: Date | null;
}

/** The states nobody has taken: SENT, SEEN (somebody said they saw it, and
 *  nobody that they have it), and REOPENED after it was finished (its owner is
 *  cleared). A request nobody OWNS after its window escalates (the people
 *  matrix, section 2): a press on Seen answers whether anybody looked, not
 *  whether anybody is coming, so it does not end the wait. */
export const UNOWNED_ESCALATING_STATES = ["sent", "acknowledged", "reopened"] as const satisfies readonly RequestState[];

/** A request that was only seen escalates while its window ended within this
 *  long. Until this rule, Seen ended the wait for good: every request ever
 *  seen and then left would fall due at once, long after its day, and bury the
 *  one that is waiting now. It stays on the board as waiting either way. */
export const SEEN_ESCALATES_FOR_MS = 24 * 3_600_000;

/** Nobody has it, and it can still escalate, or still be written about: any
 *  request sent or reopened, and one that was only seen while `since` (the end
 *  of its window, or the escalation itself) is recent. The pass, its emails
 *  and the plan of the next wake all ask this, so none waits for a request
 *  that another will never touch. */
export function unownedAndCurrent(since: typeof requests.escalationDueAt | typeof requests.escalatedAt, nowMs: number): SQL | undefined {
  return or(
    inArray(requests.state, ["sent", "reopened"]),
    and(eq(requests.state, "acknowledged"), gt(since, new Date(nowMs - SEEN_ESCALATES_FOR_MS))),
  );
}

function isUnownedAndCurrent(candidate: Pick<EscalationCandidate, "state" | "escalationDueAt">, nowMs: number): boolean {
  if (candidate.state === "acknowledged") {
    return candidate.escalationDueAt !== null && candidate.escalationDueAt.getTime() > nowMs - SEEN_ESCALATES_FOR_MS;
  }
  return UNOWNED_ESCALATING_STATES.some((unowned) => unowned === candidate.state);
}

/** Which candidates are due at `now`, never one escalated already: nobody has
 *  taken it and it is past its own urgency's window, or it was HANDED OVER to
 *  a relief who has not taken it by the venue's relief window. */
export function selectDueRequestEscalations<T extends EscalationCandidate>(
  candidates: readonly T[],
  now: Date,
): readonly T[] {
  const nowMs = now.getTime();
  return candidates.filter((candidate) => candidate.escalatedAt === null && (
    (isUnownedAndCurrent(candidate, nowMs) && candidate.escalationDueAt !== null && candidate.escalationDueAt.getTime() <= nowMs)
    || (candidate.state === "handed-over" && candidate.handoverDueAt !== null && candidate.handoverDueAt.getTime() <= nowMs)
  ));
}

export type EscalationReason = "unowned" | "handover";

export interface EscalatedRequest {
  readonly request: VenueRequest;
  readonly reason: EscalationReason;
  readonly notificationIds: readonly string[];
  /** The administrators the escalation was addressed to, BY NAME. An
   *  escalation's inbox copy is written per person rather than per role, so
   *  the live frame has to be addressed the same way or the number on their
   *  nav sits still until they navigate. */
  readonly recipientUserIds: readonly string[];
  readonly emailedAdmins: number;
  /** True when the venue's quiet hours held the email back; the email pass
   *  sends it when they end, if the request is still unowned. */
  readonly emailDeferred: boolean;
}

export interface DutyAdmin {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

/** Who an escalation is addressed to: the duty admin the venue named, if
 *  that person is still an administrator or manager of the venue; otherwise
 *  every administrator of the venue; and where it has none, its managers.
 *  Empty only for a venue with neither, whose escalation reaches nobody. */
export async function dutyAdminsFor(
  db: Pick<Database, "select">,
  venueId: string,
  settings: { readonly dutyAdminUserId: string | null } | null,
): Promise<readonly DutyAdmin[]> {
  if (settings?.dutyAdminUserId !== null && settings?.dutyAdminUserId !== undefined) {
    const named = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(and(
        eq(users.id, settings.dutyAdminUserId),
        eq(users.venueId, venueId),
        inArray(users.role, ["admin", "manager"]),
      ))
      .limit(1);
    if (named.length > 0) return named;
  }
  for (const role of ["admin", "manager"] as const) {
    const people = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(and(eq(users.venueId, venueId), eq(users.role, role)))
      .orderBy(asc(users.id))
      .limit(20);
    if (people.length > 0) return people;
  }
  return [];
}

/** The request's venue has somebody an escalation can be emailed to. One that
 *  has nobody is never marked as emailed, and no pass wakes the database for
 *  it: its email goes once the venue has an administrator or a manager. */
export function venueHasSomebodyToTell(): SQL {
  return sql`exists (select 1 from users as told where told.venue_id = ${outerColumn(requests.venueId)} and told.role in ('admin', 'manager'))`;
}

/** A venue's settings and the clock its quiet hours are read on, as one pass over many requests keeps them. */
interface VenueHours {
  readonly settings: Awaited<ReturnType<typeof readOperatingSettings>>;
  readonly timeZone: string;
}

async function venueHoursOf(db: Pick<Database, "select">, venueId: string, known: Map<string, VenueHours>): Promise<VenueHours> {
  const kept = known.get(venueId);
  if (kept !== undefined) return kept;
  const hours: VenueHours = { settings: await readOperatingSettings(db, venueId), timeZone: await readVenueZone(db, venueId) };
  known.set(venueId, hours);
  return hours;
}

/** Whether this moment falls in the venue's quiet hours, on the venue's own clock. */
function isQuietAt(now: Date, { settings, timeZone }: VenueHours): boolean {
  return settings !== null && withinQuietHours(now.getTime(), { start: settings.quietHoursStart, end: settings.quietHoursEnd }, timeZone);
}

interface EscalationEmailTarget {
  readonly row: RequestRow;
  readonly roomName: string | null;
  readonly admins: readonly DutyAdmin[];
  readonly reason: EscalationReason;
  /** When this escalation claimed the request (its escalated_at). */
  readonly escalatedAt: Date;
}

/** The email key for one escalation of a request to one person. A request
 *  can escalate more than once (unowned, then to a relief who never takes
 *  it), so the claim instant is part of the key: each escalation is emailed
 *  once, however many times any pass runs, and a later one is not lost to
 *  an earlier one's key. */
export function requestEscalationEmailKey(requestId: string, escalatedAt: Date, adminId: string): string {
  return `request-escalation:${requestId}:${String(escalatedAt.getTime())}:${adminId}`;
}

/** The escalation email to each duty admin, one message per person per
 *  escalation however many times any pass runs. */
async function sendEscalationEmails(
  db: Database,
  target: EscalationEmailTarget,
  now: Date,
  deps: EscalationPassDeps,
  send: (payload: EmailPayload, options: SendOptions) => Promise<boolean>,
): Promise<number> {
  const frontendUrl = (process.env["FRONTEND_URL"] ?? "http://localhost:5173").replace(/\/+$/u, "");
  const dayBoardUrl = `${frontendUrl}${dayBoardRequestPath(target.row.id)}`;
  let emailedAdmins = 0;
  for (const admin of target.admins) {
    const { subject, html } = await requestEscalation({
      adminName: admin.name,
      kindLabel: describeRequestKind(target.row.kind),
      quantity: target.row.quantity,
      roomName: target.roomName ?? "a room in the building",
      requestedByName: target.row.requestedByName,
      detail: target.row.detail,
      // Since it began to wait for somebody, not since it was first asked for:
      // handed over a minute ago, it has not been unanswered for three hours.
      waitingMinutes: Math.max(1, Math.round((now.getTime() - requestWaitingSince(target.row).getTime()) / 60_000)),
      dayBoardUrl,
      reason: target.reason,
      handoverToName: target.row.handoverToName,
    });
    const sent = await send({ to: admin.email, subject, html }, {
      db,
      idempotencyKey: requestEscalationEmailKey(target.row.id, target.escalatedAt, admin.id),
      logger: deps.logger,
    });
    if (sent) emailedAdmins += 1;
  }
  return emailedAdmins;
}

export interface EscalationPassDeps {
  readonly now?: Date;
  readonly logger?: FastifyBaseLogger;
  /** Injected for tests; defaults to the house email service. */
  readonly send?: (payload: EmailPayload, options: SendOptions) => Promise<boolean>;
  /** Requests held back until their own retry deadline, each with the due
   *  instant (epoch ms) its claim failed at: a request the escalation pass
   *  keeps failing on is not tried at every wake (#495's review, LN1), and a
   *  request that has moved since (taken and handed over, or reopened) is not
   *  held at all (LQ2). Nothing is dropped: it is tried again once its
   *  deadline passes. */
  readonly skip?: ReadonlyMap<string, number>;
}

/** The instant a candidate fell due: a handed-over request's relief deadline,
 *  otherwise its escalation window. */
const dueInstant = sql`case when ${requests.state} = 'handed-over' then ${requests.handoverDueAt} else ${requests.escalationDueAt} end`;

/** The same instant, read from a row. */
function dueInstantOf(row: Pick<RequestRow, "state" | "handoverDueAt" | "escalationDueAt">): Date | null {
  return row.state === "handed-over" ? row.handoverDueAt : row.escalationDueAt;
}

/** Leaves out each held request only while it is still due at the instant its
 *  claim failed (#495's review, LQ2): one that has moved since falls due anew
 *  at once. The columns hold microseconds; drizzle reads them as text and
 *  makes the Date with new Date(text), to the millisecond. So the stored
 *  instant is compared to the millisecond, as it was read (LS3). */
export function notHeldAt(held: ReadonlyMap<string, number>): SQL | undefined {
  if (held.size === 0) return undefined;
  return and(...[...held].map(([id, dueMs]) =>
    sql`not (${requests.id} = ${id} and date_trunc('milliseconds', ${dueInstant}) = ${new Date(dueMs).toISOString()}::timestamptz)`));
}

/** A request a pass failed on, at which step, and why: at the claim (its
 *  claim rolled back, so it is still due, at `dueAt`), or at its email (it is
 *  escalated and announced; only its email waits). */
export type EscalationPassFailure =
  | { readonly requestId: string; readonly step: "claim"; readonly dueAt: Date; readonly error: unknown }
  | { readonly requestId: string; readonly step: "email"; readonly error: unknown };

/** One escalation email that threw, naming its request (a UUID, no person
 *  value); the original error is its cause. */
export class EscalationEmailFailed extends Error {
  readonly requestId: string;

  constructor(requestId: string, cause: unknown) {
    super(`the escalation email of request ${requestId} could not be sent`, { cause });
    this.name = "EscalationEmailFailed";
    this.requestId = requestId;
  }
}

/** The email pass when some rows threw: every row was tried; these are the
 *  ones that threw, and `sent` the ones that went (T-768). */
export class EscalationEmailPassIncomplete extends AggregateError {
  readonly failures: readonly EscalationEmailFailed[];
  readonly sent: readonly EscalationEmailSent[];

  constructor(failures: readonly EscalationEmailFailed[], sent: readonly EscalationEmailSent[]) {
    super(failures, `the email pass failed on ${String(failures.length)} request(s)`);
    this.name = "EscalationEmailPassIncomplete";
    this.failures = failures;
    this.sent = sent;
  }
}

/** What one escalation pass did: the requests it escalated, every one of
 *  which is to be announced, and the ones it failed on. One request's
 *  failure costs no other its escalation or its announcement (T-768). */
export interface EscalationPassResult {
  readonly escalated: readonly EscalatedRequest[];
  readonly failed: readonly EscalationPassFailure[];
}

export async function runRequestEscalationPass(
  db: Database,
  deps: EscalationPassDeps = {},
): Promise<EscalationPassResult> {
  const now = deps.now ?? new Date();
  const send = deps.send ?? sendEmail;

  // A failure here comes before any claim, so the whole pass fails and
  // nothing is lost: every due request is still due.
  const candidates = await db
    .select()
    .from(requests)
    .where(and(
      isNull(requests.escalatedAt),
      or(
        and(unownedAndCurrent(requests.escalationDueAt, now.getTime()), isNotNull(requests.escalationDueAt), lte(requests.escalationDueAt, now)),
        and(eq(requests.state, "handed-over"), isNotNull(requests.handoverDueAt), lte(requests.handoverDueAt, now)),
      ),
      notHeldAt(deps.skip ?? new Map()),
    ))
    // The longest-waiting first: with more than a hundred due, the oldest go out (LN1).
    .orderBy(asc(dueInstant), asc(requests.id))
    .limit(100);

  const due = selectDueRequestEscalations(candidates, now);
  const escalated: EscalatedRequest[] = [];
  const failed: EscalationPassFailure[] = [];
  const hoursByVenue = new Map<string, VenueHours>();
  const fail = (failure: EscalationPassFailure): void => {
    failed.push(failure);
    deps.logger?.warn({ err: failure.error, requestId: failure.requestId, step: failure.step }, "the escalation pass failed on a request");
  };

  for (const candidate of due) {
    let claim: {
      readonly row: RequestRow;
      readonly reason: EscalationReason;
      readonly roomName: string | null;
      readonly hours: VenueHours;
      readonly admins: readonly DutyAdmin[];
      readonly notificationIds: readonly string[];
    } | null;
    try {
      // The claim, the reads and the inbox copy commit together (T-768): a
      // request whose inbox copy cannot be written stays unclaimed, so the
      // next pass escalates it, rather than staying claimed with nobody told.
      claim = await db.transaction(async (tx) => {
        await holdRequestEvent(tx, candidate.eventId);
        // Claim it. A second process (or a second sweep) matches nothing, and
        // neither does a request somebody took between the reading and now, one
        // handed on or opened again since with a wait of its own still to run,
        // nor one that has gone to another event, which this does not hold.
        const [row] = await tx
          .update(requests)
          .set({ escalatedAt: now, updatedAt: now })
          .where(and(
            eq(requests.id, candidate.id),
            eq(requests.state, candidate.state),
            isNull(requests.escalatedAt),
            lte(candidate.state === "handed-over" ? requests.handoverDueAt : requests.escalationDueAt, now),
            candidate.eventId === null ? isNull(requests.eventId) : eq(requests.eventId, candidate.eventId),
          ))
          .returning();
        if (row === undefined) return null;

        const reason: EscalationReason = row.state === "handed-over" ? "handover" : "unowned";
        const roomName = await roomNameFor(tx, row.roomId);
        const hours = await venueHoursOf(tx, row.venueId, hoursByVenue);
        const admins = await dutyAdminsFor(tx, row.venueId, hours.settings);

        const title = `Still waiting: ${summariseRequest({ kind: row.kind, quantity: row.quantity, roomName })}`;
        const body = reason === "handover"
          ? `${row.ownerName ?? "A colleague"} handed this to ${row.handoverToName ?? "a colleague"}, who has not taken it yet.`
          : row.state === "reopened"
            ? `${row.requestedByName}'s request was reopened and nobody has picked it up yet.`
            : row.state === "acknowledged"
              ? `${row.requestedByName} asked for this ${describeRequestUrgency(row.urgency).toLowerCase()}. It has been seen, and nobody has taken it yet.`
              : `${row.requestedByName} asked for this ${describeRequestUrgency(row.urgency).toLowerCase()} and nobody has picked it up yet.`;
        const notificationIds = await insertNotifications(tx, admins.map((admin) => ({
          requestId: row.id,
          venueId: row.venueId,
          eventId: row.eventId,
          audienceRole: "admin" as AudienceRole,
          recipientUserId: admin.id,
          title,
          body,
          severity: "urgent" as const,
        })));
        return { row, reason, roomName, hours, admins, notificationIds };
      });
    } catch (error: unknown) {
      // The instant it was due at: a hold on it lasts only while it still is (LQ2).
      fail({ requestId: candidate.id, step: "claim", dueAt: dueInstantOf(candidate) ?? now, error });
      continue;
    }
    if (claim === null) continue;
    const { row, reason, roomName, hours, admins, notificationIds } = claim;
    const escalatedAt = row.escalatedAt ?? now;

    // Email outside quiet hours only; inside them the inbox copy stands and
    // the email pass sends when they end, if the request is still unowned.
    // The mark is set once every admin's email went; a send that failed, or
    // threw, leaves it for the email pass to try again (each email is keyed
    // per request and person, so nobody hears twice). Either way the request
    // is escalated, with its inbox copy, and is announced.
    const emailDeferred = isQuietAt(now, hours);
    let emailedAdmins = 0;
    if (admins.length === 0) {
      // The venue has neither an administrator nor a manager, so nobody was
      // told, and the row says so: escalated, and never marked as emailed. The
      // request stays on the board; the house hears of it from the alarm.
      captureBackgroundError(new Error("a request escalated and its venue has nobody to tell"), {
        "escalation.venue_id": row.venueId, "escalation.request_id": row.id,
      });
      deps.logger?.warn({ event: "request.escalated_to_nobody", requestId: row.id, venueId: row.venueId }, "request.escalated_to_nobody");
    } else if (!emailDeferred) {
      try {
        emailedAdmins = await sendEscalationEmails(db, { row, roomName, admins, reason, escalatedAt }, now, deps, send);
        if (emailedAdmins === admins.length) {
          await db.update(requests).set({ escalationEmailedAt: now }).where(eq(requests.id, row.id));
        }
      } catch (error: unknown) {
        fail({ requestId: row.id, step: "email", error });
      }
    }

    deps.logger?.info(
      { event: "request.escalated", requestId: row.id, venueId: row.venueId, reason, admins: admins.length, emailDeferred },
      "request.escalated",
    );
    escalated.push({
      request: serializeRequest(row, roomName),
      reason,
      notificationIds,
      recipientUserIds: admins.map((admin) => admin.id),
      emailedAdmins,
      emailDeferred,
    });
  }

  return { escalated, failed };
}

/** One row the email pass tried without a throw. `marked` is whether its
 *  email went to every duty admin and the row was marked sent; a send that
 *  failed (sendEmail answers false) leaves it unmarked, to be tried again,
 *  and is not an email that went (#495, F-A). */
export interface EscalationEmailSent {
  readonly requestId: string;
  readonly venueId: string;
  readonly emailedAdmins: number;
  readonly marked: boolean;
}

/** The emails quiet hours held back: every escalated request whose email
 *  has not left and that is still waiting on somebody (nobody has taken it,
 *  or its relief has not), at a venue with somebody to tell, sent once the venue's quiet hours have ended. The claim
 *  is the conditional UPDATE of escalation_emailed_at; the message key is
 *  the same one the escalation pass uses, so a message never goes twice. */
export async function runEscalationEmailPass(
  db: Database,
  deps: EscalationPassDeps = {},
): Promise<readonly EscalationEmailSent[]> {
  const now = deps.now ?? new Date();
  const send = deps.send ?? sendEmail;

  const waiting = await db
    .select()
    .from(requests)
    .where(and(
      isNotNull(requests.escalatedAt),
      isNull(requests.escalationEmailedAt),
      or(unownedAndCurrent(requests.escalatedAt, now.getTime()), eq(requests.state, "handed-over")),
      venueHasSomebodyToTell(),
    ))
    .limit(100);

  const sent: EscalationEmailSent[] = [];
  const failures: EscalationEmailFailed[] = [];
  const hoursByVenue = new Map<string, VenueHours>();
  for (const row of waiting) {
    const escalatedAt = row.escalatedAt;
    if (escalatedAt === null) continue;
    // Each row on its own (T-768): one that throws leaves its mark unset, so
    // a later pass tries it again, and costs no other row its email.
    try {
      const hours = await venueHoursOf(db, row.venueId, hoursByVenue);
      if (isQuietAt(now, hours)) continue;

      // Send first, mark after: each email is keyed per request and person in
      // email_sends, so a second process sends nothing twice, and a send that
      // failed is tried again on the next pass instead of being marked done.
      const roomName = await roomNameFor(db, row.roomId);
      const admins = await dutyAdminsFor(db, row.venueId, hours.settings);
      const reason: EscalationReason = row.state === "handed-over" ? "handover" : "unowned";
      const emailedAdmins = await sendEscalationEmails(db, { row, roomName, admins, reason, escalatedAt }, now, deps, send);
      const marked = admins.length > 0 && emailedAdmins === admins.length;
      if (marked) {
        await db.update(requests).set({ escalationEmailedAt: now }).where(and(eq(requests.id, row.id), isNull(requests.escalationEmailedAt)));
      }
      deps.logger?.info(
        { event: "request.escalation_emailed", requestId: row.id, venueId: row.venueId, admins: admins.length, emailedAdmins },
        "request.escalation_emailed",
      );
      sent.push({ requestId: row.id, venueId: row.venueId, emailedAdmins, marked });
    } catch (error: unknown) {
      failures.push(new EscalationEmailFailed(row.id, error));
      deps.logger?.warn({ err: error, requestId: row.id }, "request escalation email failed");
    }
  }
  // Every row was tried; the pass fails if any one did, so the sweep reports it.
  if (failures.length > 0) throw new EscalationEmailPassIncomplete(failures, sent);
  return sent;
}
