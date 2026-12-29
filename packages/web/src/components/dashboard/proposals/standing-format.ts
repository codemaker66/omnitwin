import type { DepositRequestView, DeskDeposit, ScheduleStanding, StandingPart } from "@omnitwin/types";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { countedWords, leftOf, longDay, partOn, type ReadBy } from "../../proposal/standing-words.js";

// ---------------------------------------------------------------------------
// The agreed payments beside what is on record, in the office's words: in the
// money panel, on the desk's row and beside Archive. What is due stands out by
// its words. None of them is a reproach.
// ---------------------------------------------------------------------------

const money = (minor: number): string => formatMinorAsCurrency(minor, "GBP");

/** How one payment stands. `stands` is said with weight: that it is paid, or what of it is due. */
export interface PartLine {
  readonly what: string;
  readonly stands: string | null;
  readonly rest: string | null;
}

export function partLine(shown: StandingPart, { today, recordedByVenue }: ReadBy): PartLine {
  const part = partOn(shown, today);
  const what = `${part.name} · ${money(part.amountMinor)}`;
  if (part.state === "paid") return { what, stands: "paid", rest: null };
  const held = part.heldMinor === 0 ? null : `${money(part.heldMinor)} on record`;
  if (part.state === "off") return { what, stands: null, rest: held ?? "none of it on record" };
  const day = longDay(part.dueOn);
  const onTheYes = part.on !== "acceptance" ? "" : recordedByVenue ? ", when the acceptance was recorded" : ", when it was accepted";
  if (part.state === "due") {
    const since = !part.dayKept ? `due, counted from the event's day: ${day}`
      : `due ${part.dueOn === today ? `today, ${day}` : `since ${day}`}${onTheYes}`;
    return { what, stands: `${money(leftOf(part))} ${since}`, rest: held };
  }
  const when = part.state === "no_day" ? countedWords(part, "the event") : `by ${day}`;
  return { what, stands: null, rest: held === null ? when : `${when}, ${held}` };
}

/** What stands under them: what is held of it all, and what a reader has to know of the event's day. */
export function standingNotes({ parts, totalMinor, heldMinor, overMinor, goingAhead, agreedForDay, eventDay }: ScheduleStanding): readonly string[] {
  const over = overMinor > 0 ? [`${money(overMinor)} more than was agreed is on record.`] : [];
  if (!goingAhead) {
    return [`This event is not going ahead, so nothing more is counted as due. ${heldMinor === 0 ? "Nothing" : money(heldMinor)} is on record.`, ...over];
  }
  const sum = heldMinor >= totalMinor ? "The venue has all of it on record." : `${heldMinor === 0 ? "Nothing" : money(heldMinor)} of ${money(totalMinor)} is on record.`;
  // Only a payment that counts from the event could have been expected to move with it.
  const kept = parts.some(({ on, dayKept }) => dayKept && (on === "before_event" || on === "after_event"));
  const moved = kept && agreedForDay !== null && eventDay !== null && agreedForDay !== eventDay
    ? [`The event is on ${longDay(eventDay)} now. These days were agreed for ${longDay(agreedForDay)} and stay as they are.`] : [];
  return [sum, ...over, ...moved];
}

/** What of the agreed payments is not on record, for whoever is about to file the proposal; null where nothing is missing or nothing more is asked for. */
export function notOnRecordWords(standing: ScheduleStanding | null): string | null {
  if (standing?.goingAhead !== true || standing.heldMinor >= standing.totalMinor) return null;
  return `${money(standing.totalMinor - standing.heldMinor)} of the agreed payments is not on record here.`;
}

/** The first payment that is not wholly held: what somebody writing money down is most likely holding. */
export function dueNextMinor(standing: ScheduleStanding | undefined): number | null {
  if (standing?.goingAhead !== true) return null;
  const next = standing.parts.find((part) => leftOf(part) > 0);
  return next === undefined ? null : leftOf(next);
}

/** Beside a card request, or the form that asks for one: the deposit that was agreed, where the section does not say it by itself. */
export function agreedDepositWords(standing: ScheduleStanding | undefined, request: DepositRequestView | null, askedBefore: boolean): string | null {
  const first = standing?.depositFirst === true ? standing.parts[0] : undefined;
  if (first === undefined) return null;
  const amount = money(first.amountMinor);
  const whole = leftOf(first) === 0;
  if (request !== null) {
    if (whole && request.state === "requested") return `The agreed deposit of ${amount} is on record already, and this request still stands.`;
    return request.amountMinor === first.amountMinor ? null : `${amount} was agreed as the deposit. This request is for ${money(request.amountMinor)}.`;
  }
  if (first.heldMinor === 0) return `${amount} was agreed as the deposit.`;
  return `${askedBefore ? "" : "No card request was made. "}${whole ? `${amount} is on record for the agreed deposit.` : `${money(first.heldMinor)} of the agreed deposit of ${amount} is on record.`}`;
}

/** On the row, behind the deposit: "£4,667.35 due since 6 April", and, where more has come due after it, "£7,889.80 due, £4,667.35 of it since 6 April". */
export function rowDue(deposit: DeskDeposit | null, today: string): string | null {
  if (deposit?.dueSince === undefined) return null;
  const { currency, dueSince } = deposit;
  const sum = (minor: number): string => formatMinorAsCurrency(minor, currency).replace(/\.00$/u, "");
  const { minor, day, sinceMinor } = dueSince;
  if (day === null) return `${sum(minor)} due`;
  const since = day === today ? "today" : `since ${longDay(day).replace(` ${today.slice(0, 4)}`, "")}`;
  return sinceMinor === minor ? `${sum(minor)} due ${since}` : `${sum(minor)} due, ${sum(sinceMinor)} of it ${since}`;
}
