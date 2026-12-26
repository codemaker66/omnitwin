// ---------------------------------------------------------------------------
// Which of the venue's names stand in what somebody wrote (T-1103).
//
// "Elaine Murray rang, wants 120 chairs not 100" is read the other way round
// from a search: the names are the venue's own, and each is looked for in the
// words. Deterministic and pure: no language model, no network, no database.
//
// A name is SAID when the whole of it stands there: a person's first name and
// surname, an organisation's or an event's name. One word of it ("Murray",
// "Elaine") is only a part, which is worth showing and never enough to take.
// Accents, capitals, titles and a possessive 's make no difference. Words
// that are a name in one place and an ordinary word in another count only
// when they are written as a name; a note typed wholly in small letters, as
// on a phone, or wholly in capitals is read for whole names alone.
//
// A name that goes on in the words is another name: "Elaine Murray Jones" and
// "Mary Ann Murray" are not Elaine Murray and Ann Murray, nor is the Burns
// Night the Burns Supper. It is shown, for the writer to say.
//
// Of those said, the leaders are the ones nothing tells apart. What tells two
// of one name apart is what else the words say: a number or an address they
// hold, the organisation they belong to, the day of their event. It never
// decides between two different names: whoever rang about somebody else's
// dinner has named two people, and which of them the note is about is the
// writer's to say.
// ---------------------------------------------------------------------------

interface Token {
  readonly text: string;
  /** Written as a name is: a capital, or a figure. */
  readonly capital: boolean;
  /** Nothing but a space, a hyphen or an initial's full stop before it. */
  readonly joined: boolean;
  /** Part of something that is no name here: a room, the venue itself. */
  readonly covered: boolean;
}

/** What somebody wrote, ready to look for names in. */
export interface Written {
  readonly tokens: readonly Token[];
  readonly allSmall: boolean;
}

const TITLES: ReadonlySet<string> = new Set(["mr", "mrs", "ms", "miss", "mx", "dr", "prof", "professor", "rev", "reverend", "sir", "lady", "lord"]);
/** What an organisation's name can lose and still be its name. */
const COMPANY_ENDS: ReadonlySet<string> = new Set(["ltd", "limited", "plc", "llp", "cic", "cio"]);
/** Words that are written with a capital and name nobody by themselves. */
const ORDINARY: ReadonlySet<string> = new Set([
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sept", "sep", "oct", "nov", "dec",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun",
  "i", "we", "he", "she", "they", "it", "you", "the", "a", "an", "and", "or", "of", "for", "to", "in", "on", "at", "from", "with", "will", "can", "is", "no", "not",
  "rang", "ring", "call", "called", "phoned", "spoke", "left", "wants", "asked", "please", "re",
]);
/** Words that open a note beside a name, and so are written with a capital. */
const OPENERS: ReadonlySet<string> = new Set([
  "told", "tell", "emailed", "email", "texted", "text", "messaged", "wrote", "met", "saw", "heard", "ask", "thanked", "reminded", "showed", "said", "says",
  "bride", "groom", "client", "caller", "guest", "this", "that", "when", "if", "after", "before", "because", "but", "so", "also", "per", "new",
]);
/** What somebody's name can stand before and still be their name. A title's own last word may be one of these, so it does not go for a title. */
const OCCASIONS: ReadonlySet<string> = new Set([
  "wedding", "dinner", "supper", "lunch", "party", "ceilidh", "conference", "meeting", "reception", "birthday", "event", "enquiry", "deal", "booking",
]);

const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
const JOINS = /^(?:[^\S\r\n]|-)+$/u;

/** A word as two of them are compared: no accents, no capitals, no 's, no apostrophe. */
function folded(word: string): string {
  return word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/(?<=.)['’]s$/u, "").replace(/['’]/gu, "");
}

