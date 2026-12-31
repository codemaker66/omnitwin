import { DEPARTMENT_NAME_MAX, DepartmentNameSchema, NUMBER_DEPARTMENTS_MAX, departmentKey, type NumbersTold, type NumbersToldStanding } from "@omnitwin/types";
import { listed } from "../../../lib/listed.js";
import { RULE_WORDS, type VenueRuleWords } from "../venue-rule/venue-rule-format.js";

// ---------------------------------------------------------------------------
// Who is told an event's guest numbers (T-1160) in Venue settings: the names as
// they are typed, what is wrong with them, and what the list comes to. A
// department is a name and no account, so nothing here is ever sent to one.
// ---------------------------------------------------------------------------

/** One field a name, in the venue's order. An empty one is nobody. */
export interface NumbersToldDraft {
  readonly names: readonly string[];
}

/** The list typed and not saved yet, and which one stood when it was. */
export interface NumbersToldWords {
  readonly draft: NumbersToldDraft;
  readonly seen: number;
}

export function draftOf(rule: NumbersTold | null): NumbersToldDraft {
  return { names: rule === null ? [""] : rule.departments };
}

const written = (draft: NumbersToldDraft): readonly string[] => draft.names.map((name) => name.trim().replace(/\s+/gu, " ")).filter((name) => name !== "");
const sameNames = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((name, at) => name === other[at]);

/** What there is to keep of a list as typed over the one that stands: nothing where they are the same. */
export function wordsOver(draft: NumbersToldDraft, standing: NumbersToldStanding): NumbersToldWords | null {
  return sameNames(written(draft), standing.rule?.departments ?? []) ? null : { draft, seen: standing.revision };
}

/** What is wrong with each field, null where nothing is. */
export function mistakesOf({ names }: NumbersToldDraft): readonly (string | null)[] {
  if (names.every((name) => name.trim() === "")) return names.map((_, at) => (at === 0 ? "Write at least one name, or press Cancel." : null));
  const keys = names.map(departmentKey);
  return names.map((name, at) => {
    if (keys[at] === "") return null;
    if (keys.indexOf(keys[at] ?? "") !== at) return `${name.trim()} is there twice.`;
    const read = DepartmentNameSchema.safeParse(name);
    if (read.success) return null;
    const [issue] = read.error.issues;
    return issue === undefined || issue.code === "too_big" ? `Keep it to ${String(DEPARTMENT_NAME_MAX)} characters.` : issue.message;
  });
}

/** The list as typed; null while something is missing or wrong. */
export function toldOf(draft: NumbersToldDraft): NumbersTold | null {
  return mistakesOf(draft).some((mistake) => mistake !== null) ? null : { departments: [...written(draft)] };
}

export function sameTold(one: NumbersTold | null, other: NumbersTold | null): boolean {
  return one === null || other === null ? one === other : sameNames(one.departments, other.departments);
}

export const mayAdd = ({ names }: NumbersToldDraft): boolean => names.length < NUMBER_DEPARTMENTS_MAX;

/** Who is told now. */
export function standingWords({ rule }: NumbersToldStanding): string {
  return rule === null ? "No department is named. Only the floor is asked." : `Told the numbers: ${listed(rule.departments)}.`;
}

/** What the list as typed comes to, over the one that stands. */
export function consequenceWords(draft: NumbersToldDraft, { rule }: NumbersToldStanding): string {
  const names = written(draft);
  if (names.length === 0) return "Write a name. Each event with guest numbers will then ask about that department.";
  const keys = new Set(names.map(departmentKey));
  const gone = (rule?.departments ?? []).filter((name) => !keys.has(departmentKey(name)));
  return `Each event with guest numbers will ask about ${listed(names)}.`
    + (gone.length === 0 ? "" : ` What was written down about ${listed(gone)} stays on record.`);
}

export const TAKE_OFF_CONSEQUENCE = "From now on only the floor is asked. What was written down about each department stays on record.";

const SETTERS = "The venue’s administrators and managers name the departments.";
export const LIST_WORDS: VenueRuleWords = {
  ...RULE_WORDS,
  loading: "Loading who is told the numbers…",
  unloaded: "Who is told the numbers could not be loaded.",
  set: "Name them",
  change: "Change the list",
  save: "Save the list",
  turnOff: "Take them all off",
  turnOffAsked: "Take them all off?",
  turningOff: "Taking them off…",
  keep: "Keep the list",
  turnedOffBy: "Taken off by",
  setters: SETTERS,
  settersOnly: `${SETTERS} Nothing has changed.`,
  changedElsewhere: "Somebody changed the list since you opened it. It now stands as said above. What you typed is still here: save it again to put it in its place.",
  stillHere: "What you typed is not saved. It is still here when you open the list again.",
  unheard: "Nobody can tell yet whether that was saved: no answer came, and the list could not be read again. Saving again is safe.",
  missing: "That was not saved, and the list is as it was. What you typed is still here; try again.",
};
