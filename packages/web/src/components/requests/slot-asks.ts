import { COUNTABLE_REQUEST_KINDS, describeRequestKind, isClientSideRole, type EventClient, type RequestKind, type RequestUrgency, type VenueRequest } from "@omnitwin/types";
import { unsentWords } from "../../lib/unsent-words.js";
import { ASK_NOT_CONFIRMED, mintRequestKey, type AskAnswer } from "./requests-context.js";

// ---------------------------------------------------------------------------
// What a person is asking for from a Day Board slot, and has not yet been told
// the house has. Closing the slot, "Not now" and leaving the board all take the
// form away; none of them may take what was written in it, nor the key it was
// sent under. So each request is kept under its person and its booking for as
// long as the page lives (lib/unsent-words.ts), and settled there when its
// answer comes, whether or not its form is still on the page.
//
// A booking may have several: a second one can be written while the first is
// still on its way. One at most is open. One that failed after it was put away
// waits behind the slab's own button, which then says "Go on with your request".
//
// One that is written down for the client, who asked by phone, is kept the same
// way behind a button of its own: it is read by the client and the other is not,
// so neither ever turns into the other unasked.
// ---------------------------------------------------------------------------

export interface SlotAsk {
  /** Which form it is, for as long as it is written: the key below changes
   *  when what was changed since becomes a request of its own. */
  readonly id: string;
  /** One key per request: "Send it" again after a failure is the same request
   *  to the house, never a second. */
  readonly key: string;
  /** False once it is put away with "Not now": kept, not on the page. */
  readonly open: boolean;
  readonly kind: RequestKind;
  readonly urgency: RequestUrgency;
  readonly quantity: string;
  readonly detail: string;
  /** Written down for the event's client, and read by them. */
  readonly forClient: boolean;
  /** Which client, once one was chosen or it was sent for the only one. */
  readonly client: EventClient | null;
  readonly sending: boolean;
  /** A try under this key was left without a clear answer: the house may have it. */
  readonly unsure: boolean;
  /** What became of the last try, for whoever has the form in front of them. */
  readonly said: string | null;
}

export type SlotAsks = readonly SlotAsk[];
export const NO_ASKS: SlotAsks = [];

const START = { kind: "refreshments", urgency: "soon", quantity: "", detail: "" } as const;

export function newAsk(forClient = false): SlotAsk {
  const key = mintRequestKey();
  return { ...START, id: key, key, open: true, forClient, client: null, sending: false, unsure: false, said: null };
}

function isTyped(ask: SlotAsk): boolean {
  return ask.detail.trim() !== "" || ask.quantity !== "";
}

/** Whether there is anything in it to come back to. */
function isBegun(ask: SlotAsk): boolean {
  return isTyped(ask) || ask.kind !== START.kind || ask.urgency !== START.urgency || ask.client !== null || ask.sending || ask.unsure || ask.said !== null;
}

// Put away, a request holds up a reload only while it is on its way or nobody
// can tell whether it arrived: a reload would lose the key it went under.
export const slotAsks = unsentWords<SlotAsks>(
  (asks) => asks.filter((ask) => ask.sending || ask.unsure || (ask.open && isTyped(ask))).length,
  (count) => count === 1 ? "a request on a slot" : `${String(count)} requests on slots`,
);

/** What the form asks for, as the house would keep it. */
export function askedFor(ask: SlotAsk): Pick<VenueRequest, "kind" | "urgency" | "quantity" | "detail"> {
  // A number field also takes "1e2", which is a hundred: read whole, never up to its first letter.
  const quantity = Number(ask.quantity);
  return {
    kind: ask.kind,
    urgency: ask.urgency,
    quantity: COUNTABLE_REQUEST_KINDS.includes(ask.kind) && Number.isSafeInteger(quantity) && quantity > 0 ? quantity : null,
    detail: ask.detail.trim() === "" ? null : ask.detail.trim(),
  };
}

export function whatWasAsked(request: Pick<VenueRequest, "kind" | "quantity">): string {
  return request.quantity === null
    ? describeRequestKind(request.kind)
    : `${describeRequestKind(request.kind)} × ${String(request.quantity)}`;
}

/** The room the house has it for, when that is not the slot's: a request stays
 *  where it was first made, also when its booking has moved since. */
function roomElsewhere(made: Pick<VenueRequest, "roomName">, slotRoomName: string): string | null {
  return made.roomName === slotRoomName ? null : made.roomName;
}

function sentence(words: string): string {
  return `${words.replace(/[\s.]+$/u, "")}.`;
}

