import {
  DEPARTMENT_NOT_NAMED, EVENT_NUMBER_FIELDS, FORMER_COLLEAGUE, NUMBERS_NOT_ASKED, anyNumber, departmentKey, knowsNumbers, sameNumbers, stillToTell,
  type EventNumbers, type NumbersOnTheFloor, type NumbersSaid, type NumbersSaidOf, type NumbersSeen,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { venueSince } from "../../dashboard/enquiries/enquiry-desk-format.js";
import { standingWords } from "./guest-number-words.js";

// ---------------------------------------------------------------------------
// What an event's day says of who knows its guest numbers (T-1160). That a
// department knows them is always the word of a colleague, who is named: it is
// never said as if the department had said it. What it was last told is said
// beside a number it has yet to hear.
//
// A press with no answer is looked for in the next reading (foundOf), which
// finds it on record, does not, or cannot tell: only the first is ever said as
// done.
// ---------------------------------------------------------------------------

export interface SaidAt {
  readonly nowMs: number;
  readonly timeZone: string;
}

/** "Today, 10:20" or "Mon 21 Dec, 10:20"; null when the moment cannot be read. */
export function momentWords(iso: string, { nowMs, timeZone }: SaidAt): string | null {
  const at = venueSince(iso, nowMs, timeZone);
  return at !== null && /^\d/u.test(at) ? `Today, ${at}` : at;
}

/** The colleague's name, as a sentence begins with it. */
export const who = (name: string): string => (name === FORMER_COLLEAGUE ? name.charAt(0).toUpperCase() + name.slice(1) : name);

/** Two or three stand together, and are told together. */
const these = (numbers: EventNumbers): string => (EVENT_NUMBER_FIELDS.filter((field) => numbers[field] !== null).length === 1 ? "this number" : "these numbers");
/** What somebody knows once they have been told, or knew. */
export const knownWords = (numbers: EventNumbers): string => (anyNumber(numbers) ? standingWords(numbers) : "there is no number any more");
const knewWords = (numbers: EventNumbers): string => (anyNumber(numbers) ? standingWords(numbers) : "there was no number any more");

/** How one of those who have to know stands. */
export interface KnowingSaid {
  /** Nothing is left to do about it. */
  readonly settled: boolean;
  readonly says: string;
  readonly when: string | null;
  /** What it was told before these. */
  readonly before: string | null;
}

type Department = NumbersSeen["departments"][number];

/** The department's row in a reading; undefined once it is off the venue's list. */
export const rowOf = (seen: NumbersSeen, name: string): Department | undefined => seen.departments.find((one) => departmentKey(one.name) === departmentKey(name));

export function departmentSaid({ last }: Department, { numbers, over }: Pick<NumbersSeen, "numbers" | "over">, at: SaidAt): KnowingSaid {
  const what = anyNumber(numbers) ? these(numbers) : over ? knewWords(numbers) : knownWords(numbers);
  if (last !== null && knowsNumbers(last.numbers, numbers)) {
    return { settled: true, says: `${who(last.saidBy)} ${over ? "said they knew" : "says they know"} ${what}.`, when: momentWords(last.at, at), before: null };
  }
  const when = last === null ? null : momentWords(last.at, at);
  return {
    settled: false,
    says: over ? `Nobody said that they knew ${what}.` : `No word yet that they know ${what}.`,
    when: null,
    before: last === null ? null : `${who(last.saidBy)} last said they knew ${knewWords(last.numbers)}${when === null ? "" : ` (${when})`}.`,
  };
}

/** The floor, as the change of the numbers asked it and somebody there answered. `moved`: they were changed on this page just now, and nothing has been read since. */
export function floorSaid(floor: NumbersOnTheFloor, { numbers, over }: Pick<NumbersSeen, "numbers" | "over">, moved: boolean, at: SaidAt): KnowingSaid {
  const asked = `Asked to acknowledge ${anyNumber(numbers) ? these(numbers) : "the change"}.`;
  if (moved) return { settled: false, says: asked, when: null, before: null };
  switch (floor.state) {
    case "not_asked":
      return { settled: true, says: `Nothing about ${these(numbers)} waits for the floor.`, when: null, before: null };
    case "asked":
      return { settled: false, says: `${asked} ${over ? "Nobody did." : "Nobody has yet."}`, when: momentWords(floor.since, at), before: null };
    case "acknowledged":
      return { settled: true, says: `Acknowledged by ${floor.by}.`, when: momentWords(floor.at, at), before: null };
  }
}

/** Where no number stands: none was ever told to anybody, or one was, and some have yet to hear that there is none. */
export function noNumberWords({ departments, numbers, over }: Pick<NumbersSeen, "departments" | "numbers" | "over">): string {
  if (departments.every(({ last }) => last === null)) return "No number is given yet.";
  return over || stillToTell(departments.map(({ name, last }) => ({ name, last: last?.numbers ?? null })), numbers).length === 0
    ? "No number is given any more." : "No number is given any more. Whoever was told one has to hear that.";
}
export const NOBODY_ASKED = "This event is over or is not going ahead, so no department is asked about its numbers any more.";
export const READING_SEEN = "Reading who knows the numbers…";
export const SEEN_UNREAD = "Who knows the numbers could not be read. Nothing has been changed.";

/** That the number pressed for is not the one that stands now. */
const anotherNow = (numbers: EventNumbers): string =>
  `${anyNumber(numbers) ? `It is ${standingWords(numbers)} now` : "No number is given any more"}, and they have yet to hear that.`;

/**
 * After "They know": what was written down, and that it is another number now
 * where it is. Where a colleague has told the department that other one, there
 * was nothing left to write.
 */
export function toldWords({ department, numbers, first, seen }: NumbersSaidOf): string {
  const last = rowOf(seen, department)?.last ?? null, stands = sameNumbers(numbers, seen.numbers);
  if (!first && !stands && last !== null && knowsNumbers(last.numbers, seen.numbers)) {
    return `Nothing had to be written down: ${who(last.saidBy)} has said since that ${department} knows ${knownWords(seen.numbers)}, as it is now.`;
  }
  const written = `${first ? "Written down" : "That was written down already"}: ${department} knows ${knownWords(numbers)}.`;
  return stands ? written : `${written} ${anotherNow(seen.numbers)}`;
}

/**
 * After "Take it back", or a reading that finds it done. Where a colleague has
 * said anew by then that the department knows, theirs is named: the row beside
 * these words has it.
 */
export function takenBackWords(department: string, over: NumbersSaid | null, seen: NumbersSeen): string {
  const last = rowOf(seen, department)?.last ?? null;
  const since = last !== null && over !== null && last.id !== over.id && Date.parse(last.at) >= Date.parse(over.at) ? last : null;
  return `Taken back for ${department}. ${since === null ? "It stays on record that it was said and taken back."
    : `${who(since.saidBy)} has said since that ${department} knows ${knownWords(since.numbers)}.`}`;
}

/** The two presses beside a department. */
export type NumbersPress = "told" | "back";

const NOTHING: Readonly<Record<NumbersPress, string>> = { told: "nothing was written down", back: "nothing was taken back" };

/**
 * Why a press was refused, and that nothing came of it. `again`: the button
 * that was pressed is still there; where it does something else by now, or is
 * gone, nobody is told to press it again.
 */
export function pressRefused(failure: unknown, press: NumbersPress, again: boolean): string {
  const so = NOTHING[press], inAMinute = again ? " Wait a minute, then press again." : "";
  if (!(failure instanceof ApiError)) return `Venviewer could not do that, so ${so}.${again ? " Try again in a moment." : ""}`;
  if (failure.code === DEPARTMENT_NOT_NAMED) return failure.message;
  if (failure.code === NUMBERS_NOT_ASKED) return `This event is over or is not going ahead, so ${so}.`;
  if (failure.status === 401) return `Your sign-in has expired, so ${so}. Sign in again in another tab${again ? ", then press again" : ""}.`;
  if (failure.status === 403) return `Your account may not say who knows the numbers, so ${so}.`;
  if (failure.status === 404) return `This event is no longer there, so ${so}.`;
  if (failure.status === 429) return `Too much was asked of Venviewer in a short time, so ${so}.${inAMinute}`;
  if (failure.status === 503) return `Venviewer could not check your sign-in just now, so ${so}.${inAMinute}`;
  return `Venviewer could not take that as it is, so ${so}.`;
}

/**
 * After a press with no answer, while nothing can be read. It never says to
 * press again: by the time the connection is back, the button of that line may
 * do the opposite.
 */
export const NOBODY_CAN_TELL: Readonly<Record<NumbersPress, string>> = {
  told: "No answer came, so nobody can tell yet whether it was written down. Once the connection is back, its line says how it stands.",
  back: "No answer came, so nobody can tell yet whether it was taken back. Once the connection is back, its line says how it stands.",
};
/** Said after the refusal of a second press, which says nothing of the first: while nothing can be read, and where a reading cannot tell either. */
export const FIRST_IN_DOUBT = "Nobody can tell yet whether your press before it went through.";
export const FIRST_UNTOLD = "Nobody can tell from here whether your press before it went through.";

/** A press as it was made: of which department, for which numbers, and over which last word of it. */
export interface Pressed {
  readonly what: NumbersPress;
  readonly name: string;
  readonly numbers: EventNumbers;
  readonly over: NumbersSaid | null;
}

/** What a reading says of such a press that had no answer: it is on record, it is not, or that cannot be told from it. */
export interface Found {
  readonly is: "there" | "not there" | "untold";
  readonly says: string;
}

const IT_IS_NOT: Readonly<Record<NumbersPress, { readonly so: string; readonly again: string }>> = {
  told: { so: "No answer came, and nothing is written down.", again: "Press again: it is written once." },
  back: { so: "No answer came, and it is not taken back.", again: "Press again: it is taken back once." },
};

export function foundOf({ what, name, numbers, over }: Pressed, now: NumbersSeen): Found {
  const cannotTell = (why: string, whether: string): Found => ({ is: "untold", says: `No answer came. ${why}, so nobody can tell from here whether ${whether}.` });
  const row = rowOf(now, name);
  if (row === undefined) return cannotTell(`${name} is no longer on the venue’s list`, what === "told" ? "it was written down" : "it was taken back");
  const { last } = row;
  if (what === "told" && last !== null && knowsNumbers(last.numbers, numbers)) {
    return { is: "there", says: toldWords({ department: name, numbers, first: true, seen: now }) };
  }
  if (last?.id === over?.id) {
    // Pressed again it would be for what stands now, or there is no button left.
    const { so, again } = IT_IS_NOT[what];
    return { is: "not there", says: now.over ? so : `${so} ${sameNumbers(numbers, now.numbers) ? again : anotherNow(now.numbers)}` };
  }
  // The last word that nobody took back stands: an older one, or none, says that the one pressed on is gone.
  if (last === null || (over !== null && Date.parse(last.at) < Date.parse(over.at))) {
    return what === "back" ? { is: "there", says: takenBackWords(name, over, now) }
      : cannotTell(`What was last said of ${name} has been taken back since`, "yours was written down before that");
  }
  return cannotTell(`${who(last.saidBy)} has since said that ${name} knows ${knownWords(last.numbers)}`,
    what === "told" ? "yours was written down before that" : "the word before it was taken back");
}
