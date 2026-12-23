import {
  BOOKING_CHANGED_SINCE_SEEN,
  BookingChangedSinceSeenSchema,
  EventPhaseMoveRefusalSchema,
  type BookingChangedSinceSeen,
  type BookingSeen,
  type BookingState,
  type EventPhase,
  type EventPhaseMove,
  type EventPhaseMoveBooking,
  type EventPhaseMoveChange,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { updateBookingAsSeen } from "../../../api/diary.js";
import { moveEventPhases } from "../../../api/events.js";
import { COMMAND_ACK_TIMEOUT_MS } from "../../../pages/diary/lib/live-protocol.js";
import type { BookingChange } from "./when-ribbon-copy.js";
import type { RibbonPhaseInput, RibbonPhaseWrite } from "./when-ribbon-model.js";

// ---------------------------------------------------------------------------
// The phase handles' save (goal 19 S6): the office moves a marker and the
// ribbon writes the inner boundaries as event phases. Every event the product
// makes already has its "arrival" and "breakdown" phases (two of the eight
// default phases, untimed), so a marker changes those; on such an event the
// only phase made is the key-less Setup of a booking that has none. Setup
// carries no template key (the table's CHECK constraint pins the list) and is
// matched by its name, "Setup", on the way back in. A collapsed marker writes
// its phase to zero minutes: the row stays, honest about its length.
// The save is ONE request (POST /events/:id/phase-moves), written whole or not
// at all. It names the booking the markers were planned on, as the bar showed
// it, and each phase it changes names what this planner's copy held, so the
// server refuses the whole move when the booking has moved since or someone
// else has changed one of those phases, and answers with the phases as they
// stand. Nothing can half-land, so nothing is ever put back.
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;

/** Every phase of the event as the ribbon reads it: its end worked out where
 *  it has a time. */
export function phaseInputsFor(phases: readonly EventPhase[]): readonly RibbonPhaseInput[] {
  return phases.map((phase) => {
    const startMs = phase.startsAt === null ? Number.NaN : Date.parse(phase.startsAt);
    return {
      id: phase.id,
      templateKey: phase.templateKey,
      name: phase.name,
      spaceId: phase.spaceId,
      startsAt: phase.startsAt,
      endsAt: Number.isFinite(startMs) ? new Date(startMs + phase.durationMinutes * MINUTE_MS).toISOString() : null,
    };
  });
}

/** The one request a save sends, from the planned writes, the phases as this
 *  copy holds them, and the booking the markers were planned on. Every phase
 *  changed is written into the booking's room: its own already, none yet (the
 *  Diary then carries it when the booking moves), or one the event no longer
 *  holds a booking in; a collapsed one is written
 *  to no length. Null when the plan cannot be sent whole, so that no write of
 *  it is dropped on the way: it names a phase this copy does not hold, or it
 *  makes more than one phase (a request makes one, and no event the product
 *  made needs two). */
export function ribbonPhaseMove(
  writes: readonly RibbonPhaseWrite[],
  phases: readonly EventPhase[],
  booking: EventPhaseMoveBooking,
): EventPhaseMove | null {
  const changes: EventPhaseMoveChange[] = [];
  const creates: NonNullable<EventPhaseMove["create"]>[] = [];
  for (const write of writes) {
    if (write.op === "create") {
      creates.push({
        // event_phases pins template_key to the seeded keys by a CHECK
        // constraint; setup is written key-less and found again by its name.
        templateKey: write.templateKey === "setup" ? null : write.templateKey,
        spaceId: booking.spaceId,
        name: write.name,
        startsAt: write.startsAt,
        durationMinutes: write.durationMinutes,
        opsTasksCount: 0,
        reviewGatesCount: 0,
      });
      continue;
    }
    const stored = phases.find((phase) => phase.id === write.phaseId);
    if (stored === undefined) return null;
    changes.push({
      phaseId: stored.id,
      before: { startsAt: stored.startsAt, durationMinutes: stored.durationMinutes, spaceId: stored.spaceId },
      write: {
        startsAt: write.startsAt,
        durationMinutes: write.op === "delete" ? 0 : write.durationMinutes,
        spaceId: booking.spaceId,
      },
    });
  }
  if (creates.length > 1) return null;
  const create = creates[0];
  return create === undefined ? { booking, changes } : { booking, changes, create };
}

function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return Date.parse(a) === Date.parse(b);
}

