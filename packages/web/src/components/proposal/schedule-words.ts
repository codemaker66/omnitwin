import { scheduleAsItStands, schedulePartNames, type Schedule, type SchedulePart } from "@omnitwin/types";
import type { PublicProposal } from "../../api/proposals.js";
import { documentMoney, standingAcceptance, venueLongDate, type StandingAcceptance } from "./proposal-document-format.js";
import { listed } from "./quote-vat.js";

// ---------------------------------------------------------------------------
// When a quote is to be paid, in the same words to the client and to the
// venue: under the total, where the client says yes, and in the agreement.
//
// A payment is said by its amount and its day, never by its share. One kept
// without a day is said by the day counted from the event's as it is now
// (scheduleAsItStands). One whose day had passed when the proposal was accepted
// is due on acceptance: that is said wherever such a day stood at the yes, with
// the day of the yes, and the payment's own is left as it was agreed. A day that
// was only counted since was not there to pass. "Passed" is by the
// venue's calendar, wherever the page is read, and is said only where the page
// knows what day to hold it against.
// ---------------------------------------------------------------------------

/** Whom the words are for: the client, or whoever reads the agreement or the desk. */
export interface Voice {
  readonly event: string;
  readonly accept: string;
}
export const TO_CLIENT: Voice = { event: "your event", accept: "you accept" };
export const OF_CLIENT: Voice = { event: "the event", accept: "the client accepts" };

/** The event's day as it stands now: null while it has none, undefined where the page was not told. */
export type EventDay = string | null | undefined;

/** What the days are held against: the day of the yes and whether the venue wrote it down, or today while there may
 *  still be one. Null where there can be none, or where its day is not known. */
export type PaymentsAsOf =
  | { readonly accepted: false; readonly day: string }
  | { readonly accepted: true; readonly byVenue: boolean; readonly day: string }
  | null;

/** The same for a version that was accepted, or an agreement made from it: nothing for any version but the one accepted now. */
export function acceptedAsOf(acceptance: StandingAcceptance | null, version: number): PaymentsAsOf {
  if (acceptance === null || acceptance.version !== version || acceptance.on === null) return null;
  return { accepted: true, byVenue: acceptance.byVenue, day: acceptance.on };
}

/** Whether a client may still say yes to a version: to the one they have, or to one still to be sent. Where they asked
 *  for changes, not to the one they asked them of. */
export function awaitsYes({ status, sentVersion, version }: { readonly status: string; readonly sentVersion: number | null; readonly version: number }): boolean {
  return status === "draft" || status === "sent" || (status === "changes_requested" && sentVersion !== null && sentVersion !== version);
}

/** The same for the version on the client's page, or in its preview. `today` is the venue's (use-venue-today.ts). */
export function proposalAsOf(proposal: Pick<PublicProposal, "status" | "accepted" | "sentVersion" | "version">, today: string): PaymentsAsOf {
  if (proposal.status === "accepted") return acceptedAsOf(standingAcceptance(proposal), proposal.version);
  return awaitsYes(proposal) ? { accepted: false, day: today } : null;
}

/** "on acceptance", "by 6 April 2027", "on the day of the event, 5 June 2027", or, while the event has no day, "14 days before your event". */
export function dueWords({ due, dueOn }: Pick<SchedulePart, "due" | "dueOn">, { event }: Voice): string {
  if (due.on === "acceptance") return "on acceptance";
  const itsDay = due.on === "before_event" && due.days === 0;
  const day = venueLongDate(dueOn);
  if (day !== null) return itsDay ? `on the day of the event, ${day}` : `by ${day}`;
  if (itsDay) return `on the day of ${event}`;
  return due.on === "date" ? `by ${due.date}` : `${String(due.days)} ${due.days === 1 ? "day" : "days"} ${due.on === "before_event" ? "before" : "after"} ${event}`;
}

/** Each payment on a line of its own: "Second payment, by 6 April 2027", and "£6,444.90". */
export function paymentLines(schedule: Schedule, eventDay: EventDay, currency: string, voice: Voice): readonly { readonly what: string; readonly amount: string }[] {
  const { parts } = scheduleAsItStands(schedule, eventDay ?? null);
  const names = schedulePartNames(parts);
  return parts.map((part, index) => ({ what: `${names[index] ?? "Payment"}, ${dueWords(part, voice)}`, amount: documentMoney(part.amountMinor, currency) }));
}

const passed = ({ dueOn }: SchedulePart, day: string): boolean => dueOn !== null && dueOn < day;

