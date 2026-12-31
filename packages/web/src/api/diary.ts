import { z } from "zod";
import {
  BOOKING_CHANGED_SINCE_SEEN,
  BOOKING_MOVED_AGAIN,
  BookingChangedSinceSeenSchema,
  BookingMovedAgainSchema,
  BookingSchema,
  BroughtAlongSchema,
  CalendarResponseSchema,
  DayLeftBehindSchema,
  DiaryAckResequenceSchema,
  PromotionDraftSchema,
  bookingFieldsChangedSinceSeen,
  type Booking,
  type BookingChangedSinceSeen,
  type BookingMovedAgain,
  type BookingSeen,
  type BringAlongInput,
  type BroughtAlong,
  type PromotionDraft,
  type BookingLostReason,
  type BookingState,
  type BookViewingInput,
  type CalendarResponse,
  type ConvertEnquiryInput,
  type CreateBookingInput,
  type DayLeftBehind,
  type DiaryCommandAck,
  type TransitionHoldInput,
} from "@omnitwin/types";
import { refusedSeenAsUnknownField } from "./as-seen.js";
import { ApiError, api } from "./client.js";
import { reportFailure } from "../observability/failure-reports.js";
import { sendCommandViaChannelOrRest, sendViaChannelOrRest } from "../pages/diary/lib/diary-command-channel.js";

// ---------------------------------------------------------------------------
// Diary API client (T-493). One read model for every calendar view, plus the
// Board's move mutation. Responses are Zod-validated against the shared
// schemas — the same objects the server parsed on its way out.
// ---------------------------------------------------------------------------

export function calendarPath(venueId: string, fromIso: string, toIso: string): string {
  return `/calendar?${new URLSearchParams({ venueId, from: fromIso, to: toIso }).toString()}`;
}

export async function getCalendar(
  venueId: string,
  fromIso: string,
  toIso: string,
  signal?: AbortSignal,
): Promise<CalendarResponse> {
  return api.get(calendarPath(venueId, fromIso, toIso), CalendarResponseSchema, signal);
}

const EnquiryBookingsSchema = z.array(BookingSchema);

/** An enquiry's own live bookings, wherever they are: the Enquiries desk
 *  reads where the enquiry stands in the Diary. */
export async function listEnquiryBookings(enquiryId: string, signal?: AbortSignal): Promise<readonly Booking[]> {
  const params = new URLSearchParams({ enquiryId });
  return api.get(`/bookings?${params.toString()}`, EnquiryBookingsSchema, signal);
}

/** The drafted email for a hold that has become 1st option. Composed by the
 *  server for the person reading it; nothing is sent by asking for it. */
export async function getPromotionDraft(bookingId: string, signal?: AbortSignal): Promise<PromotionDraft> {
  return api.get(`/bookings/${encodeURIComponent(bookingId)}/promotion-draft`, PromotionDraftSchema, signal);
}

export interface MoveBookingPatch {
  readonly spaceId?: string;
  readonly startsAt?: string;
  readonly endsAt?: string;
}

/** How long a booking write's REST request may take, counted from when that
 *  request starts; it is aborted at the bound. A command sent on the Diary's
 *  live channel has its own wait for an ack, which this does not shorten, and
 *  its REST retry gets the whole bound (the When ribbon bounds its own moves). */
export interface BookingRequestBound {
  readonly restTimeoutMs: number;
}

/** A write nobody bounds more tightly gives up on its request after this
 *  long, so the page never waits for ever on an answer that is not coming. */
const WRITE_BOUND: BookingRequestBound = { restTimeoutMs: 30_000 };

export async function moveBooking(bookingId: string, patch: MoveBookingPatch, bound?: BookingRequestBound): Promise<Booking> {
  // A move IS an update whose patch is the space/time subset — one code
  // path, one envelope shape (reviewer P2, T-537).
  return updateBooking(bookingId, patch, bound);
}

/** Runs a REST request bounded from its own start: aborted `restTimeoutMs`
 *  after it set out if it has not answered by then. */
