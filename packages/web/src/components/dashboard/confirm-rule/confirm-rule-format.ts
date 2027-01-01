import { CONFIRM_FACTS, ruleAsks, ruleNeeds, type ConfirmFact, type ConfirmRule, type ConfirmRuleStanding } from "@omnitwin/types";
import { venueDate } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// Words for the venue's rule for confirming a booking (T-1116). What a rule does
// from now on is said by ruleConsequence (@omnitwin/types), as the API says it.
// ---------------------------------------------------------------------------

export const FACT_CHOICES: Readonly<Record<ConfirmFact, string>> = {
  accepted: "The client has accepted the proposal",
  signed: "The client has signed the agreement",
  deposit: "The deposit is received, by card or written down",
};

export const NOTHING_CHOSEN = "Choose at least one thing the rule asks for.";

export const TURN_OFF_CONSEQUENCE = "From now on, a booking can be confirmed whatever is on record for it, and none is called ready. "
  + "Bookings confirmed by the rule stay confirmed, with what they were confirmed on.";

/** What the venue does now. */
export function standingWords({ rule }: ConfirmRuleStanding): string {
  if (rule === null) return "No rule is set. A booking can be confirmed whatever is on record for it.";
  return `A booking can be confirmed once ${ruleAsks(rule)}. ${rule.allowsException
    ? "One without all of that needs a written reason, which is kept."
    : "None can be confirmed without that."}`;
}

/** Who made the last change, and when; null before the first. */
export function changeWords({ rule, changedBy, changedAt }: ConfirmRuleStanding): string | null {
  if (changedBy === null) return null;
  const day = changedAt === null ? null : venueDate(changedAt);
  return `${rule === null ? "Turned off" : "Set"} by ${changedBy}${day === null ? "" : `, ${day}`}`;
}

export function sameRule(one: ConfirmRule | null, other: ConfirmRule | null): boolean {
  if (one === null || other === null) return one === other;
  return CONFIRM_FACTS.every((fact) => ruleNeeds(one, fact) === ruleNeeds(other, fact)) && one.allowsException === other.allowsException;
}

export const SETTERS_ONLY = "The venue’s administrators and managers set this rule. Nothing has changed.";
export const CHANGED_ELSEWHERE = "Somebody changed the rule since you opened it. It now stands as said above. Your choice is still here: save it again to put it in its place.";
/** After a press whose answer never came. */
export const UNHEARD = {
  unread: "Nobody can tell yet whether that was saved: no answer came, and the rule could not be read again. Saving again is safe.",
  missing: "That was not saved, and the rule is as it was. Your choice is still here; try again.",
} as const;