/** What was agreed of a payment whose day had passed at the yes. The day of the yes is named: beside one that the venue
 *  wrote down stands the day it was given on, too, and that is not the one meant. */
function lateAtTheYes(day: string, byVenue: boolean): string {
  const on = venueLongDate(day) ?? day;
  return byVenue
    ? `A payment whose day had passed by ${on}, when the acceptance was recorded, became due that day.`
    : `A payment whose day had passed when the proposal was accepted, on ${on}, became due that day.`;
}

/** Under the payments: what a day that has passed means, and when one that is not there yet will be. */
export function paymentNotes(schedule: Schedule, eventDay: EventDay, asOf: PaymentsAsOf, { event, accept }: Voice): readonly string[] {
  const { parts } = scheduleAsItStands(schedule, eventDay ?? null);
  // After the yes, only a day that was in what they said yes to.
  const late = asOf === null ? 0 : (asOf.accepted ? schedule.parts : parts).filter((part) => passed(part, asOf.day)).length;
  const notes: string[] = [];
  if (late > 0 && asOf?.accepted === true) notes.push(lateAtTheYes(asOf.day, asOf.byVenue));
  else if (late > 0 && parts.length === 1) notes.push(`This day has passed. If ${accept} now, the payment is due on acceptance.`);
  else if (late === 1) notes.push(`One of these days has passed. If ${accept} now, that payment is due on acceptance.`);
  else if (late > 1) notes.push(`Some of these days have passed. If ${accept} now, those payments are due on acceptance.`);
  const waiting = eventDay === null ? parts.filter(({ due, dueOn }) => due.on !== "acceptance" && dueOn === null).length : 0;
  if (waiting > 0) notes.push(`${waiting === 1 ? "The day is" : "These days are"} counted once ${event} has a date.`);
  return notes;
}

/** The payments in one breath, for whoever is about to say yes: "£3,222.45 is due on acceptance, £6,444.90 by 6 April 2027 and
 *  £3,222.45 by 22 May 2027." One whose day has passed is said by itself, in its place: "£6,444.90 is due on acceptance too: …" */
export function scheduleSentence(schedule: Schedule, eventDay: EventDay, currency: string, today: string, voice: Voice = TO_CLIENT): string {
  const { parts } = scheduleAsItStands(schedule, eventDay ?? null);
  const sentences: string[] = [];
  let together: string[] = [];
  const finish = (): void => {
    if (together.length > 0) sentences.push(`${listed(together)}.`);
    together = [];
  };
  let onAcceptance = false;
  for (const part of parts) {
    const amount = parts.length === 1 ? "All of it" : documentMoney(part.amountMinor, currency);
    if (passed(part, today)) {
      finish();
      sentences.push(`${amount} is due on acceptance${onAcceptance ? " too" : ""}: its day, ${venueLongDate(part.dueOn) ?? ""}, has passed.`);
      onAcceptance = true;
      continue;
    }
    // "£6,444.90 60 days before" would run two numbers together.
    const counted = part.due.on !== "acceptance" && part.dueOn === null;
    together.push(`${amount} ${together.length === 0 || counted ? "is due " : ""}${dueWords(part, voice)}`);
    if (part.due.on === "acceptance") onAcceptance = true;
  }
  finish();
  return sentences.join(" ");
}

/** That sentence behind the one of what a version comes to, where the client decides. Nothing where the version agrees no
 *  payments. Whenever a day that turns changes the words under the total, it changes this sentence too. */
export function paymentsBesideTotal({ schedule, eventDay, quote }: Pick<PublicProposal, "schedule" | "eventDay" | "quote">, today: string): string {
  return schedule === undefined || quote === null ? "" : ` ${scheduleSentence(schedule, eventDay, quote.currency, today)}`;
}

/** At the head of the decision, once the words of the payments have changed with the venue's day while the page was open. */
export const PAYMENT_DAY_PASSED = "A payment's day passed while this page was open. What is due now is said below.";

/** Beside the button, when that was found as it was pressed: the words the client had read were no longer the ones. */
export const YES_NOT_SENT = "A payment's day passed while this page was open, so your answer was not sent: please read above what is due now, then press Accept again.";

/** Beside the decision, when a yes was refused because the page had not shown
 *  the payments: from what it shows once the proposal has been read again. */
export function paymentsUnseenWords(shownNow: boolean): string {
  return shownNow
    ? "This page had not shown you when payments are due. It does now, above; what you typed is still here."
    : "This proposal says when payments are due, and this page cannot show it. Nothing has been accepted. Reload the page to read it, or ask the venue team if it is still not there.";
}
