import { isAddress, isNumberForAName } from "./people-erasure-text.js";

// ---------------------------------------------------------------------------
// Whose name stands in the few words that say whom an invoice is made out to
// (T-NNN): a name, an address and a reference, each typed by hand and by
// somebody else than the People Book.
//
// Taking somebody else's words is as bad as leaving hers, so this errs
// towards leaving. Two words that only happen to be her first name and her
// surname are nobody's ("14 John Street, Hamilton" is not John Hamilton), and
// a longer name is somebody else's ("Mary Ann Smith" is not Ann Smith).
//
//   - In the name: she is named where the whole of what is said of ONE person
//     is her full name, surname first or last, whatever its case and marks,
//     with a title, letters after it or a bracket beside it. "and", "&", "+",
//     "/" and a comma part two people. The one form of two people read as a
//     name is "Effie and Tom Paymaster".
//   - In the address: only where her name is all that stands between two
//     commas or line ends, with no number before it on that line and no
//     word of a place in it ("House", "Road", "Church").
//   - In the reference: only the whole name in one run of words.
//   - A name of one word ("Rosalind", "Mr Smith") is found only where it is
//     all that is said of one person, as it was written, and in the name alone.
//
// What this cannot find is looked for by hand (docs/operations/erasure-requests.md).
// ---------------------------------------------------------------------------

/** Letters whose stroke is part of them, which taking the marks off leaves; each with the plain letter it is read as. */
export const STROKED_LETTERS = { from: "\u00F8\u00D8\u0142\u0141\u0111\u0110\u00F0\u00D0\u0127\u0126\u0167\u0166\u0131", to: "oOlLdDdDhHtTi" } as const;
/** One letter that is written as two. */
export const LETTERS_AS_TWO: readonly (readonly [string, string])[] = [["\u00DF", "ss"], ["\u1E9E", "ss"], ["\u00E6", "ae"], ["\u00C6", "ae"], ["\u0153", "oe"], ["\u0152", "oe"], ["\u00FE", "th"], ["\u00DE", "th"]];
const APOSTROPHES = "'\u2019\u2018\u02BC\u0060\u00B4";
/** What a paste brings along and nobody sees: soft hyphens, joiners, marks of direction and of width. */
const UNSEEN = "\\u00AD\\u200B-\\u200F\\u2060-\\u2064\\uFEFF";

const TWO = new Map(LETTERS_AS_TWO);
const NOT_PLAIN = new RegExp(`[${STROKED_LETTERS.from}${LETTERS_AS_TWO.map(([letter]) => letter).join("")}${APOSTROPHES}]`, "gu");
const UNSEEN_OR_MARK = new RegExp(`[\\u0300-\\u036F\\uFE00-\\uFE0F${UNSEEN}]`, "gu");

/** A text by its plain letters: no case, no accents, no strokes, no apostrophes, and none of the marks that nobody sees. "O'Neill" and "ONEILL" read the same. */
function plain(text: string): string {
  const { from, to } = STROKED_LETTERS;
  return text.normalize("NFD").replace(UNSEEN_OR_MARK, "")
    .replace(NOT_PLAIN, (letter) => TWO.get(letter) ?? to.charAt(from.indexOf(letter))).toLowerCase();
}

/** Before a name, and no part of it. */
const TITLES = new Set(["mr", "mrs", "ms", "miss", "mx", "messrs", "dr", "prof", "rev", "revd", "cllr"]);
/** The same, but a name can hold or end with one ("Jack Lord"): a title only at its start. */
const TITLES_AT_THE_START = new Set([...TITLES, "sir", "dame", "lord", "lady", "doctor", "professor", "reverend", "councillor", "capt", "captain", "col", "colonel", "deacon", "madam"]);
/** After a name, and no part of it. */
const AFTER_A_NAME = new Set(["mbe", "obe", "cbe", "kbe", "dbe", "bem", "kc", "qc", "jp", "msp", "phd", "dphil", "mba", "bsc", "msc", "llb", "llm", "frcs", "mrcs", "mrcp", "acca", "fca", "aca", "dds", "rgn",
  "esq", "esquire", "jnr", "jr", "junior", "snr", "sr", "senior", "retd"]);