/** A refusal after a try left open speaks of itself alone. */
function afterATryLeftOpen(refusal: string): string {
  return `${sentence(refusal)} This try was not sent; the one before it may have been.`;
}

/** The same requests with this one changed, or added when it is not yet kept. */
export function withAsk(asks: SlotAsks, ask: SlotAsk, changes: Partial<SlotAsk>): SlotAsks {
  return asks.some((kept) => kept.id === ask.id)
    ? asks.map((kept) => (kept.id === ask.id ? { ...kept, ...changes } : kept))
    : [...asks, { ...ask, ...changes }];
}

/** Put away with "Not now": behind the others, or gone where nothing was begun. */
export function putAway(asks: SlotAsks, id: string): SlotAsks {
  const others = asks.filter((ask) => ask.id !== id);
  const away = asks.find((ask) => ask.id === id);
  return away !== undefined && isBegun(away) ? [...others, { ...away, open: false }] : others;
}

/** The one the slab's button goes on with, for the team or for the client:
 *  put away, and not on its way. */
export function waitingAsk(asks: SlotAsks, forClient = false): SlotAsk | null {
  return asks.find((ask) => !ask.open && !ask.sending && ask.forClient === forClient) ?? null;
}

/**
 * The requests once the house has answered for one of them. Made as the form
 * says it, it is gone from here. Changed since (while it was on its way, or
 * after a send whose answer was lost), the house holds it as it was first sent
 * and the change waits here as a request of its own.
 */
export function settleAsk(asks: SlotAsks, id: string, answer: AskAnswer, slotRoomName: string): SlotAsks {
  const { made } = answer;
  return asks.flatMap((ask): SlotAsks => {
    if (ask.id !== id) return [ask];
    if (made === null) {
      const refusal = answer.why !== null && ask.unsure ? afterATryLeftOpen(answer.why) : answer.why;
      return [{ ...ask, sending: false, unsure: ask.unsure || answer.unsure, said: answer.unsure ? ASK_NOT_CONFIRMED : refusal }];
    }
    const now = askedFor(ask);
    // For the client it was written down for, or for the team: never one for the other.
    const samePerson = ask.forClient ? ask.client?.id === made.requestedByUserId : !isClientSideRole(made.requestedByRole);
    if (samePerson && now.kind === made.kind && now.urgency === made.urgency && now.quantity === made.quantity && now.detail === made.detail) return [];
    const room = roomElsewhere(made, slotRoomName);
    return [{
      ...ask,
      key: mintRequestKey(),
      sending: false,
      unsure: false,
      said: `Your request for ${whatWasAsked(made)}${room === null ? "" : ` (${room})`} was sent, as it stood then. What you have changed here has not been sent. “Send it” asks for it as a second request.`,
    }];
  });
}

/**
 * A request sent again after its answer was lost is the one first made, for the
 * room the booking had then. The form closes on it as sent, so the person is
 * told which room it stands for. Null when that is the slot's own.
 */
export function madeForAnotherRoom(answer: AskAnswer, slotRoomName: string): string | null {
  const room = answer.made === null ? null : roomElsewhere(answer.made, slotRoomName);
  if (answer.made === null || room === null) return null;
  return `Your request for ${whatWasAsked(answer.made)} is for ${room}, where this booking was when it was first sent. If it is needed in ${slotRoomName}, ask for it again.`;
}

/**
 * What became of an ask, for the person who has put the form away since, or
 * closed the booking it was on: with nothing said they would think the house
 * had all of it. It names what was asked for and where, and says that it is
 * still there while it is (`kept`). Null when the house has it as it was
 * written: there is nothing to say.
 */
export function leftBehindWords(asked: string, answer: AskAnswer, earlierLeftOpen: boolean, kept: boolean): string | null {
  if (answer.made !== null) {
    return kept ? `Your request for ${asked} was sent, as it stood then. What you have changed in it since has not been sent. It is kept on the booking.` : null;
  }
  if (answer.unsure) {
    const again = kept ? " It is kept on the booking: send it again there as it is, and it will not be asked for twice." : "";
    return `No clear answer came back to your request for ${asked}, so this page cannot tell whether it was sent.${again}`;
  }
  const stays = kept ? " It is kept on the booking." : "";
  const why = answer.why === null ? "" : ` ${sentence(answer.why)}`;
  return earlierLeftOpen
    ? `Your request for ${asked} was not sent this time.${why} An earlier try may have arrived.${stays}`
    : `Your request for ${asked} was not sent.${why}${stays}`;
}
