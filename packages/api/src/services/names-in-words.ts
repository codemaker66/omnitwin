// ---------------------------------------------------------------------------
// Which of the venue's names stand in what somebody wrote (T-1103).
//
// "Elaine Murray rang, wants 120 chairs not 100" is read the other way round
// from a search: the names are the venue's own, and each is looked for in the
// words. Deterministic and pure: no language model, no network, no database.
//
// A name is SAID when the whole of it stands there, written as a name: a
// person's first name and surname, an organisation's or an event's name. One
// word of it ("Murray", "Elaine") is only a part, which is worth showing and
// never enough to take. Accents, titles and a possessive 's make no
// difference. "Mark hall as booked" and "guests will park at the back" name
// nobody: where a name is not written with its capitals, as on a phone, it is
// said only beside a word for what somebody does ("elaine murray rang"), with
// nothing next to it that could be more of a name. Otherwise it is shown.
//
// A name that goes on in the words is another name: "Elaine Murray Jones" and
// "Mary Ann Murray" are not Elaine Murray and Ann Murray, nor is the Burns
// Night the Burns Supper. It is shown, for the writer to say. A title is said
// by what is its own in it: "a Christmas Party for 80" is nobody's yet.
//
// Of those said, the leaders are the ones nothing tells apart: of one name,
// and whoever's name holds all of it, as Moira Lennox Jnr is a Moira Lennox
// too. What tells them apart is what else the words say: a number or an
// address they hold, the organisation they belong to, the day of their event.
// It never decides between two different names: whoever rang about somebody
// else's dinner has named two people, and which of them the note is about is
// the writer's to say.
//
// A person who is named is taken. A number, an organisation or an event alone
// is taken only while nobody else is named beside it: a new caller can ring
// from a client's office, and "Morna rang, Sarti Catering must be told" is
// about Morna. The first word of a sentence has a capital whatever it is, and
// may be a name: "Linda, 0141 200 1000". There it is the writer's to say.
//
// Nor is a person taken who is only spoken of by a caller the venue does not
// know: "Ann Lee rang, recommended by Tom Reid" is Ann Lee's.
// ---------------------------------------------------------------------------