/** The same, where they stand in capitals: each can be a surname. */
const AFTER_A_NAME_IN_CAPITALS = new Set(["ma", "ba", "md", "bed", "hon", "hons", "mp", "ca"]);
/** What somebody is to somebody, or what an invoice is to them: it parts two people as a comma does. */
const ASIDE = new Set(["for", "from", "to", "with", "on", "behalf", "her", "his", "their", "my", "our", "mother", "father", "mum", "dad", "parent", "parents", "bride", "groom", "daughter", "son", "wife", "husband",
  "sister", "brother", "partner", "late", "estate", "executor", "executors"]);
/** Aside only beside one of those ("mother of the bride"): "Friends of Rose Hill" is a name of its own. */
const BESIDE_AN_ASIDE = new Set(["of", "the"]);
/** A name with one of these is a firm's or a place's: no word of it is a middle name. */
const FIRMS = new Set(["ltd", "limited", "llp", "plc", "cic", "co", "company", "sons", "bros", "brothers", "partners", "associates", "group", "trust", "charity", "society", "association", "club", "guild", "craft",
  "incorporation", "university", "college", "school", "church", "council", "office", "hotel", "hall", "house", "events", "of", "the"]);
/** They belong to the surname after them: no middle name, and no initial. */
const BEFORE_A_SURNAME = new Set(["o", "van", "von", "der", "den", "de", "del", "della", "di", "da", "dos", "du", "la", "le", "mac", "mc", "al", "el", "bin", "ibn", "ben", "st", "ter", "ten"]);
/** An address with one of these is a place's on that line, and a surname can be among them ("Rose Park"): there it is looked for by hand. */
const PLACES = new Set(["street", "st", "road", "rd", "avenue", "ave", "terrace", "crescent", "square", "place", "gardens", "house", "park", "church", "chapel", "cathedral", "university", "college", "school", "hospital",
  "hotel", "building", "buildings", "centre", "estate", "farm"]);

/** One word, or several that a hyphen holds together ("Ann-Marie"). */
interface Word {
  readonly letters: string;
  /** How many words an eye that saw every mark would count in it. */
  readonly count: number;
  readonly inCapitals: boolean;
}

/** What parts two people: the end of what is said, "and", a comma, or a word beside the name ("mother of"). */
type Gap = "end" | "and" | "comma" | "aside";

/** What is said of one person: what stands between two gaps. */
interface Said {
  readonly titles: readonly string[];
  readonly words: readonly Word[];
  readonly before: Gap;
  readonly after: Gap;
}

