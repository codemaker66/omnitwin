import { z } from "zod";
import {
  BookingSchema,
  CalendarResponseSchema,
  DiaryAckResequenceSchema,
  PromotionDraftSchema,
  type Booking,
  type PromotionDraft,
  type BookingLostReason,
  type BookingState,
  type BookViewingInput,
  type CalendarResponse,
  type ConvertEnquiryInput,
  type CreateBookingInput,
  type DiaryCommandAck,
  type TransitionHoldInput,
} from "@omnitwin/types";
import { api } from "./client.js";
import { sendCommandViaChannelOrRest, sendViaChannelOrRest } from "../pages/diary/lib/diary-command-channel.js";

// ---------------------------------------------------------------------------
// Diary API client (T-493). One read model for every calendar view, plus the
// Board's move mutation. Responses are Zod-validated against the shared
// schemas — the same objects the server parsed on its way out.
// ---------------------------------------------------------------------------

export async function getCalendar(
  venueId: string,
  fromIso: string,
  toIso: string,
  signal?: AbortSignal,
): Promise<CalendarResponse> {
  const params = new URLSearchParams({ venueId, from: fromIso, to: toIso });
  return api.get(`/calendar?${params.toString()}`, CalendarResponseSchema, signal);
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

export async function moveBooking(bookingId: string, patch: MoveBookingPatch, bound?: BookingRequestBound): Promise<Booking> {
  // A move IS an update whose patch is the space/time subset — one code
  // path, one envelope shape (reviewer P2, T-537).
  return updateBooking(bookingId, patch, bound);
}

/** Runs a REST request bounded from its own start: aborted `restTimeoutMs`
 *  after it set out if it has not answered by then. */
function boundedFromStart<T>(bound: BookingRequestBound | undefined, send: (signal: AbortSignal | undefined) => Promise<T>): Promise<T> {
  if (bound === undefined) return send(undefined);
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
    (id) =>
      api.post("/bookings", input, undefined, BookingSchema, { idempotencyKey: id }),
    commandId,
  );
}

export async function updateBooking(bookingId: string, patch: EditBookingPatch, bound?: BookingRequestBound): Promise<Booking> {
  return sendViaChannelOrRest(
    (commandId) => ({ kind: "booking.update", commandId, bookingId, payload: patch }),
    (commandId) => boundedFromStart(bound, (signal) =>
      api.patch(`/bookings/${bookingId}`, patch, BookingSchema, { idempotencyKey: commandId, signal })),
  );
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
): Promise<TransitionOutcome> {
  return sendCommandViaChannelOrRest(
    (commandId) => ({ kind: "booking.transition", commandId, bookingId, payload: { toState, note, hold, lostReason } }),
    (commandId) =>
      api.post(`/bookings/${bookingId}/transition`, { toState, note, hold, lostReason }, undefined, TransitionReplySchema, {
        idempotencyKey: commandId,
        keepEnvelope: true,
      }).then((reply) => ({ booking: reply.data, promotedToFirst: promotions(reply.resequence) })),
    outcomeFromAck,
  );
}

export async function convertEnquiry(input: ConvertEnquiryInput): Promise<Booking> {
  return api.post("/bookings/from-enquiry", input, undefined, BookingSchema);
}

/** A viewing booked for an enquiry (migration 0100): a show-round of a room,
 *  never a hold. The API defaults its owner to the caller and its title to
 *  the enquiry's name, and refuses ROOM_NOT_CHOSEN when neither the enquiry
 *  nor the input names a room. */
export async function bookViewing(input: BookViewingInput): Promise<Booking> {
  return api.post("/bookings/viewings", input, undefined, BookingSchema);
}
