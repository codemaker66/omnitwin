import { ERASED_TEXT, isAddress, isNumberForAName, namePatterns, withoutNames } from "./people-erasure-text.js";

// ---------------------------------------------------------------------------
// A name that somebody stopped in the middle of (T-934).
//
// The planner saves a piece's words as they are typed, so a rest inside a name
// leaves "Next to Isla Er" in the change history, and perhaps in a saved
// revision, one change before "Next to Isla Erasable by the door". No search
// for the name finds that text.
//
// Only what was typed on the same piece can tell it: there the words went on to
// the whole name. So the texts of each piece whose words name them are looked
// through (a piece that is saved for the first time goes on under another id,
// from the text it had reached), and a text counts when it holds
//   - the beginning of the name (its first word and a letter of the next, or of
//     an address the first two words before its "@"), in any case and spacing,
//     with nothing after it that could be the rest of another name; or
//   - at the place where the whole name came to stand, between the same words,
//     the name with a slip in it, or the family name alone.
//
// What is found is that whole text, and only that text is reworded, wherever it
// was saved. The half itself is never looked for elsewhere: "Maria de" is in
// "Maria de Luca" too, and "0141 496" in every other number of that part of the
// city. What cannot be told here is on the operator's list
// (docs/operations/erasure-requests.md).
//
// Everything here is pure: people-erasure.ts reads the texts and writes them.
// ---------------------------------------------------------------------------

/** A text that stood on a piece for a while. */
export interface TypedText {
  readonly piece: string;
  readonly words: string;
}

/** A text that holds a name half typed: the half, and the text without it. */
export interface HalfTypedText {
  readonly words: string;
  readonly half: string;
  readonly without: string;
}

/** Each such text, by its words as they were saved, with what an erasure leaves of it. */
export type HalfTypedTexts = ReadonlyMap<string, string>;

/** A run of letters and digits, which is where a half can begin and end. */
const RUN = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;
/** Letters of an address right before a place: what stands there is the end of it. */
const INSIDE_AN_ADDRESS = /[\p{L}\p{N}][._%+'-]*$|@$/u;
/** The first two words of the part before the "@", which are a full name, or all of that part. */
const ADDRESS_BEGUN = /^(?:[^@._%+-]+[._%+-]+[\p{L}\p{N}]|[^@]+@)/u;
/** The marks an address goes on with, after which nothing of it was typed yet. */
const ADDRESS_GOES_ON = /^[@._%+-]+(?=\s|$)/u;
/** What another name could go on with: a capital, a figure, or a mark that joins two words. */
const COULD_BE_A_NAME = /^(?:\s*["'\u2018\u201C(]?[\p{Lu}\p{Lt}\p{N}]|[-'\u2019@._%+](?=[\p{L}\p{N}]))/u;

/** In any case and spacing, with or without its accents. */
function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/\s+/gu, " ");
}

/** The slips a typed word of this length may hold and still be that word. */
function slipsIn(letters: number): number {
  return letters < 3 ? 0 : letters < 6 ? 1 : 2;
}

/** The least number of slips (a letter wrong, left out, too many, or two the wrong way round) between
 *  `typed` and `word`, or between `typed` and the beginning of `word` that is nearest to it. */
function slipsBetween(typed: string, word: string, begunIsEnough: boolean): number {
  const [from, to] = [Array.from(typed), Array.from(word)];
  let twoBack: readonly number[] = [];
  let back: readonly number[] = Array.from({ length: to.length + 1 }, (_, at) => at);
  for (const [i, letter] of from.entries()) {
    const row = [i + 1];
    for (const [j, wanted] of to.entries()) {
      const swapped = i > 0 && j > 0 && letter === to[j - 1] && from[i - 1] === wanted ? (twoBack[j - 1] ?? 0) + 1 : Infinity;
      row.push(Math.min((back[j] ?? 0) + (letter === wanted ? 0 : 1), (back[j + 1] ?? 0) + 1, (row[j] ?? 0) + 1, swapped));
    }
    twoBack = back;
    back = row;
  }
  return begunIsEnough ? Math.min(...back) : back[to.length] ?? Infinity;
}

/** A name to look for, ready to be compared. */
interface Sought {
  readonly name: string;
  readonly words: readonly string[];
  readonly address: boolean;
  readonly number: boolean;
}

function soughtFrom(name: string): Sought {
  const compared = plain(name);
  return { name: compared, words: compared.split(" "), address: isAddress(name), number: isNumberForAName(name) };
}

/** Whether `typed` is the beginning of the name, or the name in another case, from its second word on. */
function begins(typed: string, { name, words, address }: Sought): boolean {
  if (!name.startsWith(typed)) return false;
  return address ? ADDRESS_BEGUN.test(typed) : typed.length > (words[0]?.length ?? 0) + 1;
}

/** Whether `typed` is the name, or its beginning from the second word on, with a slip in it; or the family name alone. */
function slippedOrFamilyName(typed: string, { words, address, number }: Sought): boolean {
  if (address || number) return false;
  const typedWords = typed.split(" ");
  const last = typedWords.length - 1;
  if (last === 0) return words.length > 1 && typed.length > 2 && typed === words[words.length - 1];
  return last < words.length && typedWords.every((word, index) =>
    slipsBetween(word, words[index] ?? "", index === last) <= slipsIn(word.length));
}

/** Where in a text the whole name came to stand: the words before it, ready to be compared, and all that ever followed it there. */
type Places = Map<string, Set<string>>;

function placesOf(texts: readonly string[], names: readonly string[]): Places {
  const places: Places = new Map();
  const patterns = namePatterns(names);
  for (const text of texts) {
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const before = plain(text.slice(0, match.index));
        const after = places.get(before) ?? new Set<string>();
        after.add(plain(text.slice(match.index + match[0].length)));
        places.set(before, after);
      }
    }
  }
  return places;
}

