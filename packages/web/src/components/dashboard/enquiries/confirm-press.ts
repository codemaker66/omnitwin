import { create } from "zustand";
import { clientToTell, type BookingReadiness, type BookingSeen } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getBookingReadiness } from "../../../api/confirm-rule.js";
import { changedSinceSeen, transitionBooking } from "../../../api/diary.js";
import { noLongerConfirmed } from "../../../lib/confirm-words.js";
import { leavesUnknown } from "../../../lib/may-have-landed.js";
import type { ReadyOffer } from "./use-ready-to-confirm.js";

// ---------------------------------------------------------------------------
// The press that confirms a booking on the first screen (T-1116), and what
// became of it. It is kept outside the block that shows it: on a phone an
// enquiry opened from the list takes the list's place, and what the press did,
// or that nobody can tell yet, has to be there when they come back. Kept for
// one person at one venue, until they let go of it.
//
// A press whose answer was lost goes again under the same id, so that the
// booking is confirmed once however often it is pressed.
// ---------------------------------------------------------------------------

/** How long what the confirmation keeps is waited for before it is said without. */
const KEPT_GIVE_UP_MS = 4_000;

interface Pressed {
  /** What was on the screen as it was pressed. */
  readonly offer: ReadyOffer;
  readonly commandId: string;
}
export type ConfirmPress = Pressed & (
  | { readonly outcome: "sending" | "unheard" }
  /** `why` is the API's own sentence, null where it gave none. `calledOff`: this
   *  press had confirmed it, and it has been called off since. */
  | { readonly outcome: "refused"; readonly why: string | null; readonly calledOff: boolean }
  /** `elsewhere`: somebody had confirmed it before this press. `atOnce`: this
   *  press confirmed it, and was answered the first time it was sent. `kept` is
   *  what was read of the booking since: who confirmed it, when, on what, and
   *  who holds the room then too. Null where that could not be read. */
  | { readonly outcome: "confirmed"; readonly elsewhere: boolean; readonly atOnce: boolean; readonly kept: BookingReadiness | null }
);

const usePresses = create<{ readonly presses: Readonly<Record<string, ConfirmPress>> }>(() => ({ presses: {} }));

function put(owner: string, press: ConfirmPress | null): void {
  usePresses.setState(({ presses }) => {
    const others = Object.fromEntries(Object.entries(presses).filter(([key]) => key !== owner));
    return { presses: press === null ? others : { ...others, [owner]: press } };
  });
}

/** What became of this person's press at this venue; null when there is none to say. */
export function useConfirmPress(owner: string): ConfirmPress | null {
  return usePresses(({ presses }) => presses[owner] ?? null);
}

export function confirmPress(owner: string): ConfirmPress | null {
  return usePresses.getState().presses[owner] ?? null;
}

export function letGoOfPress(owner: string): void { put(owner, null); }

/** For tests: nobody has pressed anything. */
export function forgetPresses(): void { usePresses.setState({ presses: {} }); }

async function keptOf(bookingId: string): Promise<BookingReadiness | null> {
  try {
    return await getBookingReadiness(bookingId, AbortSignal.timeout(KEPT_GIVE_UP_MS));
  } catch {
    return null;
  }
}

/** Whether somebody else had confirmed the booking by the time this was refused. */
async function confirmedElsewhere(failure: unknown, bookingId: string, seen: BookingSeen): Promise<boolean> {
  try {
    return (await changedSinceSeen(failure, bookingId, seen, {}))?.booking.state === "ink";
  } catch {
    return false;
  }
}

/** Confirms the booking offered. Pressed again after an answer that never
 *  came, it is the same press; while one is on its way it does nothing. */
export async function confirmOffered(owner: string, offer: ReadyOffer): Promise<void> {
  const before = confirmPress(owner);
  if (before !== null && before.outcome !== "unheard") return;
  const pressed: Pressed = before === null ? { offer, commandId: crypto.randomUUID() } : { offer: before.offer, commandId: before.commandId };
  const { booking } = pressed.offer.first;
  const seen: BookingSeen = {
    state: booking.state, spaceId: booking.spaceId, eventId: booking.eventId, startsAt: booking.startsAt, endsAt: booking.endsAt,
  };
  put(owner, { ...pressed, outcome: "sending" });
  let elsewhere = false;
  try {
    const offered = pressed.offer.first.readiness.client;
    // The same press answered a second time says how the booking stands by then.
    const answered = await transitionBooking(booking.id, "ink", undefined, undefined, undefined, seen, pressed.commandId,
      // What the offer said of whom this emails, the press asks for.
      undefined, offered === undefined ? undefined : clientToTell(offered) ?? undefined);
    const since = noLongerConfirmed(answered.booking.state);
    if (since !== null) {
      put(owner, { ...pressed, outcome: "refused", ...since });
      return;
    }
  } catch (failure) {
    if (leavesUnknown(failure, before !== null)) {
      put(owner, { ...pressed, outcome: "unheard" });
      return;
    }
    elsewhere = await confirmedElsewhere(failure, booking.id, seen);
    if (!elsewhere) {
      put(owner, { ...pressed, outcome: "refused", why: failure instanceof ApiError ? failure.message : null, calledOff: false });
      return;
    }
  }
  put(owner, { ...pressed, outcome: "confirmed", elsewhere, atOnce: !elsewhere && before === null, kept: await keptOf(booking.id) });
}