function read(text: string): Token[] {
  const tokens: Token[] = [];
  // Written all in capitals, a capital says nothing.
  const shouted = !/\p{Ll}/u.test(text);
  let end = 0;
  for (const found of text.matchAll(WORD)) {
    const between = text.slice(end, found.index);
    const before = tokens.at(-1);
    tokens.push({
      text: folded(found[0]),
      capital: !shouted && /^[\p{Lu}\p{Lt}\p{N}]/u.test(found[0]),
      joined: before !== undefined
        && (JOINS.test(between) || (/^\.\s*$/u.test(between) && (before.text.length === 1 || TITLES.has(before.text)))),
      covered: false,
    });
    end = found.index + found[0].length;
  }
  return tokens;
}

const wordsIn = (name: string): string[] => read(name).map((token) => token.text);

/** Where these words stand in a row in the text, or -1. */
function standsAt(tokens: readonly Token[], words: readonly string[], from = 0): number {
  for (let start = from; start + words.length <= tokens.length; start += 1) {
    if (words.every((word, step) => {
      const token = tokens[start + step];
      return token !== undefined && token.text === word && !token.covered && (step === 0 || token.joined);
    })) return start;
  }
  return -1;
}

/** Reads what somebody wrote. `notNames` are the venue's own rooms and its
 *  name: "in the Grand Hall" names no event called Grand Hall dinner. */
export function readWritten(text: string, notNames: readonly string[] = []): Written {
  let tokens: readonly Token[] = read(text);
  for (const called of notNames) {
    const words = wordsIn(called);
    if (words.length === 0) continue;
    for (let at = standsAt(tokens, words); at >= 0; at = standsAt(tokens, words, at + words.length)) {
      const until = at + words.length;
      tokens = tokens.map((token, index) => index >= at && index < until ? { ...token, covered: true } : token);
    }
  }
  return { tokens, allSmall: tokens.every((token) => !token.capital || /^\p{N}/u.test(token.text)) };
}

/** The words a stored name could share with what was written, to ask the
 *  database for. An ordinary one is not asked for: June Kerr is found by Kerr. */
export function wordsToAskFor(written: Written): readonly string[] {
  const asked = new Set<string>();
  for (const { text, covered } of written.tokens) {
    if (covered || text.length < 2 || ORDINARY.has(text)) continue;
    // A stored "Murray's Catering" keeps its s where the database splits it.
    asked.add(text);
    asked.add(`${text}s`);
  }
  return [...asked];
}

/** How a stored name is read: whose parts must stand there for it to be said. */
export type NameKind = "person" | "organisation" | "title";

export interface NameFound {
  /** The name as said, folded, so that two of one name share it; null when it is not said whole. */
  readonly said: string | null;
  /** How many of its words stand there written as a name. */
  readonly parts: number;
}

const COUPLE = /\s+(?:and|&|\+)\s+|\s*[/,&+]\s*/iu;

/** What of a stored name has to stand there: each person of a couple by themselves. */
function wholes(name: string, kind: NameKind): string[][] {
  if (kind === "person") {
    return name.split(COUPLE).flatMap((one) => {
      const words = wordsIn(one);
      while (words.length > 1 && TITLES.has(words[0] ?? "")) words.shift();
      return words.length < 2 ? [] : [words];
    });
  }
  const words = wordsIn(name);
  if (words.length > 1 && words[0] === "the") words.shift();
  while (words.length > 1 && COMPANY_ENDS.has(words.at(-1) ?? "")) words.pop();
  return words.length === 0 ? [] : [words];
}

function named(token: Token | undefined): boolean {
  return token !== undefined && token.capital && !token.covered;
}

/** Whether a word beside a name is more of it: "Jones" after Elaine Murray, "Mary" before Ann Murray. */
function goesOn(beside: Token | undefined, kind: NameKind): boolean {
  return beside !== undefined && named(beside) && !/^\p{N}/u.test(beside.text) && !TITLES.has(beside.text) && !COMPANY_ENDS.has(beside.text)
    && !ORDINARY.has(beside.text) && !OPENERS.has(beside.text) && (kind === "title" || !OCCASIONS.has(beside.text));
}