/** The half that a text of a piece holds, that piece having named them in `places`; null when it holds none. */
function halfIn(words: string, sought: readonly Sought[], places: Places, afters: readonly string[]): HalfTypedText | null {
  const runs = [...words.matchAll(RUN)].map((run) => ({ from: run.index, to: run.index + run[0].length, letters: run[0].length }));
  const longest = Math.max(...sought.map(({ name }) => name.length)) + 4;
  for (const [first, { from }] of runs.entries()) {
    const before = words.slice(0, from);
    const here = places.get(plain(before));
    const alone = !INSIDE_AN_ADDRESS.test(before);
    // The longest that can be one of the names, back to its first word.
    for (let last = runs.length - 1; last >= first; last -= 1) {
      const run = runs[last];
      if (run === undefined || run.to - from > longest) continue;
      const typed = plain(words.slice(from, run.to));
      for (const name of sought) {
        const marks = name.address ? ADDRESS_GOES_ON.exec(words.slice(run.to))?.[0] ?? "" : "";
        const to = run.to + marks.length;
        const left = words.slice(to);
        const rest = plain(left);
        const nothing = rest.trim() === "";
        const asBefore = nothing || (here !== undefined && [...here].some((after) => after.endsWith(rest)));
        const found = begins(typed + marks, name) && (!name.address || alone)
          // Between two words of the name it could be another's too, so only with nothing after it, or what followed the whole name.
          ? nothing || afters.some((after) => after.endsWith(rest))
            || (!name.number && !COULD_BE_A_NAME.test(left) && (typed === name.name || (run.letters >= 4 && !name.name.startsWith(`${typed} `))))
          : here !== undefined && asBefore && slippedOrFamilyName(typed, name);
        if (!found) continue;
        const without = `${before}${ERASED_TEXT}${left}`.slice(0, Math.max(words.length, ERASED_TEXT.length));
        return { words, half: words.slice(from, to), without };
      }
    }
  }
  return null;
}

/** The texts that hold one of the names half typed, each once: told by the texts of the same piece that name them whole. */
export function halfTypedTexts(typed: readonly TypedText[], names: readonly string[]): readonly HalfTypedText[] {
  const onPiece = new Map<string, Set<string>>();
  const piecesWith = new Map<string, Set<string>>();
  for (const { piece, words } of typed) {
    onPiece.set(piece, (onPiece.get(piece) ?? new Set<string>()).add(words));
    piecesWith.set(words, (piecesWith.get(words) ?? new Set<string>()).add(piece));
  }
  const sought = names.map(soughtFrom);
  const found = new Map<string, HalfTypedText>();
  for (const [named, texts] of onPiece) {
    const places = placesOf([...texts], names);
    if (places.size === 0) continue;
    const afters = [...new Set([...places.values()].flatMap((after) => [...after]))];
    // The piece itself, and those that a half on it was begun on: the same piece, before it was first saved.
    const pieces = new Set([named]);
    for (const piece of pieces) {
      for (const words of onPiece.get(piece) ?? []) {
        if (withoutNames(words, names) !== words) continue;
        const half = found.get(words) ?? halfIn(words, sought, places, afters);
        if (half === null) continue;
        found.set(words, half);
        for (const other of piecesWith.get(words) ?? []) pieces.add(other);
      }
    }
  }
  return [...found.values()];
}

/** The value with every string in it that is one of those texts, at any depth, as an erasure leaves it; the same value when none is. */
export function withoutHalfTyped<T>(value: T, texts: HalfTypedTexts): T {
  if (texts.size === 0) return value;
  if (typeof value === "string") return (texts.get(value) ?? value) as T;
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    const next = items.map((item) => withoutHalfTyped(item, texts));
    return (next.some((item, index) => item !== items[index]) ? next : value) as T;
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value);
    const next = entries.map(([key, item]) => [key, withoutHalfTyped<unknown>(item, texts)] as const);
    return (next.some(([, item], index) => item !== entries[index]?.[1]) ? Object.fromEntries(next) : value) as T;
  }
  return value;
}