function boundedFromStart<T>(bound: BookingRequestBound, send: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(); }, bound.restTimeoutMs);
  return send(controller.signal).finally(() => { clearTimeout(timer); });
}

export interface EditBookingPatch extends MoveBookingPatch {
  readonly title?: string;
  readonly eventType?: string | null;
  readonly rank?: number;
  readonly jointFlag?: boolean;
  readonly decisionAt?: string;
  readonly ownerUserId?: string;
  readonly nextAction?: string;
  readonly nextActionDueAt?: string;
  /** The booking's own note; null erases it (T-619). */
  readonly notes?: string | null;
  /** The floor plan attached to this booking, or null to detach it. The API
   *  has always accepted this (UpdateBookingSchema → updateBookingCore, which
   *  verifies the event belongs to the booking's venue); nothing in the client
   *  ever sent it, so the Diary and the planner stayed strangers. */
  readonly eventId?: string | null;
  /** What the person saw of exactly the fields this changes (the owner's
   *  decision of 5 December 2026). Sent by updateBookingAsSeen, which copes
   *  with an API from before it. */
  readonly seen?: BookingSeen;
}

/**
 * @param commandId The create's identity on the server's ledger. A person
 *   pressing Save again on the same booking after a failure nobody answered
 *   passes the id of the first attempt, so a create that did land replays
 *   instead of making a second hold (hallkeeper-web-8). Minted when absent.
 */
export async function createBooking(input: CreateBookingInput, commandId?: string): Promise<Booking> {
  // T-538: the REST fallback carries the SAME commandId as an
  // Idempotency-Key, so a channel attempt and its retry are ONE operation
  // to the server's ledger — a committed-but-unacked create replays
  // instead of duplicating.
  return sendViaChannelOrRest(
    (id) => ({ kind: "booking.create", commandId: id, payload: input }),
    (id) => boundedFromStart(WRITE_BOUND, (signal) =>
      api.post("/bookings", input, undefined, BookingSchema, { idempotencyKey: id, signal })),
    commandId,
  );
}

/** Hears what still carries the day a moved booking left (T-948), or null when
 *  nothing does. It is not called where the API says nothing of it: one from
 *  before, a change of nothing but the title, somebody who may not read a deal. */
export type HearsLeftBehind = (left: DayLeftBehind | null) => void;

/** What was left behind is beside the booking, never instead of it: a word of
 *  it that this page cannot read is passed over, and the move is saved. */
const UpdateReplySchema = z.object({
  data: BookingSchema,
  leftBehind: DayLeftBehindSchema.nullable().optional().catch(undefined),
});

interface UpdateOutcome {
  readonly booking: Booking;
  readonly leftBehind: DayLeftBehind | null | undefined;
}

/** @param commandId The change's identity on the server's record: asked for
 *   again under the id it first went with, a change that did land is answered
 *   with what it did, and never refused over itself. Minted when absent. */
export async function updateBooking(
  bookingId: string,
  patch: EditBookingPatch,
  bound: BookingRequestBound = WRITE_BOUND,
  commandId?: string,
  hears?: HearsLeftBehind,
): Promise<Booking> {
  const { booking, leftBehind } = await sendCommandViaChannelOrRest<UpdateOutcome>(
    (id) => ({ kind: "booking.update", commandId: id, bookingId, payload: patch }),
    (id) => boundedFromStart(bound, (signal) =>
      api.patch(`/bookings/${bookingId}`, patch, UpdateReplySchema, { idempotencyKey: id, signal, keepEnvelope: true }))
      .then((reply) => ({ booking: reply.data, leftBehind: reply.leftBehind })),
    (ack) => ack.booking === undefined ? undefined : { booking: ack.booking, leftBehind: ack.leftBehind },
    commandId,
  );
  if (leftBehind !== undefined) hears?.(leftBehind);
  return booking;
}

/** Brings the dates of the records it names along with a moved booking, each
 *  only where it still says the day the booking left. Asked again with the
 *  same words, it is done once. */