/** Whether the event, as just read, holds exactly what the move asked: each
 *  phase it changes at the time, length and room written, and the phase it
 *  makes there as a new phase (one this copy did not already hold). After a
 *  save that got no answer this says whether it landed: the server writes a
 *  move whole or not at all. */
export function ribbonMoveLanded(move: EventPhaseMove, current: readonly EventPhase[], before: readonly EventPhase[]): boolean {
  const changed = move.changes.every((change) => {
    const now = current.find((phase) => phase.id === change.phaseId);
    return now !== undefined
      && sameInstant(now.startsAt, change.write.startsAt)
      && now.durationMinutes === change.write.durationMinutes
      && now.spaceId === change.write.spaceId;
  });
  if (!changed) return false;
  const create = move.create;
  if (create === undefined) return true;
  const known = new Set(before.map((phase) => phase.id));
  return current.some((phase) => !known.has(phase.id)
    && phase.templateKey === (create.templateKey ?? null)
    && phase.name === create.name
    && sameInstant(phase.startsAt, create.startsAt ?? null)
    && phase.durationMinutes === create.durationMinutes
    && phase.spaceId === (create.spaceId ?? null));
}

/** Whether the event, as just read, stands as it did before the move: each
 *  phase it changes as this copy held it, and no new phase of the kind it
 *  makes. After a save that got no answer this says it did not land. A read
 *  that is neither this nor as asked (a colleague's save over it, or a
 *  mixture) tells nothing of the save. */
export function ribbonMoveUnwritten(move: EventPhaseMove, current: readonly EventPhase[], before: readonly EventPhase[]): boolean {
  const unchanged = move.changes.every((change) => {
    const now = current.find((phase) => phase.id === change.phaseId);
    return now !== undefined
      && sameInstant(now.startsAt, change.before.startsAt)
      && now.durationMinutes === change.before.durationMinutes
      && now.spaceId === change.before.spaceId;
  });
  if (!unchanged) return false;
  const create = move.create;
  if (create === undefined) return true;
  const known = new Set(before.map((phase) => phase.id));
  return !current.some((phase) => !known.has(phase.id)
    && phase.templateKey === (create.templateKey ?? null)
    && phase.name === create.name);
}

/** How a save ended:
 *  - "saved": written; the event's phases as saved;
 *  - "changed": nothing written, because a phase no longer read as this copy
 *    held it (a colleague's save) or the phase to make was there; the event's
 *    phases as they stand;
 *  - "booking-moved": nothing written, because the booking the markers were
 *    planned on has moved, changed room or been released since this planner
 *    read the calendar; the event's phases as they stand;
 *  - "other-booking": nothing written, because a phase it changes is held by
 *    another live booking of the event, one this planner's calendar may not
 *    show; the event's phases as they stand;
 *  - "refused": nothing written, refused for another reason (the body, the
 *    person, an event or phase gone, a room deleted), or an API from before
 *    this route that does not know it;
 *  - "unanswered": no answer in time, a lost connection, a server error or an
 *    answer that cannot be read: it may have landed. */
export type RibbonSaveOutcome =
  | { readonly kind: "saved"; readonly phases: readonly EventPhase[] }
  | { readonly kind: "changed"; readonly phases: readonly EventPhase[] }
  | { readonly kind: "booking-moved"; readonly phases: readonly EventPhase[] }
  | { readonly kind: "other-booking"; readonly phases: readonly EventPhase[] }
  | { readonly kind: "refused" }
  | { readonly kind: "unanswered" };

