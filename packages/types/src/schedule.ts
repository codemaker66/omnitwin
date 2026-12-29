import { z } from "zod";
import { isCalendarDate } from "./calendar-date.js";
import { formatDepositMoney } from "./deposits.js";
import { MAX_MINOR_UNIT_AMOUNT, depositFromPercent } from "./minor-units.js";

// ---------------------------------------------------------------------------
// When a quote is to be paid: the parts of its total, and the day of each.
//
// A version of a proposal can say it, and the agreement made from it copies it.
// The amounts are parts of the version's own total, a percentage always of the
// whole of it, and the last is the rest: so they come to it to the penny.
//
// The days are worked out once, as the version is saved, and then kept: a
// client accepts "by 22 May 2027", not "14 days before whatever the day may
// become". One that had passed when they accepted means on acceptance.
//
// The key is left out where nothing is agreed, never null: every version and
// agreement from before this keeps the hash it is known by.
//
// Adding to it: anything new needs its readers live a week before anything
// writes it, as these were. A new kind of share or of day closes every page of
// the release before that meets one. So does a key that a part gains, for an
// agreement: that release drops the key, the hash is then another, and it shows
// no agreement at all, though the proposal itself still opens.
// ---------------------------------------------------------------------------

export const SCHEDULE_PARTS_MAX = 6;
export const DAYS_BEFORE_MAX = 730;
export const DAYS_AFTER_MAX = 90;

const PartAmount = z.number().int().min(1).max(MAX_MINOR_UNIT_AMOUNT);
const Day = z.string().refine(isCalendarDate, "A day is written YYYY-MM-DD and is in the calendar");

/** What of the total a part is. */
export const ScheduleShareSchema = z.discriminatedUnion("of", [
  z.object({ of: z.literal("percent"), basisPoints: z.number().int().min(1).max(9_999) }),
  z.object({ of: z.literal("amount"), amountMinor: PartAmount }),
  z.object({ of: z.literal("rest") }),
]);
export type ScheduleShare = z.infer<typeof ScheduleShareSchema>;

/** When a part is due. Nought days before the event is its own day. */
export const ScheduleDueSchema = z.discriminatedUnion("on", [
  z.object({ on: z.literal("acceptance") }),
  z.object({ on: z.literal("before_event"), days: z.number().int().min(0).max(DAYS_BEFORE_MAX) }),
  z.object({ on: z.literal("after_event"), days: z.number().int().min(1).max(DAYS_AFTER_MAX) }),
  z.object({ on: z.literal("date"), date: Day }),
]);
export type ScheduleDue = z.infer<typeof ScheduleDueSchema>;

export const SchedulePartSchema = z.object({
  share: ScheduleShareSchema,
  due: ScheduleDueSchema,
  amountMinor: PartAmount,
  /** The day it was worked out to be. Null on acceptance, and while the event has none. */
  dueOn: Day.nullable(),
});
export type SchedulePart = z.infer<typeof SchedulePartSchema>;

export const ScheduleSchema = z.object({ parts: z.array(SchedulePartSchema).min(1).max(SCHEDULE_PARTS_MAX) });
export type Schedule = z.infer<typeof ScheduleSchema>;

type Terms = Pick<SchedulePart, "share" | "due">;

/**
 * Held each time a schedule is read, by whatever has it beside its quote. No
 * percentage is worked out again and the order of the days is not looked at:
 * both are held as a version is written, and what somebody accepted must open
 * whatever the rule is by then.
 */
