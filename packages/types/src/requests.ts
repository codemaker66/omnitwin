import { z } from "zod";
import { UserRoleSchema, type UserRole } from "./user.js";
import { VenueIdSchema } from "./venue.js";

// ---------------------------------------------------------------------------
// Requests — the one-tap ask from the floor (Ship Friday slice 10, gate 22),
// widened by goal 19 S1 (D4) so a client may ask too.
//
// A request is a small, honest object: somebody standing in a room asked for
// something, and somebody else is going to do it. It carries WHO asked, WHAT
// they asked for, HOW urgent it is, WHERE (room, and the booking the room is
// holding), and how far the ask has travelled: sent → seen → accepted →
// underway → finished, each step stamped. Every request has a thread (goal
// 19): staff-private when the floor raised it, client-facing when a client
// did, so "Elaine has this" reaches the person who asked.
//
// Three rules are load-bearing and live here, not in a route:
//
//   AUDIENCE IS FIXED AT CREATION. The set of roles that can see a request is
//   decided once, when it is made, and stored on the row. It is never widened
//   afterwards — a request made in front of a client's caterer does not later
//   become visible to the whole house because somebody's role changed. The
//   audience is the roles that work the venue's floor, and a test in the API
//   holds it to exactly the roles canManageVenue admits, so the two cannot
//   drift apart when the role list grows.
//
//   THE LADDER ONLY CLIMBS. sent → acknowledged → accepted → underway →
//   resolved, never backwards. A handover is a step sideways that needs the
//   next person's acceptance; a finished request may be reopened, which
//   starts it again. `nextRequestState` is the single arbiter; the API
//   applies it inside the row's own UPDATE so two phones pressing at once
//   cannot both win, and the loser is told who has it.
//
//   NOTHING HERE CHANGES THE ROOM. Chairs and tables beyond the released
//   layout are a decision for the office (goal 09); the request records the
//   ask and the released count, never a new promise.
// ---------------------------------------------------------------------------

const UUID = z.uuid();

export const RequestIdSchema = UUID;
export type RequestId = z.infer<typeof RequestIdSchema>;

export const REQUEST_KINDS = [
  "refreshments",
  "temperature",
  "cleaning",
  "av",
  "access",
  "chairs",
  "tables",
  "setup",
  "other",
] as const;
export const RequestKindSchema = z.enum(REQUEST_KINDS);
export type RequestKind = z.infer<typeof RequestKindSchema>;

/** The kinds that carry a number: how many chairs, how many jugs. */
export const COUNTABLE_REQUEST_KINDS: readonly RequestKind[] = ["refreshments", "av", "chairs", "tables", "other"];

export const REQUEST_URGENCIES = ["routine", "soon", "now"] as const;
export const RequestUrgencySchema = z.enum(REQUEST_URGENCIES);
export type RequestUrgency = z.infer<typeof RequestUrgencySchema>;

export const REQUEST_STATES = [
  "sent",
  "acknowledged",
  "accepted",
  "underway",
  "handed-over",
  "resolved",
  "reopened",
] as const;
export const RequestStateSchema = z.enum(REQUEST_STATES);
export type RequestState = z.infer<typeof RequestStateSchema>;

export const REQUEST_OUTCOMES = ["done", "not_possible", "no_longer_needed", "substituted"] as const;
export const RequestOutcomeSchema = z.enum(REQUEST_OUTCOMES);
export type RequestOutcome = z.infer<typeof RequestOutcomeSchema>;

/**
 * The audience of a request made on the floor: the roles that work a venue's
 * floor, the same roles the API's canManageVenue admits and the Day Board lets
 * in. It is a list someone chose rather than "every role but the client's",
 * because a role joins the floor by decision, not by existing: when sales and
 * the event-scoped caterer joined the role list, "everyone but the client"
 * would have told them about requests they can neither open nor act on.
 * requests-state.test.ts holds this list to canManageVenue, role by role.
 */
export const STAFF_AUDIENCE_ROLES: readonly UserRole[] = ["admin", "manager", "staff", "hallkeeper"];

export function isStaffAudienceRole(role: string): boolean {
  return STAFF_AUDIENCE_ROLES.some((staffRole) => staffRole === role);
}

// --- The ladder ------------------------------------------------------------