interface Token {
  readonly text: string;
  /** Written as a name is: a capital, or a figure. */
  readonly capital: boolean;
  /** Nothing but a space, a hyphen or an initial's full stop before it. */
  readonly joined: boolean;
  /** Part of something that is no name here: a room, the venue itself. */
  readonly covered: boolean;
  /** The first word of a sentence, which has a capital whatever it is. */
  readonly opens: boolean;
  /** A few capitals together: a PA, VAT, the DJ. */
  readonly initials: boolean;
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
/** What anybody's event can be called: by these alone a title names nobody's. */
const ANYBODYS: ReadonlySet<string> = new Set([
  ...OCCASIONS, "christmas", "xmas", "hogmanay", "halloween", "easter", "new", "year", "years", "eve", "summer", "winter", "spring", "autumn", "annual",
  "ball", "gala", "awards", "award", "ceremony", "night", "day", "evening", "afternoon", "morning", "weekend", "christening", "funeral", "wake", "memorial",
  "anniversary", "engagement", "hen", "stag", "charity", "fundraiser", "launch", "exhibition", "concert", "show", "fair", "agm", "workshop", "training",
  "seminar", "tea", "breakfast", "brunch", "drinks", "buffet", "graduation", "prom", "staff", "team", "private", "corporate", "civil", "dance", "disco",
  "quiz", "tour", "viewing", "open",
]);
/** A Burns Supper is anybody's too; the Burns wedding is the Burnses'. */
const AFTER_BURNS: ReadonlySet<string> = new Set(["supper", "night", "dinner", "lunch", "ceilidh"]);
/** What somebody does, straight after their name. */
const THEY_DID: ReadonlySet<string> = new Set([
  "rang", "rings", "phoned", "telephoned", "called", "emailed", "texted", "messaged", "wrote", "says", "said", "wants", "wanted", "needs", "asked", "asks",
  "spoke", "confirmed", "cancelled", "paid",
]);
/** What opens a sentence and is nobody's name, beside the words above. */
const EVERYDAY: ReadonlySet<string> = new Set([
  "chairs", "tables", "table", "linen", "flowers", "cake", "band", "dj", "bar", "menu", "menus", "food", "catering", "caterer", "parking", "access", "room",
  "invoice", "deposit", "payment", "refund", "quote", "price", "prices", "contract", "numbers", "number", "guests", "times", "doors", "date", "dates",
  "happy", "urgent", "running", "waiting", "looking", "interested", "possible", "maybe", "perhaps", "final", "still", "now", "just", "all", "both", "any",
  "might", "may", "would", "could", "should", "must", "has", "have", "had", "was", "were", "do", "does", "did", "what", "where", "who", "how", "why",
  "her", "his", "their", "our", "my", "your", "its", "there", "here", "then", "as", "by", "about", "only", "one", "two", "three", "yes", "ok", "okay",
  "mum", "mother", "father", "dad", "sister", "brother", "daughter", "son", "planner", "photographer", "supplier", "driver", "florist", "piper",
  "sent", "gave", "booked", "agreed", "discussed", "chased", "answered", "replied", "moved", "changed", "added", "took", "received", "voicemail", "message",
]);
/** What follows somebody's name where a sentence is about them: "Linda is on…", "Linda has asked". */
const OF_THEM: ReadonlySet<string> = new Set(["is", "was", "has", "had", "will", "would", "can", "could", "may", "might", "did", "does", "also", "just", "now"]);
/** What is done to somebody, or how they are named, straight before it. */
const DONE_TO_THEM: ReadonlySet<string> = new Set([
  "rang", "ring", "phoned", "phone", "telephoned", "called", "emailed", "email", "texted", "text", "messaged", "met", "told", "tell", "from", "with", ...TITLES,
]);
/** Small words beside a name that are no part of it: "rang Isla Ure back about the band". */
const BESIDE: ReadonlySet<string> = new Set([
  "back", "again", "about", "regarding", "who", "whose", "today", "yesterday", "tomorrow", "tonight", "earlier", "later", "twice",
]);
/** No name of a person's comes straight after one of these. */
const ARTICLES: ReadonlySet<string> = new Set(["the", "a", "an", "this", "that"]);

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
      opens: before === undefined || /[.!?:;\r\n]/u.test(between),
      initials: !shouted && found[0].length > 1 && found[0].length <= 4 && /^\p{Lu}+$/u.test(found[0]),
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
  /** Its words that stand there written as a name; all of them where the whole stands there and may not be meant as one. */
  readonly held: readonly string[];
}

const COUPLE = /\s+(?:and|&|\+)\s+|\s*[/,&+]\s*/iu;

/** What of a stored name has to stand there: each person of a couple by
 *  themselves, as "Elspeth and Tom Hendry" is Elspeth Hendry too, and without
 *  what stands in brackets beside somebody. */
