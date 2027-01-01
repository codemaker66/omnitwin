import { venueDate } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// A rule that the venue sets for itself, as Venue settings shows any of them:
// how one stands, and what is said of a change (T-1116, T-1157).
// ---------------------------------------------------------------------------

/** A rule with how many times it was changed, and who did it last. */
export interface RuleStanding<Rule> {
  /** Null while the venue has none: it never set one, or turned it off. */
  readonly rule: Rule | null;
  readonly revision: number;
  readonly changedBy: string | null;
  readonly changedAt: string | null;
}

/** Who made the last change, and when; null before the first. */
export function changeWords({ rule, changedBy, changedAt }: RuleStanding<unknown>): string | null {
  if (changedBy === null) return null;
  const day = changedAt === null ? null : venueDate(changedAt);
  return `${rule === null ? "Turned off" : "Set"} by ${changedBy}${day === null ? "" : `, ${day}`}`;
}

export const SETTERS_ONLY = "The venue’s administrators and managers set this rule. Nothing has changed.";
export const CHANGED_ELSEWHERE = "Somebody changed the rule since you opened it. It now stands as said above. Your choice is still here: save it again to put it in its place.";
/** After a form closed over words that were not saved. */
export const STILL_HERE = "What you typed is not saved. It is still here when you open the rule again.";
/** After a press whose answer never came. */
export const UNHEARD = {
  unread: "Nobody can tell yet whether that was saved: no answer came, and the rule could not be read again. Saving again is safe.",
  missing: "That was not saved, and the rule is as it was. Your choice is still here; try again.",
} as const;