const ALLOWED_NEXT: Readonly<Record<RequestState, readonly RequestState[]>> = {
  sent: ["acknowledged", "accepted", "resolved"],
  acknowledged: ["accepted", "resolved"],
  accepted: ["underway", "handed-over", "resolved"],
  underway: ["handed-over", "resolved"],
  // Only the person it was handed to may accept; the API holds that by the
  // row. The owner of record may hand it on again when the relief never came.
  "handed-over": ["accepted", "handed-over", "resolved"],
  resolved: ["reopened"],
  reopened: ["acknowledged", "accepted", "resolved"],
};

export type RequestTransitionCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

// --- Words people read -----------------------------------------------------

const KIND_LABELS: Readonly<Record<RequestKind, string>> = {
  refreshments: "Refreshments",
  temperature: "Room temperature",
  cleaning: "Cleaning",
  av: "Sound and screens",
  access: "Access",
  chairs: "Chairs",
  tables: "Tables",
  setup: "Room setup",
  other: "Something else",
};

const URGENCY_LABELS: Readonly<Record<RequestUrgency, string>> = {
  routine: "When you can",
  soon: "Soon",
  now: "Now",
};

const STATE_LABELS: Readonly<Record<RequestState, string>> = {
  sent: "Sent",
  acknowledged: "Seen",
  accepted: "Someone is on it",
  underway: "Underway",
  "handed-over": "Handing over",
  resolved: "Done",
  reopened: "Reopened",
};

const OUTCOME_LABELS: Readonly<Record<RequestOutcome, string>> = {
  done: "Done",
  not_possible: "Could not be done",
  no_longer_needed: "No longer needed",
  substituted: "Done another way",
};

export function describeRequestKind(kind: RequestKind): string {
  return KIND_LABELS[kind];
}

export function describeRequestUrgency(urgency: RequestUrgency): string {
  return URGENCY_LABELS[urgency];
}

export function describeRequestState(state: RequestState): string {
  return STATE_LABELS[state];
}

export function describeRequestOutcome(outcome: RequestOutcome): string {
  return OUTCOME_LABELS[outcome];
}

/** The only place a state change is judged. Same answer on the server, in the
 *  slab, and in a test — the slab greys a button the server would refuse. */
export function nextRequestState(from: RequestState, to: RequestState): RequestTransitionCheck {
  if (ALLOWED_NEXT[from].includes(to)) return { ok: true };
  if (from === to) {
    return { ok: false, reason: `This request is already marked “${describeRequestState(to)}”.` };
  }
  if (from === "resolved") return { ok: false, reason: "This request is finished." };
  return { ok: false, reason: "That is not the next step for this request." };
}

/** One line for a slab, a notification title or an email subject. */
export function summariseRequest(request: {
  readonly kind: RequestKind;
  readonly quantity: number | null;
  readonly roomName?: string | null;
}): string {
  const head = request.quantity === null
    ? describeRequestKind(request.kind)
    : `${describeRequestKind(request.kind)} × ${String(request.quantity)}`;
  const room = request.roomName ?? null;
  return room === null || room.length === 0 ? head : `${head} · ${room}`;
}

// --- The row ---------------------------------------------------------------

const IsoInstant = z.iso.datetime({ offset: true });

/** What a client wrote under a request that nobody at the venue has in hand (it
 *  is finished, or whoever had it has left the team), and that nobody there has
 *  opened yet. */
export const UnheardWordsSchema = z.object({
  /** The newest of these messages: whoever has read it has read them all. */
  messageId: UUID,
  by: z.string().min(1).max(160),
  /** What they wrote, oldest first, a line each; the end left out of more than
   *  a card can say. */
  words: z.string().min(1).max(600),
  count: z.number().int().min(1),
  /** When the first of them was written. */
  at: IsoInstant,
});
export type UnheardWords = z.infer<typeof UnheardWordsSchema>;

