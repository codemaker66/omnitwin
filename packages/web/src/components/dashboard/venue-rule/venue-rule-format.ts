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

/** What a rule is called on its buttons and in what is said of it. */
export interface VenueRuleWords {
  readonly loading: string;
  readonly unloaded: string;
  /** Opens the panel where nothing is set, and where something is. */
  readonly set: string;
  readonly change: string;
  readonly save: string;
  /** Asks about turning it off, the question's own name, the press that does it, and the one that leaves it. */
  readonly turnOff: string;
  readonly turnOffAsked: string;
  readonly turningOff: string;
  readonly keep: string;
  /** Said before the name of who did it last. */
  readonly setBy: string;
  readonly turnedOffBy: string;
  readonly setters: string;
  readonly settersOnly: string;
  readonly changedElsewhere: string;
  /** After a form closed over words that were not saved. */
  readonly stillHere: string;
  /** After a press whose answer never came: the rule could not be read again, or was, and stands as it did. */
  readonly unheard: string;
  readonly missing: string;
}

export const RULE_WORDS: VenueRuleWords = {
  loading: "Loading the rule…",
  unloaded: "The rule could not be loaded.",
  set: "Set a rule",
  change: "Change the rule",
  save: "Save the rule",
  turnOff: "Turn the rule off",
  turnOffAsked: "Turn the rule off?",
  turningOff: "Turning it off…",
  keep: "Keep the rule",
  setBy: "Set by",
  turnedOffBy: "Turned off by",
  setters: "The venue’s administrators and managers set this rule.",
  settersOnly: "The venue’s administrators and managers set this rule. Nothing has changed.",
  changedElsewhere: "Somebody changed the rule since you opened it. It now stands as said above. Your choice is still here: save it again to put it in its place.",
  stillHere: "What you typed is not saved. It is still here when you open the rule again.",
  unheard: "Nobody can tell yet whether that was saved: no answer came, and the rule could not be read again. Saving again is safe.",
  missing: "That was not saved, and the rule is as it was. Your choice is still here; try again.",
};

/** Who made the last change, and when; null before the first. */
export function changeWords({ rule, changedBy, changedAt }: RuleStanding<unknown>, words: VenueRuleWords = RULE_WORDS): string | null {
  if (changedBy === null) return null;
  const day = changedAt === null ? null : venueDate(changedAt);
  return `${rule === null ? words.turnedOffBy : words.setBy} ${changedBy}${day === null ? "" : `, ${day}`}`;
}