/** A request given an abort signal, answered at most `boundMs` later: its own
 *  answer, or `fallback()` when it fails or the bound passes first. At the
 *  bound the request is aborted, and the answer does not wait for it to heed
 *  that (a command already sent on a channel cannot be called back). */
export function withinBound<T>(run: (signal: AbortSignal) => Promise<T>, boundMs: number, fallback: () => T): Promise<T> {
  const controller = new AbortController();
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => {
      controller.abort();
      resolve(fallback());
    }, boundMs);
    run(controller.signal).then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(fallback()); },
    );
  });
}

async function sendRibbonMove(eventId: string, move: EventPhaseMove, signal: AbortSignal): Promise<RibbonSaveOutcome> {
  try {
    const saved = await moveEventPhases(eventId, move, signal);
    return { kind: "saved", phases: saved.phases };
  } catch (error) {
    if (!(error instanceof ApiError) || signal.aborted) return { kind: "unanswered" };
    if (error.status === 409) {
      const refusal = EventPhaseMoveRefusalSchema.safeParse({ error: error.message, code: error.code, details: error.details });
      if (!refusal.success) return { kind: "refused" };
      const phases = refusal.data.details.phases;
      switch (refusal.data.code) {
        case "EVENT_BOOKING_MOVED": return { kind: "booking-moved", phases };
        case "EVENT_PHASES_CHANGED":
        case "EVENT_PHASE_EXISTS": return { kind: "changed", phases };
        case "EVENT_PHASE_OTHER_BOOKING": return { kind: "other-booking", phases };
      }
    }
    if (error.status >= 400 && error.status < 500) return { kind: "refused" };
    return { kind: "unanswered" };
  }
}

/** Send the move, waiting at most `boundMs` for its answer; at the bound the
 *  request is aborted and counted as unanswered. */
export function saveRibbonMove(eventId: string, move: EventPhaseMove, boundMs: number): Promise<RibbonSaveOutcome> {
  return withinBound((signal) => sendRibbonMove(eventId, move, signal), boundMs, () => ({ kind: "unanswered" }));
}

/**
 * What the person saw of the booking a write is about, as the Diary's own
 * writes say it (BookingSeen): where the bar showed it (its hours and room),
 * the event it is on, and its standing, where this planner knows it (null
 * while a confirmation of its own has gone untold). The Diary judges the write
 * against it under the booking's lock and refuses the whole write, changing
 * nothing, when someone has changed one of these since
 * (BOOKING_CHANGED_SINCE_SEEN): a move, an Undo or a confirmation from the
 * ribbon never goes over a colleague's change. The standing, room and event are
 * named as what the write assumed, beside the hours a move changes; a
 * confirmation names all five, as the Diary's own steps do.
 */
export function ribbonSeen(
  shown: { readonly startMs: number; readonly endMs: number },
  spaceId: string,
  eventId: string,
  state: BookingState | null,
): BookingSeen {
  const place = {
    spaceId,
    eventId,
    startsAt: new Date(shown.startMs).toISOString(),
    endsAt: new Date(shown.endMs).toISOString(),
  };
  return state === null ? place : { state, ...place };
}

/** The Diary's refusal of a write made on a booking someone has changed since
 *  it was read here: what it says changed and the booking as it stands, or
 *  null where it says only its code (a refusal replayed from the Diary's record
 *  of a command whose first answer was lost). Null for any other failure. */
export function refusedAsChanged(error: unknown): { readonly told: BookingChangedSinceSeen | null } | null {
  if (!(error instanceof ApiError) || error.code !== BOOKING_CHANGED_SINCE_SEEN) return null;
  const told = BookingChangedSinceSeenSchema.safeParse(error.details);
  return { told: told.success ? told.data : null };
}

/** What changed, by the refusal's own account, for the sentence that says so:
 *  the booking taken out of the Diary (released, called off) or put on another
 *  event, whatever else changed with it (this plan has nothing of it left to
 *  move or confirm); its room; its hours; its confirmation (alone, or with
 *  either: it is then not offered for confirming where it stands); or
 *  something else (or it did not say). A change of room is told before the
 *  hours: the plan's room no longer holds the booking at all. */