/** Where these words stand as a name by themselves, or -1. */
function standsAlone(tokens: readonly Token[], words: readonly string[], kind: NameKind): number {
  for (let at = standsAt(tokens, words); at >= 0; at = standsAt(tokens, words, at + 1)) {
    const next = tokens[at + words.length];
    if (!(tokens[at]?.joined === true && goesOn(tokens[at - 1], kind)) && !(next?.joined === true && goesOn(next, kind))) return at;
  }
  return -1;
}

/** The longest run of a title's words that stands there, each written as a name: "the Murray Wedding on Friday". */
function sharedRun(written: Written, words: readonly string[]): string[] {
  let longest: string[] = [];
  for (let from = 0; from < words.length; from += 1) {
    for (let until = words.length; until - from > Math.max(1, longest.length); until -= 1) {
      const run = words.slice(from, until);
      const at = standsAlone(written.tokens, run, "title");
      if (at >= 0 && run.every((word, step) => named(written.tokens[at + step]) && !ORDINARY.has(word))) longest = run;
    }
  }
  return longest;
}

/** What of a stored name stands in the words. */
export function nameFound(written: Written, name: string, kind: NameKind): NameFound {
  const { tokens, allSmall } = written;
  const parts = new Set(wordsIn(name).filter((word) => word.length > 1 && !TITLES.has(word) && !ORDINARY.has(word) && !COMPANY_ENDS.has(word)
    && tokens.some((token) => token.text === word && named(token)))).size;
  for (const words of wholes(name, kind)) {
    const at = standsAlone(tokens, words, kind);
    if (at < 0) continue;
    const stands = tokens.slice(at, at + words.length);
    // "We will grant them" names no Will Grant.
    if (words.length > 1 ? allSmall || stands.some(named) : kind === "organisation" && words[0] !== undefined && words[0].length > 2
      && !ORDINARY.has(words[0]) && stands.every(named)) return { said: words.join(" "), parts };
  }
  if (kind === "title") {
    const run = sharedRun(written, wholes(name, kind)[0] ?? []);
    if (run.length > 1) return { said: run.join(" "), parts };
  }
  return { said: null, parts };
}

/** Something the words may be about, with what they say of it. */
export interface Fit {
  readonly key: string;
  readonly said: string | null;
  readonly parts: number;
  /** They hold the number or the address that was written. */
  readonly reached: boolean;
  /** How much else the words say of them: their organisation, their day. */
  readonly evidence: number;
}

export interface Chosen {
  /** The keys, the likeliest first. */
  readonly keys: readonly string[];
  /** The first is the only one that fits as well as it does. */
  readonly clear: boolean;
  /** Something is named, or reached: the words are about somebody the venue knows. */
  readonly known: boolean;
}

const byWeight = (weight: (fit: Fit) => number) => (a: Fit, b: Fit): number => weight(b) - weight(a);

/** Which of them the words are about. Whoever is given first stays first among equals. */
export function chooseAmong(fits: readonly Fit[]): Chosen {
  const said = fits.filter((fit) => fit.said !== null);
  // A number several people share says nothing of the others once one of them is named.
  const reached = said.some((fit) => fit.reached) ? [] : fits.filter((fit) => fit.said === null && fit.reached);
  const weigh = (fit: Fit): number => fit.evidence + (fit.reached ? 1 : 0);
  const leaders: Fit[] = [];
  const behind: Fit[] = [];
  for (const name of new Set(said.map((fit) => fit.said))) {
    const alike = said.filter((fit) => fit.said === name);
    const best = Math.max(...alike.map(weigh));
    for (const fit of alike) (weigh(fit) === best ? leaders : behind).push(fit);
  }
  leaders.push(...reached);
  if (leaders.length > 0) {
    return { keys: [...leaders, ...behind.sort(byWeight(weigh))].map((fit) => fit.key), clear: leaders.length === 1, known: true };
  }
  return { keys: fits.filter((fit) => fit.parts > 0).sort(byWeight((fit) => fit.parts)).map((fit) => fit.key), clear: false, known: false };
}