export async function bringDatesAlong(bookingId: string, asked: BringAlongInput): Promise<BroughtAlong> {
  return boundedFromStart(WRITE_BOUND, (signal) =>
    api.post(`/bookings/${encodeURIComponent(bookingId)}/bring-along`, asked, undefined, BroughtAlongSchema, { signal }));
}

/** Where the booking stands now, when dates were not brought along because it
 *  has been moved again, put back or let go. Null for any other failure. */
export function movedAgain(caught: unknown): BookingMovedAgain | null {
  if (!(caught instanceof ApiError) || caught.code !== BOOKING_MOVED_AGAIN) return null;
  const told = BookingMovedAgainSchema.safeParse(caught.details);
  // One that this page cannot read says where it stands to nobody: it is a refusal like any other, and nothing was changed.
  return told.success ? told.data : null;
}

/** A hold that became 1st option because another left its date. */
export interface PromotedHold {
  readonly id: string;
  readonly title: string;
}

export interface TransitionOutcome {
  readonly booking: Booking;
  /** Every hold now 1st option on a date this booking left: the API
   *  resequences the ladder when a hold goes (`resequence.promotedToFirst`). */
  readonly promotedToFirst: readonly PromotedHold[];
}

const TransitionReplySchema = z.object({
  data: BookingSchema,
  resequence: DiaryAckResequenceSchema.optional(),
});

function promotions(resequence: z.infer<typeof DiaryAckResequenceSchema> | undefined): readonly PromotedHold[] {
  return (resequence?.promotedToFirst ?? []).map((hold) => ({ id: hold.id, title: hold.title }));
}

function outcomeFromAck(ack: DiaryCommandAck): TransitionOutcome | undefined {
  return ack.booking === undefined ? undefined : { booking: ack.booking, promotedToFirst: promotions(ack.resequence) };
}

export async function transitionBooking(
  bookingId: string,
  toState: BookingState,
  note?: string,
  /** A booking made provisional carries the hold's details (roadmap N3). */
  hold?: TransitionHoldInput,
  /** Why a booking marked lost was lost, when the person said (migration
   *  0100). Only a move to "lost" takes one; the API refuses it otherwise. */
  lostReason?: BookingLostReason,
  /** The standing, room and hours the step was pressed on, and what was seen
   *  of each hold detail given. An API from before it drops the key. */
  seen?: BookingSeen,
  /** The step's identity on the server's record, as updateBooking's. */
  commandId?: string,
  /** Why a booking is confirmed without all that its venue asks for (T-1116).
   *  Only a move to "ink" takes one. */
  exceptionReason?: string,
): Promise<TransitionOutcome> {
  return sendCommandViaChannelOrRest(
    (id) => ({ kind: "booking.transition", commandId: id, bookingId, payload: { toState, note, hold, lostReason, seen, exceptionReason } }),
    (id) => boundedFromStart(WRITE_BOUND, (signal) =>
      api.post(`/bookings/${bookingId}/transition`, { toState, note, hold, lostReason, seen, exceptionReason }, undefined, TransitionReplySchema, {
        idempotencyKey: id,
        keepEnvelope: true,
        signal,
      })).then((reply) => ({ booking: reply.data, promotedToFirst: promotions(reply.resequence) })),
    outcomeFromAck,
    commandId,
  );
}

/** @param commandId The hold's identity on the server's record, as
 *   createBooking's: asked for again, a hold that was made is given back. */
export async function convertEnquiry(input: ConvertEnquiryInput, commandId: string = crypto.randomUUID()): Promise<Booking> {
  return boundedFromStart(WRITE_BOUND, (signal) =>
    api.post("/bookings/from-enquiry", input, undefined, BookingSchema, { idempotencyKey: commandId, signal }));
}

/** A viewing booked for an enquiry (migration 0100): a show-round of a room,
 *  never a hold. The API defaults its owner to the caller and its title to
 *  the enquiry's name, and refuses ROOM_NOT_CHOSEN when neither the enquiry
 *  nor the input names a room. An enquiry has one viewing in a room at a
 *  start, so the same one asked for again is given back, never a second. */