export function scheduleIsWhole(
  owner: { readonly schedule?: Schedule | undefined; readonly quote: { readonly totalMinor: number } | null },
  ctx: z.RefinementCtx,
): void {
  if (owner.schedule === undefined) return;
  const { parts } = owner.schedule;
  const refuse = (path: (string | number)[], message: string): void => { ctx.addIssue({ code: "custom", path: ["schedule", "parts", ...path], message }); };
  for (const [index, { share, due, dueOn }] of parts.entries()) {
    if ((share.of === "rest") !== (index === parts.length - 1)) refuse([index, "share"], "The rest is the last payment, and only the last");
    if (due.on === "acceptance" && index > 0) refuse([index, "due"], "Only the first payment can be due on acceptance");
    if (due.on === "acceptance" ? dueOn !== null : due.on === "date" && dueOn !== due.date) refuse([index, "dueOn"], "A payment's day must be the one it says it is due");
  }
  if (owner.quote === null) refuse([], "Payments need a quote to be parts of");
  else if (parts.reduce((sum, part) => sum + part.amountMinor, 0) !== owner.quote.totalMinor) refuse([], "The payments must come to exactly the quote's total");
}

/** The day so many days from another, by the calendar alone, with no hour or
 *  time zone in it. Null where there is none to count from or to come to. */
function dayFrom(day: string | null, days: number): string | null {
  if (day === null || !isCalendarDate(day)) return null;
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  const counted = date.toISOString().slice(0, 10);
  return isCalendarDate(counted) ? counted : null;
}

/** Days from the event, those before it below nought. Null where a part does not count from it. */
function daysFromEvent(due: ScheduleDue): number | null {
  if (due.on === "before_event") return -due.days;
  return due.on === "after_event" ? due.days : null;
}

function dayDue(due: ScheduleDue, eventDate: string | null): string | null {
  if (due.on === "date") return due.date;
  const days = daysFromEvent(due);
  return days === null ? null : dayFrom(eventDate, days);
}

/** Why a part cannot be: the quote comes to nothing or there is none; the part
 *  does; with it they come to more than the total; those before the last come
 *  to all of it; it is due before one above it; its typed day is before today;
 *  or it is one too many. */
export const ScheduleRefusalSchema = z.enum(["no_total", "nothing", "over_total", "nothing_left", "out_of_order", "day_passed", "too_many"]);
export type ScheduleRefusal = z.infer<typeof ScheduleRefusalSchema>;

/** `at` is the part a refusal is said of, counted from nought. */
export type ScheduleResult = { readonly ok: true; readonly parts: SchedulePart[] } | { readonly ok: false; readonly at: number; readonly refusal: ScheduleRefusal };

/**
 * What each part comes to and the day it is due, or the first that cannot be
 * and why. `today` is the venue's calendar day. A day counted from the event may
 * have passed, and is then due on acceptance: only one that somebody typed is
 * refused for it. Days are compared where both are known, or both count from
 * the event.
 */
export function scheduleOf(terms: readonly Terms[], totalMinor: number, eventDate: string | null, today: string): ScheduleResult {
  const refused = (at: number, refusal: ScheduleRefusal): ScheduleResult => ({ ok: false, at, refusal });
  if (totalMinor <= 0) return refused(0, "no_total");
  if (terms.length > SCHEDULE_PARTS_MAX) return refused(SCHEDULE_PARTS_MAX, "too_many");
  if (terms.length === 0 || terms.some(({ share, due }, index) => (share.of === "rest") !== (index === terms.length - 1) || (due.on === "acceptance" && index > 0))) {
    throw new RangeError("the last part, and no other, is the rest, and only the first can be due on acceptance");
  }
  const parts: SchedulePart[] = [];
  let left = totalMinor;
  let latestDay: string | null = null;
  let latestFromEvent: number | null = null;
  for (const [at, { share, due }] of terms.entries()) {
    if (share.of === "rest" && left === 0) return refused(at, "nothing_left");
    const amountMinor = share.of === "percent" ? depositFromPercent(totalMinor, share.basisPoints) : share.of === "amount" ? share.amountMinor : left;
    if (amountMinor === 0) return refused(at, "nothing");
    if (amountMinor > left) return refused(at, "over_total");
    left -= amountMinor;
    if (due.on === "date" && due.date < today) return refused(at, "day_passed");
    const dueOn = dayDue(due, eventDate);
    const fromEvent = daysFromEvent(due);
    if ((dueOn !== null && latestDay !== null && dueOn < latestDay) || (fromEvent !== null && latestFromEvent !== null && fromEvent < latestFromEvent)) {
      return refused(at, "out_of_order");
    }
    latestDay = dueOn ?? latestDay;
    latestFromEvent = fromEvent ?? latestFromEvent;
    parts.push({ share, due, amountMinor, dueOn });
  }
  return { ok: true, parts };
}

