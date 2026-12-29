import type { ClientScheduleStanding, StandingPart } from "@omnitwin/types";
import { documentMoney, venueLongDate } from "./proposal-document-format.js";

// ---------------------------------------------------------------------------
// The agreed payments beside what is on record, in words: for the client here,
// and for the office in dashboard/proposals/standing-format.ts. The API says
// where each payment stands (standingOf in the shared types). A page left open
// over the venue's midnight goes by the day it is there now.
//
// A payment is "due since" a day only where that day was agreed. One accepted
// without a day is counted from the event's, and one due on acceptance is never
// said to the client to be late. An acceptance that the venue wrote down counts
// from the day it did, as under the total (schedule-words.ts): so one payment
// has one day on the whole page.
// ---------------------------------------------------------------------------

/** What the days are read by: the venue's today, and whether the venue wrote the acceptance down. */
export interface ReadBy {
  readonly today: string;
  readonly recordedByVenue: boolean;
}

/** The part as it stands on this day: one that was still to come may be due by now. */
export function partOn(part: StandingPart, today: string): StandingPart {
  return part.state === "later" && part.dueOn !== null && part.dueOn <= today ? { ...part, state: "due" } : part;
}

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
  if (!part.dayKept) return `due, counted from your event's day: ${day}`;
  return part.dueOn === today ? `due today, ${day}` : `due since ${day}`;
}

const ASKED_FOR: readonly string[] = ["due", "later", "no_day"];

/** Behind the payment's name and amount: "received", "£1,777.55 received, £4,667.35 due by 6 April 2027". */
export function clientPartWords(shown: StandingPart, by: ReadBy): string {
  const part = partOn(shown, by.today);
  if (part.state === "paid") return "received";
  const received = part.heldMinor > 0 ? `${money(part.heldMinor)} received` : "";
  if (!ASKED_FOR.includes(part.state)) return received;
  const due = whenDue(part, by);
  return received === "" ? due : `${received}, ${money(leftOf(part))} ${due}`;
}

export interface NextPayment {
  /** "Next: £4,667.35 by 6 April 2027." */
  readonly next: string;
  readonly leftMinor: number;
  /** What to make of it where they have paid already. */
  readonly paidAlready: string;
}

/** What the client pays next; null where nothing is asked for. */
export function nextPayment(parts: readonly StandingPart[], by: ReadBy): NextPayment | null {
  const part = parts.map((one) => partOn(one, by.today)).find(({ state }) => ASKED_FOR.includes(state));
  if (part === undefined) return null;
  const leftMinor = leftOf(part);
  // Whoever has just said yes, or has time yet, has nothing to tell the venue.
  const early = part.state !== "due" || (part.on === "acceptance" && part.dueOn === by.today);
  return {
    next: `Next: ${money(leftMinor)}${part.state === "later" ? ` by ${longDay(part.dueOn)}` : `, ${whenDue(part, by)}`}.`,
    leftMinor,
    paidAlready: `If you have paid it already, the venue has not written it down yet${early ? "." : ": please tell them."}`,
  };
}

/** Instead of a next payment: the event is off, or the venue has it all. */
export function clientStandingWords({ goingAhead, heldMinor, overMinor, parts }: ClientScheduleStanding): string | null {
  if (!goingAhead) {
    const held = heldMinor === 0 ? "" : ` ${money(heldMinor)} from you is on record: ask the venue what becomes of it.`;
    return `The venue has this event down as not going ahead, so nothing more is asked for here.${held}`;
  }
  if (parts.some(({ state }) => state !== "paid")) return null;
  return `The venue has all of it on record.${overMinor > 0 ? ` ${money(overMinor)} more than was agreed is on record.` : ""}`;
}

/** What the card's own section, below, has to say to somebody about to pay. */
export type CardStands = { readonly payableMinor: number } | "said below" | null;

/** How to pay it. Never a way to pay twice: with a card payment on its way, that is what they are pointed to. */
export function howToPay(leftMinor: number, card: CardStands): string {
  if (card === "said below") return "Where your card payment stands is said below.";
  if (card === null) return "Ask the venue team how to pay.";
  return `You can pay ${card.payableMinor === leftMinor ? "it" : `${money(card.payableMinor)} of it`} by card below.`;
}
