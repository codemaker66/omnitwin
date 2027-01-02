import type { DepositRequestView, DeskDeposit, ScheduleStanding, StandingPart } from "@omnitwin/types";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { countedWords, leftOf, longDay, type ReadBy } from "../../proposal/standing-words.js";

// ---------------------------------------------------------------------------
// The agreed payments beside what is on record, in the office's words: in the
// money panel, on the desk's row and beside Archive. What is due stands out by
// its words, and goes by the day that the API read it for (standing-words.ts).
// None of them is a reproach.
// ---------------------------------------------------------------------------

const money = (minor: number): string => formatMinorAsCurrency(minor, "GBP");

/** How one payment stands. `stands` is said with weight: that it is paid, or what of it is due. */
export interface PartLine {
  readonly what: string;
  readonly stands: string | null;
  readonly rest: string | null;
}

/** The payments that money on its way will go to, as money that has come does: to the first that is not whole yet, and what is over to the next. */
export function partsReached(parts: readonly StandingPart[], onItsWay: readonly number[]): ReadonlySet<StandingPart> {
  let left = onItsWay.reduce((sum, minor) => sum + minor, 0);
  const reached = new Set<StandingPart>();
  for (const part of parts) {
    if (left <= 0) break;
    if (leftOf(part) <= 0) continue;
    reached.add(part);
    left -= leftOf(part);
  }
  return reached;
}

/** `reached`: a bank payment for it is on its way, so what is due of it is said without weight. */
export function partLine(part: StandingPart, { today, recordedByVenue }: ReadBy, reached = false): PartLine {
  const what = `${part.name} · ${money(part.amountMinor)}`;
  if (part.state === "paid") return { what, stands: "paid", rest: null };
  const held = part.heldMinor === 0 ? null : `${money(part.heldMinor)} on record`;
  if (part.state === "off") return { what, stands: null, rest: held ?? "none of it on record" };
  const day = longDay(part.dueOn);
  const counted = countedWords(part, "the event");
  const onTheYes = part.on !== "acceptance" ? "" : recordedByVenue ? ", when the acceptance was recorded" : ", when it was accepted";
  if (part.state === "due") {
    // Nobody was told the day of one that is only counted, so none is said.
    const since = !part.dayKept ? `due now, ${counted}` : `due ${part.dueOn === today ? `today, ${day}` : `since ${day}`}${onTheYes}`;
    const due = `${money(leftOf(part))} ${since}`;
    return reached ? { what, stands: null, rest: held === null ? due : `${due}, ${held}` } : { what, stands: due, rest: held };
  }
  const when = part.state === "no_day" ? counted : `by ${day}`;
  return { what, stands: null, rest: held === null ? when : `${when}, ${held}` };
}

/** What stands under them: what is held of it all, each bank payment that is on its way, and what a reader has to know of the event's day. */
export function standingNotes({ parts, totalMinor, heldMinor, overMinor, goingAhead, agreedForDay, eventDay }: ScheduleStanding, onItsWay: readonly number[] = []): readonly string[] {
  const settling = onItsWay.map((minor) => `A bank payment of ${money(minor)} is on its way. It is not counted here yet.`);
  const over = overMinor > 0 ? [`${money(overMinor)} more than was agreed is on record.`] : [];
  if (!goingAhead) {
    return [`This event is not going ahead, so nothing more is counted as due. ${heldMinor === 0 ? "Nothing" : money(heldMinor)} is on record.`, ...over, ...settling];
  }
  const sum = heldMinor >= totalMinor ? "The venue has all of it on record." : `${heldMinor === 0 ? "Nothing" : money(heldMinor)} of ${money(totalMinor)} is on record.`;
  // Only a payment that counts from the event could have been expected to move with it.
  const kept = parts.some(({ on, dayKept }) => dayKept && (on === "before_event" || on === "after_event"));
  const moved = kept && agreedForDay !== null && eventDay !== null && agreedForDay !== eventDay
    ? [`The event is on ${longDay(eventDay)} now. These days were agreed for ${longDay(agreedForDay)} and stay as they are.`] : [];
  return [sum, ...over, ...settling, ...moved];
}

/** What of the agreed payments is not on record, for whoever is about to file the proposal; null where nothing is missing or nothing more is asked for. */
export function notOnRecordWords(standing: ScheduleStanding | null): string | null {
  if (standing?.goingAhead !== true || standing.heldMinor >= standing.totalMinor) return null;
  return `${money(standing.totalMinor - standing.heldMinor)} of the agreed payments is not on record here.`;
}

/** What is left of a sum once the client's bank payments on their way have come; null where that is nothing. */
export function toComeBeside(minor: number, onItsWay: readonly number[]): number | null {
  const left = onItsWay.reduce((sum, one) => sum - one, minor);
  return left > 0 ? left : null;
}

/** The first payment that is not wholly held, less what is on its way: what somebody writing money down is most likely holding. */
export function dueNextMinor(standing: ScheduleStanding | undefined, onItsWay: readonly number[] = []): number | null {
  if (standing?.goingAhead !== true) return null;
  const next = standing.parts.find((part) => leftOf(part) > 0);
  return next === undefined ? null : toComeBeside(leftOf(next), onItsWay);
}

/** The most that a request for this sum can still bring in: what is left of the first payment, where it is for that one's own sum, and else of
 *  them all. No bound where no payments were agreed. */
export function leftForRequest(standing: ScheduleStanding | undefined, amountMinor: number): number {
  if (standing === undefined) return Infinity;
  const [first] = standing.parts;
  return first?.amountMinor === amountMinor ? leftOf(first) : standing.totalMinor - standing.heldMinor;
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

/** "6 April", and "today" or "since 6 April": the year only where it is not this one. */
const dayOnRow = (day: string, today: string): string => longDay(day).replace(` ${today.slice(0, 4)}`, "");
const sinceOnRow = (day: string, today: string): string => (day === today ? "today" : `since ${dayOnRow(day, today)}`);

/** On the row, behind the first payment's sum: " by 29 April", " due today", " due since 29 April", by its own day and in the words that
 *  the others have there. Null where nothing says when, or nothing is asked for. */
export function rowFirstDue({ first }: DeskDeposit): string | null {
  switch (first?.state) {
    case "due": return first.dayKept && first.dueOn !== null ? ` due ${sinceOnRow(first.dueOn, first.today)}` : " due";
    case "later": return first.dueOn === null ? null : ` by ${dayOnRow(first.dueOn, first.today)}`;
    case "no_day": return ` due ${countedWords(first, "the event")}`;
    default: return null;
  }
}

/** On the row, behind the deposit: "£4,667.35 due since 6 April", and, where more has come due after it, "£7,889.80 due, £4,667.35 of it since 6 April". */
export function rowDue(deposit: DeskDeposit | null): string | null {
  if (deposit?.dueSince === undefined) return null;
  const { currency, dueSince } = deposit;
  const sum = (minor: number): string => formatMinorAsCurrency(minor, currency).replace(/\.00$/u, "");
  const { minor, day, sinceMinor, today } = dueSince;
  if (day === null) return `${sum(minor)} due`;
  const since = sinceOnRow(day, today);
  return sinceMinor === minor ? `${sum(minor)} due ${since}` : `${sum(minor)} due, ${sum(sinceMinor)} of it ${since}`;
}
