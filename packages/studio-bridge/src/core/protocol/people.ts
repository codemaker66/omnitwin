import { PLAN_ERASED_WORD } from "@omnitwin/types/plan-texts";

// ---------------------------------------------------------------------------
// What in a text can name somebody, for the words that a removal leaves in doubt (contract 4.6).
//
// Of a text in doubt and one that stands elsewhere, only a name in both can say that the second was made from the first:
// an address, a phone number, or two words side by side that are written as a name is. Two notes both say "nut allergy",
// and neither is a copy of the other for that. So of the text elsewhere only the name goes, and what the person wrote
// beside it stays.
// ---------------------------------------------------------------------------

/** A phone number as people write one: six digits or more, and an extension. */
export const NUMBER = "\\+?(?=(?:[\\s().-]*\\d){6})\\d[\\d\\s().-]*\\d(?:\\s?(?:ext|x)\\.?\\s*\\d+)?";

/** An erasure takes a full name, of two words or more with two letters each, an email address, or a phone number somebody is filed under in place of a name, and nothing else: "Table 5" is none of them. */
export function canHoldAName(text: string): boolean {
  return text.includes("@") || /\S{2}\s+\S{2}/u.test(text) || text.replace(/\D/gu, "").length >= 6;
}

/** Whether it is written as a name can be, or as an address or a number: in a few words, with nothing between them that no name has. A figure at the end of a word is part of it: "Mary Smith2". */
export function readsAsAName(text: string): boolean {
  const rest = text.includes("@") ? "" : text.replace(new RegExp(NUMBER, "gu"), "").trim();
  return /^(?:[\p{L}\p{M}\s.,'’‘`´()"“”‐–-]|(?<=\p{L}\p{N}*)\p{N})*$/u.test(rest) && rest.split(/\s+/u).length <= 5;
}

/** Whether anybody is meant by it, as far as its words tell: nobody by "Bride and Groom". */
export const canNameSomebody = (text: string): boolean =>
  canHoldAName(text) && (tokensOf(text).some(({ is, key }) => is === "address" || (is === "word" && !isPlain(key) && !LITTLE.has(key))) || text.replace(/\D/gu, "").length >= 6);

/** The marks around an address are none of it, nor is the full stop that ends its sentence. */
const ADDRESS = "[\\p{L}\\p{N}](?:[\\p{L}\\p{N}._%+'’-]*[\\p{L}\\p{N}_])?@[\\p{L}\\p{N}](?:[\\p{L}\\p{N}.-]*[\\p{L}\\p{N}])?";
const TOKEN = new RegExp(`${ADDRESS}|[\\p{L}\\p{M}\\p{N}]+`, "gu");
/** Between the words of one name, however it is written: "Mary (Molly) Smith", "O’Brien", "Smith, Mary", "Smith-Reid". A dash with room on both sides stands between two people. */
const WITHIN_A_NAME = /^(?!\s+[‐-–-]\s)[\s.,'’‘`´"“”()‐-–-]{1,4}$/u;
/** Between the groups of one number. */
const WITHIN_A_NUMBER = /^[\s().–-]{1,3}$/u;

const listed = (words: string): ReadonlySet<string> => new Set(words.split(" "));
/** Small words that a title writes with a capital. */
const LITTLE = listed("a and at by for from in is of on our the their they with you your table tables");
/** The same, that are somebody's first name too: "An Nguyen", but not "An Evening". */
const SHORT = listed("an no or to");
/** What stands in a name in small letters: "Maria de la Cruz". */
const PARTICLES = listed("d l t ab abu af al ap av bat ben bin bint da das de del della den der des di do dos du e el ferch ibn la las le lo los mac na nic op san st te ten ter ui ul van von y zu zum zur");
/** Words that plans are full of. Two side by side are nobody ("Top Table"), and one beside another word may be somebody ("Lee Child"). */
const THINGS = listed("access adult adults afternoon aisle allergic allergies allergy area arrival baby back balloon balloons bar beef birthday block bouquet breakfast breakout bridesmaid bridesmaids buffet cake candle candles canapes ceilidh celery centre centrepiece "
  + "ceremony chair chairs champagne check chiavari chicken child children christmas circular coeliac cocktail coffee conference convener corridor course cream dairy dance dancefloor deacon december decor diabetic dietary dinner dj doors drink drinks early egg eggs eight emergency entrance entry evening event events "
  + "exit extra family fire first five flower flowers four frame free friday friends front gallery gift gifts gluten groomsmen guests half halal halls hearing hen honour husband intolerant ivory january kids kitchen kosher lactose late layout left lectern level linen live lunch maid main matron meal menu menus "
  + "microphone middle milk monday morning mother father mum mustard dad navy near needs nibbles night nine november number nut nuts october one option oval parking party peanut peanuts penicillin photo photographer photography photos piano plan please plus programme projector purple ramp reaction rear reception rectangular registry "
  + "requirements reserved right room rooms round row rows saloon saturday screen seat seated seating seats second section september sesame set seven severe shellfish side sign signing sit six smoking soya speaker speakers speech speeches square stag stage staff stall standing string sunday supreme tea teenagers ten third three "
  + "thursday tie toast toasts toilet toilets top trades trestle tuesday two upper uses usher ushers vegan vegans vegetarian vegetarians velvet vip waiter waiters waitress walking wedding wednesday welcome wheat wheelchair wife wifi window windows wine zone");
const MORE_THINGS = listed("band best black blue bride cook door fish floor garden gold grand green groom guest hall head high house long loop low man music pink quiet red silver slow small large wall white wood");
/** What stands before a name and is none of it: "Dr Ann Lee" is an Ann Lee. */
const TITLES = listed("aunt auntie captain colonel cousin dame dean dr gran grandad grandma grandpa granny lady lord major miss mr mrs ms mx nan nanny prof professor rev reverend sir sister brother uncle");
const isPlain = (key: string): boolean => THINGS.has(key) || MORE_THINGS.has(key) || SHORT.has(key);

/** Whether a word, in small letters, can be a part of somebody's name or number: "door" and "the" are none, and nor is the "8" of "8 seats". */
export const canBeOfAName = (word: string): boolean => !isPlain(word) && !LITTLE.has(word) && !/^\p{N}{1,2}$/u.test(word);

interface Token {
  /** As it is compared: in small letters. */
  readonly key: string;
  readonly written: string;
  readonly start: number;
  readonly end: number;
  readonly is: "word" | "digits" | "address";
  /** What stands between it and the one before. */
  readonly after: string;
}

function tokensOf(text: string): readonly Token[] {
  let last = 0;
  return Array.from(text.matchAll(TOKEN), ({ 0: written, index }) => {
    const after = text.slice(last, index);
    last = index + written.length;
    return { key: written.normalize("NFC").toLowerCase(), written, start: index, end: last, is: written.includes("@") ? "address" : /^\p{N}+$/u.test(written) ? "digits" : "word", after };
  });
}

/** The text as it is compared as a whole, by its words. */
const wholeOf = (tokens: readonly Token[]): string => tokens.map(({ key }) => key).join(" ");

/** A part of a text that can name somebody: which tokens, how it is looked for, and how it is written there. */
interface Part { readonly from: number; readonly to: number; readonly key: string; readonly written: string }

const partOf = (tokens: readonly Token[], from: number, to: number): Part => {
  const said = (of: (token: Token) => string): string => tokens.slice(from, to + 1).map((token, index) => (index === 0 ? "" : token.after.includes(",") ? ", " : " ") + of(token)).join("");
  return { from, to, key: said(({ key }) => key), written: said(({ written }) => written) };
};

/** Whether a word is written as one of a name's is: with a capital, or in letters that have none. After a hyphen a small one goes on with it ("Eun-ji"). */
function isNamed(tokens: readonly Token[], index: number): boolean {
  const token = tokens[index];
  if (token === undefined || token.is !== "word" || token.written === PLAN_ERASED_WORD || LITTLE.has(token.key)) return false;
  // A letter by itself is no name, but for the "O" of "O’Brien" and the "J." of "J. Smith".
  if (/^\p{Lu}$/u.test(token.written) && !/^['’`´.]/u.test(tokens[index + 1]?.after ?? "")) return false;
  return !/^[\p{Ll}\p{N}]/u.test(token.written) || (index > 0 && token.after === "-" && isNamed(tokens, index - 1));
}

/** Two words of a name, side by side but for its particles and a letter by itself ("Mary J Smith"). "Mary Smith Jones" has two of these, and any of them is enough to know it by. */
function pairsIn(tokens: readonly Token[]): readonly Part[] {
  return tokens.flatMap((token, from): readonly Part[] => {
    if (!isNamed(tokens, from)) return [];
    let to = from + 1;
    while (to - from <= 3 && (PARTICLES.has(tokens[to]?.written ?? "") || (/^\p{Lu}$/u.test(tokens[to]?.written ?? "") && !isNamed(tokens, to))) && WITHIN_A_NAME.test(tokens[to]?.after ?? "")) to += 1;
    const next = tokens[to];
    if (next === undefined || !isNamed(tokens, to) || !WITHIN_A_NAME.test(next.after)) return [];
    // After a comma stands a first name ("Hall, John"), and no "Nut"; and where a whole name ends at it, somebody else ("Ann Smith, Tom Reid").
    const ends = isNamed(tokens, from - 1) && WITHIN_A_NAME.test(token.after) && !token.after.includes(",");
    // "Kitchen, Michael" is somebody, and "Flowers, Tom Reid" is Tom Reid.
    const begins = isNamed(tokens, to + 1) && WITHIN_A_NAME.test(tokens[to + 1]?.after ?? "") && tokens[to + 1]?.after.includes(",") === false;
    if (next.after.includes(",") ? ends || isPlain(next.key) || (begins && THINGS.has(token.key)) : isPlain(token.key) && isPlain(next.key)) return [];
    return [partOf(tokens, from, to)];
  });
}

/** The same of what is known to be names, however they are written. */
const anyPairsIn = (tokens: readonly Token[]): readonly Part[] => tokens.flatMap(({ is, after }, index) =>
  (index > 0 && is === "word" && tokens[index - 1]?.is === "word" && /^[\s,&.'’-]+$/u.test(after) ? [partOf(tokens, index - 1, index)] : []));

/** What begins with a date or with two times of day is nobody's number. */
const WHEN = /^(?:(?:\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})|\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}\.\d{2}\s?[–-]\s?\d{1,2}\.\d{2}|\d{1,2} \d{1,2} (?:19|20)\d{2})(?!\.?\d)|\d{4}\s?[–-]\s?\d{4}$)/u;

/**
 * Every phone number that can be read here: groups of digits side by side that make one, from its first group on. Of two
 * numbers with only a space between them each is found, and so is one that a table's number stands before.
 */
function numbersIn(text: string, tokens: readonly Token[]): readonly Part[] {
  return tokens.flatMap((token, from): readonly Part[] => {
    const goesOnFrom = from > 0 && tokens[from - 1]?.is === "digits" ? token.after : null;
    if (token.is !== "digits" || (goesOnFrom !== null && /^[.–-]$/u.test(goesOnFrom))) return [];
    const plus = /\+\(?$/u.test(token.after);
    const found: Part[] = [];
    let digits = "";
    for (let to = from; to < tokens.length && digits.length <= 15; to += 1) {
      const next = tokens[to];
      if (next?.is !== "digits" || (to > from && !WITHIN_A_NUMBER.test(next.after))) break;
      digits += next.key;
      // A whole number has its area or its country before it. A shorter one is known where nothing goes on from it.
      const ends = tokens[to + 1]?.is !== "digits" || !WITHIN_A_NUMBER.test(tokens[to + 1]?.after ?? "");
      const begins = goesOnFrom === null || !WITHIN_A_NUMBER.test(goesOnFrom);
      const isOne = plus || digits.startsWith("0") ? digits.length >= 9 : digits.length >= 6 && begins && ends;
      if (isOne && digits.length <= 15 && !WHEN.test(text.slice(token.start, next.end))) found.push({ from, to, key: digits, written: digits });
    }
    return found;
  });
}

const addressesIn = (tokens: readonly Token[]): readonly Part[] => tokens.flatMap(({ is, key }, index) => (is === "address" ? [{ from: index, to: index, key, written: key }] : []));

/** Who can be read in a text. */
const peopleIn = (text: string, tokens: readonly Token[]): readonly Part[] => [...addressesIn(tokens), ...numbersIn(text, tokens), ...pairsIn(tokens)];

/**
 * Whether the name beside it goes on with the word at `index`, which is no thing and no title: with only spaces between
 * the two (`gap`: which of them has those before it), or a hyphen ("Ann Lee-Smith"), or a small word or a letter that a
 * name stands behind ("Ann Lee van Dyke", "Ann Lee J Fraser").
 */
function goesOnWith(tokens: readonly Token[], index: number, gap: number): boolean {
  const step = index === gap ? 1 : -1;
  for (let at = 0; at < 4 && /^(?: +|[-‐‑])$/u.test(tokens[gap + at * step]?.after ?? ""); at += 1) {
    const { key = "", written = "" } = tokens[index + at * step] ?? {};
    if (isNamed(tokens, index + at * step)) return !isPlain(key) && !TITLES.has(key);
    if (!PARTICLES.has(written) && !/^\p{Lu}$/u.test(written)) return false;
  }
  return false;
}

/** The whole name that two words are in: "Mary Ann Lee" for the "Ann Lee" in it. Nobody's is longer than nine words. */
function nameAround(tokens: readonly Token[], { from, to, written }: Part): string {
  if (tokens[from]?.is !== "word") return written;
  let [first, last] = [from, to];
  while (from - first < 4 && goesOnWith(tokens, first - 1, first)) first -= 1;
  while (last - to < 4 && goesOnWith(tokens, last + 1, last + 1)) last += 1;
  return partOf(tokens, first, last).written;
}

/** How many "Erased" stand in a text for somebody, and not for a part of a longer name. */
const erasedAlone = (text: string): number => { const tokens = tokensOf(text); return tokens.filter(({ written }, index) => written === PLAN_ERASED_WORD && !goesOnWith(tokens, index - 1, index) && !goesOnWith(tokens, index + 1, index + 1)).length; };

/** Whether somebody of this very name is in a text with no "Erased" of its own, which reads `without` once they have gone from it: "Mary Ann Lee" says nothing of an "Ann Lee". No address and no number is a part of a longer one. */
export const standsByItself = (said: string, without: string, text: string): boolean => without !== text && (/@|\d{3}/u.test(said) || !readsAsAName(said) || !canNameSomebody(said) || erasedAlone(without) > 0);

/** What is looked for in other texts. */
export interface Sought {
  readonly whole: ReadonlySet<string>;
  readonly people: ReadonlySet<string>;
  /** Two words out of what is known to be names, however they are written, but for what stood beside a name and can be nobody: "nut allergy". */
  readonly sure: ReadonlySet<string>;
  /** As it is written: a name goes only as it is written, so another way of writing it says nothing. */
  readonly harmless: ReadonlySet<string>;
}

/** Whether the plan names them still: as they are written here, or the longer name that these words are a part of. */
const isStill = (harmless: ReadonlySet<string>, tokens: readonly Token[], part: Part): boolean => harmless.has(part.written) || harmless.has(nameAround(tokens, part));

/** `texts`: the ones that went or may have gone. `names`: names that may have gone with another. `plan`: every text that the plan has now, and nobody in those has gone from it. `beside`: what the person may have written beside a name that went, too: only who is named in it is looked for, and never its own words ("nut allergy"). */
export function soughtIn(texts: readonly string[], names: readonly string[], plan: readonly string[], beside: readonly string[] = []): Sought {
  const harmless = new Set(plan.flatMap((text) => { const tokens = tokensOf(text); return [...peopleIn(text, tokens), ...(names.length > 0 ? anyPairsIn(tokens) : [])].map((part) => nameAround(tokens, part)); }));
  const keys = (tokens: readonly Token[], parts: readonly Part[]): readonly string[] => parts.filter((part) => !isStill(harmless, tokens, part)).map(({ key }) => key);
  const read = [...texts, ...names, ...beside].map((text) => ({ text, tokens: tokensOf(text) }));
  const standing = new Set(plan.map((text) => wholeOf(tokensOf(text))));
  return {
    whole: new Set(read.slice(0, texts.length).map(({ tokens }) => wholeOf(tokens)).filter((text) => text !== "" && !standing.has(text))),
    people: new Set(read.flatMap(({ text, tokens }) => keys(tokens, peopleIn(text, tokens)))),
    sure: new Set(read.slice(texts.length, texts.length + names.length).flatMap(({ tokens }) => keys(tokens, anyPairsIn(tokens).filter(({ written }) => canNameSomebody(written) || !/(?<![\p{L}\p{M}\p{N}])\p{Ll}/u.test(written))))),
    harmless,
  };
}

/** A text that stands somewhere else than what is sought: null when nobody of it is there. `rest`: the text without them, or null when nothing is left to say. */
export function findIn(text: string, { whole, people, sure, harmless }: Sought): { readonly rest: string | null } | null {
  const tokens = tokensOf(text);
  if (whole.has(wholeOf(tokens))) return { rest: null };
  const found = [...peopleIn(text, tokens).filter(({ key }) => people.has(key)), ...(sure.size > 0 ? anyPairsIn(tokens).filter(({ key }) => sure.has(key)) : [])].filter((part) => !isStill(harmless, tokens, part));
  if (found.length === 0) return null;
  const gone = new Set(found.flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, index) => from + index)));
  const goesOn = new Set(found.flatMap(({ from, to }) => Array.from({ length: to - from }, (_, index) => from + index + 1)));
  let [rest, at] = ["", 0];
  for (const [index, { start, end, is }] of tokens.entries()) {
    if (!gone.has(index)) continue;
    // What stands between the words of a name goes with them, and so does what a number begins with: "+44", "(0141) 496".
    if (!goesOn.has(index)) rest += (is === "digits" ? text.slice(at, start).replace(goesOn.has(index + 1) && tokens[index + 1]?.after.includes(")") === true ? /\+?\(?$/u : /\+$/u, "") : text.slice(at, start)) + PLAN_ERASED_WORD;
    at = end;
  }
  rest = oneErased(rest + text.slice(at));
  return { rest: /[\p{L}\p{N}]/u.test(rest.replaceAll(PLAN_ERASED_WORD, "")) ? rest : null };
}

/** What an erasure leaves side by side is one. */
export const oneErased = (text: string): string => text.replace(new RegExp(`${PLAN_ERASED_WORD}(?:[\\s,&]+${PLAN_ERASED_WORD})+`, "gu"), PLAN_ERASED_WORD);