function wholes(name: string, kind: NameKind): string[][] {
  if (kind === "person") {
    const each = name.replace(/\([^)]*\)/gu, " ").split(COUPLE).map((one) => {
      const words = wordsIn(one);
      while (words.length > 1 && TITLES.has(words[0] ?? "")) words.shift();
      return words;
    });
    return each.flatMap((words, index) => {
      if (words.length > 1) return [words];
      const [first] = words;
      const withSurname = each.slice(index + 1).find((other) => other.length > 1) ?? each.slice(0, index).filter((other) => other.length > 1).at(-1);
      return first === undefined || TITLES.has(first) || withSurname === undefined ? [] : [[first, ...withSurname.slice(1)]];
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

/** Whether these words, standing there, are written as a name: "yes" for sure, "maybe" where they could be, "no" where they are not one or are another's. */
function writtenAsName(tokens: readonly Token[], at: number, words: readonly string[], kind: NameKind): "yes" | "maybe" | "no" {
  const [first, last] = [tokens[at], tokens[at + words.length - 1]];
  const before = first?.joined === true ? tokens[at - 1] : undefined;
  const following = tokens[at + words.length];
  const after = following?.joined === true ? following : undefined;
  if (goesOn(before, kind) || goesOn(after, kind)) return "no";
  // "Johan van Dyk", "the Murray dinner".
  if (kind === "title" ? words.every((_, step) => named(tokens[at + step]) || !isItsOwn(words, step)) : named(first) && named(last)) return "yes";
  // Without their capitals: "elaine murray rang", and not "isla ure jones rang" nor "mark hall as booked".
  const known = (beside: Token | undefined): boolean => beside === undefined || beside.covered || ORDINARY.has(beside.text) || OPENERS.has(beside.text)
    || TITLES.has(beside.text) || THEY_DID.has(beside.text) || DONE_TO_THEM.has(beside.text) || BESIDE.has(beside.text);
  const apart = known(before) && (known(after) || (after !== undefined && OCCASIONS.has(after.text)))
    && !(kind === "person" && before !== undefined && ARTICLES.has(before.text));
  const does = (after !== undefined && THEY_DID.has(after.text)) || (before !== undefined && DONE_TO_THEM.has(before.text));
  const people = kind !== "title" && apart && does;
  if (words.some((word) => ORDINARY.has(word))) return people ? "maybe" : "no";
  return people ? "yes" : "maybe";
}

/** How surely these words stand there as a name by themselves, wherever that is surest. */
function stands(tokens: readonly Token[], words: readonly string[], kind: NameKind): "yes" | "maybe" | "no" {
  let best: "maybe" | "no" = "no";
  for (let at = standsAt(tokens, words); at >= 0; at = standsAt(tokens, words, at + 1)) {
    const here = writtenAsName(tokens, at, words, kind);
    if (here === "yes") return here;
    if (here === "maybe") best = here;
  }
  return best;
}

/** Whether a word of a title is its own, and not what anybody's event is called. */
function isItsOwn(words: readonly string[], at: number): boolean {
  const word = words[at] ?? "";
  if (word === "burns" && AFTER_BURNS.has(words[at + 1] ?? "")) return false;
  return word.length > 1 && !/^\p{N}/u.test(word) && !ANYBODYS.has(word) && !ORDINARY.has(word) && !TITLES.has(word);
}
const hasItsOwn = (words: readonly string[]): boolean => words.some((_, at) => isItsOwn(words, at));

/** The longest run of a title's words that stands there, each written as a name, with one of its own among them: "the Murray Wedding on Friday". */
function sharedRun({ tokens }: Written, words: readonly string[]): string[] {
  let longest: string[] = [];
  for (let from = 0; from < words.length; from += 1) {
    for (let until = words.length; until - from > Math.max(1, longest.length); until -= 1) {
      const run = words.slice(from, until);
      if (!hasItsOwn(run) || run.some((word) => ORDINARY.has(word))) continue;
      for (let at = standsAt(tokens, run); at >= 0; at = standsAt(tokens, run, at + 1)) {
        if (run.every((_, step) => named(tokens[at + step])) && writtenAsName(tokens, at, run, "title") === "yes") longest = run;
      }
    }
  }
  return longest;
}

/** What of a stored name stands in the words. */
export function nameFound(written: Written, name: string, kind: NameKind): NameFound {
  const { tokens } = written;
  let held: readonly string[] = [...new Set(wordsIn(name).filter((word) => word.length > 1 && !TITLES.has(word) && !ORDINARY.has(word) && !COMPANY_ENDS.has(word)
    && tokens.some((token) => token.text === word && named(token))))];
  for (const words of wholes(name, kind)) {
    const [only = ""] = words;
    // One word names an organisation where it is written as a name, and nobody else.
    const sure = words.length > 1 ? stands(tokens, words, kind)
      : kind === "organisation" && only.length > 2 && !ORDINARY.has(only) && held.includes(only) ? stands(tokens, words, kind) : "no";
    if (sure === "yes" && (kind !== "title" || hasItsOwn(words))) return { said: words.join(" "), held };
    if (sure !== "no" && words.length > held.length) held = words;
  }
  if (kind === "title") {
    const run = sharedRun(written, wholes(name, kind)[0] ?? []);
    if (run.length > 1) return { said: run.join(" "), held };
  }
  return { said: null, held };
}

/** Every word of the names a thing goes by. */
export function wordsOfNames(names: readonly string[]): ReadonlySet<string> {
  return new Set(names.flatMap(wordsIn));
}

/** Something the words may be about, with what they say of it. */
export interface Fit {
  readonly key: string;
  /** What kind of name was looked for, or found. */
  readonly kind: NameKind;
  /** Every word of the names it goes by. */
  readonly words: ReadonlySet<string>;
  readonly said: string | null;
  readonly held: readonly string[];
  /** They hold the number or the address that was written. */
  readonly reached: boolean;
  /** How much else the words say of them: their organisation, their day. */
  readonly evidence: number;
  /** The words of the organisations of theirs that are named with them. */
  readonly beside?: ReadonlySet<string>;
}

export interface Chosen {
  /** The keys, the likeliest first. */
  readonly keys: readonly string[];
  /** The first is the only one that fits as well as it does, and nobody else is named who could be meant. */
  readonly clear: boolean;
  /** Something is named whole, or reached: the first are more than a part of a name. */
  readonly known: boolean;
  /** Whoever or whatever it is about is on the venue's records already, so that it is no new enquiry. */
  readonly settled: boolean;
}

/** What looks like somebody's name in the words. */
interface NameWritten {
  readonly words: readonly string[];
  /** More than a word with a capital: two together, "Mrs Murray", "Morna rang". */
  readonly surely: boolean;
  /** They did something: "Ann Lee rang". */
  readonly did: boolean;
  /** One word that opens a sentence, and is no everyday one: "alone" where it stands by itself or has a sentence about them behind it ("Linda, 0141…", "Linda is on…"), "led" where more follows. */
  readonly opening: "alone" | "led" | null;
  /** Where it begins among the words. */
  readonly at: number;
}

function namesWritten({ tokens }: Written): NameWritten[] {
  const like = (token: Token | undefined): token is Token => named(token) && token !== undefined && !token.initials && token.text.length > 1 && !/^\p{N}/u.test(token.text)
    && ![TITLES, COMPANY_ENDS, ORDINARY, OPENERS, ANYBODYS, THEY_DID].some((words) => words.has(token.text));
  const names: NameWritten[] = [];
  for (let at = 0; at < tokens.length; at += 1) {
    const first = tokens[at];
    if (!like(first)) continue;
    const from = at;
    while (tokens[at + 1]?.joined === true && like(tokens[at + 1])) at += 1;
    const after = tokens[at + 1];
    const titled = first.joined && TITLES.has(tokens[from - 1]?.text ?? "");
    const did = after?.joined === true && THEY_DID.has(after.text);
    const surely = at > from || titled || did;
    const opening = surely || !first.opens ? null
      : after?.joined !== true || /^\p{N}/u.test(after.text) || OF_THEM.has(after.text) ? "alone" : "led";
    if (opening !== null && EVERYDAY.has(first.text)) continue;
    names.push({ words: tokens.slice(from, at + 1).map((token) => token.text), surely, did, opening, at: from });
  }
  return names;
}

const within = (words: readonly string[], holder: { readonly words: ReadonlySet<string> }): boolean => words.every((word) => holder.words.has(word));
const byWeight = (weight: (fit: Fit) => number) => (a: Fit, b: Fit): number => weight(b) - weight(a);

const WHERE_FROM: ReadonlySet<string> = new Set(["from", "of", "at"]);

/** Whether a caller nobody here knows only speaks of somebody that is known:
 *  their full name did something or comes first, or a number or an address that
 *  nobody here holds is written, and then one name of theirs is enough. */
function strangerCalls(fits: readonly Fit[], written: Written, unknownContact: boolean): boolean {
  const { tokens } = written;
  const places = fits.flatMap((fit) => {
    const said = fit.kind === "person" ? fit.said?.split(" ") ?? [] : [];
    const at = said.length === 0 ? -1 : standsAt(tokens, said);
    return at < 0 ? [] : [{ at, until: at + said.length }];
  });
  const known = places.length === 0 ? -1 : Math.min(...places.map((place) => place.at));
  // "Tom Reid of the Reid Joinery rang": where somebody known is from, whether or not it is on record.
  const whereFrom = (at: number): boolean => {
    const link = ARTICLES.has(tokens[at - 1]?.text ?? "") ? at - 2 : at - 1;
    return WHERE_FROM.has(tokens[link]?.text ?? "") && places.some((place) => place.until === link);
  };
  return namesWritten(written).some(({ words, surely, did, opening, at }) => !whereFrom(at)
    && !fits.some((fit) => within(words, fit) || words.every((word) => fit.beside?.has(word) === true))
    && (words.length > 1 ? did || at < known || unknownContact : unknownContact && (surely || opening === "alone")));
}

/** Which of them the words are about. Whoever is given first stays first among
 *  equals. `contactWritten`: a telephone number or an address stands in them. */
export function chooseAmong(fits: readonly Fit[], written: Written, contactWritten: boolean): Chosen {
  const weigh = (fit: Fit): number => fit.evidence + (fit.reached ? 1 : 0);
  const leaders: Fit[] = [];
  const behind: Fit[] = [];
  for (const name of new Set(fits.flatMap((fit) => fit.said ?? []))) {
    const whole = name.split(" ");
    const alike = fits.filter((fit) => fit.said === name || (fit.said === null && fit.kind === "person" && within(whole, fit)));
    const best = Math.max(...alike.map(weigh));
    for (const fit of alike) if (!leaders.includes(fit) && !behind.includes(fit)) (weigh(fit) === best ? leaders : behind).push(fit);
  }
  const people = fits.some((fit) => fit.kind === "person" && fit.said !== null);
  // A number several people share says nothing of the others once one of them is named.
  if (![...leaders, ...behind].some((fit) => fit.reached)) leaders.push(...fits.filter((fit) => fit.reached));

  const listed = new Set([...leaders, ...behind]);
  const partly = fits.filter((fit) => fit.held.length > 0 && !listed.has(fit)).sort(byWeight((fit) => fit.held.length));
  const [first, another] = leaders;
  if (first === undefined) return { keys: partly.map((fit) => fit.key), clear: false, known: false, settled: false };

  const others = partly.filter((fit) => fit.kind === "person" && !within(fit.held, first));
  const stranger = people && strangerCalls(fits, written, contactWritten && !fits.some((fit) => fit.reached));
  const clear = another === undefined && (people ? !stranger : !namesAnother(first, others, fits, written));
  return {
    keys: [...leaders, ...behind.sort(byWeight(weigh)), ...(people ? [] : others)].map((fit) => fit.key),
    clear,
    known: true,
    settled: (people && !stranger) || (clear && first.said !== null),
  };
}

/** Whether somebody else may be meant where only a number, an organisation or an event is found. */
function namesAnother(first: Fit, others: readonly Fit[], fits: readonly Fit[], written: Written): boolean {
  // Without its capitals a note does not show who else is named in it.
  if (written.allSmall) return true;
  const names = namesWritten(written).filter(({ words }) => !within(words, first));
  // Only a number or an address: any other name in it is somebody else's, but for the organisation they are at.
  if (first.said === null) return others.length > 0 || names.some(({ words }) => !fits.some((fit) => fit.kind === "organisation" && fit.said !== null && within(words, fit)));
  if (first.kind === "organisation") return others.length > 0 || names.some(({ surely, opening }) => surely || opening === "alone");
  // An event that is named is what the note is about, unless a caller the venue does not know is named too.
  return names.some(({ words }) => words.length > 1 && !fits.some((fit) => fit.kind === "person" && within(words, fit)));
}
