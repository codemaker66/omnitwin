import type { ClientScheduleStanding, StandingPart } from "@omnitwin/types";
import { documentMoney, venueLongDate } from "./proposal-document-format.js";

// ---------------------------------------------------------------------------
// The agreed payments beside what is on record, in words: for the client here,
// and for the office in dashboard/proposals/standing-format.ts. The API says
// where each payment stands (standingOf in the shared types), and for which day
// it worked that out, on the venue's own calendar. Every word here goes by that
// day, never by the reader's clock: a page left open over midnight says what was
// true when it was read, until it has been read again.
//
// A payment is "due since" a day only where that day was agreed. One accepted
// without a day is counted from the event's: once it is due it is said to be due
// now, and by what, with no date that nobody was told. One due on acceptance is
// never said to the client to be late. An acceptance that the venue wrote down
// counts from the day it did, as under the total (schedule-words.ts).
// ---------------------------------------------------------------------------

/** What the days are read by: the day the venue's API read them for, and whether the venue wrote the acceptance down. */
export type ReadBy = Pick<ClientScheduleStanding, "today" | "recordedByVenue">;

/** What is not held of it yet. */
export const leftOf = ({ amountMinor, heldMinor }: StandingPart): number => amountMinor - heldMinor;

/** "14 days before the event", "on the day of the event": what a payment waits for while the event has no day. */
export function countedWords({ on, days }: StandingPart, event: string): string {
  if (days === null) return "with no day yet";
  if (on === "before_event" && days === 0) return `on the day of ${event}`;
  return `${String(days)} ${days === 1 ? "day" : "days"} ${on === "after_event" ? "after" : "before"} ${event}`;
}

const money = (minor: number): string => documentMoney(minor, "GBP");
export const longDay = (day: string | null): string => venueLongDate(day) ?? day ?? "";

/** When it is due, as the client reads it behind a sum: "due by 6 April 2027". */
function whenDue(part: StandingPart, { today, recordedByVenue }: ReadBy): string {
  const day = longDay(part.dueOn);
  if (part.state === "no_day") return `due ${countedWords(part, "your event")}`;
  if (part.on === "acceptance") return `due on acceptance (${recordedByVenue ? "recorded " : ""}${day})`;
  if (part.state !== "due") return `due by ${day}`;
  if (!part.dayKept) return `due now, ${countedWords(part, "your event")}`;
  return part.dueOn === today ? `due today, ${day}` : `due since ${day}`;
}

const ASKED_FOR: readonly string[] = ["due", "later", "no_day"];

/** Behind the payment's name and amount: "received", "£1,777.55 received, £4,667.35 due by 6 April 2027". */
export function clientPartWords(part: StandingPart, by: ReadBy): string {
  if (part.state === "paid") return "received";
  const received = part.heldMinor > 0 ? `${money(part.heldMinor)} received` : "";
  if (!ASKED_FOR.includes(part.state)) return received;
  const due = whenDue(part, by);
  return received === "" ? due : `${received}, ${money(leftOf(part))} ${due}`;
}

export interface NextPayment {
  /** "Next: £4,667.35 by 6 April 2027.", "Next: £7,889.80, for the two payments that are due." */
  readonly next: string;
  readonly leftMinor: number;
  /** What to make of it where they have paid already. */
  readonly paidAlready: string;
  /** Whether the first payment is in it, the one that a booking is usually confirmed on. */
  readonly withFirst: boolean;
}

const IN_WORDS: readonly string[] = ["no", "one", "two", "three", "four", "five", "six"];

/** One with no day yet comes after all that have one. */
const byDay = (a: StandingPart, b: StandingPart): number =>
  a.dueOn === b.dueOn ? 0 : a.dueOn === null ? 1 : b.dueOn === null ? -1 : a.dueOn < b.dueOn ? -1 : 1;

/** What the client pays next: all that is due, and else the first that comes due. Null where nothing is asked for. */
export function nextPayment({ parts, ...by }: ReadBy & Pick<ClientScheduleStanding, "parts">): NextPayment | null {
  const asked = parts.filter(({ state }) => ASKED_FOR.includes(state));
  const due = asked.filter(({ state }) => state === "due");
  const named = due.length > 0 ? due : [...asked].sort(byDay).slice(0, 1);
  const [one] = named;
  if (one === undefined) return null;
  const leftMinor = named.reduce((sum, part) => sum + leftOf(part), 0);
  // Whoever has just said yes, has time yet, or was never told of the day it fell due on has nothing to tell the venue.
  const early = named.every((part) => part.state !== "due" || (part.dueOn === by.today && (part.on === "acceptance" || !part.dayKept)));
  const when = named.length > 1 ? `, for the ${IN_WORDS[named.length] ?? String(named.length)} payments that are due`
    : one.state === "later" ? ` by ${longDay(one.dueOn)}` : `, ${whenDue(one, by)}`;
  return {
    next: `Next: ${money(leftMinor)}${when}.`,
    leftMinor,
    paidAlready: `${named.length > 1 ? "If you have paid any of it already, the venue has not written that down yet" : "If you have paid it already, the venue has not written it down yet"}${early ? "." : ": please tell them."}`,
    withFirst: named.some((part) => part === parts[0]),
  };
}

/** Instead of a next payment: the event is off, or the venue has it all. */
export function clientStandingWords({ goingAhead, heldMinor, overMinor, parts }: ClientScheduleStanding): string | null {
  if (!goingAhead) {
    const held = heldMinor === 0 ? "" : ` ${money(heldMinor)} from you is on record: ask the venue what becomes of it.`;
    return `The venue has this event down as not going ahead, so nothing more is asked for here.${held}`;
  }
  if (parts.some(({ state }) => state !== "paid")) return null;
  return `The venue has all of it on record.${overMinor > 0 ? ` ${money(overMinor)} more than was agreed is on record: ask the venue about it.` : ""}`;
}

/** What the card's own section, below, has to say to somebody about to pay. */
export type CardStands = { readonly payableMinor: number } | "said below" | null;

/** How to pay what is next, and what to make of a card request that is for something else. Never a way to pay twice: with a
 *  payment on its way, that is what they are pointed to. Null where there is nothing to say of it. */
export function howToPay({ parts, goingAhead }: Pick<ClientScheduleStanding, "parts" | "goingAhead">, next: Pick<NextPayment, "leftMinor"> | null, card: CardStands): string | null {
  if (card === null || card === "said below") {
    if (next === null) return null;
    return card === null ? "Ask the venue team how to pay." : "Where your payment stands is said below.";
  }
  const { payableMinor } = card;
  const [first] = parts;
  // A request for the first payment's own sum is for that, also where another payment is of the same sum: the deposit has come some other way.
  const forDeposit = goingAhead && first?.state === "paid" && first.on !== "after_event" && payableMinor === first.amountMinor;
  if (forDeposit) return `The card request below is for the ${first.name.toLowerCase()}, which the venue has on record. Ask the venue team before you pay it.`;
  if (next === null) {
    const nothingLeft = goingAhead && parts.every(({ state }) => state === "paid");
    return nothingLeft ? `The card request below is for ${money(payableMinor)}, and nothing is left to pay. Ask the venue team before you pay it.` : null;
  }
  if (payableMinor > next.leftMinor) return `The card request below is for ${money(payableMinor)}. Ask the venue team before you pay more than ${money(next.leftMinor)}.`;
  return `You can pay ${payableMinor === next.leftMinor ? "it" : `${money(payableMinor)} of it`} by card below.`;
}