export async function bookViewing(input: BookViewingInput): Promise<Booking> {
  return boundedFromStart(WRITE_BOUND, (signal) =>
    api.post("/bookings/viewings", input, undefined, BookingSchema, { signal }));
}

/** The API's refusal of a viewing the enquiry already has in that room at
 *  that start, asked for with another end, host, title or note. */
export const VIEWING_EXISTS = "VIEWING_EXISTS";

const ViewingExistsSchema = z.object({ booking: BookingSchema });

/** Whether a failed booking of a viewing is that refusal, and the viewing
 *  that stands when the answer carries it. Null for any other failure. */
export function viewingAlreadyBooked(caught: unknown): { readonly stands: Booking | null } | null {
  if (!(caught instanceof ApiError) || caught.code !== VIEWING_EXISTS) return null;
  const told = ViewingExistsSchema.safeParse(caught.details);
  return { stands: told.success ? told.data.booking : null };
}

/** One booking as it stands. */
export async function getBooking(bookingId: string, signal?: AbortSignal): Promise<Booking> {
  return api.get(`/bookings/${encodeURIComponent(bookingId)}`, BookingSchema, signal);
}

// ---------------------------------------------------------------------------
// What the person saw (the owner's decision of 5 December 2026): a change says
// what its fields showed when the person made it, and the API refuses it when
// someone else has changed one since, with the booking as it stands.
// ---------------------------------------------------------------------------

/**
 * Saves a change that says what the person saw (`patch.seen`). A bridge for a
 * page that runs ahead of its API: the web and the API go live minutes apart,
 * in either order, and either can be rolled back alone. An API from before
 * refuses the word it does not know, and the change is sent once more as it
 * used to be, and judged as it used to be.
 *
 * Over the live socket that costs more than a second request. The API from
 * before answers the command with an error frame, on which the page closes
 * the socket: Live goes off, the change goes by request, and Live is back
 * about a second later, when the board and the tray are read again and
 * colleagues see this person leave and return. Each change does it again for
 * as long as the page meets that API. Nothing is lost or written twice: the
 * command keeps its id.
 *
 * Removed by T-896 once no page can meet an API from before: the API that
 * knows the word is live, and no rollback to one without it is planned.
 *
 * `bound` bounds each REST request as updateBooking does (the When ribbon
 * bounds its own moves), and `hears` is told what a move left behind.
 */
export async function updateBookingAsSeen(
  bookingId: string,
  patch: EditBookingPatch,
  bound?: BookingRequestBound,
  commandId?: string,
  hears?: HearsLeftBehind,
): Promise<Booking> {
  try {
    return await updateBooking(bookingId, patch, bound, commandId, hears);
  } catch (caught) {
    if (patch.seen === undefined || !refusedSeenAsUnknownField(caught)) throw caught;
    // Once per page, so its use can be counted until it is removed.
    reportFailure("seen-refused-by-an-older-api");
    const { seen: _unknownToTheOlderApi, ...asBefore } = patch;
    return updateBooking(bookingId, asBefore, bound);
  }
}

/**
 * What a refusal over a change made since says: the fields and the booking as
 * it stands. A refusal replayed from the API's record of a command (an answer
 * lost on the way and asked for again) carries only its code: the booking is
 * then read, and the fields judged against it by the API's own rule. Null for
 * any other failure.
 */
export async function changedSinceSeen(
  caught: unknown,
  bookingId: string,
  seen: BookingSeen,
  setting: Parameters<typeof bookingFieldsChangedSinceSeen>[2],
): Promise<BookingChangedSinceSeen | null> {
  if (!(caught instanceof ApiError) || caught.code !== BOOKING_CHANGED_SINCE_SEEN) return null;
  const told = BookingChangedSinceSeenSchema.safeParse(caught.details);
  if (told.success) return told.data;
  const booking = await getBooking(bookingId);
  return { fields: bookingFieldsChangedSinceSeen(booking, seen, setting), booking };
}