export const VenueRequestSchema = z.object({
  id: RequestIdSchema,
  venueId: VenueIdSchema,
  /** The booking whose slot this request belongs to; null for a request made
   *  about a room with nothing booked in it. */
  bookingId: UUID.nullable(),
  eventId: UUID.nullable(),
  roomId: UUID,
  roomName: z.string().min(1).max(200).nullable(),
  kind: RequestKindSchema,
  quantity: z.number().int().positive().max(999).nullable(),
  urgency: RequestUrgencySchema,
  detail: z.string().max(500).nullable(),
  requestedByUserId: UUID.nullable(),
  requestedByName: z.string().min(1).max(160),
  /** The role of the person who asked; "client" or "planner" for a request
   *  raised from the client's own event page. */
  requestedByRole: z.string().min(1).max(30),
  /** Fixed at creation, never widened. */
  audienceRoles: z.array(UserRoleSchema).min(1),
  ownerUserId: UUID.nullable(),
  ownerName: z.string().min(1).max(160).nullable(),
  state: RequestStateSchema,
  outcome: RequestOutcomeSchema.nullable(),
  outcomeNote: z.string().max(500).nullable(),
  /** When an unanswered "now" request reaches the venue administrator. Null
   *  when the venue has not set an escalation window. */
  escalationDueAt: IsoInstant.nullable(),
  escalatedAt: IsoInstant.nullable(),
  acknowledgedAt: IsoInstant.nullable(),
  acceptedAt: IsoInstant.nullable(),
  resolvedAt: IsoInstant.nullable(),
  /** The request's conversation (goal 19): staff-private when the floor
   *  raised it, client-facing when a client did. */
  threadId: UUID.nullable(),
  /** On a list only: who reads that conversation, and so the words a request is
   *  finished with. The asker's role does not tell it: an administrator of the
   *  platform may ask on a client's event, and the client reads that too.
   *  Absent from an older server, and where there is no conversation. */
  threadAudience: z.enum(["staff-private", "client-facing"]).optional(),
  /** A handover in flight: the named person has not yet accepted. */
  handoverToUserId: UUID.nullable(),
  handoverToName: z.string().min(1).max(160).nullable(),
  handedOverAt: IsoInstant.nullable(),
  /** When the relief must have taken it by, or it escalates (goal 19 S7).
   *  Absent from an older server; null when no handover is in flight. */
  handoverDueAt: IsoInstant.nullable().optional(),
  underwayAt: IsoInstant.nullable(),
  reopenedAt: IsoInstant.nullable(),
  /** When this round of the request began: its last reopening, else its
   *  making. A finished request that is reopened and taken again can read just
   *  as it did before (the same state, the same owner), so a step says which
   *  round it was pressed in (`expectedRoundStartedAt`). Absent from an older
   *  server, which would refuse a step that named one. */
  roundStartedAt: IsoInstant.optional(),
  /** On a list only: this request has escalated, and the person reading the
   *  list is one of those its venue's escalations go to as it is read. Absent from an older server, and
   *  wherever a request is not read for one person. */
  escalatedToYou: z.boolean().optional(),
  /** For the venue only: what its client wrote that nobody there has opened,
   *  while nobody there has it in hand; null where there is nothing. Absent
   *  from an older server. */
  clientWrote: UnheardWordsSchema.nullable().optional(),
  /** On a venue's list only, of a request its client asked for: whether that
   *  client can still open the event's page, where they read what is answered.
   *  Absent from an older server. */
  clientCanRead: z.boolean().optional(),
  /** On one request read by itself: when its booking begins, so that a board
   *  can open the day it is on. Null when it has no booking, or one that has
   *  left the diary. Absent from an older server, and from a list. */
  bookingStartsAt: IsoInstant.nullable().optional(),
  createdAt: IsoInstant,
  updatedAt: IsoInstant,
});
export type VenueRequest = z.infer<typeof VenueRequestSchema>;

/** When this round of a request began: its last reopening, else its making. */
export function requestRoundStart<Instant>(request: {
  readonly createdAt: Instant;
  readonly reopenedAt: Instant | null;
}): Instant {
  return request.reopenedAt ?? request.createdAt;
}

/** Since when a request has been waiting for somebody to take it: since it was
 *  handed over, while its relief has not taken it; else since this round of it
 *  began. Never since it was first made, once it has been reopened or handed
 *  on: "waiting 3 hours" would then say that nobody had answered for three. */
export function requestWaitingSince<Instant>(request: {
  readonly state: RequestState;
  readonly createdAt: Instant;
  readonly reopenedAt: Instant | null;
  readonly handedOverAt: Instant | null;
}): Instant {
  return request.state === "handed-over" && request.handedOverAt !== null
    ? request.handedOverAt
    : requestRoundStart(request);
}