/** A save's two refusals of its own: payments that cannot be, with the part and
 *  why; and ones that its quote makes other amounts than the page showed. */
export const SCHEDULE_REFUSED = "SCHEDULE_REFUSED";
export const SCHEDULE_CHANGED = "SCHEDULE_CHANGED";
export const ScheduleRefusedSchema = z.object({ at: z.number().int().min(0).max(SCHEDULE_PARTS_MAX), refusal: ScheduleRefusalSchema });

/** What is wrong, said beside the payment it is wrong with. */
export function scheduleRefusalWords(refusal: ScheduleRefusal, terms: readonly Terms[], totalMinor: number): string {
  const all = formatDepositMoney(totalMinor, "GBP");
  switch (refusal) {
    case "no_total": return "A quote that comes to nothing has no payments.";
    case "nothing": return "This payment comes to nothing.";
    case "over_total": {
      const sum = terms.reduce((before, { share }) => before + (share.of === "percent" ? depositFromPercent(totalMinor, share.basisPoints) : share.of === "amount" ? share.amountMinor : 0), 0);
      return `These payments come to ${formatDepositMoney(sum, "GBP")}, more than the quote’s ${all}.`;
    }
    case "nothing_left": return `These payments already come to the whole ${all}, so nothing is left for the last one.`;
    case "out_of_order": return "This payment is due before the one above it.";
    case "day_passed": return "That day has passed.";
    case "too_many": return "A quote can have six payments at most.";
  }
}

const BY_PLACE = ["First payment", "Second payment", "Third payment", "Fourth payment", "Fifth payment"] as const;

/** What each part is called: its place gives it, and nobody types one. */
export function schedulePartNames(parts: readonly Pick<SchedulePart, "due">[]): readonly string[] {
  if (parts.length === 1) return ["Payment in full"];
  return parts.map(({ due }, index) => {
    if (index === 0 && due.on === "acceptance") return "Deposit";
    return index === parts.length - 1 ? "Balance" : BY_PLACE[index] ?? "Payment";
  });
}

/**
 * The payments with the day each is due as things stand: the day that was kept,
 * or, kept without one, the day counted from the event's as it is now. A kept
 * day stays where it is when the event moves. For whoever reads them, and never
 * to be stored: the version and the agreement keep what was accepted.
 */
export function scheduleAsItStands({ parts }: Schedule, eventDate: string | null): Schedule {
  return { parts: parts.map((part) => ({ ...part, dueOn: part.dueOn ?? dayDue(part.due, eventDate) })) };
}

export interface AgreedPayment {
  readonly name: string;
  readonly amountMinor: number;
  /** The day it is due. Null while its event has no day to count from. */
  readonly countsFrom: string | null;
}

/**
 * What was agreed, once accepted on `acceptedOn`. A payment counts from the day
 * of the yes where it is due on acceptance or its day had passed by then; else
 * from its day as things stand. None where the version agrees no payments.
 */
export function agreedSchedule(payload: { readonly schedule?: Schedule | undefined }, acceptedOn: string, eventDate: string | null): readonly AgreedPayment[] {
  const { parts } = scheduleAsItStands(payload.schedule ?? { parts: [] }, eventDate);
  const names = schedulePartNames(parts);
  return parts.map(({ due, dueOn, amountMinor }, index) => {
    const day = due.on === "acceptance" ? acceptedOn : dueOn;
    return { name: names[index] ?? "Payment", amountMinor, countsFrom: day !== null && day < acceptedOn ? acceptedOn : day };
  });
}
