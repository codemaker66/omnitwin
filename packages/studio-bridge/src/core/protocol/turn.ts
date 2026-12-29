import type { TimerId } from "../../ports/index.js";
import type { BridgeRecordV1 } from "../records/types.js";
import type { WithVenue } from "./answers.js";
import { phaseOf } from "./phase.js";
import type { AskedBeside, BridgeEffect, BridgeState, Flight, LookWhy, SaveAnswer, SaveInFlight, SendInFlight } from "./state.js";
import { TIMING } from "./timing.js";

// ---------------------------------------------------------------------------
// One event's worth of work: the state as it changes, and what is asked for.
// Every way a request goes out is here, and nowhere else.
// ---------------------------------------------------------------------------

export class Turn {
  state: BridgeState;
  readonly effects: BridgeEffect[] = [];
  readonly at: string;

  constructor(state: BridgeState, at: string) {
    this.state = state;
    this.at = at;
  }

  set(patch: Partial<BridgeState>): void {
    this.state = { ...this.state, ...patch };
  }

  emit(effect: BridgeEffect): void {
    this.effects.push(effect);
  }

  /** Null stops it. A timer that is not running is not stopped again. */
  timer(id: TimerId, afterMs: number | null): void {
    const { [id]: running, ...others } = this.state.timers;
    if (afterMs === null && running === undefined) return;
    this.set({ timers: afterMs === null ? others : { ...others, [id]: afterMs } });
    this.emit({ type: "timer", id, afterMs });
  }

  running(id: TimerId): boolean {
    return this.state.timers[id] !== undefined;
  }

  look(why: LookWhy, save: SaveAnswer | null = null): void {
    const { scope } = this.state;
    if (scope !== null) this.emit({ type: "look", scope, why, save });
  }

  done(): { readonly state: BridgeState; readonly effects: readonly BridgeEffect[] } {
    const shows = phaseOf(this.state);
    const { phase, cause } = this.state;
    this.set(shows.phase === phase && shows.cause === cause ? shows : { ...shows, since: this.at });
    return { state: this.state, effects: this.effects };
  }
}

const NEW_FLIGHT = { request: null, waits: null, tries: 0, waited: 0, atOnce: 0, fresh: false, again: false, save: null, send: null } as const;

/** The number of the next request. */
function numbered(turn: Turn): number {
  const request = turn.state.requests + 1;
  turn.set({ requests: request });
  return request;
}

/** A new request, sent at once. */
export function fly(turn: Turn, what: Exclude<Flight["what"], "save" | "send">): void {
  turn.set({ flight: { ...NEW_FLIGHT, what } });
  if (what === "load") turn.set({ askedKnowing: withVenue(turn.state.record) });
  transmit(turn);
}

/** How the plan stands with its venue by this record. */
export const withVenue = (record: BridgeRecordV1 | null): WithVenue | null => (record === null ? null : { reviewStatus: record.about.reviewStatus, sentAt: record.about.sentAt });

/** A save that waits for the device to have kept its id (4.2), and how many sendings of it may be out there already with no answer. */
export function flySaveOnceKept(turn: Turn, save: SaveInFlight, tries: number): void {
  turn.set({ flight: { ...NEW_FLIGHT, tries, waits: "record", what: "save", save } });
}

/** A send that waits for the device to have kept its key: without it a page that closes would not know what to ask after. */
export function flySendOnceKept(turn: Turn, send: SendInFlight): void {
  turn.set({ flight: { ...NEW_FLIGHT, waits: "record", what: "send", send } });
}

/** Sends what the flight holds, under a new number: an answer to the old one is not waited for any more. */
export function transmit(turn: Turn, patch: Partial<Pick<Flight, "atOnce" | "fresh" | "again">> = {}): void {
  const { flight, making, scope, ref, record } = turn.state;
  if (flight === null || turn.state.ended) return;
  const request = numbered(turn);
  turn.set({ flight: { ...flight, ...patch, request, waits: null } });
  turn.timer("retry", null);
  if (turn.state.started && !turn.state.silent && !turn.running("saving-shown")) turn.timer("saving-shown", TIMING.savingShownMs);
  const make = flight.what === "make" && making !== null && record !== null
    ? { id: making.planId, venueSlug: record.about.venue.slug, spaceSlug: record.about.space.slug } : null;
  turn.emit({ type: "send", request, what: flight.what, ref: scope?.layout ?? ref, fresh: patch.fresh === true, save: flight.save, make, send: flight.send });
}

/** How long a press of "Send it now" may still leave by itself. By the time of day, because a sleeping phone's timers stand still; where that was put back meanwhile, not at all. */
export function sendableForMs({ state, at }: Turn, press: { readonly at: string } | null = state.send?.press ?? null): number {
  return press === null ? 0 : Math.max(0, TIMING.sendForMs - Math.abs(Date.parse(at) - Date.parse(press.at)));
}

/** The same request once more. A send whose time is over never leaves again: the plan is read in its place, and says whether the venue has it. */
export function askAgain(turn: Turn, patch: Parameters<typeof transmit>[1] = {}): void {
  if (turn.state.flight?.what === "send" && sendableForMs(turn) === 0) fly(turn, "load");
  else transmit(turn, patch);
}

/** No answer came: the same request again, later (4.5, first row). */
export function waitForTurn(turn: Turn, seconds: number | null): void {
  const { flight } = turn.state;
  if (flight === null) return;
  const waits = TIMING.retryWaitsS;
  turn.set({ flight: { ...flight, request: null, waits: "turn", tries: flight.tries + 1, waited: flight.waited + 1, atOnce: 0 } });
  turn.timer("retry", (seconds ?? waits[Math.min(flight.waited, waits.length - 1)] ?? 60) * 1000);
}

export function land(turn: Turn): void {
  turn.set({ flight: null });
  turn.timer("retry", null);
}

/** Nothing is out, and nothing waits for its turn: there is no request, or one that was refused and goes again once what stopped it is over. */
export const atRest = ({ flight }: Pick<BridgeState, "flight">): boolean => flight === null || (flight.request === null && flight.waits === null);

/** The question beside the flight. Only one is asked at a time, and never while the page is over. */
export function askBeside(turn: Turn, what: AskedBeside): void {
  const { scope, side, ended } = turn.state;
  if (scope === null || side !== null || ended) return;
  const request = numbered(turn);
  turn.set({ side: { request, what } });
  turn.emit({ type: "send", request, what, ref: scope.layout, fresh: false, save: null, make: null, send: null });
}

/**
 * Asks the tab that sends for what it knows. One that is looked at and hears nothing takes its place: that tab is gone,
 * or the browser has put it to sleep with the lock in its hand.
 */
export function askSender(turn: Turn): void {
  const { sender, started, visible } = turn.state;
  if (sender !== "waiting" || !started || turn.running("asked")) return;
  turn.emit({ type: "ask-sender", action: "facts", about: null });
  if (visible) turn.timer("asked", TIMING.askedMs);
}

/** Whether this tab may send for the plan. A tab that waits for the lock never does, and nor does one whose person has signed out. */
export const sends = ({ state }: Turn): boolean => state.sender !== "waiting" && !state.ended && !state.personGone;