export const RequestStatusHistoryEntrySchema = z.object({
  id: UUID,
  requestId: RequestIdSchema,
  fromState: RequestStateSchema.nullable(),
  toState: RequestStateSchema,
  actorUserId: UUID.nullable(),
  actorName: z.string().min(1).max(160),
  actorRole: z.string().min(1).max(30),
  outcome: RequestOutcomeSchema.nullable(),
  note: z.string().max(500).nullable(),
  at: IsoInstant,
});
export type RequestStatusHistoryEntry = z.infer<typeof RequestStatusHistoryEntrySchema>;

// --- What may be sent ------------------------------------------------------

/** The longest a request's own words may be: what was asked, and what is said
 *  as it finishes or is opened again. */
export const REQUEST_DETAIL_MAX = 500;
const Detail = z.string().trim().min(1).max(REQUEST_DETAIL_MAX);

export const CreateVenueRequestSchema = z.object({
  bookingId: UUID.nullish(),
  eventId: UUID.nullish(),
  roomId: UUID,
  kind: RequestKindSchema,
  quantity: z.number().int().positive().max(999).nullish(),
  urgency: RequestUrgencySchema,
  detail: Detail.nullish(),
  /** The event's client who asked by phone, when somebody at the venue writes
   *  it down for them. The request is then the client's own, in their own
   *  conversation, and the record keeps who wrote it. */
  forClientUserId: UUID.nullish(),
  /** Client-minted, so the same press replayed over a flaky phone signal
   *  returns the request that already exists instead of making a second. */
  idempotencyKey: UUID,
}).strict();
export type CreateVenueRequest = z.infer<typeof CreateVenueRequestSchema>;

/** What a client sends from their own event page: the slot, never the room
 *  (the room is the booking's), never an audience, a time or a price. */
export const ClientCreateRequestSchema = z.object({
  bookingId: UUID,
  kind: RequestKindSchema,
  quantity: z.number().int().positive().max(999).nullish(),
  urgency: RequestUrgencySchema,
  detail: Detail.nullish(),
  idempotencyKey: UUID,
}).strict();
export type ClientCreateRequest = z.infer<typeof ClientCreateRequestSchema>;

/** The state a step was pressed against (L9): a step kept while offline and
 *  replayed later carries it, and is refused if the request has moved on
 *  since, so a "Done" pressed in a cellar never closes a colleague's work. */
const ExpectedState = RequestStateSchema.optional();
/** Whose the request was when the step was pressed (L9), null for nobody's.
 *  The state's name alone cannot tell Elaine's "accepted" from Graham's, so
 *  a replayed step names the owner it was pressed against too. */
const ExpectedOwner = UUID.nullable().optional();
/** The round the step was pressed in (`roundStartedAt` as the page read it).
 *  A request finished, reopened and taken again by the same person has the
 *  same state and owner as before; only this tells an old "Done" from a new
 *  one. Sent only to a server that names rounds: an older one refuses a key
 *  it does not know. */
const ExpectedRound = IsoInstant.optional();

/** Strict on purpose: a body carrying `audienceRoles` is a 400, not a silent
 *  no-op — the audience is decided once and the caller should hear that. */
export const RequestTransitionSchema = z.discriminatedUnion("to", [
  z.object({ to: z.literal("acknowledged"), expectedState: ExpectedState, expectedOwnerUserId: ExpectedOwner, expectedRoundStartedAt: ExpectedRound }).strict(),
  z.object({ to: z.literal("accepted"), expectedState: ExpectedState, expectedOwnerUserId: ExpectedOwner, expectedRoundStartedAt: ExpectedRound }).strict(),
  z.object({ to: z.literal("underway"), expectedState: ExpectedState, expectedOwnerUserId: ExpectedOwner, expectedRoundStartedAt: ExpectedRound }).strict(),
  z.object({ to: z.literal("handed-over"), toUserId: UUID, expectedState: ExpectedState, expectedOwnerUserId: ExpectedOwner, expectedRoundStartedAt: ExpectedRound }).strict(),
  z.object({
    to: z.literal("resolved"),
    outcome: RequestOutcomeSchema,
    note: Detail.nullish(),
    expectedState: ExpectedState,
    expectedOwnerUserId: ExpectedOwner,
    expectedRoundStartedAt: ExpectedRound,
  }).strict(),
  z.object({
    to: z.literal("reopened"),
    note: Detail.nullish(),
    expectedState: ExpectedState,
    expectedOwnerUserId: ExpectedOwner,
    expectedRoundStartedAt: ExpectedRound,
  }).strict(),
]);
export type RequestTransition = z.infer<typeof RequestTransitionSchema>;