const LEAD_IN = /(?<![\p{L}\p{N}])(?:c\s*\/\s*o|f\s*\.?\s*a\s*\.?\s*o|attn|attention|care\s+of)(?![\p{L}\p{N}])\.?/giu;
/** "Paymaster & Sons" is one name, a firm's. */
const AND_SONS = /\s*(?:[&+]|(?<![\p{L}\p{N}])and(?![\p{L}\p{N}]))\s*(?=(?:sons|co|company|bros|brothers|partners|associates)(?![\p{L}\p{N}]))/giu;
/** "M.B.E." is one word. */
const DOTTED = /(?<![\p{L}\p{N}])(?:\p{L}\.){2,}\p{L}?(?![\p{L}\p{N}])/gu;
const BRACKET = /[([{]([^()[\]{}]*)[)\]}]/gu;
const LETTER = `[\\p{L}\\p{M}\\p{N}${APOSTROPHES}${UNSEEN}]`;
const WORD = new RegExp(`${LETTER}+(?:[-\\u2010\\u2011]${LETTER}+)*`, "gu");
const HYPHEN_OR_UNSEEN = new RegExp(`[-\\u2010\\u2011${UNSEEN}]+`, "u");
const POSSESSIVE = /['\u2019\u02BC]s$/iu;

const STRENGTH: Readonly<Record<Gap, number>> = { and: 0, comma: 1, aside: 2, end: 3 };

/** What stands between two words, as a gap; null where they stand side by side. */
function gapIn(between: string): Gap | null {
  if (/[;:|\r\n\t\u2013\u2014]|\s-+\s/u.test(between)) return "end";
  if (between.includes(",")) return "comma";
  return /[&+/\\]/u.test(between) ? "and" : null;
}

function wordOf(written: string): Word | null {
  const letters = plain(written).replace(/[-\u2010\u2011]/gu, "");
  if (letters === "") return null;
  const count = written.split(HYPHEN_OR_UNSEEN).filter((one) => plain(one) !== "").length;
  return { letters, count, inCapitals: written.length > 1 && written === written.toUpperCase() && written !== written.toLowerCase() };
}

/** One line as what is said of each person on it. `asides`: with the words beside a name read as gaps. */
function saidOn(line: string, asides: boolean): readonly Said[] {
  const read = [...line.matchAll(WORD)].map((match) => {
    const written = match[0].replace(POSSESSIVE, "");
    return { word: wordOf(written), at: match.index, end: match.index + match[0].length, owned: written !== match[0] };
  });
  const aside = read.map(({ word }) => asides && word !== null && ASIDE.has(word.letters));
  // "mother of the bride": from an aside outwards, over "of" and "the".
  for (const step of [1, -1]) {
    for (let at = step === 1 ? 1 : read.length - 2; at >= 0 && at < read.length; at += step) {
      if (asides && aside[at - step] === true && BESIDE_AN_ASIDE.has(read[at]?.word?.letters ?? "")) aside[at] = true;
    }
  }
  const said: Said[] = [];
  let open: { titles: string[]; words: Word[]; before: Gap } = { titles: [], words: [], before: "end" };
  const close = (after: Gap): void => {
    if (open.words.length === 0 && open.titles.length === 0) {
      const gap = STRENGTH[after] > STRENGTH[open.before] ? after : open.before;
      open = { ...open, before: gap };
      const last = said.pop();
      if (last !== undefined) said.push({ ...last, after: gap });
    } else if (open.words.length === 0 && after === "and") {
      // "Mr and Mrs Tom Paymaster": the first title waits for its name.
    } else {
      said.push({ ...open, after });
      open = { titles: [], words: [], before: after };
    }
  };
  let last = 0;
  for (const [index, { word, at, end, owned }] of read.entries()) {
    const gap = gapIn(line.slice(last, at));
    if (gap !== null) close(gap);
    last = end;
    if (word === null) continue;
    if (word.letters === "and") close("and");
    else if (aside[index] === true || /\p{N}/u.test(word.letters)) close("aside");
    else if (open.words.length === 0 && TITLES_AT_THE_START.has(word.letters)) open.titles.push(word.letters);
    else open.words.push(word);
    if (owned) close("aside");
  }
  close("end");
  return said;
}

/** A line's own words, with what stands in brackets either read as it stands or taken for a line of its own. */
function linesOf(text: string): readonly string[] {
  const line = text.replace(/\S*@\S*/gu, " ; ").replace(LEAD_IN, " ; ").replace(AND_SONS, " ").replace(DOTTED, (letters) => `${letters.replace(/\./gu, "")} `);
  const inBrackets = [...line.matchAll(BRACKET)].map((match) => match[1] ?? "");
  return inBrackets.length === 0 ? [line] : [line.replace(BRACKET, " "), ...inBrackets, line.replace(/[()[\]{}]/gu, " ")];
}

/** The words of a name without the titles and letters that stand in it; each way of reading them. */
function readings(words: readonly Word[]): readonly (readonly Word[])[] {
  const untitled = words.filter((word) => !TITLES.has(word.letters));
  let bare = untitled;
  while (bare.length > 1) {
    const end = bare.at(-1);
    if (end === undefined || !(AFTER_A_NAME.has(end.letters) || (end.inCapitals && AFTER_A_NAME_IN_CAPITALS.has(end.letters)))) break;
    bare = bare.slice(0, -1);
  }
  return [words, untitled, bare].filter((one, at, all) => one.length > 0 && all.findIndex((other) => other.length === one.length) === at);
}

const joined = (words: readonly Word[]): string => words.map((word) => word.letters).join("");
const spaced = (words: readonly Word[]): string => words.map((word) => word.letters).join(" ");
const counted = (words: readonly Word[]): number => words.reduce((sum, word) => sum + word.count, 0);

/** A name as it is looked for, one of the ways in which it can be written. */
export interface WrittenName {
  /** The same for everybody who is called so, however it is written: what two people of one name share. */
  readonly key: string;
  readonly words: readonly string[];
}

/** A name of the People Book, as it is looked for. */
export interface WholeName {
  /** From the first name to the surname: the whole name; without its initials; without one middle name, or with that name's initial. */
  readonly ways: readonly WrittenName[];
  /** Only as it was filed, and only where it is all that is said: a name of one word, or of two people. */
  readonly asFiled: WrittenName | null;
}

/** An initial, but for the "O" of "O Neill". */
const isInitial = ({ letters }: Word): boolean => Array.from(letters).length === 1 && !BEFORE_A_SURNAME.has(letters) && letters.toUpperCase() !== letters;

function waysOf(words: readonly Word[]): readonly (readonly Word[])[] {
  const ways = [words];
  if (words.some((word) => FIRMS.has(word.letters))) return ways;
  const named = words.filter((word) => !isInitial(word));
  if (named.length < words.length) ways.push(named);
  for (const way of [...ways]) {
    for (let at = 1; at < way.length - 1; at += 1) {
      const middle = way[at];
      if (middle === undefined || BEFORE_A_SURNAME.has(middle.letters)) continue;
      ways.push([...way.slice(0, at), ...way.slice(at + 1)]);
      ways.push([...way.slice(0, at), { ...middle, letters: Array.from(middle.letters)[0] ?? "", count: 1 }, ...way.slice(at + 1)]);
    }
  }
  // An initial and a surname are nobody's full name, unless that is how the whole name stands in the Book.
  return ways.filter((way) => way === words || way.filter((word) => !isInitial(word)).length >= 2);
}

const writtenAs = (words: readonly Word[], key = joined(words)): WrittenName => ({ key, words: words.map((word) => word.letters) });

function wholeName(filed: string): WholeName | null {
  const said = saidOn(linesOf(filed.replace(/\s+/gu, " "))[0] ?? "", false);
  const [first, second] = said;
  const all = said.flatMap((one) => one.words);
  if (first === undefined || all.length === 0) return null;
  // Two people filed as one are found as they are filed: whose the surname is, nobody has said.
  if (said.length > 1 && said.slice(0, -1).every((one) => one.after === "and")) return { ways: [], asFiled: writtenAs(all, asFiled(said)) };
  const own = readings(first.words).at(-1) ?? [];
  const names = said.length === 1 || !BEFORE_A_SURNAME.has(own[0]?.letters ?? "") ? [own] : [];
  // "Paymaster, Effie"; "Effie Paymaster, Bakers Ltd" only says more of her.
  if (first.after === "comma" && second !== undefined && said.length === 2 && !second.words.some((word) => FIRMS.has(word.letters))) {
    names.push(readings([...second.words, ...first.words]).at(-1) ?? []);
  }
  const whole = names.filter((words) => words.filter((word) => !isInitial(word)).length >= 2 || (words.length >= 2 && counted(words) >= 3));
  if (whole.length > 0) return { ways: distinctKeys(whole.flatMap(waysOf).map((words) => writtenAs(words))), asFiled: null };
  const [alone] = names.slice(-1);
  return alone === undefined || alone.length === 0 ? null : { ways: [], asFiled: writtenAs(alone, asFiled([{ ...first, titles: said.flatMap((one) => one.titles), words: alone }])) };
}

/** All that is said on a line, as it was written but for its case and marks; titles count only where nothing else would be left than one word. */
function asFiled(said: readonly Said[]): string {
  const titled = said.reduce((sum, one) => sum + one.words.length, 0) < 2;
  return said.map((one) => [...(titled || said.length === 1 ? one.titles : []), spaced(one.words)].join(" ")).join(" & ");
}

/** The names, as they are looked for. An address or a number is found as it is (people-erasure-text.ts), and is not one of these.
 *  `alone`: whether a name of one word counts, which only the People Book's own does: somebody who typed "Rose" into a form can be anybody. */
export function wholeNames(names: readonly (string | null | undefined)[], options: { readonly alone: boolean }): readonly WholeName[] {
  return names.flatMap((name) => {
    if (name === null || name === undefined || isAddress(name) || isNumberForAName(name)) return [];
    const sought = wholeName(name);
    return sought === null || (sought.asFiled !== null && !options.alone) ? [] : [sought];
  });
}

/** Those of the living, by whom somebody else's words stay as they are: two people whom the People Book has as one are each of
 *  them too. "Sarah & James Smith" is Sarah Smith and James Smith, and one of the two gives the name for the invoices. It is
 *  asked of the living alone: whose the surname is, nobody has said, and by a guess nothing is taken. */
export function livingNames(names: readonly (string | null | undefined)[]): readonly WholeName[] {
  return [...wholeNames(names, { alone: true }), ...names.flatMap((name) => eachOf(name ?? ""))];
}

function eachOf(filed: string): readonly WholeName[] {
  const said = saidOn(linesOf(filed.replace(/\s+/gu, " "))[0] ?? "", false);
  if (!said.some((one) => one.after === "and")) return [];
  const all = said.map((one) => readings(one.words).at(-1) ?? []);
  const last = all.at(-1) ?? [];
  // "Smith, Sarah and James": one word before the comma, and first names after it.
  const ahead = said[0]?.after === "comma" && all.every((words) => words.length === 1);
  const surname = ahead ? all[0] ?? [] : last.slice(1);
  const called = (ways: readonly (readonly Word[])[]): WholeName => ({ ways: distinctKeys(ways.map((way) => writtenAs(way))), asFiled: null });
  return (ahead ? all.slice(1) : all).flatMap((words) => {
    if (words.length === 1) return surname.length === 0 ? [] : [called(waysOf([...words, ...surname]))];
    // Of "Sarah Jane & James Smith" the Jane can be a surname or not, so she is called both, and no Sarah Smith.
    return [called(waysOf(words)), ...(words === last || surname.length === 0 ? [] : [called([[...words, ...surname]])])];
  });
}

/** Whether what is written, all of it, is a name: from the first name on, or from the surname on. */
function isWritten(letters: string, name: WrittenName): boolean {
  if (letters === name.key) return true;
  return letters.length === name.key.length && name.words.some((_, at) => at > 0 && letters === name.words.slice(at).join("") + name.words.slice(0, at).join(""));
}

/** Everything on a line that reads as the full name of one person. `natural`: from the first name on, as the line itself says. */
function fullNamesIn(said: readonly Said[]): readonly { readonly written: string; readonly natural: boolean }[] {
  const found: { written: string; natural: boolean }[] = [];
  for (const [at, one] of said.entries()) {
    const next = said[at + 1];
    for (const words of readings(one.words)) {
      if (counted(words) >= 2) found.push({ written: joined(words), natural: false });
      // "Effie and Tom Paymaster": a first name, and the surname at the end of who comes after.
      if (words.length === 1 && one.after === "and" && next !== undefined) {
        for (const theirs of readings(next.words)) for (let cut = 1; cut < theirs.length; cut += 1) found.push({ written: joined(words) + joined(theirs.slice(cut)), natural: true });
      }
    }
    if (one.after !== "comma" || next === undefined) continue;
    // "Paymaster, Effie", and "Paymaster, Effie and Tom": but the John of "Smith, John and Mary Brown" is a Brown.
    let end = at + 1;
    while (said[end]?.after === "and" && said[end + 1] !== undefined) end += 1;
    const firsts = said.slice(at + 1, end + 1);
    if (firsts.length > 1 && firsts.some((first) => first.words.length !== 1)) continue;
    for (const first of firsts) for (const surname of readings(one.words)) for (const theirs of readings(first.words)) found.push({ written: joined(theirs) + joined(surname), natural: true });
  }
  return found;
}

/** `turned`: whether "Paymaster Effie" is she. Not in an address: "Fort William" is not William Fort. */
function waysFound(said: readonly Said[], names: readonly WholeName[], turned = true): readonly WrittenName[] {
  const here = fullNamesIn(said);
  return names.flatMap(({ ways }) => ways).filter((way) => here.some((one) => (one.natural || !turned ? one.written === way.key : isWritten(one.written, way))));
}

/** The names filed as one word, or as two people, that are all that is said of somebody on the line. */
function filedFound(said: readonly Said[], names: readonly WholeName[]): readonly WrittenName[] {
  const alone = new Set<string>();
  let from = 0;
  for (const [at, one] of said.entries()) {
    if (one.after === "and") continue;
    const run = said.slice(from, at + 1);
    from = at + 1;
    if ((run[0]?.before ?? "end") !== "end" || one.after !== "end") continue;
    alone.add(asFiled(run));
    for (const [place, person] of run.entries()) {
      // The Rosalind of "Rosalind and Tom Friend" is a Friend.
      if ((run[place + 1]?.words.length ?? 1) === 1) alone.add(asFiled([person]));
    }
  }
  return names.flatMap(({ asFiled: filed }) => (filed !== null && alone.has(filed.key) ? [filed] : []));
}

const distinctKeys = (found: readonly WrittenName[]): readonly WrittenName[] => [...new Map(found.map((one) => [one.key, one])).values()];

/** Which of the names stand in a field that is nothing but a name. */
export function namesInName(text: string, names: readonly WholeName[]): readonly WrittenName[] {
  return distinctKeys(text.split(/\r?\n/u).flatMap(linesOf).flatMap((line) => {
    const said = saidOn(line, false);
    return [...waysFound(said, names), ...filedFound(said, names), ...waysFound(saidOn(line, true), names)];
  }));
}

/** Which of the full names stand in an address. `filed`: and which two people who are filed as one. */
export function namesInAddress(text: string, names: readonly WholeName[], filed = false): readonly WrittenName[] {
  const lines = text.split(/\r?\n/u).flatMap(linesOf)
    // From its first number on a line is a place; "c/o" begins another.
    .flatMap((line) => line.split(";")).map((piece) => piece.replace(/[^\s,]*\p{N}.*$/u, ""));
  return distinctKeys(lines.flatMap((line) => (holdsAPlace(line) ? line.split(",").filter((piece) => !holdsAPlace(piece)) : [line]))
    .flatMap((piece) => {
      const said = saidOn(piece, false);
      return [...waysFound(said, names, false), ...(filed ? filedFound(said, names) : [])];
    }));
}

function holdsAPlace(piece: string): boolean {
  return [...piece.matchAll(WORD)].some((match) => PLACES.has(plain(match[0])));
}

/** Where in a reference the names stand: each a run of words side by side, or the surname, a comma and the rest. */
function runsOf(text: string, names: readonly WrittenName[]): readonly { readonly from: number; readonly to: number; readonly name: WrittenName }[] {
  const words = [...text.matchAll(WORD)].flatMap((match) => {
    const own = match[0].replace(POSSESSIVE, "");
    const word = wordOf(own);
    return word === null ? [] : [{ ...word, from: match.index, to: match.index + own.length, end: match.index + match[0].length }];
  });
  const found: { from: number; to: number; name: WrittenName }[] = [];
  const longest = Math.max(0, ...names.map((name) => name.key.length));
  for (const [at, first] of words.entries()) {
    let [letters, count, end] = ["", 0, first.from];
    let surname: number | null = null;
    for (const word of words.slice(at)) {
      const between = text.slice(end, word.from);
      if (surname === null && letters !== "" && /^\s*,\s*$/u.test(between)) surname = letters.length;
      else if (!/^[\s.]*$/u.test(between)) break;
      letters += word.letters;
      count += word.count;
      end = word.end;
      if (letters.length > longest) break;
      if (count < 2) continue;
      const cut = surname;
      // "Green, Will collect" says what Will does: after a comma nothing may follow side by side.
      const alone = cut === null || !/^\s*[\p{L}\p{N}]/u.test(text.slice(end));
      const name = names.find((one) => (cut === null ? isWritten(letters, one) : alone && letters.slice(cut) + letters.slice(0, cut) === one.key));
      if (name !== undefined) found.push({ from: first.from, to: word.to, name });
    }
  }
  return found;
}

/** Everybody whose full name stands in a field that is nothing but a name, as names to look past in what stands beside it. */
export function everybodyIn(text: string): readonly WholeName[] {
  return text.split(/\r?\n/u).flatMap(linesOf).flatMap((line) => saidOn(line, false)).flatMap((one) => readings(one.words))
    .filter((words) => counted(words) >= 2).map((words) => ({ ways: [writtenAs(words)], asFiled: null }));
}

/** Whose names in a reference are somebody else's. */
export interface ElseNamed {
  /** Theirs where it is longer: the "Mary Ann Smith" beside whom an "Ann Smith" is looked for. */
  readonly longer: readonly WholeName[];
  /** Theirs also where it is the very same words: somebody living, whom nobody can tell from who is looked for. */
  readonly living: readonly WholeName[];
}

/** Which of the full names stand in a reference, but for where they are somebody else's. */
export function namesInReference(text: string, names: readonly WholeName[], others: ElseNamed): readonly WrittenName[] {
  return distinctKeys(standing(text, names, others).map(({ name }) => name));
}

function standing(text: string, names: readonly WholeName[], others: ElseNamed): ReturnType<typeof runsOf> {
  const waysOfAll = (people: readonly WholeName[]): readonly WrittenName[] => people.flatMap(({ ways }) => ways);
  const longer = runsOf(text, waysOfAll(others.longer));
  const living = [...runsOf(text, waysOfAll(others.living)), ...couplesIn(text, others.living)];
  const within = (run: { readonly from: number; readonly to: number }, other: { readonly from: number; readonly to: number }): boolean => other.from <= run.from && other.to >= run.to;
  return runsOf(text, waysOfAll(names)).filter((run) => !longer.some((other) => within(run, other) && other.to - other.from > run.to - run.from) && !living.some((other) => within(run, other)));
}

/** Where two people who are filed as one stand in a reference: the words of both in their order, whatever stands between them. */
function couplesIn(text: string, names: readonly WholeName[]): readonly { readonly from: number; readonly to: number }[] {
  const words = [...text.matchAll(WORD)].map((match) => ({ letters: plain(match[0].replace(POSSESSIVE, "")), from: match.index, to: match.index + match[0].length })).filter(({ letters }) => letters !== "and");
  return names.flatMap(({ asFiled: filed }) => (filed === null || filed.words.length < 2 ? [] : words.flatMap((first, at) => {
    const last = words[at + filed.words.length - 1];
    return last !== undefined && filed.words.every((word, step) => words[at + step]?.letters === word) ? [{ from: first.from, to: last.to }] : [];
  })));
}

/** A reference with `erased` where one of the names stood, and everything else as it was. */
export function referenceWithout(text: string, names: readonly WholeName[], others: ElseNamed, erased: string): string {
  let [rest, from] = ["", 0];
  for (const run of [...standing(text, names, others)].sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (run.from < from) continue;
    rest += text.slice(from, run.from) + erased;
    from = run.to;
  }
  return rest + text.slice(from);
}

/** LIKE patterns, all of which a text by its plain letters alone (no spaces, nothing but a to z and digits) passes wherever the name can be found in it. */
export function lettersPatterns(name: WrittenName): readonly string[] {
  return name.words.map((word) => `%${word.replace(/[^a-z0-9]+/gu, "%")}%`);
}