export function ribbonChange(told: BookingChangedSinceSeen | null): BookingChange {
  if (told === null) return "changed";
  if (told.booking.status !== "active") return "left";
  if (told.fields.includes("eventId")) return "other-event";
  const confirmed = told.fields.includes("state") && told.booking.state === "ink";
  if (told.fields.includes("spaceId")) return confirmed ? "room-confirmed" : "room";
  if (told.fields.includes("startsAt") || told.fields.includes("endsAt")) return confirmed ? "moved-confirmed" : "moved";
  return confirmed ? "confirmed" : "changed";
}

/** Whether the change has taken the booking out of the plan's room (to another
 *  room, out of the Diary, or onto another event): the ribbon then has nothing
 *  of it to show or change in this room. */
export function changeTakesItAway(change: BookingChange): boolean {
  return change === "room" || change === "room-confirmed" || change === "left" || change === "other-event";
}

/** A write the Diary refused because the booking is not as the person saw it,
 *  and what changed: a refusal over a change made since
 *  (BOOKING_CHANGED_SINCE_SEEN, refusedAsChanged), or a booking that has left
 *  the Diary (BOOKING_NOT_ACTIVE: the Diary says so before it judges what was
 *  seen, and the person saw it active). Null for any other failure. */
export function refusedChange(error: unknown): BookingChange | null {
  const changed = refusedAsChanged(error);
  if (changed !== null) return ribbonChange(changed.told);
  return error instanceof ApiError && error.code === "BOOKING_NOT_ACTIVE" ? "left" : null;
}

/** How the booking's own write ended: moved; refused because someone changed
 *  the booking since this planner read it, or took it out of the Diary
 *  (nothing moved, nothing of theirs replaced: what changed); refused
 *  otherwise (nothing moved); or no answer in time, a lost connection or a
 *  server error (it may have moved). */
export type BookingMoveOutcome =
  | { readonly kind: "moved" }
  | { readonly kind: "changed"; readonly change: BookingChange }
  | { readonly kind: "refused"; readonly code: string }
  | { readonly kind: "unanswered" };

/** How long the booking's own write is waited for in all, for a REST request
 *  bound of `restTimeoutMs`: the live channel's own wait for an ack, then its
 *  REST retry's whole bound, and a second over. */
export function bookingMoveLimitMs(restTimeoutMs: number): number {
  return COMMAND_ACK_TIMEOUT_MS + restTimeoutMs + 1_000;
}

/** The office's own booking write, sent as the Diary sends it: on the live
 *  channel when one is open (which waits for its ack, then sends the same
 *  command by REST), or by REST, saying what the person saw (`seen`,
 *  ribbonSeen); an API from before that word is sent the move again without it
 *  (updateBookingAsSeen). The bound belongs to a request that has been sent: a
 *  REST request is aborted `restTimeoutMs` after it set out, and the channel's
 *  wait is the channel's own. The whole is waited for at most
 *  `bookingMoveLimitMs`; past that (a channel that never settles) it counts as
 *  unanswered, and nothing is aborted by it. */
export function sendBookingMove(
  bookingId: string,
  span: { readonly startsAt: string; readonly endsAt: string },
  restTimeoutMs: number,
  seen: BookingSeen,
): Promise<BookingMoveOutcome> {
  return withinBound(() => updateBookingAsSeen(bookingId, { startsAt: span.startsAt, endsAt: span.endsAt, seen }, { restTimeoutMs }).then(
    (): BookingMoveOutcome => ({ kind: "moved" }),
    (error: unknown): BookingMoveOutcome => {
      const change = refusedChange(error);
      if (change !== null) return { kind: "changed", change };
      return error instanceof ApiError && error.status >= 400 && error.status < 500
        ? { kind: "refused", code: error.code }
        : { kind: "unanswered" };
    },
  ), bookingMoveLimitMs(restTimeoutMs), (): BookingMoveOutcome => ({ kind: "unanswered" }));
}
