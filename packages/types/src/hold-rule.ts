import { z } from "zod";
import { refuseUnstorable } from "./event-day-ops.js";
import { holdsCardNumber } from "./payments.js";
import { addRotaDays, rotaInstant, rotaLocalDate, rotaWeekdayIndex } from "./staff-rota-checks.js";

// ---------------------------------------------------------------------------
// The venue's rule for a new hold (T-1157): how long a client has to decide, and
// what somebody at the venue does before then.
//
// A venue sets its rule itself, and a venue that has set none fills a hold in by
// hand. The rule only fills a form in: a person sees the dates, may change them,
// and places the hold. Nothing lapses, moves or is sent by it.
//
// Days are the venue's own calendar days, on its own clock, so 12:00 stays 12:00
// across a clock change. The arithmetic is here and nowhere else.
// ---------------------------------------------------------------------------

export const HOLD_DECIDE_DAYS_MAX = 365;
export const HOLD_NEXT_STEP_MAX = 200;

/** A time of day on the venue's clock, as a time field gives it: "12:00". */
const TimeOfDay = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);

const HoldRuleFieldsSchema = z.object({
  /** How many days after it is placed a hold is decided by. */
  decideDays: z.number().int().min(1).max(HOLD_DECIDE_DAYS_MAX),
  decideTime: TimeOfDay,
  /** What is done next, in the venue's own words. They go on every hold, so they name nobody. */
  nextStep: z.string().trim().min(1).max(HOLD_NEXT_STEP_MAX)
    .superRefine(refuseUnstorable)
    .refine((text) => !holdsCardNumber(text), "This looks like a card number. Never write one here."),
  /** How many days before the decision that is due; 0 is the same day. */
  nextStepDaysBefore: z.number().int().min(0),
  /** Whether a date on a Saturday or a Sunday is the Friday before instead. */
  fridayBefore: z.boolean(),
});

/** Later than the day the hold is placed, or it would be due before anybody could do it. */
const nextStepComesAfter = (rule: { readonly decideDays: number; readonly nextStepDaysBefore: number }): boolean => rule.nextStepDaysBefore < rule.decideDays;
const NEXT_STEP_TOO_EARLY = { path: ["nextStepDaysBefore"], message: "The next step comes after the day the hold is placed." };

export const HoldRuleSchema = HoldRuleFieldsSchema.refine(nextStepComesAfter, NEXT_STEP_TOO_EARLY);
export type HoldRule = z.infer<typeof HoldRuleSchema>;

/** Who sets a venue's rule: its own administrators and managers. */
export const HOLD_RULE_ROLES = ["admin", "manager"] as const;

/**
 * The rule as Venue settings and the Diary read it. `rule` is null while the
 * venue has none: it never set one, or turned it off. `revision` counts the
 * changes, 0 before the first, so that a save says which rule it was made over.
 */
export const HoldRuleStandingSchema = z.object({
  rule: HoldRuleSchema.nullable(),
  revision: z.number().int().min(0),
  /** Who made the last change, or FORMER_COLLEAGUE; null before the first. */
  changedBy: z.string().nullable(),
  changedAt: z.iso.datetime({ offset: true }).nullable(),
  /** The venue's own clock, by which its days are counted. */
  timeZone: z.string(),
});
export type HoldRuleStanding = z.infer<typeof HoldRuleStandingSchema>;

/** Setting the rule, or turning it off (null). */
export const SaveHoldRuleSchema = z.object({
  rule: HoldRuleFieldsSchema.strict().refine(nextStepComesAfter, NEXT_STEP_TOO_EARLY).nullable(),
  /** The revision the page showed. */
  seen: z.number().int().min(0),
}).strict();
export type SaveHoldRule = z.infer<typeof SaveHoldRuleSchema>;

/** The API's code when the rule was changed after the page read it; its details are the HoldRuleStanding that stands. */
export const HOLD_RULE_CHANGED = "HOLD_RULE_CHANGED";

// ---------------------------------------------------------------------------
// The dates a hold gets from it
// ---------------------------------------------------------------------------

/** Friday, counted from Monday as 0. */
const FRIDAY = 4;

function minutesOf(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/** The day itself, or the Friday before a Saturday or a Sunday where the venue wants that. */
function workingDay(rule: HoldRule, day: string): string {
  const weekday = rotaWeekdayIndex(day);
  return rule.fridayBefore && weekday > FRIDAY ? addRotaDays(day, FRIDAY - weekday) : day;
}

export interface RuledDecision {
  /** When the client decides by; null where the rule gives no moment still to come. */
  readonly ms: number | null;
  /** The day before the booking comes sooner than the rule's own day, so it is the last there is. */
  readonly beforeStart: boolean;
}

/**
 * When a hold placed at `nowMs` is decided by. Never later than the day before
 * the booking starts (`startMs`; null while nobody has given it one), and never
 * in the past: where the rule gives no moment still to come it gives none.
 */
export function ruledDecision(
  rule: HoldRule,
  { nowMs, startMs, timeZone }: { readonly nowMs: number; readonly startMs: number | null; readonly timeZone: string },
): RuledDecision {
  const asked = workingDay(rule, addRotaDays(rotaLocalDate(nowMs, timeZone), rule.decideDays));
  const last = startMs === null ? null : workingDay(rule, addRotaDays(rotaLocalDate(startMs, timeZone), -1));
  const beforeStart = last !== null && last < asked;
  const ms = rotaInstant(beforeStart ? last : asked, minutesOf(rule.decideTime), timeZone);
  return { ms: ms > nowMs ? ms : null, beforeStart };
}

/**
 * When the next step is due for a hold decided by `decisionMs`, whether the rule
 * gave that moment or a person did. Never after the decision, and null where it
 * would already have passed.
 */
export function ruledNextStep(
  rule: HoldRule,
  { nowMs, decisionMs, timeZone }: { readonly nowMs: number; readonly decisionMs: number; readonly timeZone: string },
): number | null {
  const day = workingDay(rule, addRotaDays(rotaLocalDate(decisionMs, timeZone), -rule.nextStepDaysBefore));
  const ms = Math.min(rotaInstant(day, minutesOf(rule.decideTime), timeZone), decisionMs);
  return ms > nowMs ? ms : null;
}