/** Goal 19 S7: an outgoing person hands every open request they hold to one
 *  named relief, who must take each one; responsibility stays with the
 *  outgoing person until then. */
export const HandoverShiftSchema = z.object({ toUserId: UUID }).strict();
export type HandoverShift = z.infer<typeof HandoverShiftSchema>;

export const HandoverShiftResultSchema = z.object({
  handedOver: z.array(z.lazy(() => VenueRequestSchema)),
  /** Requests that had moved on meanwhile and were left as they are. */
  refused: z.number().int().min(0).default(0),
  toName: z.string().min(1).max(160),
});
export type HandoverShiftResult = z.infer<typeof HandoverShiftResultSchema>;

export const RequestListQuerySchema = z.object({
  bookingId: UUID.optional(),
  roomId: UUID.optional(),
  /** "open" is the board's question: everything not yet finished. */
  status: z.enum(["open", "all"]).default("open"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** The next page: only requests made before this one, newest first. A page
   *  that comes back full may not be all of it, and what it leaves out is
   *  what has waited longest. */
  olderThan: RequestIdSchema.optional(),
}).strict();
export type RequestListQuery = z.infer<typeof RequestListQuerySchema>;

/** How many requests at the reader's own venue wait for somebody to answer
 *  them (`isWaitingFor`), for the first screen after signing in; and, of those
 *  whose client wrote with nobody to hear it, the words that have waited
 *  longest. */
export const RequestsWaitingSchema = z.object({
  count: z.number().int().min(0),
  /** Absent from an older server. */
  wrote: UnheardWordsSchema.omit({ messageId: true }).extend({
    requestId: RequestIdSchema,
    /** What was asked for, and in which room. */
    about: z.string().min(1).max(400),
    finished: z.boolean(),
  }).nullable().optional(),
});
export type RequestsWaiting = z.infer<typeof RequestsWaitingSchema>;

/** Somebody on the floor a request can be handed to, as the picker reads
 *  them (goal 19 S4): a name and a role, never the staff record. */
export const VenueHandlerSchema = z.object({
  id: UUID,
  name: z.string().min(1).max(160),
  role: UserRoleSchema,
}).strict();
export type VenueHandler = z.infer<typeof VenueHandlerSchema>;

/** A client whose account is linked to a booking's event, as the form that
 *  writes down what they asked for reads them: a name, never the account. */
export const EventClientSchema = z.object({
  id: UUID,
  name: z.string().min(1).max(160),
}).strict();
export type EventClient = z.infer<typeof EventClientSchema>;

/** A request is open until it is finished — the slab shows exactly these. */
export function isOpenRequest(request: { readonly state: RequestState }): boolean {
  return request.state !== "resolved";
}

/** Nobody has it now: nobody took it (seen or not), it was reopened, or it was
 *  handed to somebody who has not taken it yet. The board's waiting rail and
 *  the attention ring key off this. */
export function isUnownedRequest(request: { readonly state: RequestState; readonly ownerUserId: string | null }): boolean {
  return isOpenRequest(request) && (request.ownerUserId === null || request.state === "handed-over" || request.state === "reopened");
}

/** Whether its client wrote and nobody at the venue has opened it, with nobody
 *  there who has the request in hand. */
export function hasUnheardWords(request: { readonly clientWrote?: UnheardWords | null }): boolean {
  return (request.clientWrote ?? null) !== null;
}

/** Whether a request waits for this person to answer it: nobody has it, and it
 *  is not on its way to somebody else by name. One handed to a colleague is
 *  theirs to take, and stays with whoever handed it on until they do. So does
 *  one whose client wrote with nobody to hear it, for everybody. */
export function isWaitingFor(
  request: { readonly state: RequestState; readonly ownerUserId: string | null; readonly handoverToUserId: string | null; readonly clientWrote?: UnheardWords | null },
  readerId: string,
): boolean {
  return hasUnheardWords(request) || (isUnownedRequest(request) && (request.state !== "handed-over" || request.handoverToUserId === readerId));
}
