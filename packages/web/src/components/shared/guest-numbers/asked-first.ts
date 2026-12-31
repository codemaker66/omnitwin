import { anyNumber, knowsNumbers, sameNumbers, type EventNumbers, type NumbersSaid, type NumbersSeen } from "@omnitwin/types";
import { standingWords } from "./guest-number-words.js";
import { knownWords, rowOf, who, type NumbersPress, type Pressed } from "./numbers-seen-words.js";

// ---------------------------------------------------------------------------
// What a press beside a department means once the page has changed under it
// (T-1160).
//
// Somebody reads 120 here, rings the kitchen, and comes back to press "They
// know". A colleague has made it 152 meanwhile, and the page has read that. The
// kitchen was told 120: so the page asks what it was told, and writes that. It
// asks as well where a colleague's word has turned the button round, "They know"
// into "Take it back" or the other way, and where the number came back, so that
// an old word fits it again. Any number that stood here in between can be the
// one that the kitchen was told. Where nothing has changed since the person last
// had the row before them, a press is made at once.
// ---------------------------------------------------------------------------

/** Numbers as they stood on the page, and the department's last word beside them. */
export interface Stood {
  readonly numbers: EventNumbers;
  readonly last: NumbersSaid | null;
}
/** How a department's row stood when the person last had it before them. */
export interface RowRead {
  readonly last: NumbersSaid | null;
  /** The numbers they had, and any others that have stood on the page since, the newest last. */
  readonly stood: readonly Stood[];
}
/** This stands on the page now. */
export const withStanding = (read: RowRead, now: Stood): RowRead => ({ ...read, stood: [...read.stood.filter(({ numbers }) => !sameNumbers(numbers, now.numbers)), now] });

export interface AskedFirst {
  readonly name: string;
  readonly title: string;
  readonly words: string;
  /** What the press can be, the likelier first. Each stays what it says, whatever is read while it is asked. */
  readonly answers: readonly [Answer, ...Answer[]];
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

/** The most that a question names of the numbers that stood before. */
const NAMED_AT_MOST = 3;
/** The numbers that stood on the page and stand no more, the newest first. Before there was a number nobody could be told one. */
const stoodBefore = ({ stood, last }: RowRead, now: EventNumbers): readonly Stood[] =>
  stood.filter(({ numbers }) => !sameNumbers(numbers, now) && (last !== null || anyNumber(numbers))).reverse().slice(0, NAMED_AT_MOST);
/**
 * Of these, the ones that came after the word that stands now. It was there
 * beside them already: they came and went, and an old word fits the number again.
 */
const sinceTheWord = (before: readonly Stood[], word: NumbersSaid): readonly Stood[] => before.filter(({ last }) => last?.id === word.id);
/** All of them, one above the other. */
const nowAndBefore = (now: EventNumbers, before: readonly Stood[]): string =>
  [`Now: ${standingWords(now)}.`, ...before.map(({ numbers }, at) => `${at === 0 ? "Before" : "Before that"}: ${standingWords(numbers)}.`)].join("\n");

/** What is said as another number comes in under somebody, until they have said what they told whom; null where nothing is left to say of this department. */
export function changedMeanwhile(name: string, read: RowRead, now: NumbersSeen): string | null {
  const row = rowOf(now, name), before = stoodBefore(read, now.numbers);
  // A department that nobody asks about any more has nobody to tell.
  if (row === undefined || pressOf(now, name) === null || before.length === 0) return null;
  // A colleague has told them the new number since.
  if (row.last !== null && knowsNumbers(row.last.numbers, now.numbers) && sinceTheWord(before, row.last).length === 0) return null;
  return `The numbers changed while this page was open. ${nowAndBefore(now.numbers, before).replaceAll("\n", " ")}`;
}

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

export function askedFirst(name: string, read: RowRead, now: NumbersSeen): AskedFirst | null {
  const what = pressOf(now, name), last = rowOf(now, name)?.last ?? null;
  if (what === null) return null;
  const before = stoodBefore(read, now.numbers);
  const told = (numbers: EventNumbers, says = capital(knownWords(numbers))): Answer => ({ says, made: { what: "told", name, numbers, over: last } });
  const ask = (title: string, words: readonly string[], answers: AskedFirst["answers"]): AskedFirst =>
    ({ name, title, words: [...words, ...(before.length === 0 ? [] : [nowAndBefore(now.numbers, before)])].join("\n"), answers, of: now });

  if (what === "back" && last !== null) {
    const stood = last.id === read.last?.id;
    // The word that stood there is the one that is taken back.
    if (stood && before.length === 0) return null;
    return ask(`Take it back for ${name}?`, [`${who(last.saidBy)} ${stood ? "said" : "has said meanwhile"} that they know ${knownWords(now.numbers)}.`], [
      { says: "Take it back", made: { what, name, numbers: now.numbers, over: last } },
      // Whoever told them the number between says so here. Over a word that came after it, it would say the opposite of what they know.
      ...sinceTheWord(before, last).map(({ numbers }) => told(numbers, `They were told ${knownWords(numbers)}`)),
    ]);
  }
  if (before.length === 0) {
    if (read.last === null || !knowsNumbers(read.last.numbers, now.numbers)) return null;
    return ask(`What was ${name} told?`, ["That they knew the numbers has been taken back meanwhile."], [told(now.numbers)]);
  }
  // What is on record already was not told now.
  return ask(`What was ${name} told?`, ["The numbers changed while this page was open."],
    [told(now.numbers), ...before.filter(({ numbers }) => !knowsNumbers(last?.numbers ?? null, numbers)).map(({ numbers }) => told(numbers))]);
}
