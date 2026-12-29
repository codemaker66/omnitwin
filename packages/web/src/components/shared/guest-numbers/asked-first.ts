import { anyNumber, knowsNumbers, sameNumbers, type EventNumbers, type NumbersSaid, type NumbersSeen } from "@omnitwin/types";
import { standingWords } from "./guest-number-words.js";
import { knownWords, rowOf, who, type NumbersPress, type Pressed } from "./numbers-seen-words.js";

// ---------------------------------------------------------------------------
// What a press beside a department means once the page has changed under it
// (T-NNN).
//
// Somebody reads 120 here, rings the kitchen, and comes back to press "They
// know". A colleague has made it 152 meanwhile, and the page has read that. The
// kitchen was told 120: so the page asks what it was told, and writes that. It
// asks as well where a colleague's word has turned the button round, "They know"
// into "Take it back" or the other way. Where nothing has changed since the
// person last had the row before them, a press is made at once.
// ---------------------------------------------------------------------------

/** How a department's row stood when the person last had it before them. */
export interface RowRead {
  readonly numbers: EventNumbers;
  readonly last: NumbersSaid | null;
}

export interface AskedFirst {
  readonly name: string;
  readonly title: string;
  readonly words: string;
  /** What the press can be, the likelier first. Each stays what it says, whatever is read while it is asked. */
  readonly answers: readonly [Answer, ...Answer[]];
  /** The numbers the person had before them; null when they are the same. */
  readonly was: EventNumbers | null;
  /** The reading it is asked of. */
  readonly of: NumbersSeen;
}
interface Answer {
  readonly says: string;
  readonly made: Pressed;
}

/** What the one button of a department's row does; null where there is none. */
export function pressOf(seen: NumbersSeen, name: string): NumbersPress | null {
  const row = rowOf(seen, name);
  if (row === undefined || seen.over) return null;
  if (row.last === null) return anyNumber(seen.numbers) ? "told" : null;
  return knowsNumbers(row.last.numbers, seen.numbers) ? "back" : "told";
}

/** Both, one above the other. */
const nowAndBefore = (now: EventNumbers, was: EventNumbers): string => `Now: ${standingWords(now)}.\nBefore: ${standingWords(was)}.`;
/** Said as another number comes in under somebody. */
export const changedMeanwhile = (was: EventNumbers, now: EventNumbers): string =>
  `The numbers changed while this page was open. ${nowAndBefore(now, was).replace("\n", " ")}`;

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

export function askedFirst(name: string, read: RowRead, now: NumbersSeen): AskedFirst | null {
  const what = pressOf(now, name), last = rowOf(now, name)?.last ?? null;
  if (what === null) return null;
  const was = sameNumbers(read.numbers, now.numbers) ? null : read.numbers;
  const knew = read.last !== null && knowsNumbers(read.last.numbers, read.numbers);
  const told = (numbers: EventNumbers): Answer => ({ says: capital(knownWords(numbers)), made: { what: "told", name, numbers, over: last } });
  const ask = (title: string, words: readonly string[], answers: AskedFirst["answers"]): AskedFirst =>
    ({ name, title, words: [...words, ...(was === null ? [] : [nowAndBefore(now.numbers, was)])].join("\n"), answers, was, of: now });

  if (what === "back" && last !== null) {
    const stood = last.id === read.last?.id;
    // The word that stood there is the one that is taken back.
    if (stood && was === null) return null;
    return ask(`Take it back for ${name}?`, [`${who(last.saidBy)} ${stood ? "said" : "has said meanwhile"} that they know ${knownWords(now.numbers)}.`],
      [{ says: "Take it back", made: { what, name, numbers: now.numbers, over: last } }]);
  }
  if (was === null) {
    if (!knew) return null;
    return ask(`What was ${name} told?`, ["That they knew the numbers has been taken back meanwhile."], [told(now.numbers)]);
  }
  // Before there was a number nobody could be told one.
  if (!anyNumber(was) && last === null) return null;
  // What they were told before may be on record: then the press is about the new one.
  const onRecord = last !== null && knowsNumbers(last.numbers, was);
  return ask(`What was ${name} told?`, ["The numbers changed while this page was open."],
    onRecord ? [told(now.numbers)] : [told(now.numbers), told(was)]);
}
