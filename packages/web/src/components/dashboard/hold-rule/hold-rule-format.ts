import {
  HOLD_DECIDE_DAYS_MAX, HOLD_NEXT_STEP_MAX, HoldRuleSchema, longDay, rotaLocalDate, ruledDecision, ruledNextStep, type HoldRule, type HoldRuleStanding,
} from "@omnitwin/types";
import { formatWallTime } from "../../../pages/diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// The venue's rule for a new hold (T-1157) in Venue settings: its fields as they
// are typed, what is wrong with them, and what a hold placed now would say. The
// dates come from the functions that fill the Diary's form (@omnitwin/types).
// ---------------------------------------------------------------------------

/** The fields as typed. Empty where the venue has set nothing: no number of ours stands in one. */
export interface HoldRuleDraft {
  readonly decideDays: string;
  readonly decideTime: string;
  readonly nextStep: string;
  readonly nextStepDaysBefore: string;
  readonly fridayBefore: boolean;
}

export function draftOf(rule: HoldRule | null): HoldRuleDraft {
  if (rule === null) return { decideDays: "", decideTime: "", nextStep: "", nextStepDaysBefore: "", fridayBefore: false };
  return { ...rule, decideDays: String(rule.decideDays), nextStepDaysBefore: String(rule.nextStepDaysBefore) };
}

function sameDraft(one: HoldRuleDraft, other: HoldRuleDraft): boolean {
  return one.decideDays === other.decideDays && one.decideTime === other.decideTime && one.nextStep === other.nextStep
    && one.nextStepDaysBefore === other.nextStepDaysBefore && one.fridayBefore === other.fridayBefore;
}

/** A rule typed and not saved yet, and which one stood when it was. */
export interface HoldRuleWords {
  readonly draft: HoldRuleDraft;
  readonly seen: number;
}

/** What there is to keep of a rule as typed over the one that stands: nothing where they are the same. */
export function wordsOver(draft: HoldRuleDraft, standing: HoldRuleStanding): HoldRuleWords | null {
  return sameDraft(draft, draftOf(standing.rule)) ? null : { draft, seen: standing.revision };
}

export type HoldRuleMistakes = Readonly<Partial<Record<keyof HoldRuleDraft, string>>>;

function wholeNumber(text: string): number | null {
  return /^\d{1,4}$/u.test(text.trim()) ? Number(text) : null;
}

function wordsMistake(text: string): string | null {
  if (text.trim() === "") return "Write what is done next.";
  const read = HoldRuleSchema.shape.nextStep.safeParse(text);
  if (read.success) return null;
  const [issue] = read.error.issues;
  return issue === undefined || issue.code === "too_big" ? `Keep it to ${String(HOLD_NEXT_STEP_MAX)} characters.` : issue.message;
}

/** What is wrong with each field, for the person to put right; none where the rule can be saved. */
export function mistakesOf(draft: HoldRuleDraft): HoldRuleMistakes {
  const days = wholeNumber(draft.decideDays);
  const before = wholeNumber(draft.nextStepDaysBefore);
  const goodDays = days !== null && days >= 1 && days <= HOLD_DECIDE_DAYS_MAX;
  const words = wordsMistake(draft.nextStep);
  return {
    ...(goodDays ? {} : { decideDays: `Write a whole number of days, from 1 to ${String(HOLD_DECIDE_DAYS_MAX)}.` }),
    ...(HoldRuleSchema.shape.decideTime.safeParse(draft.decideTime).success ? {} : { decideTime: "Give a time of day." }),
    ...(words === null ? {} : { nextStep: words }),
    ...(before === null ? { nextStepDaysBefore: "Write a whole number of days: 0 is the day of the decision." }
      : goodDays && before >= days ? { nextStepDaysBefore: `The next step comes after the day the hold is placed, so write fewer than ${days === 1 ? "1 day" : `${String(days)} days`}.` } : {}),
  };
}

/** The rule as typed; null while something is missing or wrong. */
export function ruleOf(draft: HoldRuleDraft): HoldRule | null {
  if (Object.keys(mistakesOf(draft)).length > 0) return null;
  const read = HoldRuleSchema.safeParse({ ...draft, decideDays: wholeNumber(draft.decideDays), nextStepDaysBefore: wholeNumber(draft.nextStepDaysBefore) });
  return read.success ? read.data : null;
}

export function sameRule(one: HoldRule | null, other: HoldRule | null): boolean {
  if (one === null || other === null) return one === other;
  return one.decideDays === other.decideDays && one.decideTime === other.decideTime && one.nextStep === other.nextStep
    && one.nextStepDaysBefore === other.nextStepDaysBefore && one.fridayBefore === other.fridayBefore;
}

/** The venue's words inside a sentence of ours: a full stop of their own would end it early. */
function inSentence(words: string): string {
  return words.replace(/\.+$/u, "");
}

const days = (count: number): string => `${String(count)} ${count === 1 ? "day" : "days"}`;

/** What the venue does now. */
export function standingWords({ rule }: HoldRuleStanding): string {
  if (rule === null) return "No rule is set. Whoever places a hold fills in its decision date and next action.";
  const { decideDays, decideTime, nextStep, nextStepDaysBefore, fridayBefore } = rule;
  return `A client has ${days(decideDays)} to decide, until ${decideTime} on the last. `
    + `${nextStepDaysBefore === 0 ? "On that day" : `${days(nextStepDaysBefore)} before`}: ${inSentence(nextStep)}.`
    + (fridayBefore ? " A date on a Saturday or a Sunday is the Friday before." : "");
}

/** "Friday 15 January", with the year where it is not this one. */
function dayWords(ms: number, nowMs: number, timeZone: string): string {
  const day = longDay(rotaLocalDate(ms, timeZone));
  const thisYear = ` ${rotaLocalDate(nowMs, timeZone).slice(0, 4)}`;
  return day.endsWith(thisYear) ? day.slice(0, -thisYear.length) : day;
}

/** What a hold placed now would say by the rule as typed. */
export function placedToday(draft: HoldRuleDraft, nowMs: number, timeZone: string): string {
  const rule = ruleOf(draft);
  if (rule === null) return "With all of it filled in, this says what a hold placed today would get.";
  const decision = ruledDecision(rule, { nowMs, startMs: null, timeZone }).ms;
  if (decision === null) return "A hold placed today: no date, for the Friday before has passed. Whoever places it chooses one.";
  const next = ruledNextStep(rule, { nowMs, decisionMs: decision, timeZone });
  return `A hold placed today: decide by ${dayWords(decision, nowMs, timeZone)}, ${formatWallTime(decision, timeZone)}. `
    + `Next: ${inSentence(rule.nextStep)}, ${next === null ? "on a day that whoever places it chooses, for the rule’s has passed" : `by ${dayWords(next, nowMs, timeZone)}`}.`;
}

export const TURN_OFF_CONSEQUENCE = "From now on, whoever places a hold fills in its decision date and next action. Holds already placed keep what they say.";
