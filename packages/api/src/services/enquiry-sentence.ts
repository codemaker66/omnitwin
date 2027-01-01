import {
  normaliseEmail,
  normalisePhone,
  type EnquirySentenceField,
  type EnquirySentenceReading,
  type EnquirySentenceRoom,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// One sentence about a call, read into an enquiry's fields (T-941).
//
// Deterministic: rules and small word lists in this file, no language model
// and no network. The AI assistant cannot do this job: it is off by default
// and takes names, phone numbers and email addresses out of anything it is
// sent, which are exactly what a caller's sentence is for.
//
// The reader works through the sentence in a fixed order, and each part it
// reads is covered so that no later rule reads it again: email addresses,
// then phone numbers (so their digits are never a date or a guest count),
// then the venue's own rooms (so "Reception Room" is never a drinks
// reception), names, dates, guest counts, the occasion, and last a lone number
// as the guest count. What is left, less small linking words, is what it did
// not understand, as written.
//
// British forms: day before month, "Saturday 14th March", "14/3", "the 3rd",
// "next Friday", "for about 120", "a hundred and twenty", 07…, +44 and 0141
// numbers. A date with no year is the next such day on or after the venue's
// today, unless the sentence says a year beside it ("14 June next year"). "A
// week on Saturday" and "Saturday week" are the Saturday after the coming one.
// A run of days ("3rd to 5th May") keeps the first. A reading that chose
// between meanings, or filled in what the sentence left out, is "guessed" and
// says why; so is a date beside a year, a month or a week that was said and not
// used. A day after "called", "rang" or "spoke" is the day of the call, and is
// not read as the event's; one with its own month is still named, because the
// caller may have asked for it. Nor is a day somebody will ring again ("ring
// Tom back tomorrow") or one that has gone by ("was here on Saturday"), which
// comes back as not understood. A day beside other words about getting in touch
// ("phone her on Tuesday", "send brochure on Monday") is a guess, and "24/7" is
// a day only when it is said as one ("on 24/7"). So is every day that comes
// straight after a word this reader could not use, or after whom or where
// ("back in the office on Friday", "viewed it on Saturday"): only the event's own
// words, the caller's name, or a word that asks for a day make it plain.
//
// A guest count beside another number that could be one ("for 100, no it's 120")
// keeps the first and says the other, and four figures that may be an hour
// ("for 1800") are a guess.
//
// Words that are about a day and do not say which are never read as one: a day
// no month has ("31 June"), and a bound ("before 14 June", "any date except the
// 21st", "14 June or later"). They come back as not understood, with why. So
// does somebody the caller belongs to ("Mr Smith's daughter" is not Mr Smith).
// ---------------------------------------------------------------------------

export interface EnquirySentenceContext {
  /** The venue's today, YYYY-MM-DD, on its own clock (venueToday). */
  readonly today: string;
  readonly timeZone: string;
  /** The venue's own rooms; only these are matched. */
  readonly rooms: readonly EnquirySentenceRoom[];
}

type Field<T> = EnquirySentenceField<T>;

/** The day it is at `now` on the venue's clock, YYYY-MM-DD. */
export function venueToday(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The venue's today on its own clock; its clock as stored, or Glasgow's if that is not a time zone. */
export function venueClock(now: Date, timeZone: string): { readonly today: string; readonly timeZone: string } {
  try {
    return { today: venueToday(now, timeZone), timeZone };
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    return { today: venueToday(now, "Europe/London"), timeZone: "Europe/London" };
  }
}

// ---------------------------------------------------------------------------
// The sentence, with what has been read covered
// ---------------------------------------------------------------------------

/** A covered character (a noncharacter): matches neither \w, \s nor a letter, so no rule reads across it. */
const COVERED = "\uFFFF";
/** A character of words no rule may read, which still come back as not understood. */
const WITHHELD = "\uFFFE";

class Sentence {
  readonly original: string;
  /** One slot per UTF-16 unit, so offsets agree with the string's. */
  private readonly chars: string[];

  constructor(original: string) {
    this.original = original;
    this.chars = original.split("");
  }

  /** The sentence with every read part covered. */
  get open(): string {
    return this.chars.join("");
  }

  cover(start: number, end: number): void {
    for (let at = start; at < end; at += 1) this.chars[at] = COVERED;
  }

  /** Closes words to every later rule, and leaves them among what was not understood. */
  withhold(start: number, end: number): void {
    for (let at = start; at < end; at += 1) this.chars[at] = WITHHELD;
  }

  words(start: number, end: number): string {
    return this.original.slice(start, end);
  }
}

interface Hit {
  readonly start: number;
  readonly end: number;
}

function* matches(text: string, pattern: RegExp): Generator<RegExpExecArray> {
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  for (let found = global.exec(text); found !== null; found = global.exec(text)) {
    if (found[0] === "") {
      global.lastIndex += 1;
      continue;
    }
    yield found;
  }
}

function field<T>(value: T, from: string, why: string | null): Field<T> {
  return { value, from: from.trim(), confidence: why === null ? "read" : "guessed", why };
}

// ---------------------------------------------------------------------------
// Email and phone
// ---------------------------------------------------------------------------

/** As long as the shared reading holds. */
const EMAIL_LONGEST = 255;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/gu;

function readEmail(sentence: Sentence): Field<string> | null {
  const found = [...matches(sentence.open, EMAIL)];
  const [first, ...others] = found;
  if (first === undefined) return null;
  for (const hit of found) sentence.cover(hit.index, hit.index + hit[0].length);
  if (first[0].length > EMAIL_LONGEST) {
    sentence.withhold(first.index, first.index + first[0].length);
    return null;
  }
  const value = normaliseEmail(first[0]);
  if (value === null) return null;
  const other = others[0];
  return field(value, first[0], other === undefined ? null : `The sentence holds another address too: ${other[0]}.`);
}

/**
 * A run that could hold a phone number: "+", "(0" or "0" and then digits,
 * spaces, hyphens and brackets. Not the end of a day written year first
 * ("2027-03-14 07700 900123").
 */
const PHONE_RUN = /(?<![\w@+.,/£$€]|\d-)(?:\+\s?\d|\(0|0)[\d\s()-]{5,30}\d/gu;
/** A number with no area code, as a neighbour says it: "552 2418". Three figures and four that are no year, beside no other number. */
const LOCAL_NUMBER = /(?<![\w@+.,:/£$€-]|\d\s)([2-9]\d{2})[\s-](?!(?:19|20)\d{2}(?!\d))(\d{4})(?![\w%:/-]|[.,]\d|\s\d)/gu;
/** A date written with hyphens ("07-01-2027"), which a phone run would otherwise take. */
const DASHED_DATE = /^\d{1,2}-\d{1,2}-(?:\d{4}|\d{2})(?!\d)/u;
/** The words that make the number before them a guest count. */
const GUEST_NOUNS = "(?:guests?|people|persons|pax|ppl|covers|attendees|delegates|adults|heads|diners|folk|of\\s+us|seated|standing)";
const BEFORE_GUEST_NOUN = new RegExp(`^\\s+${GUEST_NOUNS}(?![\\w])`, "iu");

interface PhoneHit extends Hit {
  readonly value: string;
  readonly abroad: boolean;
}

/**
 * The longest start of a run that is a whole phone number, if any. A group
 * the sentence follows with "guests" or the like is a guest count, not the
 * number's end ("+33 1 23 45 67 89 80 guests").
 */
function phoneIn(sentence: string, run: string, offset: number): PhoneHit | null {
  if (DASHED_DATE.test(run)) return null;
  const groups = [...matches(run, /[^\s-]+/gu)];
  let best: PhoneHit | null = null;
  for (const group of groups) {
    const end = group.index + group[0].length;
    const raw = run.slice(0, end);
    const value = normalisePhone(raw);
    if (value === null) continue;
    const digits = value.replace(/\D/gu, "").length;
    const beforeGuests = BEFORE_GUEST_NOUN.test(sentence.slice(offset + end));
    if (value.startsWith("+")) {
      if (digits > 15) break;
      if (digits >= 8 && !beforeGuests) best = { start: offset, end: offset + end, value, abroad: true };
    } else {
      if (digits > 11) break;
      if (/^0[1-9]\d{8,9}$/u.test(value) && !beforeGuests) best = { start: offset, end: offset + end, value, abroad: false };
    }
  }
  return best;
}

/** A number said without its area code, when no whole one was. */
function readLocalNumber(sentence: Sentence): Field<string> | null {
  const [first] = [...matches(sentence.open, LOCAL_NUMBER)]
    .filter((hit) => !BEFORE_GUEST_NOUN.test(sentence.open.slice(hit.index + hit[0].length)));
  if (first === undefined) return null;
  sentence.cover(first.index, first.index + first[0].length);
  return field(`${first[1] ?? ""}${first[2] ?? ""}`, first[0], "No area code was said.");
}

function readPhone(sentence: Sentence): Field<string> | null {
  const found: PhoneHit[] = [];
  for (const run of matches(sentence.open, PHONE_RUN)) {
    const hit = phoneIn(sentence.open, run[0], run.index);
    if (hit !== null) found.push(hit);
  }
  const [first, ...others] = found;
  if (first === undefined) return readLocalNumber(sentence);
  for (const hit of found) sentence.cover(hit.start, hit.end);
  const from = sentence.words(first.start, first.end);
  const other = others[0];
  if (other !== undefined) {
    return field(first.value, from, `The sentence holds another number too: ${sentence.words(other.start, other.end)}.`);
  }
  if (first.abroad) return field(first.value, from, "A number from abroad: check where it ends.");
  return field(first.value, from, null);
}

// ---------------------------------------------------------------------------
// Rooms: the venue's own, by name
// ---------------------------------------------------------------------------

const ROOM_WORDS = new Set(["the", "room", "hall", "suite", "rooms", "and", "of"]);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function nameWords(name: string): string[] {
  return name.trim().split(/\s+/u).filter((word) => word !== "");
}

function theRoom(name: string): string {
  return /^the\s/iu.test(name) ? name : `the ${name}`;
}

interface RoomHit extends Hit {
  readonly room: EnquirySentenceRoom;
  readonly partial: boolean;
}

function readRoom(sentence: Sentence, rooms: readonly EnquirySentenceRoom[]): Field<EnquirySentenceRoom> | null {
  const found: RoomHit[] = [];
  const named = new Set<string>();
  // Longest names first, so a room whose name holds another's is matched whole.
  const byLength = [...rooms].sort((a, b) => b.name.length - a.name.length);
  for (const room of byLength) {
    const words = nameWords(room.name);
    if (words.length === 0) continue;
    const pattern = new RegExp(`(?<![\\w])${words.map(escapeRegExp).join("\\s+")}(?![\\w])`, "iu");
    const hit = pattern.exec(sentence.open);
    if (hit === null) continue;
    found.push({ start: hit.index, end: hit.index + hit[0].length, room, partial: false });
    named.add(room.spaceId);
    sentence.cover(hit.index, hit.index + hit[0].length);
  }
  // "The Adam Room" for the Robert Adam Room: a word of the room's own name,
  // then room, hall or suite. Read as a guess.
  for (const room of byLength) {
    if (named.has(room.spaceId)) continue;
    const distinct = nameWords(room.name).filter((word) => word.length >= 4 && !ROOM_WORDS.has(word.toLowerCase()));
    for (const word of distinct) {
      const pattern = new RegExp(`(?<![\\w])${escapeRegExp(word)}\\s+(?:room|hall|suite)(?![\\w])`, "iu");
      const hit = pattern.exec(sentence.open);
      if (hit === null) continue;
      found.push({ start: hit.index, end: hit.index + hit[0].length, room, partial: true });
      named.add(room.spaceId);
      sentence.cover(hit.index, hit.index + hit[0].length);
      break;
    }
  }
  found.sort((a, b) => a.start - b.start);
  const [first, ...others] = found;
  if (first === undefined) return null;
  const from = sentence.words(first.start, first.end);
  const value = { spaceId: first.room.spaceId, name: first.room.name };
  const other = others[0];
  if (other !== undefined) return field(value, from, `The sentence names ${theRoom(other.room.name)} too.`);
  if (first.partial) return field(value, from, `"${from}" read as ${theRoom(first.room.name)}.`);
  return field(value, from, null);
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const MONTHS: readonly (readonly [number, RegExp])[] = [
  [1, /^jan(?:uary)?$/u], [2, /^feb(?:ruary)?$/u], [3, /^mar(?:ch)?$/u], [4, /^apr(?:il)?$/u], [5, /^may$/u],
  [6, /^june?$/u], [7, /^july?$/u], [8, /^aug(?:ust)?$/u], [9, /^sept?(?:ember)?$/u], [10, /^oct(?:ober)?$/u],
  [11, /^nov(?:ember)?$/u], [12, /^dec(?:ember)?$/u],
];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAY_FULL = "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
const WEEKDAY_ANY = "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";

function monthNumber(word: string): number | null {
  const lower = word.toLowerCase().replace(/\.$/u, "");
  for (const [number, pattern] of MONTHS) if (pattern.test(lower)) return number;
  return null;
}

function weekdayNumber(word: string): number | null {
  const lower = word.toLowerCase().replace(/\.$/u, "").replace(/^weds$/u, "wed");
  const found = WEEKDAYS.findIndex((day) => day === lower || (lower.length >= 3 && day.startsWith(lower)));
  return found === -1 ? null : found;
}

const TITLES = "(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof|Rev|Sir|Lady|Lord)";
/** A capital, then letters of any alphabet (Müller, O'Neill, Smith-Jones). */
const NAME_WORD = /^\p{Lu}[\p{L}'’-]*$/u;
/** Two or more capitals and nothing else is an abbreviation (AGM, NHS), not a name. */
const ABBREVIATION = /^\p{Lu}{2,}$/u;
const NAME_PARTICLES = new Set(["van", "von", "de", "der", "den", "da", "di", "du", "la", "le", "bin", "al"]);
/** Capitalised words that start a sentence's next thought, never a name. */
const NOT_NAMES = new Set([
  "I", "We", "She", "He", "They", "From", "The", "A", "An", "And", "Or", "But", "For", "On", "In", "At", "About", "Re", "Hi", "Hello",
  "Looking", "Calling", "Ringing", "Wedding", "Dinner", "Conference", "Party", "Email", "Phone", "Mobile", "Tel", "Call",
  "Tomorrow", "Today", "Tonight", "Next", "This", "Birthday", "Christening", "Drinks", "Gala", "Meeting", "Concert",
  "Reception", "Ceremony", "Funeral", "Graduation", "Christmas", "Hogmanay", "Boxing", "Halloween", "New", "St",
  "Easter", "Lent", "Eid", "Diwali", "Hanukkah", "Passover", "Ramadan",
]);
/** Words that make a run of capitals a company, a school or a place of work, not a person. */
const ORGANISATION_WORDS = new Set([
  "ltd", "limited", "plc", "llp", "inc", "co", "company", "group", "university", "college", "school", "academy", "council",
  "church", "society", "club", "trust", "association", "events", "hotel", "agency", "bank", "partners", "foundation",
  "institute", "nhs", "services", "solutions", "consulting", "studio", "studios", "opera", "theatre", "theatres", "museum",
  "museums", "gallery", "galleries", "festival", "ballet", "orchestra", "choir",
]);
/** Words that end a company's name, a place's or a person's: "Glasgow City Chambers", "Sarah Chambers", "Merchant City House". */
const MAY_BE_ORGANISATION = new Set(["chambers", "house", "hall", "court", "works", "mills"]);
const MAY_BE_ORGANISATION_WHY = "It may be a company or a place.";

function mayBeOrganisation(words: readonly string[]): boolean {
  const last = (words[words.length - 1] ?? "").toLowerCase();
  // Two words that end in one of the others are a person far more often: "Sarah Hall".
  return MAY_BE_ORGANISATION.has(last) && words.length > (last === "chambers" ? 1 : 2);
}

interface NameHit extends Hit {
  /** Where the name's own words begin (after "this is", "from" and the like). */
  readonly nameStart: number;
  readonly value: string;
  readonly why: string | null;
}

/** "Smith's", "Jones'": what follows is the caller, and the name is somebody else's. */
const POSSESSIVE = /['’]s$|s['’]$/u;
/** "Valentine's Day": a day's own name. */
const DAY_NAMED = /^(?:day|night|eve)(?![\w])/iu;
const NAME_LONGEST = 200;

/** The capitalised words of a name starting at `from` in the open sentence, and whether it is said as somebody's. */
function nameAt(open: string, from: number): { readonly end: number; readonly words: readonly string[]; readonly possessive: boolean } | null {
  const words: string[] = [];
  let end = from;
  let at = from;
  for (;;) {
    const next = /^[^\s,;:.!?()\uFFFF]+/u.exec(open.slice(at));
    if (next === null) break;
    // "Mrs J. Moir", "J.R. Moir": the full stop belongs to the initial.
    const word = next[0] + (/^\p{Lu}$/u.test(next[0]) && /^\.\s?\p{Lu}/u.test(open.slice(at + 1)) ? "." : "");
    const after = open.slice(at + word.length);
    const following = /^\s+(\S+)/u.exec(after)?.[1] ?? "";
    const isMonthBeforeDay = monthNumber(word) !== null && /^\d/u.test(following);
    // The word after "van", or after "van der": a particle is part of a name only before one.
    const named = NAME_PARTICLES.has(following) ? /^\s+\S+\s+(\S+)/u.exec(after)?.[1] ?? "" : following;
    if (NAME_PARTICLES.has(word) && words.length > 0 && NAME_WORD.test(named.replace(/[,;:.!?]+$/u, ""))) {
      words.push(word);
    } else if (NAME_WORD.test(word.replace(/\.$/u, "")) && !ABBREVIATION.test(word) && !NOT_NAMES.has(word) && !isMonthBeforeDay
      && !WEEKDAYS.includes(word.toLowerCase())) {
      const possessive = POSSESSIVE.test(word) && following !== "";
      if (possessive && DAY_NAMED.test(following)) break;
      words.push(word);
      end = at + word.length;
      if (possessive) return { end, words, possessive };
    } else {
      break;
    }
    if (words.length >= 4) break;
    // "J.R.": no space after an initial's full stop.
    const gap = word.endsWith(".") ? /^ ?(?=\S)/u.exec(after) : /^ (?=\S)/u.exec(after);
    if (gap === null) break;
    at += word.length + gap[0].length;
  }
  while (words.length > 0 && NAME_PARTICLES.has(words[words.length - 1] ?? "")) words.pop();
  return words.length === 0 || end - from > NAME_LONGEST ? null : { end, words, possessive: false };
}

const TITLED = new RegExp(`(?<![\\w])${TITLES}\\.?(?:\\s+(?:and|&)\\s+${TITLES}\\.?)?\\s+(?=\\p{Lu})`, "gu");
const NAME_CUES = /(?<![\w'])(?:(?:(?:phone\s+)?call|message|enquiry|voicemail|email)\s+from|this\s+is|it['’]?s|it\s+is|my\s+name\s+is|name\s+is|name['’]s|i['’]m|i\s+am|caller\s+is|caller:|from)\s+(?=\p{L})/giu;

/** Words that open a note about a call and are nobody's name: who the caller is to the event, and what was done. */
const NOTE_OPENERS = new Set([
  "bride", "groom", "couple", "mum", "mother", "dad", "father", "daughter", "son", "wife", "husband", "sister", "brother",
  "caller", "customer", "client", "guest", "lady", "gentleman", "man", "woman", "guy", "somebody", "someone", "planner", "organiser",
  "agent", "ring", "rang", "called", "phoned", "rung", "text", "texted", "contact", "message", "voicemail", "missed", "spoke", "spoken",
  "emailed", "enquiry", "enquirer", "inquiry", "query", "booking", "viewing", "tour", "quote", "urgent", "note", "reminder",
  "was", "were", "been", "came", "coming", "went", "met", "saw", "got", "engaged", "attended", "visited", "popped", "dropped",
  "wants", "wanted", "needs", "has", "had", "is", "asked", "asking", "hoping", "would", "could", "please", "budget",
]);
/** "Ring Sarah Jones on …": what is to be done, before the name. */
const TO_BE_RUNG = /^(?:(?:please|pls)\s+)?(?:ring|call|phone|contact|text|email|spoke\s+(?:to|with))(?:\s+back)?\s+/iu;
/** "Ring Tom Reid back": the name between the two is whom to ring. */
const RUNG_BACK = /^\s+back(?![\w])/iu;
/** What a caller did, straight after their name. */
const RINGS = new RegExp("^\\s*,?\\s+(?:(?:has|have|is|are|was|just|who)\\s+)*(?:rang|rung|rings|ringing|called|calls|calling|phoned|phones|phoning"
  + "|emailed|enquired|enquiring|asked|asks|asking|wants?|wanted|wanting|needs?|looking|interested|hoping|would\\s+(?:like|love)|left\\s+a"
  + "|popped\\s+in|came\\s+in)(?![\\w])", "iu");
/** Between a name and the number or address beside it: "Sarah Jones, tel. 0141 …". */
const TO_CONTACT = /^[\s,;:.()\uFFFF–—-]*(?:(?:on|at|tel|telephone|phone|mob|mobile|cell|number|no|email|e-mail)[\s.:]+)*$/iu;

/** "Sarah Jones from Barclays": who they ring for, straight after their name. */
const THEIR_COMPANY = /^\s+(?:from|of|at)\s+(?:the\s+)?\p{Lu}/u;

/** The name a note opens with, as on a pad: "Sarah Jones, 07700 900123, a
 *  wedding". No word says it is a name, so it is read plainly only for two or
 *  more words of it beside the number or address, or before what a caller
 *  does ("Sarah Jones rang"). One word there, a pair of people, or two words
 *  before a comma or a company may be a company or a place: a guess, that
 *  says so.
 *  One word alone before a comma is not read at all. */
function openingName(sentence: Sentence, reachedAt: readonly string[]): NameHit | null {
  const contacts = reachedAt.map((from) => sentence.original.indexOf(from))
    .flatMap((start, index) => (start < 0 ? [] : [{ start, end: start + (reachedAt[index] ?? "").length }]));
  const first = /^\s*/u.exec(sentence.original)?.[0].length ?? 0;
  const opens = contacts.find((contact) => contact.start === first);
  let start = opens === undefined ? first : opens.end + (/^[\s,;:.–—-]*/u.exec(sentence.original.slice(opens.end))?.[0].length ?? 0);
  const toBeRung = TO_BE_RUNG.exec(sentence.original.slice(start))?.[0].length ?? 0;
  start += toBeRung;
  const one = nameAt(sentence.open, start);
  if (one === null || one.possessive) return null;
  const joined = /^\s+(?:and|&)\s+/iu.exec(sentence.open.slice(one.end))?.[0].length;
  const two = joined === undefined ? null : nameAt(sentence.open, one.end + joined);
  if (two?.possessive === true) return null;
  const words = [...one.words, ...(two?.words ?? [])];
  const end = two?.end ?? one.end;
  const said = sentence.words(start, end);
  if (words.some((word) => ORGANISATION_WORDS.has(word.toLowerCase()) || NOTE_OPENERS.has(word.toLowerCase()))) return null;
  if (words.length === 1 && monthNumber(words[0] ?? "") !== null) return null;
  if (OCCASIONS.some((occasion) => matches(said, occasion.pattern).next().done !== true)) return null;
  const beside = opens !== undefined || contacts.some((contact) => contact.start >= end && TO_CONTACT.test(sentence.words(end, contact.start)));
  const after = sentence.original.slice(end);
  const plain = beside || RINGS.test(after) || (toBeRung > 0 && RUNG_BACK.test(after));
  if (!plain && !(words.length > 1 && (/^\s*(?:$|[,;:(]|[–—-]\s)/u.test(after) || THEIR_COMPANY.test(after)))) return null;
  return {
    start,
    end,
    nameStart: start,
    value: two === null ? one.words.join(" ") : `${one.words.join(" ")} and ${two.words.join(" ")}`,
    why: !plain || words.length === 1 || two !== null ? "The note opens with it, and it may be a company or a place."
      : mayBeOrganisation(words) ? MAY_BE_ORGANISATION_WHY : null,
  };
}

/** Words before a titled name that make somebody else the caller: "PA to Mr Donnelly", "the wife of Dr Grant", "ringing for Mrs Bain". */
const RINGS_FOR = new RegExp("(?<![\\w])(?:(?:pa|p\\.a\\.|ea|assistant|secretary|clerk|agent|planner|organiser|colleague|friend|neighbour|carer"
  + "|lawyer|solicitor|accountant|adviser|advisor|broker|driver|manager|nurse|guardian|trustee|executor|rep|representative"
  + "|wife|husband|partner|mum|mother|dad|father|daughter|son|sister|brother|niece|nephew|cousin)\\s+(?:to|for)|behalf\\s+of|office\\s+of|of"
  + "|(?:rang|rings|ringing|called|calls|calling|phoned|phones|phoning|emailed|emailing|works?|working|acts?|acting|booking"
  + "|enquir(?:ed|es|ing)|ask(?:ed|s|ing)|organis(?:es|ing)|organiz(?:es|ing)|arrang(?:es|ing)|plann?(?:s|ing)|speak(?:s|ing)|writ(?:es|ing)|helping(?:\\s+out)?)\\s+for)\\s+$", "iu");
/** "The bride's name is …": whose name it is, when it is said to be somebody's who may not be the caller. */
const SOMEBODYS = /(?<![\w])(?!(?:caller|customer|client|guest|contact|lady|gentleman|man|woman|person|enquirer)['’])(\p{L}+['’]s)\s+$/iu;

/** Why a name that a cue leads to is a guess; null when it is not. */
function whyAfterCue(before: string, cue: string, words: readonly string[]): string | null {
  // "Call from Barclays": one word alone may be a company or a place.
  if (/^from\s/iu.test(cue) || (words.length === 1 && /\sfrom\s+$/iu.test(cue))) {
    return `Read after "${cue.trim().replace(/\s+/gu, " ").toLowerCase()}", which can also name a place or a company.`;
  }
  const whose = /^name/iu.test(cue) ? SOMEBODYS.exec(before) : null;
  if (whose !== null) return `Said as the ${(whose[1] ?? "").toLowerCase()} name: the caller may be somebody else.`;
  // "It's May they want": the month, as likely as her.
  const [only] = words;
  if (words.length === 1 && only !== undefined) {
    return monthNumber(only) === null ? "One word on its own may be a person, a company or a place." : `"${only}" may be the month.`;
  }
  return mayBeOrganisation(words) ? MAY_BE_ORGANISATION_WHY : null;
}

/** `reachedAt` is the number and the address read, as written. */
function readName(sentence: Sentence, reachedAt: readonly string[]): Field<string> | null {
  const found: NameHit[] = [];
  for (const titled of matches(sentence.open, TITLED)) {
    const start = titled.index + titled[0].length;
    const name = nameAt(sentence.open, start);
    if (name === null) continue;
    if (name.possessive) {
      sentence.withhold(titled.index, name.end);
      continue;
    }
    found.push({
      start: titled.index,
      end: name.end,
      nameStart: titled.index,
      value: sentence.words(titled.index, name.end).replace(/\s+/gu, " "),
      why: RINGS_FOR.test(sentence.words(0, titled.index)) ? "The caller may be somebody who rings for them." : null,
    });
  }
  for (const hit of found) sentence.cover(hit.start, hit.end);
  const opening = found.length === 0 ? openingName(sentence, reachedAt) : null;
  for (const cue of matches(sentence.open, NAME_CUES)) {
    // "Sarah Jones from Barclays": the company is not the caller's name.
    if (opening !== null && /^from\s/iu.test(cue[0]) && sentence.words(opening.end, cue.index).trim() === "") continue;
    const start = cue.index + cue[0].length;
    const name = nameAt(sentence.open, start);
    if (name === null) continue;
    if (name.possessive) {
      sentence.withhold(start, name.end);
      continue;
    }
    if (name.words.some((word) => ORGANISATION_WORDS.has(word.toLowerCase()))) continue;
    found.push({
      start: cue.index,
      end: name.end,
      nameStart: start,
      value: name.words.join(" "),
      why: whyAfterCue(sentence.words(0, cue.index), cue[0], name.words),
    });
    sentence.cover(cue.index, name.end);
  }
  if (found.length === 0 && opening !== null) {
    found.push(opening);
    sentence.cover(opening.start, opening.end);
  }
  found.sort((a, b) => a.start - b.start);
  const [first, ...others] = found;
  if (first === undefined) return null;
  const from = sentence.words(first.nameStart, first.end);
  const other = others.find((hit) => hit.value !== first.value);
  if (other !== undefined) return field(first.value, from, `The sentence names ${other.value} too.`);
  return field(first.value, from, first.why);
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

interface Day {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

function parseIsoDay(iso: string): Day {
  const [year, month, day] = iso.split("-").map(Number);
  return { year: year ?? 1970, month: month ?? 1, day: day ?? 1 };
}

function isoOf(day: Day): string {
  return `${String(day.year).padStart(4, "0")}-${String(day.month).padStart(2, "0")}-${String(day.day).padStart(2, "0")}`;
}

function realDay(year: number, month: number, day: number): Day | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCMonth() === month - 1 && at.getUTCDate() === day ? { year, month, day } : null;
}

function serial(day: Day): number {
  return Date.UTC(day.year, day.month - 1, day.day) / 86_400_000;
}

function fromSerial(value: number): Day {
  const at = new Date(value * 86_400_000);
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() };
}

function weekdayOf(day: Day): number {
  return new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
}

/** The next day/month on or after today, over the next eight years (29 February). */
function nextOf(today: Day, month: number, day: number): Day | null {
  for (let year = today.year; year <= today.year + 8; year += 1) {
    const candidate = realDay(year, month, day);
    if (candidate !== null && serial(candidate) >= serial(today)) return candidate;
  }
  return null;
}

function fullYear(written: string): number;
function fullYear(written: string | undefined): number | undefined;
function fullYear(written: string | undefined): number | undefined {
  if (written === undefined) return undefined;
  const digits = written.replace(/\D/gu, "");
  return digits.length === 2 ? 2000 + Number(digits) : Number(digits);
}

function spoken(day: Day, withYear = true): string {
  const base = `${String(day.day)} ${MONTH_NAMES[day.month - 1] ?? ""}`;
  return withYear ? `${base} ${String(day.year)}` : base;
}

function spokenWithWeekday(day: Day): string {
  return `${WEEKDAY_NAMES[weekdayOf(day)] ?? ""} ${spoken(day, false)}`;
}

interface DateReading {
  readonly day: Day;
  readonly why: string | null;
}

/** Reasons a reading is a guess, one after another; null when there are none. */
function reasons(...parts: readonly (string | null)[]): string | null {
  const said = parts.filter((part) => part !== null);
  return said.length === 0 ? null : said.join(" ");
}

/** A day the sentence names with its month: the year as said, or the next such. */
function dayWithMonth(today: Day, month: number, dayOfMonth: number, year: number | undefined, weekday: string | undefined): DateReading | null {
  const day = year === undefined ? nextOf(today, month, dayOfMonth) : realDay(year, month, dayOfMonth);
  if (day === null) return null;
  if (weekday !== undefined) {
    const said = weekdayNumber(weekday);
    if (said !== null && said !== weekdayOf(day)) {
      return { day, why: `${spoken(day)} is a ${WEEKDAY_NAMES[weekdayOf(day)] ?? ""}, not a ${WEEKDAY_NAMES[said] ?? ""}.` };
    }
  }
  if (serial(day) < serial(today)) return { day, why: `${spoken(day)} has passed.` };
  return { day, why: null };
}

/** "There is no 31 June": a day of the month no such month has, or not in the year said; null for a day there is. */
function noSuchDay(day: number, month: number, year: number | undefined): string | null {
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  // 2028 has a 29 February.
  if (realDay(year ?? 2028, month, day) !== null) return null;
  return `There is no ${spoken({ year: year ?? 2028, month, day }, year !== undefined)}`;
}

const ORDINAL = "(?:st|nd|rd|th)";
/** A year after a day and month: this century or the last, and never a guest count ("14 March, 1200 guests"). */
const YEAR_AFTER = `((?:19|20)\\d{2}|['’]\\d{2})(?![\\w])(?!\\s+${GUEST_NOUNS})`;
const DAY_MONTH = new RegExp(
  `(?<![\\w])(?:(${WEEKDAY_ANY})\\.?,?\\s+)?(?:the\\s+)?(\\d{1,2})${ORDINAL}?\\s+(?:of\\s+)?(${MONTH})\\.?(?![\\w])(?:,?\\s+${YEAR_AFTER})?`,
  "giu",
);
const MONTH_DAY = new RegExp(
  `(?<![\\w])(?:(${WEEKDAY_ANY})\\.?,?\\s+)?(${MONTH})\\.?\\s+(?:the\\s+)?(\\d{1,2})${ORDINAL}?(?![\\w])(?!\\s+${GUEST_NOUNS})(?:,?\\s+${YEAR_AFTER})?`,
  "giu",
);
/** "7 Oct 28": two bare figures after a day and its month, with nothing between that makes them people. */
const BARE_YEAR = new RegExp(`^\\s+(\\d{2})(?![\\w%:/'’-]|[.,]\\d)(?!\\s+(?:round\\s+|long\\s+)?(?:${GUEST_NOUNS}|tables?|children|kids)(?![\\w]))`, "iu");
/** A bookings' year is soon: later two figures are taken for the guests. */
const BARE_YEARS_AHEAD = 3;
/** Several days of one month: "3rd to 5th May", "12-13 June", "the 14th or 21st of March", "Fri 4 to Sun 6 June". */
const RUN_DAY = `(?:${WEEKDAY_ANY}\\.?,?\\s+)?(?:the\\s+)?\\d{1,2}`;
const RUN_JOIN = "(?:\\s*[-–—/&]\\s*|\\s+(?:to|until|till|through|and|or(?:\\s+(?:else|failing\\s+that|if\\s+not))?)\\s+)";
/** Only an ordinal may be followed by a comma: "for 12, 14 March" is twelve people, not two days. */
const RUN_DAYS = `(?:${RUN_DAY}(?:${ORDINAL}?${RUN_JOIN}|${ORDINAL},\\s*(?:(?:and|or)\\s+)?)){1,6}${RUN_DAY}${ORDINAL}?`;
const RUN_PART = new RegExp(`(?:(${WEEKDAY_ANY})\\.?,?\\s+)?(\\d{1,2})(${ORDINAL})?`, "giu");
const DAYS_MONTH = new RegExp(
  `(?<![\\w/.,£$€-])(?:(?:between|from)\\s+)?(${RUN_DAYS})\\s+(?:of\\s+)?(${MONTH})\\.?(?![\\w])(?:,?\\s+${YEAR_AFTER})?`,
  "giu",
);
const MONTH_DAYS = new RegExp(
  `(?<![\\w])(?<!\\d(?:st|nd|rd|th)?\\s+(?:of\\s+)?)(${MONTH})\\.?\\s+(${RUN_DAYS})(?![\\w/-])(?!\\s+${GUEST_NOUNS})(?!\\s*(?:[.:]\\d|am\\b|pm\\b|a\\.m|p\\.m|o['’]clock|tables?\\b|nights?\\b))(?:,?\\s+${YEAR_AFTER})?`,
  "giu",
);
/** "14/3", "14/03/2027", "12.12.27", "07-01-2027", with or without a weekday before it. */
const NUMERIC_DAY = new RegExp(
  `(?<![\\w/.£$€,-])(?:(${WEEKDAY_ANY})\\.?,?\\s+)?(?:(\\d{1,2})([/.])(\\d{1,2})(?:\\3(\\d{4}|\\d{2}))?|(\\d{1,2})-(\\d{1,2})-(\\d{4}|\\d{2}))(?![\\w/-]|\\.\\d|\\s*(?:am|pm|a\\.m|p\\.m)(?![\\w]))`,
  "giu",
);
const RELATIVE_DAY = new RegExp(
  `(?<![\\w])(?:(this\\s+coming|this|next|on|coming)\\s+(${WEEKDAY_FULL})|((?:the\\s+)?day\\s+after\\s+tomorrow|tomorrow|today|tonight))(?![\\w])`,
  "giu",
);
/** "2027-03-14", "2027/03/14": year first, as a computer writes it. */
const YEAR_FIRST = /(?<![\w/.£$€,-])((?:19|20)\d{2})([-/.])(\d{1,2})\2(\d{1,2})(?![\w/-]|\.\d)/gu;

/**
 * Days with a name of their own. An event named after one of the later ones is
 * often held on a day near it, so those are a guess, and give way to any day
 * the sentence says. A Burns Night is the occasion too, so its words stay open.
 */
const NAMED_DAYS: readonly { readonly words: string; readonly month: number; readonly day: number; readonly near?: true; readonly occasion?: true }[] = [
  { words: "hogmanay|new\\s+year['’]?s?['’]?\\s+eve|nye", month: 12, day: 31 },
  { words: "new\\s+year['’]?s?['’]?\\s+day", month: 1, day: 1 },
  { words: "(?:christmas|xmas)\\s+eve", month: 12, day: 24 },
  { words: "(?:christmas|xmas)\\s+day", month: 12, day: 25 },
  { words: "boxing\\s+day", month: 12, day: 26 },
  { words: "burns\\s+night", month: 1, day: 25, near: true, occasion: true },
  { words: "(?:st\\.?\\s+)?valentine['’]?s?['’]?\\s+(?:day|night)", month: 2, day: 14, near: true },
  { words: "st\\.?\\s+patrick['’]?s?['’]?\\s+(?:day|night)", month: 3, day: 17, near: true },
  { words: "hallow(?:e['’]?)?en", month: 10, day: 31, near: true },
  { words: "bonfire\\s+night|guy\\s+fawkes(?:\\s+night)?", month: 11, day: 5, near: true },
  { words: "st\\.?\\s+andrew['’]?s?['’]?\\s+(?:day|night)", month: 11, day: 30, near: true },
];
/** The named day, with a weekday said before or after it, and a year. */
const NAMED_DAY_PATTERNS = NAMED_DAYS.map((named) => ({
  ...named,
  pattern: new RegExp(
    `(?<![\\w])(?:(?:on\\s+)?(${WEEKDAY_ANY})\\.?,?\\s+)?(${named.words})(?![\\w])(?:,?\\s+${YEAR_AFTER})?(?:,?\\s+(?:on\\s+)?(${WEEKDAY_FULL})(?![\\w]))?`,
    "giu",
  ),
}));
/** "A week on Saturday", "two weeks from Friday", "a fortnight today": so many weeks after that day. */
const WEEKS_ON = new RegExp(
  `(?<![\\w])(?:(for|in)\\s+)?(?:(a|an|one|two|three|four|five|six|[1-9]\\d?)\\s+)?(weeks?|fortnights?)\\s+(?:(on|from|after|this\\s+coming|this|next|coming)\\s+)?(${WEEKDAY_FULL}|today|tomorrow)(?![\\w])`,
  "giu",
);
/** "Saturday week", "on Friday fortnight", "tomorrow week". */
const DAY_WEEK = new RegExp(
  `(?<![\\w])(?:(this\\s+coming|this|next|on|coming)\\s+)?(${WEEKDAY_FULL}|today|tomorrow)\\s+(week|fortnight)(?![\\w-])(?!\\s+(?:of|beginning|commencing|starting|ending|long|on|from))`,
  "giu",
);
const NAMED_WEEK = "(this\\s+week|next\\s+week|(?:the\\s+)?week\\s+after\\s+next)";
/** "Friday next week", "on Friday of next week", "next week on Friday", "Friday the week after next". */
const DAY_OF_WEEK = new RegExp(`(?<![\\w])(?:on\\s+)?(?:the\\s+)?(${WEEKDAY_FULL}),?\\s+(?:(?:of|in)\\s+)?${NAMED_WEEK}(?![\\w])`, "giu");
const WEEK_THEN_DAY = new RegExp(`(?<![\\w])${NAMED_WEEK},?\\s+(?:on\\s+)?(?:the\\s+)?(${WEEKDAY_FULL})(?![\\w])`, "giu");
/** Another weekday joined to one counted from today: "on Friday or Saturday", "this Friday to Sunday". */
const JOINED_WEEKDAY = new RegExp(`^${RUN_JOIN}(?:(?:on|the|this)\\s+)?(${WEEKDAY_FULL})(?![\\w])`, "iu");
const WEEKDAY_AND_DAY = new RegExp(`(?<![\\w])(${WEEKDAY_FULL})\\s+(?:the\\s+)?(\\d{1,2})${ORDINAL}(?![\\w])`, "giu");
const BARE_DAY = new RegExp(`(?<![\\w])the\\s+(\\d{1,2})${ORDINAL}(?![\\w])(?!\\s+(?:birthday|anniversary|wedding\\s+anniversary|year|century))`, "giu");

/** A day written in figures; `yearSaid` is a year the sentence says beside it, when it carries none of its own. */
function readNumericDay(today: Day, found: RegExpExecArray, yearSaid?: number): DateReading | null {
  const weekday = found[1];
  const dashed = found[6] !== undefined;
  const first = Number(dashed ? found[6] : found[2]);
  const second = Number(dashed ? found[7] : found[4]);
  const written = dashed ? found[8] : found[5];
  // "7.30" is a time: a date written with dots carries its year.
  if (!dashed && found[3] === "." && written === undefined) return null;
  const year = fullYear(written) ?? yearSaid;
  const dayFirst = dayWithMonth(today, second, first, year, weekday);
  if (dayFirst !== null) {
    if (first !== second && first <= 12 && second <= 12) {
      const why = `Read day first: ${spoken(dayFirst.day, false)}. Month first it would be ${String(second)} ${MONTH_NAMES[first - 1] ?? ""}.`;
      return { day: dayFirst.day, why: dayFirst.why === null ? why : `${why} ${dayFirst.why}` };
    }
    return dayFirst;
  }
  const monthFirst = dayWithMonth(today, first, second, year, weekday);
  if (monthFirst === null) return null;
  const why = `Read month first, as there is no ${ordinal(second)} month: ${spoken(monthFirst.day, false)}.`;
  return { day: monthFirst.day, why: monthFirst.why === null ? why : `${why} ${monthFirst.why}` };
}

/** "31/11": no such day either way round. */
function noSuchNumericDay(found: RegExpExecArray, year: number | undefined): string | null {
  const dashed = found[6] !== undefined;
  if (!dashed && found[3] === "." && found[5] === undefined) return null;
  const first = Number(dashed ? found[6] : found[2]);
  const second = Number(dashed ? found[7] : found[4]);
  return noSuchDay(first, second, year) ?? noSuchDay(second, first, year);
}

function ordinal(value: number): string {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${String(value)}th`;
  switch (value % 10) {
    case 1: return `${String(value)}st`;
    case 2: return `${String(value)}nd`;
    case 3: return `${String(value)}rd`;
    default: return `${String(value)}th`;
  }
}

/**
 * Several days of one month: the first is kept, as a guess, and the last or
 * the others are named. Null when the words are not a run of days ("for 30
 * and 14 March" is thirty people), so that a later rule may read them.
 */
function readRun(today: Day, list: string, month: number, year: number | undefined, monthFirst: boolean): DateReading | null {
  const parts = [...matches(list, RUN_PART)].map((part) => ({ weekday: part[1], day: Number(part[2]), ordinal: part[3] !== undefined }));
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (first === undefined || last === undefined || parts.length < 2 || month === 0) return null;
  const range = parts.length === 2 && /[-–—]|\s(?:to|until|till|through)\s/iu.test(list);
  const crosses = range && last.day < first.day;
  if (last.day < first.day && !range && !first.ordinal) return null;
  // "28th to 2nd March" starts in February; "June 28 to 2" ends in July.
  const firstMonth = crosses && !monthFirst ? (month === 1 ? 12 : month - 1) : month;
  const lastMonth = crosses && monthFirst ? (month === 12 ? 1 : month + 1) : month;
  const firstYear = year !== undefined && firstMonth > month ? year - 1 : year;
  const reading = dayWithMonth(today, firstMonth, first.day, firstYear, first.weekday);
  if (reading === null) return null;
  const inMonth = (day: number): Day | null => realDay(lastMonth < firstMonth ? reading.day.year + 1 : reading.day.year, lastMonth, day);
  const others: Day[] = [];
  for (const part of parts.slice(1)) {
    const other = inMonth(part.day);
    // "30 to 31 June": the day there is, and what is wrong with the other.
    if (other === null) {
      const none = noSuchDay(part.day, lastMonth, year);
      if (none !== null) return { day: reading.day, why: reasons(`${none}.`, reading.why) };
      // "28 to 29 February", no year said: the year that has them both.
      const leap = year === undefined ? nextOf(today, lastMonth, part.day) : null;
      return leap === null ? null : readRun(today, list, month, leap.year, monthFirst);
    }
    if (serial(other) !== serial(reading.day)) others.push(other);
  }
  const end = others[others.length - 1];
  if (end === undefined) return reading;
  const named = others.map((day) => spoken(day)).join(" and ");
  return {
    day: reading.day,
    why: reasons(
      range ? `Several days, ${spoken(reading.day, false)} to ${spoken(end)}: the first is kept.` : `The sentence names ${named} too.`,
      reading.why,
    ),
  };
}

const COUNT_WORDS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

/** The day a word counts from: today, tomorrow, or the coming such weekday (never today itself). */
function comingDay(today: Day, word: string): Day | null {
  const lower = word.toLowerCase();
  if (lower === "today") return today;
  if (lower === "tomorrow") return fromSerial(serial(today) + 1);
  const target = weekdayNumber(lower);
  if (target === null) return null;
  const daysOn = (target - weekdayOf(today) + 7) % 7;
  return fromSerial(serial(today) + (daysOn === 0 ? 7 : daysOn));
}

/** So many weeks after a day counted from today, and why that is a guess when it is. */
function weeksAfter(today: Day, said: string, dayWord: string, weeks: number, unsure: string | null): DateReading | null {
  const coming = comingDay(today, dayWord);
  if (coming === null) return null;
  const day = fromSerial(serial(coming) + weeks * 7);
  if (unsure !== null) return { day, why: unsure.replace("{day}", spokenWithWeekday(day)).replace("{coming}", spokenWithWeekday(coming)) };
  // Said on that very weekday, it may be counted from today.
  if (weekdayNumber(dayWord) === weekdayOf(today)) {
    const sooner = fromSerial(serial(day) - 7);
    return { day, why: `"${said}" read as ${spokenWithWeekday(day)}; it may be ${spokenWithWeekday(sooner)}.` };
  }
  return { day, why: null };
}

/** Words before "a week on Friday" that make it something done each week, or a week gone by. */
const NOT_WEEKS_ON = /(?<![\w])(?:every|each|once|twice|times?|days?|nights?|evenings?|hours?|per|last|past|previous)\s+(?:(?:a|the|other)\s+)?$/iu;

/** "A week on Saturday", "two weeks from Friday", "a fortnight today"; `before` is the sentence up to it. */
function readWeeksOn(today: Day, found: RegExpExecArray, before: string): DateReading | null {
  // Left for the next rule, which reads the coming Friday as a guess.
  if (NOT_WEEKS_ON.test(before)) return null;
  const lead = (found[1] ?? "").toLowerCase();
  const count = found[2] === undefined ? 1 : COUNT_WORDS[found[2].toLowerCase()] ?? Number(found[2]);
  const weeks = /^fortnight/iu.test(found[3] ?? "") ? count * 2 : count;
  const joiner = (found[4] ?? "").toLowerCase();
  const dayWord = found[5] ?? "";
  const said = found[0].replace(/\s+/gu, " ");
  if (lead === "for" && joiner === "from") {
    const start = comingDay(today, dayWord);
    return start === null ? null : { day: start, why: `"${said}" read as starting on ${spokenWithWeekday(start)}.` };
  }
  if (lead === "for") return weeksAfter(today, said, dayWord, weeks, `"${said}" read as {day}; it may be a stay that starts on {coming}.`);
  if (lead === "in") return weeksAfter(today, said, dayWord, weeks, `"${said}" read as {day}.`);
  // "Freshers week on Saturday" is that Saturday; "week on Saturday" is more often the one after.
  if (found[2] === undefined) return weeksAfter(today, said, dayWord, weeks, `"${said}" read as {day}; it may be {coming}.`);
  if (joiner === "next") return weeksAfter(today, said, dayWord, weeks, `"${said}" read as {day}, counted from {coming}.`);
  return weeksAfter(today, said, dayWord, weeks, null);
}

/** "Saturday week", "Friday fortnight". */
function readDayWeek(today: Day, found: RegExpExecArray): DateReading | null {
  const said = found[0].replace(/\s+/gu, " ");
  const unsure = (found[1] ?? "").toLowerCase() === "next" ? `"${said}" read as {day}, counted from {coming}.` : null;
  return weeksAfter(today, said, found[2] ?? "", /^fortnight$/iu.test(found[3] ?? "") ? 2 : 1, unsure);
}

/** A weekday of this week, next week or the week after next; weeks start on Monday. */
function readDayOfWeek(today: Day, weekday: string, week: string): DateReading | null {
  const target = weekdayNumber(weekday);
  if (target === null) return null;
  const ahead = /after/iu.test(week) ? 2 : /^next/iu.test(week) ? 1 : 0;
  const monday = serial(today) - ((weekdayOf(today) + 6) % 7);
  const day = fromSerial(monday + ahead * 7 + ((target + 6) % 7));
  if (serial(day) < serial(today)) return { day, why: `${spoken(day)} has passed.` };
  if (target === 0) return { day, why: `Weeks are read as starting on Monday: ${spokenWithWeekday(day)}.` };
  return { day, why: null };
}

function readRelativeDay(today: Day, found: RegExpExecArray): DateReading | null {
  const word = (found[3] ?? "").toLowerCase();
  if (word === "today" || word === "tonight") return { day: today, why: null };
  if (word === "tomorrow") return { day: fromSerial(serial(today) + 1), why: null };
  if (word !== "") return { day: fromSerial(serial(today) + 2), why: null };
  const target = weekdayNumber(found[2] ?? "");
  const coming = comingDay(today, found[2] ?? "");
  if (target === null || coming === null) return null;
  if ((found[1] ?? "").toLowerCase() !== "next") return { day: coming, why: null };
  // The Friday of next week (weeks start on Monday): some mean the coming one.
  const mondayOffset = (weekdayOf(today) + 6) % 7;
  const nextMonday = serial(today) - mondayOffset + 7;
  const nextWeeks = fromSerial(nextMonday + ((target + 6) % 7));
  const name = WEEKDAY_NAMES[target] ?? "";
  if (serial(nextWeeks) === serial(coming)) return { day: coming, why: null };
  return {
    day: nextWeeks,
    why: `"Next ${name}" can mean ${spokenWithWeekday(coming)}; read as ${spokenWithWeekday(nextWeeks)}, in the week after this one.`,
  };
}

/** "Saturday the 14th" or "the 14th": the next such day, over the next three years, or the first in a year the sentence says. */
function readDayOnly(today: Day, dayOfMonth: number, weekday: string | undefined, yearSaid?: number): DateReading | null {
  const target = weekday === undefined ? null : weekdayNumber(weekday);
  const from = yearSaid === undefined || yearSaid === today.year ? today : { year: yearSaid, month: 1, day: 1 };
  for (let months = 0; months < 36; months += 1) {
    const month = ((from.month - 1 + months) % 12) + 1;
    const year = from.year + Math.floor((from.month - 1 + months) / 12);
    if (yearSaid !== undefined && year !== yearSaid) return null;
    const day = realDay(year, month, dayOfMonth);
    if (day === null || serial(day) < serial(today)) continue;
    if (target !== null && weekdayOf(day) !== target) continue;
    const name = target === null ? `the next ${ordinal(dayOfMonth)}` : `the next ${WEEKDAY_NAMES[target] ?? ""} the ${ordinal(dayOfMonth)}`;
    return { day, why: `No month was said: read as ${name}, ${spoken(day)}.` };
  }
  return null;
}

// A year, a month or a number of weeks the sentence says beside a date, but not
// in it: "14 June next year", "in 2028, on 12 August", "August 2028, the 12th".
// Each is used, or the date is a guess that says it was not.

const YEAR_SAID = new RegExp(
  `(?<!\\b(?:at|from|until|till|to|by|before|after)\\s)(?<![\\w£$€.,:/+-])(?:(?:in|of|for|during)\\s+)?(?:(this|next|last)\\s+year|(?:the\\s+)?(year\\s+after\\s+next)|((?:19|20)\\d{2}|['’]\\d{2}))(?:['’]s)?(?![\\w%/-]|[.,:]\\d)(?!\\s+${GUEST_NOUNS})`,
  "giu",
);
/** A year that is said without saying which. */
const VAGUE_YEAR = /(?<![\w])(?:(?:the\s+)?(?:following|coming)\s+year|(?:the\s+)?year\s+after(?!\s+next)|in\s+(?:a|one|two|three|[1-9])\s+years?['’]?(?:\s+time)?|(?:a|one|two|three|[1-9])\s+years?\s+(?:from|on))(?![\w])/giu;
const MONTH_SAID = new RegExp(
  `(?<![\\w])(?:((?:in|of|during|early|mid|late)[\\s-]+))?(?:(${MONTH})\\.?|(this|next)\\s+month)(?![\\w])(?:,?\\s+(?:(?:in|of)\\s+)?(?:(?:19|20)\\d{2}|(?:this|next)\\s+year)(?![\\w]))?`,
  "giu",
);
/** So many months, near a day counted from today. */
const MONTHS_SAID = /(?<![\w])(?:in\s+)?(?:a|one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\s+months?['’]?(?:\s+(?:time|from\s+now|away|on))?(?![\w])/giu;
/** Weeks said and not read, near a day counted from today. */
const WEEKS_SAID = /(?<![\w])(?:(?:in|a|an|one|two|three|four|\d{1,2}|the|this|next|last|following|every|each)\s+){0,3}(?:weeks?|fortnights?)(?:\s+(?:ago|after\s+next|after|time|before))?(?![\w])/giu;
/** Words just before a date that move it or make it a span: "a week after 14 March", "week commencing 3 May". */
const SPAN_BEFORE = /(?<![\w])((?:(?:a|an|one|two|three|\d{1,2}|the)\s+)?(?:(?:weeks?|fortnights?)\s+(?:of|on|from|after|before|commencing|beginning|starting|ending)|weekend\s+(?:of|after|before)|days?\s+(?:after|before))|w\/c)\s+(?:the\s+)?$/iu;
/** What may stand between a date and the year or month that belongs to it. */
const BESIDE = /^[\s,:]*(?:(?:in|of|on|for|the)[\s,]+)*$/iu;
/** Words that say someone was in touch. */
const IN_TOUCH = "(?:called|rang|phoned|telephoned|spoke|spoken|e-?mailed|messaged|texted|wrote|received|enquired|contacted|got\\s+in\\s+touch|left\\s+a\\s+(?:message|voicemail))";
/** "Called ", "Spoke to them ", "Rang Mrs Jones ": what follows is the day of the call, unless the words between already say what it was about. */
const CALL_BEFORE = new RegExp(
  `(?<![\\w])${IN_TOUCH}(?:\\s+(?!(?:about|re|regarding|for|want\\w*|ask\\w*|look\\w*|need\\w*|book\\w*)(?![\\w]))[^\\s,.;:!?]+){0,4}\\s+$`,
  "iu",
);
/** "Call today" and "Call from Sarah Jones today" are the call's day; "enquiry on Friday" may be either; "enquiry 14 June" is the event's. */
const CALL_NOUN_BEFORE = /(?<![\w])(?:call|message|e-?mail|voicemail|enquiry)(?:\s+from(?:\s+[^\s,.;:!?]+){1,4})?\s+$/iu;
/** "Today Mrs Jones called": the same, the other way round. */
const CALL_AFTER = new RegExp(`^\\s+(?:[^\\s,.;:!?]+\\s+){0,3}${IN_TOUCH}(?![\\w])`, "iu");
/** Words between a verb and its day that do not say the event is what the day is for. */
const OF_THE_SAME = `(?:\\s+(?!(?:about|re|regarding|for|want\\w*|ask\\w*|look\\w*|need\\w*|book\\w*|hop\\w*|think\\w*|wonder\\w*)(?![\\w]))[^\\s,.;:!?]+)`;
/** "Ring Tom Reid back ", "will ring again ", "she'll email us ": what follows is when somebody is in touch next. */
const IN_TOUCH_NEXT = new RegExp(
  `(?<![\\w])(?:(?:ring|call|phone|text|e-?mail|message)${OF_THE_SAME}{0,4}[\\s-]+(?:back|again)${OF_THE_SAME}{0,3}`
  + `|get\\s+back(?:\\s+to\\s+[^\\s,.;:!?]+)?|(?:will|to|['’]ll)\\s+(?:confirm|decide|let\\s+(?:us|me|you|him|her|them)\\s+know${OF_THE_SAME}{0,3}|be\\s+in\\s+touch`
  + `|(?:ring|call|phone|text|e-?mail|message|write)(?!\\s+(?:in|by|over|round)(?![\\w]))${OF_THE_SAME}{0,2}))\\s+$`,
  "iu",
);
/** "Wants an answer ", "needs a quote ", "hopes to hear back ": the "today" or "on Friday" that follows is when they want it. */
const WANTED_BY = new RegExp(
  `(?<![\\w])(?:(?:want|need|like|love|expect)(?:s|ed|ing)?\\s+(?:an?|the|our|your)\\s+(?:(?:quick|firm|final)\\s+)?(?:answer|reply|response|decision|quote|quotation|price|call|email)(?:\\s+(?:back|from\\s+(?:us|you|me)))?`
  + `|(?:want|need|like|love|hop|expect)(?:s|ed|es|ing)?\\s+to\\s+(?:know|hear)(?:\\s+back)?(?:\\s+from\\s+(?:us|you|me))?)\\s+$`,
  "iu",
);
/** "Was here ", "Was at the Reid wedding ", "Got engaged ": what follows has gone by. */
const GONE_BEFORE = new RegExp(
  `(?<![\\w])(?:(?:was|were|been)\\s+(?:here|there|at|in|with|a\\s+guest|guests|over|round)|came|went|met|engaged|attended|visited|saw|(?:popped|dropped)\\s+in)${OF_THE_SAME}{0,5}\\s+(?:on\\s+(?:the\\s+)?)?$`,
  "iu",
);
/** A day counted from today that can have gone by: "on Saturday", "today". Not "next Saturday". */
const CAN_HAVE_GONE = /^(?:on\s|today$)/iu;
/** "14 March, or failing that the 19th": what joins a day with no month to the one before it. */
const OR_ELSE = /^\s*,?\s*(?:or|and)\s+(?:(?:failing\s+that|if\s+not|else|otherwise|possibly|maybe|perhaps|even)\s*,?\s+)?(?:on\s+)?$/iu;
const JOINED = new RegExp(`^(?:${RUN_JOIN})(?:(?:the|on)\\s+)?$`, "iu");
/** Another year joined to a date that carries its own: "14 June 2027 or 2028". */
const JOINED_YEAR = new RegExp(`^${RUN_JOIN}(?:(?:19|20)\\d{2})(?![\\w%:/-]|[.,]\\d)(?!\\s+${GUEST_NOUNS})`, "iu");
/** How far ahead a year on its own is taken for the event's: "2090" is not. */
const YEARS_AHEAD = 10;

interface DateHit extends Hit, DateReading {
  /** Whether the year was in the date, was filled in, or the day was counted from today. */
  readonly year: "said" | "filled in" | "from today";
  /** The same words in a year the sentence says beside them. */
  readonly inYear?: (year: number) => DateReading | null;
  /** A day said with no month. */
  readonly dayOnly?: { readonly day: number; readonly weekday: string | undefined };
  /** A day said by its own name: that day, or one an event may be held near. */
  readonly named?: "day" | "near";
  /** The words are an occasion's as well, and are left for that rule. */
  readonly occasion?: true;
}

/** Words about a day that do not say which, and why. */
interface NoDay extends Hit {
  /** The reason, without its full stop. */
  readonly why: string;
  readonly kind: "no such day" | "bound" | "not that day";
}

const ANY_DAY = `any\\s+(?:other\\s+)?(?:dates?|days?|time|nights?|evenings?|weekends?|${WEEKDAY_FULL})`;
/** Words just before a date that make it a limit: "before", "any time after", "no later than", "on or after". */
const LIMIT_BEFORE = `(?:${ANY_DAY}\\s+|(?:some|any)\\s?time\\s+|on\\s+or\\s+|not?\\s+)?(?:before|after|by|since|from|(?:up\\s+)?(?:until|till)|(?:later|earlier|sooner)\\s+than)`;
/** Words just before a date that rule it out: "any date except", "not", "can't do", "don't want". "If not 14 June" asks for it first. */
const RULED_OUT_BEFORE = `(?:${ANY_DAY}\\s+(?:but|not)|(?:${ANY_DAY}\\s+)?(?:except(?:ing)?(?:\\s+for)?|excluding|apart\\s+from|aside\\s+from|other\\s+than)|(?<!\\bif\\s+)not|(?:can['’]?t|cannot|can\\s+not|won['’]t)\\s+(?:do|make|have|manage)|(?:do|does|did)(?:n['’]t|\\s+not)\\s+(?:want|like)|avoid(?:ing)?)`;
const BOUND_BEFORE = new RegExp(`(?<![\\w])(?:(${LIMIT_BEFORE})|(${RULED_OUT_BEFORE}))\\s+(?:(?:on|the|about|around)\\s+)*$`, "iu");
/** "14 June onwards", "14 June or later". "And later" is one only where its words end ("14 June and later, for 80"):
 *  "14 June and later a ceilidh" goes on with the day. */
const LIMIT_AFTER = new RegExp("^\\s*,?\\s*(?:onwards?|and\\s+onwards?|or\\s+(?:later|after|onwards?|earlier|before|sooner)|at\\s+the\\s+(?:latest|earliest)"
  + "|and\\s+(?:later|after|earlier|before|sooner)(?=\\s*(?:$|[,.;:!?)]|(?:is|are|would|will|works?|suits?|too|also|if|please|dates?|only|for\\s+(?:about\\s+|around\\s+)?\\d)(?![a-z]))))"
  + "(?![\\w])(?!\\s+[\\d\\uFFFF])", "iu");
/** "14 June is no good", "14 June doesn't work". */
const RULED_OUT_AFTER = /^\s+(?:(?:is|are)\s+(?:no\s+(?:good|use)|out|off|not\s+(?:possible|good|free|available|an\s+option))|(?:is|are|does|do|wo)n['’]t\s+(?:work|suit|do|possible|good|free|available|an\s+option))(?![\w])/iu;
/** "From 14 June for 3 days": a stay, and that is its first day. */
const STAY_AFTER = /^[\s,]*(?:for\s+)?(?:(?:about|around)\s+)?(?:a|an|\d{1,2}|two|three|four|five|six|seven|ten)\s+(?:days?|nights?|weeks?|weekend)(?![\w])/iu;
/** What joins a run of days: "from 14 June to 16 June". */
const RUN_ON = /(?:[-–—]|to|until|till|through)\s*(?:(?:the|on)\s+)?$/iu;

interface YearSaid extends Hit {
  readonly year: number;
}

interface MonthSaid extends Hit {
  readonly month: number;
}

function yearsSaid(open: string, today: Day): YearSaid[] {
  const found: YearSaid[] = [];
  for (const hit of matches(open, YEAR_SAID)) {
    const word = hit[1]?.toLowerCase();
    const year = hit[3] !== undefined ? fullYear(hit[3])
      : hit[2] !== undefined ? today.year + 2
        : word === "next" ? today.year + 1 : word === "last" ? today.year - 1 : today.year;
    found.push({ start: hit.index, end: hit.index + hit[0].length, year });
  }
  return found;
}

function monthsSaid(open: string, today: Day): MonthSaid[] {
  const found: MonthSaid[] = [];
  for (const hit of matches(open, MONTH_SAID)) {
    const word = hit[2];
    if (word === undefined) {
      const next = hit[3]?.toLowerCase() === "next";
      found.push({ start: hit.index, end: hit.index + hit[0].length, month: next ? (today.month % 12) + 1 : today.month });
      continue;
    }
    // "They may want the 14th" and "a march": a month only with its capital, or after "in" and the like.
    if (hit[1] === undefined && /^(?:may|mar|march)$/u.test(word)) continue;
    if (hit[1] === undefined && word === "May" && /^\s+(?:I|we|they|you|he|she|be)(?![\w])/iu.test(open.slice(hit.index + hit[0].length))) continue;
    found.push({ start: hit.index, end: hit.index + hit[0].length, month: monthNumber(word) ?? 0 });
  }
  return found;
}

/** Whether nothing but small linking words stands between two parts of the sentence, or one lies in the other. */
function beside(open: string, a: Hit, b: Hit): boolean {
  if (a.start < b.end && b.start < a.end) return true;
  const [left, right] = a.start < b.start ? [a, b] : [b, a];
  return BESIDE.test(open.slice(left.end, right.start));
}

function together(a: Hit, b: Hit): Hit {
  return { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };
}

/** Every date the sentence says, each covered as it is read, and every day it says that no month has. */
/** Where words were said, and the words: all that a rule's match has to give. */
interface SaidAt {
  readonly index: number;
  readonly 0: string;
}

function datesSaid(sentence: Sentence, today: Day): { readonly dates: readonly DateHit[]; readonly none: readonly NoDay[] } {
  const found: DateHit[] = [];
  const none: NoDay[] = [];
  const take = (hit: SaidAt, reading: DateReading | null, rest: Pick<DateHit, "year" | "inYear" | "dayOnly" | "named" | "occasion">): void => {
    if (reading === null) return;
    found.push({ start: hit.index, end: hit.index + hit[0].length, ...reading, ...rest });
    if (rest.occasion === undefined) sentence.cover(hit.index, hit.index + hit[0].length);
  };
  const withYear = (
    hit: SaidAt, written: string | undefined, read: (year: number | undefined) => DateReading | null,
    noDay: (year: number | undefined) => string | null = () => null, rest: Pick<DateHit, "named" | "occasion"> = {},
  ): void => {
    const year = fullYear(written);
    const reading = read(year);
    const why = reading === null ? noDay(year) : null;
    if (why !== null) {
      none.push({ start: hit.index, end: hit.index + hit[0].length, why, kind: "no such day" });
      sentence.withhold(hit.index, hit.index + hit[0].length);
      return;
    }
    take(hit, reading, year === undefined ? { year: "filled in", inYear: read, ...rest } : { year: "said", ...rest });
  };
  for (const hit of matches(sentence.open, YEAR_FIRST)) {
    const [month, day] = [Number(hit[3]), Number(hit[4])];
    withYear(hit, hit[1], (year) => dayWithMonth(today, month, day, year, undefined), (year) => noSuchDay(day, month, year));
  }
  // Runs of days first, so that "3rd to 5th May" is not read as the 5th alone.
  for (const hit of matches(sentence.open, DAYS_MONTH)) {
    withYear(hit, hit[3], (year) => readRun(today, hit[1] ?? "", monthNumber(hit[2] ?? "") ?? 0, year, false));
  }
  for (const hit of matches(sentence.open, MONTH_DAYS)) {
    withYear(hit, hit[3], (year) => readRun(today, hit[2] ?? "", monthNumber(hit[1] ?? "") ?? 0, year, true));
  }
  for (const hit of matches(sentence.open, DAY_MONTH)) {
    const [day, month] = [Number(hit[2]), monthNumber(hit[3] ?? "") ?? 0];
    const bare = hit[4] === undefined ? BARE_YEAR.exec(sentence.open.slice(hit.index + hit[0].length)) : null;
    const year = bare === null ? null : 2000 + Number(bare[1]);
    const soon = year === null || year > today.year + BARE_YEARS_AHEAD ? null : realDay(year, month, day);
    if (bare !== null && soon !== null && serial(soon) >= serial(today)) {
      const reading = dayWithMonth(today, month, day, soon.year, hit[1]);
      const why = `"${bare[1] ?? ""}" read as the year ${String(soon.year)}; it may be the number of guests.`;
      take({ index: hit.index, 0: hit[0] + bare[0] }, reading === null ? null : { day: reading.day, why: reasons(why, reading.why) }, { year: "said" });
      continue;
    }
    withYear(hit, hit[4], (year) => dayWithMonth(today, month, day, year, hit[1]), (year) => noSuchDay(day, month, year));
  }
  for (const hit of matches(sentence.open, MONTH_DAY)) {
    const [month, day] = [monthNumber(hit[2] ?? "") ?? 0, Number(hit[3])];
    withYear(hit, hit[4], (year) => dayWithMonth(today, month, day, year, hit[1]), (year) => noSuchDay(day, month, year));
  }
  for (const hit of matches(sentence.open, NUMERIC_DAY)) {
    // Round the clock, unless it is said as a day: "on 24/7".
    if (hit[0] === "24/7" && !/\son\s+(?:the\s+)?$/iu.test(sentence.open.slice(0, hit.index))) {
      sentence.withhold(hit.index, hit.index + hit[0].length);
      continue;
    }
    withYear(hit, hit[5] ?? hit[8], (year) => readNumericDay(today, hit, year), (year) => noSuchNumericDay(hit, year));
  }
  for (const { pattern, month, day, near, occasion } of NAMED_DAY_PATTERNS) {
    for (const hit of matches(sentence.open, pattern)) {
      const name = (hit[2] ?? "").replace(/\s+/gu, " ");
      withYear(hit, hit[3], (year) => {
        const reading = dayWithMonth(today, month, day, year, hit[1] ?? hit[4]);
        if (reading === null || near === undefined) return reading;
        return { day: reading.day, why: reasons(`"${name}" read as ${spoken(reading.day)}; the event may be on a day near it.`, reading.why) };
      }, undefined, { named: near === undefined ? "day" : "near", ...(occasion === undefined ? {} : { occasion }) });
    }
  }
  const dayOnly = (hit: RegExpExecArray, day: number, weekday: string | undefined): void => {
    take(hit, readDayOnly(today, day, weekday), {
      year: "filled in", inYear: (year) => readDayOnly(today, day, weekday, year), dayOnly: { day, weekday },
    });
  };
  // "Saturday the 14th" before "on Saturday", so the weekday is not read alone.
  for (const hit of matches(sentence.open, WEEKDAY_AND_DAY)) dayOnly(hit, Number(hit[2]), hit[1]);
  // Weeks before a weekday alone, so that "a week on Saturday" is not the coming one; and
  // "next week on Friday" before "a week on Friday", which it holds the end of.
  const counted = { year: "from today" } as const;
  for (const hit of matches(sentence.open, DAY_OF_WEEK)) take(hit, readDayOfWeek(today, hit[1] ?? "", hit[2] ?? ""), counted);
  for (const hit of matches(sentence.open, WEEK_THEN_DAY)) take(hit, readDayOfWeek(today, hit[2] ?? "", hit[1] ?? ""), counted);
  for (const hit of matches(sentence.open, WEEKS_ON)) take(hit, readWeeksOn(today, hit, sentence.open.slice(0, hit.index)), counted);
  for (const hit of matches(sentence.open, DAY_WEEK)) take(hit, readDayWeek(today, hit), counted);
  for (const hit of matches(sentence.open, RELATIVE_DAY)) take(hit, readRelativeDay(today, hit), counted);
  for (const hit of matches(sentence.open, BARE_DAY)) dayOnly(hit, Number(hit[1]), undefined);
  return { dates: found.sort((a, b) => a.start - b.start), none };
}

/**
 * The dates that are only a limit or are ruled out ("before 14 June", "any
 * date except the 21st", "14 June or later"), each with the words that make it
 * one. "From 14 June to 16 June" is a run, "from 14 June for 3 days" a stay and
 * "a week after 14 June" a guess that says so: none of them is one.
 */
function boundsSaid(sentence: Sentence, open: string, dates: readonly DateHit[]): { readonly bounds: ReadonlyMap<DateHit, NoDay>; readonly stays: ReadonlySet<DateHit> } {
  const bounds = new Map<DateHit, NoDay>();
  const stays = new Set<DateHit>();
  const take = (hit: DateHit, start: number, end: number, kind: NoDay["kind"]): void => {
    const said = sentence.words(start, end).trim().replace(/\s+/gu, " ");
    bounds.set(hit, { start, end, kind, why: `"${said}" does not say which day` });
  };
  dates.forEach((hit, at) => {
    const before = open.slice(0, hit.start);
    const after = open.slice(hit.end);
    const previous = dates[at - 1];
    const next = dates[at + 1];
    const joiner = previous === undefined ? "" : open.slice(previous.end, hit.start);
    const joined = previous !== undefined && JOINED.test(joiner);
    if (joined) {
      // "Not 14 June or 21 June" rules out both.
      if (bounds.get(previous)?.kind === "not that day") {
        take(hit, hit.start, hit.end, "not that day");
        return;
      }
      if (RUN_ON.test(joiner)) return;
    }
    const later = LIMIT_AFTER.exec(after);
    const out = RULED_OUT_AFTER.exec(after);
    const end = hit.end + ((later ?? out)?.[0].length ?? 0);
    // "The day after 14 June" is one day, read as a guess; "any day after 14 June" is not.
    const span = hit.year === "from today" ? null : SPAN_BEFORE.exec(before);
    const oneDay = span !== null && !/(?<![\w])any\s+$/iu.test(before.slice(0, span.index));
    const bound = oneDay ? null : BOUND_BEFORE.exec(before);
    if (bound === null) {
      if (later !== null || out !== null) take(hit, hit.start, end, later === null ? "not that day" : "bound");
      return;
    }
    if (/^from$/iu.test(bound[1] ?? "") && later === null) {
      if (next !== undefined && JOINED.test(open.slice(hit.end, next.start)) && RUN_ON.test(open.slice(hit.end, next.start))) return;
      if (STAY_AFTER.test(after)) {
        stays.add(hit);
        return;
      }
    }
    take(hit, bound.index, end, bound[1] === undefined ? "not that day" : "bound");
  });
  for (const bound of bounds.values()) sentence.withhold(bound.start, bound.end);
  return { bounds, stays };
}

/**
 * A day said by its own name beside other days. The name of the party gives
 * way to a day written with its month ("Hogmanay dinner on 30 December"), and a
 * day events are only held near gives way to any other; a weekday counted from
 * today gives way to the named day itself. What gives way comes back.
 */
function besideNamedDays(sentence: Sentence, dates: readonly DateHit[], isEvents: (hit: DateHit) => boolean): { readonly dates: readonly DateHit[]; readonly why: string | null } {
  const written = dates.find((hit) => hit.named === undefined && hit.year !== "from today" && hit.dayOnly === undefined && isEvents(hit));
  const day = written === undefined ? dates.find((hit) => hit.named === "day" && isEvents(hit)) : undefined;
  const other = written ?? day ?? dates.find((hit) => hit.named !== "near" && isEvents(hit));
  let why: string | null = null;
  const kept = dates.filter((hit) => {
    if (other === undefined || hit === other) return true;
    const givesWay = hit.named === "near" || (hit.named === "day" && written !== undefined)
      || (day !== undefined && (hit.year === "from today" || hit.dayOnly !== undefined) && isEvents(hit));
    if (!givesWay) return true;
    const agrees = serial(hit.day) === serial(other.day) || (hit.year === "from today" && weekdayOf(hit.day) === weekdayOf(other.day));
    if (agrees) return false;
    const said = sentence.words(hit.start, hit.end);
    if (hit.named !== "near") why ??= `The sentence says "${said}" too, which was not used.`;
    if (hit.occasion === undefined) sentence.withhold(hit.start, hit.end);
    return false;
  });
  return { dates: kept, why };
}

/** A day with no month takes the month the sentence says: plainly when it stands beside it, else as a guess. */
function withMonthSaid(sentence: Sentence, open: string, today: Day, hit: DateHit, months: readonly MonthSaid[]): DateHit {
  const { dayOnly } = hit;
  if (dayOnly === undefined) return hit;
  const near = months.find((month) => beside(open, hit, month));
  const month = near ?? (months.length === 1 ? months[0] : undefined);
  if (month === undefined) return hit;
  const inYear = (year: number | undefined): DateReading | null => {
    const reading = dayWithMonth(today, month.month, dayOnly.day, year, dayOnly.weekday);
    if (reading === null || near !== undefined) return reading;
    return { day: reading.day, why: reasons(`The month is taken from "${sentence.words(month.start, month.end)}".`, reading.why) };
  };
  const reading = inYear(undefined);
  if (reading === null) return hit;
  sentence.cover(month.start, month.end);
  return { ...(near === undefined ? { start: hit.start, end: hit.end } : together(hit, month)), ...reading, year: "filled in", inYear };
}

/** A date with no year takes the one the sentence says: plainly when it stands beside it, else as a guess. */
function withYearSaid(sentence: Sentence, open: string, today: Day, hit: DateHit, years: readonly YearSaid[]): DateHit {
  const near = hit.year === "filled in" ? years.find((year) => beside(open, hit, year)) : undefined;
  const ahead = years.find((year) => year.year >= today.year && year.year <= today.year + YEARS_AHEAD);
  const said = near ?? (hit.year === "filled in" ? ahead : undefined);
  const reading = said === undefined ? null : hit.inYear?.(said.year) ?? null;
  const used = reading === null ? undefined : said;
  // A date in this very year agrees with "this year" said elsewhere; any other year not used is said.
  const kept = reading ?? hit;
  const unused = hit.year === "said" ? undefined : years.find((year) => year !== used && year.year !== (used?.year ?? kept.day.year));
  for (const year of years) if (used !== undefined && year.year === used.year) sentence.cover(year.start, year.end);
  const span = used !== undefined && near !== undefined ? together(hit, used) : { start: hit.start, end: hit.end };
  return {
    ...hit,
    ...span,
    day: kept.day,
    why: reasons(
      kept.why,
      used !== undefined && near === undefined ? `The year is taken from "${sentence.words(used.start, used.end)}".` : null,
      unused === undefined ? null : `The sentence says "${sentence.words(unused.start, unused.end)}" too, which was not used.`,
    ),
    year: used === undefined ? hit.year : "said",
  };
}

/** "12 March, or failing that the 19th": the next such day after the one before it, and not after today. */
function afterTheDayBefore(open: string, hit: DateHit, previous: DateHit | undefined): DateHit {
  if (hit.dayOnly === undefined || previous === undefined || previous.dayOnly !== undefined || previous.year === "from today") return hit;
  if (!OR_ELSE.test(open.slice(previous.end, hit.start))) return hit;
  const reading = readDayOnly(previous.day, hit.dayOnly.day, hit.dayOnly.weekday);
  return reading === null ? hit : { ...hit, day: reading.day, why: null };
}

/** Two dates joined ("4 June to 6 June 2028"): the first takes its year from the second. */
function withNextsYear(open: string, hit: DateHit, next: DateHit | undefined): DateHit {
  if (next === undefined || hit.year !== "filled in" || next.year !== "said" || !JOINED.test(open.slice(hit.end, next.start))) return hit;
  for (const year of [next.day.year, next.day.year - 1]) {
    const reading = hit.inYear?.(year) ?? null;
    if (reading !== null && serial(reading.day) <= serial(next.day)) return { ...hit, ...reading, year: "said" };
  }
  return hit;
}

/** Words beside the date kept that were said and not used, each a reason it is a guess. */
function saidAndNotUsed(sentence: Sentence, open: string, first: DateHit, months: readonly MonthSaid[]): (string | null)[] {
  const notUsed = (words: string): string => `The sentence says "${words.trim().replace(/\s+/gu, " ")}" too, which was not used.`;
  const notes: (string | null)[] = [];
  if (first.year === "from today") {
    const joined = JOINED_WEEKDAY.exec(open.slice(first.end));
    const other = joined === null ? null : comingDay(first.day, joined[1] ?? "");
    if (joined !== null && other !== null) {
      notes.push(`The sentence names ${spokenWithWeekday(other)} too.`);
      sentence.cover(first.end, first.end + joined[0].length);
    }
    if (/^\s+(?:after\s+)?next(?![\w])/iu.test(open.slice(first.end))) notes.push(notUsed("next"));
    const weeks = matches(open, WEEKS_SAID).next();
    if (weeks.done !== true) notes.push(notUsed(weeks.value[0]));
    const month = months.find((said) => said.month !== first.day.month);
    if (month !== undefined) notes.push(notUsed(sentence.words(month.start, month.end)));
    const manyMonths = matches(open, MONTHS_SAID).next();
    if (manyMonths.done !== true) notes.push(notUsed(manyMonths.value[0]));
  } else {
    const before = SPAN_BEFORE.exec(open.slice(0, first.start));
    if (before !== null) notes.push(`The sentence says "${(before[1] ?? "").replace(/\s+/gu, " ")}" before it, which was not used.`);
  }
  const joinedYear = JOINED_YEAR.exec(open.slice(first.end));
  if (joinedYear !== null) notes.push(notUsed(joinedYear[0].trim()));
  const vague = matches(open, VAGUE_YEAR).next();
  if (vague.done !== true && first.year !== "said") notes.push(notUsed(vague.value[0]));
  return notes;
}

const OF_THE_CALL_WHY = "It may be the day of the call.";
const GONE_BY_WHY = "It may be a day that has gone by.";

interface DateSaid {
  readonly date: Field<string> | null;
  /** Where its words begin. */
  readonly at: number;
  readonly dayNotRead: EnquirySentenceReading["dayNotRead"];
}

function readDate(sentence: Sentence, todayIso: string): DateSaid {
  const today = parseIsoDay(todayIso);
  const everyDate = datesSaid(sentence, today);
  const { bounds, stays } = boundsSaid(sentence, sentence.open, everyDate.dates);
  const notDays = [...everyDate.none, ...bounds.values()].sort((a, b) => a.start - b.start);
  const [firstNotDay] = notDays;
  const none: DateSaid = {
    date: null,
    at: -1,
    dayNotRead: firstNotDay === undefined ? null
      : { from: sentence.words(firstNotDay.start, firstNotDay.end).trim(), why: `${firstNotDay.why}.` },
  };
  const covered = sentence.open;
  const elses = new Map<DateHit, "next" | "gone">();
  everyDate.dates.forEach((hit, at) => {
    const before = covered.slice(0, hit.start);
    const previous = everyDate.dates[at - 1];
    const joined = previous !== undefined && JOINED.test(covered.slice(previous.end, hit.start)) ? elses.get(previous) : undefined;
    const counted = hit.year === "from today";
    const gone = (counted ? CAN_HAVE_GONE.test(sentence.words(hit.start, hit.end)) : /\son\s+(?:the\s+)?$/iu.test(before)) && GONE_BEFORE.test(before);
    const kind = joined ?? (IN_TOUCH_NEXT.test(before.replace(/(\s)on\s+(?:the\s+)?$/iu, "$1")) || (counted && WANTED_BY.test(before)) ? "next" : gone ? "gone" : undefined);
    if (kind !== undefined && !bounds.has(hit)) elses.set(hit, kind);
  });
  // Counted from today, it is the coming day of that name: not theirs, and said back as not used.
  for (const hit of elses.keys()) if (hit.year === "from today") sentence.withhold(hit.start, hit.end);
  // "Called today, wedding in June": today is the call's. A date with its month may be a note's next
  // words ("Rang 14 June wedding"), so it is let go only when another is said, and else kept as a guess.
  const afterCallNoun = (hit: DateHit): boolean => hit.year === "from today" && CALL_NOUN_BEFORE.test(sentence.words(0, hit.start));
  const ofTheCall = (hit: DateHit): boolean => elses.has(hit) || CALL_BEFORE.test(covered.slice(0, hit.start)) || CALL_AFTER.test(covered.slice(hit.end))
    || (afterCallNoun(hit) && serial(hit.day) === serial(today));
  const named = besideNamedDays(sentence, everyDate.dates.filter((hit) => !bounds.has(hit)), (hit) => !ofTheCall(hit));
  const said = named.dates;
  // What is still open once the dates are covered: the years, months and weeks said beside them.
  const open = sentence.open;
  const events = said.filter((hit) => !ofTheCall(hit));
  const onlyTheCalls = events.length === 0;
  const dates = onlyTheCalls ? said.filter((hit) => hit.year !== "from today") : events;
  if (dates.length === 0) return none;
  // "Called to see if 14 June or 5 July is free": one with its own month that was let go may be a day
  // they asked for, so it is still named beside the one kept.
  const letGo = onlyTheCalls ? [] : said.filter((hit) => ofTheCall(hit) && hit.year !== "from today");
  // "Wants a reply by Friday" is about the call: it casts no doubt on a day the sentence names.
  const countedFromToday = (words: NoDay): boolean => [...bounds].some(([hit, bound]) => bound === words && hit.year === "from today");
  const months = monthsSaid(open, today);
  const years = yearsSaid(open, today);
  const kept = dates[0];
  const mayBeTheCalls = onlyTheCalls || (kept !== undefined && afterCallNoun(kept));
  const inOrder = said.filter((hit) => dates.includes(hit) || letGo.includes(hit));
  const settled = inOrder.map((hit) => letGo.includes(hit) ? hit : withYearSaid(sentence, open, today, withMonthSaid(sentence, open, today, hit, months), years))
    .map((hit, at, all) => afterTheDayBefore(open, hit, all[at - 1]));
  const joined = settled.map((hit, at) => withNextsYear(open, hit, settled[at + 1]));
  const first = joined[inOrder.findIndex((hit) => dates.includes(hit))];
  if (first === undefined) return none;
  // The words between two days that were read are read with them.
  joined.forEach((hit, at) => {
    const next = joined[at + 1];
    if (next !== undefined && next.start > hit.end && JOINED.test(open.slice(hit.end, next.start))) sentence.cover(hit.end, next.start);
  });
  const other = joined.find((hit) => serial(hit.day) !== serial(first.day));
  const notDay = notDays.find((words) => words.kind === "no such day" || (words.kind === "bound" && !countedFromToday(words)));
  const why = reasons(
    first.why,
    kept !== undefined && elses.get(kept) === "gone" ? GONE_BY_WHY
      : mayBeTheCalls ? OF_THE_CALL_WHY : null,
    stays.has(kept ?? first) ? "It may be the first of several days." : null,
    ...saidAndNotUsed(sentence, open, first, months),
    named.why,
    other === undefined ? null : `The sentence names ${spoken(other.day)} too.`,
    notDay === undefined ? null
      : notDay.kind === "no such day" ? `${notDay.why}, which the sentence says too.`
        : `The sentence says "${sentence.words(notDay.start, notDay.end).trim().replace(/\s+/gu, " ")}" too, which was not used.`,
  );
  return { date: field(isoOf(first.day), sentence.words(first.start, first.end), why), at: first.start, dayNotRead: null };
}

// ---------------------------------------------------------------------------
// Guests
// ---------------------------------------------------------------------------

const UNITS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Readonly<Record<string, number>> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const UNIT_WORD = `(?:${Object.keys(UNITS).join("|")})`;
const TENS_WORD = `(?:${Object.keys(TENS).join("|")})(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?`;
const UNDER_HUNDRED = `(?:${TENS_WORD}|${UNIT_WORD})`;
const NUMBER_WORDS = `(?:(?:a|an|${UNIT_WORD})\\s+hundred(?:\\s+(?:and\\s+)?${UNDER_HUNDRED})?|(?:a|${UNIT_WORD})\\s+(?:dozen|thousand)|${UNDER_HUNDRED})`;
/** "12 hundred", "3 dozen": the figures are not the number alone. */
const FIGURES_OF = `[1-9]\\d?\\s+(?:hundred(?:\\s+(?:and\\s+)?${UNDER_HUNDRED})?|dozen|thousand)`;
const NUMBER = `(?:${FIGURES_OF}|\\d{1,3}(?:,\\d{3})+|[1-9]\\d{0,4}|${NUMBER_WORDS})`;

function numberValue(written: string): number | null {
  const plain = written.replace(/,/gu, "");
  if (/^\d+$/u.test(plain)) return Number(plain);
  const words = written.toLowerCase().split(/[\s-]+/u).filter((word) => word !== "and");
  let total = 0;
  for (const word of words) {
    if (word === "a" || word === "an") total = Math.max(total, 1);
    else if (word === "dozen") total = Math.max(total, 1) * 12;
    else if (word === "hundred") total = Math.max(total, 1) * 100;
    else if (word === "thousand") total = Math.max(total, 1) * 1000;
    else if (/^\d+$/u.test(word)) total += Number(word);
    else if (Object.hasOwn(UNITS, word)) total += UNITS[word] ?? 0;
    else if (Object.hasOwn(TENS, word)) total += TENS[word] ?? 0;
    else return null;
  }
  return total > 0 ? total : null;
}

/** "120ish", "80-100 ish", "a hundred-ish". */
const ISH = "(?:[\\s-]?ish)?";
/** What may stand between a number and "guests": nothing at all after a figure ("120pax"). */
const THEN_NOUN = `(?:${ISH}\\s+|(?<=\\d))${GUEST_NOUNS}`;
/** "80 adults and 12 children": every one of them needs a seat. */
const ADULTS_AND_CHILDREN = new RegExp(
  `(?<![\\w£$€.,-])(?:for\\s+)?(${NUMBER})\\s+(?:adults?|grown[\\s-]?ups?)\\s*(?:,|and|plus|with|\\+|&)\\s*(${NUMBER})\\s+(?:children|kids|child|under\\s?\\d{1,2}s)(?![\\w'’])`,
  "giu",
);
/** "12 tables of 10". */
const TABLES_OF = new RegExp(
  `(?<![\\w£$€.,-])(?:for\\s+)?(${NUMBER})\\s+(?:(?:round|long|big|small)\\s+)?tables?\\s+of\\s+(${NUMBER})(?:\\s+${GUEST_NOUNS})?(?![\\w%:/-]|[.,]\\d)`,
  "giu",
);
/** More than this is no guest count. */
const MOST_GUESTS = 100_000;

const ABOUT = "(?:about|around|roughly|approximately|approx\\.?|circa|some|up\\s+to|maximum(?:\\s+of)?|max\\.?|nearly|almost|maybe|possibly|over|under|just\\s+over|just\\s+under)";
const RANGE = `(?:\\s*(?:-|–|to|or)\\s*|\\s+(?:to|or)\\s+)`;
/** What makes a number something other than people: a time, a length of stay, tables, money. */
const COUNTS_OTHER_THINGS = "(?:(?:(?:full|whole|long|separate|different|consecutive|more|extra)\\s+)*(?:evenings\\b|afternoons\\b|mornings\\b|weekends?\\b|fortnights?\\b|sessions?\\b|dates\\b|events\\b|occasions\\b|parties\\b|weddings\\b|dinners\\b|meetings\\b|nights?\\b|days?\\b|weeks?\\b|months?\\b|hours?\\b)|[.:]\\d|am\\b|pm\\b|a\\.m|p\\.m|%|o['’]clock|nights?\\b|days?\\b|weeks?\\b|months?\\b|years?\\b|yrs\\b|hours?\\b|hrs\\b|mins?\\b|minutes\\b|courses?\\b|rooms?\\b|tables?\\b|pounds\\b|quid\\b|k\\b|st\\b|nd\\b|rd\\b|th\\b)";
/** A range that ends in a time ("7 to 10 pm") is hours, not people, and one that ends in a length ("2-3 hours", "two or three days") is that long. */
const NOT_GUESTS_AFTER = `(?!\\s*${COUNTS_OTHER_THINGS})(?!${RANGE}${NUMBER}\\s*${COUNTS_OTHER_THINGS})(?!\\s*(?:-|–|to|or|until|till)\\s*\\d{1,2}(?:[.:]\\d{2})?\\s*(?:am|pm|a\\.m|p\\.m)(?![\\w]))`;
const GUESTS_WITH_NOUN = new RegExp(
  `(?<![\\w£$€.,])(?:between\\s+(${NUMBER})\\s+and\\s+(${NUMBER})|(?:${ABOUT}\\s+)?(${NUMBER})(?:${RANGE}(${NUMBER}))?)${THEN_NOUN}(?![\\w])`,
  "giu",
);
const GUESTS_AFTER_CUE = new RegExp(
  `(?<![\\w])(for|party\\s+of|group\\s+of|numbers?\\s+(?:of|around|about)|guests?:?|headcount:?|${ABOUT})\\s+(?:${ABOUT}\\s+)?(?:between\\s+)?((${NUMBER})(?:(?:${RANGE}|\\s+and\\s+)(${NUMBER}))?([\\s-]?ish)?)(?![\\w]|,\\d)${NOT_GUESTS_AFTER}`,
  "giu",
);

interface GuestReading extends Hit {
  readonly value: number;
  readonly why: string | null;
}

function guestReading(start: number, end: number, low: string | undefined, high: string | undefined): GuestReading | null {
  const lowValue = low === undefined ? null : numberValue(low);
  const highValue = high === undefined ? null : numberValue(high);
  if (lowValue === null || Math.max(lowValue, highValue ?? 0) > MOST_GUESTS) return null;
  if (highValue === null || highValue === lowValue) return { start, end, value: lowValue, why: null };
  const larger = Math.max(lowValue, highValue);
  const smaller = Math.min(lowValue, highValue);
  return { start, end, value: larger, why: `A range, ${String(smaller)} to ${String(larger)}: the larger is kept, so the room fits.` };
}

const ROUGH_CUES = /^(?:about|around|roughly|approximately|approx\.?|circa|some|up\s+to|maximum(?:\s+of)?|max\.?|nearly|almost|maybe|possibly|over|under|just\s+over|just\s+under)$/iu;

/** Words before a number that make it money though no sign says so: "Budget about 5000". */
const MONEY_BEFORE = /(?<![\w])(?:budget(?:ing)?|spend(?:ing)?|deposit|costs?|price|pay(?:ing)?|paid)(?:\s+(?:is|was|of|at|up|to|them|us))*\s*:?\s+$/iu;

function isYear(value: number): boolean {
  return value >= 1900 && value <= 2100;
}

/** Four figures that are an hour as well: "for 1800", "around 1830 start". Not "up to 1500", nor "1,200". */
const AN_HOUR = /^(?:for\s+)?(?:(?:about|around)\s+)?(?:1\d|2[0-3])[0-5]\d(?:[\s-]?ish)?$/iu;
/** What somebody says before they put a count right. "No" stands apart from the words before it or after it: "room no 12" is none. */
const TAKEN_BACK = "(?:(?<=[,.;–—-]\\s*)no|no(?=\\s*,)|sorry|now|actually|wait|i\\s+mean|or\\s+rather|make\\s+(?:that|it))";
/** A count put right a few words later: "100, no, 120", "100 guests now 120". What follows ends it, so "no 7 Glassford Street" is none. */
const PUT_RIGHT = new RegExp(
  `^(?:[\\s,]+[^\\s\\d,.;:!?]+){0,4}?[\\s,.;–—-]+${TAKEN_BACK}(?:[\\s,]+${TAKEN_BACK})*[\\s,]+(?:(?:for|${ABOUT})\\s+)?((${NUMBER})(?:${RANGE}(${NUMBER}))?)`
  + `(?=\\s*(?:$|[,.;!?)${COVERED}](?!\\d)|(?:for|on|in|at|and|instead|sorry|please)(?![\\w])))`,
  "iu",
);

function readGuests(sentence: Sentence): Field<number> | null {
  const found: GuestReading[] = [];
  const together = (pattern: RegExp, count: (one: number, other: number) => number): void => {
    for (const hit of matches(sentence.open, pattern)) {
      const [one, other] = [numberValue(hit[1] ?? ""), numberValue(hit[2] ?? "")];
      if (one === null || other === null || count(one, other) > MOST_GUESTS) continue;
      const said = hit[0].replace(/^for\s+/iu, "").replace(/\s+/gu, " ");
      found.push({ start: hit.index, end: hit.index + hit[0].length, value: count(one, other), why: `"${said}" read as ${String(count(one, other))} people.` });
      sentence.cover(hit.index, hit.index + hit[0].length);
    }
  };
  together(ADULTS_AND_CHILDREN, (adults, children) => adults + children);
  together(TABLES_OF, (tables, seats) => tables * seats);
  for (const hit of matches(sentence.open, GUESTS_WITH_NOUN)) {
    const reading = hit[1] !== undefined
      ? guestReading(hit.index, hit.index + hit[0].length, hit[1], hit[2])
      : guestReading(hit.index, hit.index + hit[0].length, hit[3], hit[4]);
    if (reading === null) continue;
    found.push(reading);
    sentence.cover(reading.start, reading.end);
  }
  for (const hit of matches(sentence.open, GUESTS_AFTER_CUE)) {
    const reading = guestReading(hit.index, hit.index + hit[0].length, hit[3], hit[4]);
    if (reading === null) continue;
    // A year after "for" is not a guest count, and "about 7" is more often a time. "For one of her
    // clients" and "for one evening" count nobody, and "Budget about 5000" counts money.
    if (isYear(reading.value) || reading.value === 1) continue;
    const cue = (hit[1] ?? "").trim();
    if (ROUGH_CUES.test(cue) && MONEY_BEFORE.test(sentence.open.slice(0, hit.index))) continue;
    if (ROUGH_CUES.test(cue) && reading.value < 10) continue;
    // So is "for 8ish"; "for 12ish" may be either, and so may "for 1800".
    const mayBeATime = AN_HOUR.test(hit[0])
      || (hit[5] !== undefined && reading.value <= 12 && (/^for$/iu.test(cue) || ROUGH_CUES.test(cue)));
    if (mayBeATime && reading.value < 10) continue;
    found.push(mayBeATime ? { ...reading, why: `"${(hit[2] ?? "").trim()}" may be a time.` } : reading);
    sentence.cover(reading.start, reading.end);
  }
  found.sort((a, b) => a.start - b.start);
  const [first, ...others] = found;
  if (first === undefined) return readLoneNumber(sentence);
  const from = sentence.words(first.start, first.end);
  const putRight = PUT_RIGHT.exec(sentence.open.slice(first.end));
  const instead = numberValue(putRight?.[3] ?? putRight?.[2] ?? "");
  // "For 100, no it's 120": whatever joins them, another number that could be the count leaves this one in doubt.
  const beside = loneNumbers(sentence).find((hit) => hit.value !== first.value && !AN_HOUR.test(hit.words)
    && (hit.value >= LONE_RANGE_FEWEST || !THEN_A_RANGE.test(sentence.open.slice(hit.end))));
  const said = others.find((hit) => hit.value !== first.value)?.value ?? (instead === null || isYear(instead) ? beside?.value ?? first.value : instead);
  if (said !== first.value) {
    if (putRight !== null && said === instead) {
      const end = first.end + putRight[0].length;
      sentence.cover(end - (putRight[1] ?? "").length, end);
    }
    const also = `The sentence says ${String(said)} too.`;
    return field(first.value, from, first.why === null ? also : `${first.why} ${also}`);
  }
  return field(first.value, from, first.why);
}

/** "250-300", with no word that says of what. */
const LONE_RANGE = new RegExp(
  `(?<![\\w£$€.,:/'’-]|\\d\\s)([1-9]\\d{1,3})\\s*(?:-|–|\\sto\\s)\\s*([1-9]\\d{1,3})${ISH}(?![\\w%:/'’-]|[.,]\\d|\\s\\d)(?!\\s*${COUNTS_OTHER_THINGS})`,
  "giu",
);
/** What a number counts when it is some of the guests, a price, or things: "15 vegetarians", "45 a head", "20 of them". */
const NOT_THE_COUNT = "(?:of\\s+(?:them|these|those|whom|which)|(?:a|per)\\s+(?:head|person|guest|table)|(?:are\\s+)?(?:vegetarians?|vegans?|veggies?|coeliacs?|gluten|halal|kosher)"
  + "|staff|crew|piece|chairs|bottles|cars|(?:parking\\s+)?spaces)(?![\\w])";
const LONE_NUMBER = new RegExp(
  `(?<![\\w£$€.,:/'’-]|\\b(?:at|from|until|till|by|after|before|no\\.?|number|flat|unit|room|row|table|door|floor|ref\\.?|aged?|turn(?:s|ing)|arriv\\w*|start\\w*|finish\\w*|leav\\w*)\\s)`
  + `(${FIGURES_OF}|[1-9]\\d{1,3})${ISH}(?![\\w%:/'’]|[.,]\\d)(?!\\s+${NOT_THE_COUNT})${NOT_GUESTS_AFTER}`,
  "giu",
);
/** "12 Glassford Street": a house's number. */
const THEN_A_STREET = /^\s+(?:\p{Lu}[\p{L}'’-]*\s+){1,3}(?:Street|St|Road|Rd|Lane|Avenue|Ave|Drive|Crescent|Terrace|Place|Square|Gardens|Court|Way|Quay)(?![\w])/u;
const LONE_FEWEST = 10;
const LONE_MOST = 1500;
/** Below this a range alone is as likely the hours of the day: "10-12". */
const LONE_RANGE_FEWEST = 25;
const THEN_A_RANGE = /^\s*(?:[-–]|to(?![\w]))\s*\d/iu;

function isMoney(sentence: Sentence, hit: RegExpExecArray): boolean {
  return MONEY_BEFORE.test(sentence.open.slice(0, hit.index));
}

/** The numbers still open that could each be a guest count. */
function loneNumbers(sentence: Sentence): (Hit & { readonly value: number; readonly words: string })[] {
  // Beside another number it does not stand alone, unless that one is a year: "300 2027".
  const besideAnother = (hit: RegExpExecArray): boolean => [
    /(\d+)\s$/u.exec(sentence.open.slice(0, hit.index)), /^\s(\d+)/u.exec(sentence.open.slice(hit.index + hit[0].length)),
  ].some((next) => next !== null && !isYear(Number(next[1])));
  return [...matches(sentence.open, LONE_NUMBER)].flatMap((hit) => {
    const value = numberValue(hit[1] ?? "");
    const end = hit.index + hit[0].length;
    if (value === null || value < LONE_FEWEST || value > LONE_MOST || isYear(value)) return [];
    if (besideAnother(hit) || isMoney(sentence, hit) || THEN_A_STREET.test(sentence.original.slice(end))) return [];
    return [{ start: hit.index, end, value, words: hit[0] }];
  });
}

/** A number standing alone, the only one left: the guest count, as a guess. */
function readLoneNumber(sentence: Sentence): Field<number> | null {
  const ranges = [...matches(sentence.open, LONE_RANGE)].filter((hit) => !isMoney(sentence, hit));
  const [range] = ranges;
  if (range !== undefined) {
    const reading = guestReading(range.index, range.index + range[0].length, range[1], range[2]);
    if (ranges.length > 1 || reading === null || reading.value < LONE_RANGE_FEWEST || reading.value > LONE_MOST) return null;
    sentence.cover(reading.start, reading.end);
    return field(reading.value, range[0], reasons(reading.why, "Numbers on their own: read as the guest count."));
  }
  const [only, ...others] = loneNumbers(sentence);
  if (only === undefined || others.length > 0) return null;
  sentence.cover(only.start, only.end);
  return field(only.value, only.words, "A number on its own: read as the guest count.");
}

// ---------------------------------------------------------------------------
// The occasion: a small list of the words callers use, to the venue's keys
// ---------------------------------------------------------------------------

interface OccasionWords {
  readonly pattern: RegExp;
  readonly key: string;
  /** Why these words are a guess, when they are. */
  readonly why?: string;
}

function phrase(source: string): RegExp {
  return new RegExp(`(?<![\\w])(?:${source})(?![\\w])`, "giu");
}

/** Longer, more particular phrases first: each covers its words before the shorter ones are looked for. */
const OCCASIONS: readonly OccasionWords[] = [
  { pattern: phrase("(?:\\d{1,2}(?:st|nd|rd|th)\\s+|silver\\s+|golden\\s+|ruby\\s+|pearl\\s+|diamond\\s+)?(?:wedding\\s+)?anniversary(?:\\s+(?:party|dinner|celebration))?"), key: "private" },
  { pattern: phrase("(?:silver|golden|ruby|pearl|diamond)\\s+wedding(?:\\s+(?:party|dinner|celebration|do))?"), key: "private" },
  { pattern: phrase("(?:\\d{1,3}(?:st|nd|rd|th)\\s+)?birthday(?:\\s+(?:party|dinner|celebration|do))?"), key: "private" },
  { pattern: phrase("(?:conference|corporate|awards|gala|charity|burns|christmas|festive|anniversary|graduation)\\s+dinner(?:\\s+dance)?|dinner\\s+dance|burns\\s+(?:supper|night)|gala"), key: "dinner" },
  { pattern: phrase("graduation\\s+(?:ball|party|dance|do)"), key: "private", why: "A graduation ball may be a school's event or a private party." },
  { pattern: phrase("christmas\\s+(?:party|do|night\\s+out)|festive\\s+party"), key: "corporate", why: "A Christmas party may be a work party or a private one." },
  { pattern: phrase("wedding(?:\\s+(?:reception|breakfast|ceremony|dinner|party))?|weddings|getting\\s+married|marriage|nuptials|elopement"), key: "wedding" },
  { pattern: phrase("civil\\s+(?:partnership|ceremony)|naming\\s+ceremony|vow\\s+renewal|renewal\\s+of\\s+vows|graduation(?:\\s+ceremony)?|ceremony"), key: "ceremony" },
  { pattern: phrase("drinks\\s+reception|drinks\\s+party|cocktail\\s+(?:party|reception)|canap[eé]\\s+reception|drinks"), key: "reception" },
  { pattern: phrase("annual\\s+general\\s+meeting|agm|board\\s+meeting|conference|seminar|summit|symposium|(?:team\\s+|staff\\s+)?away\\s?day|training\\s+day|workshop|lecture"), key: "conference" },
  { pattern: phrase("product\\s+launch|launch|work\\s+do|office\\s+party|company\\s+party|staff\\s+party|team\\s+building|networking\\s+event|awards\\s+ceremony|corporate(?:\\s+event)?"), key: "corporate" },
  { pattern: phrase("concert|recital|performance|gig|choir|orchestra"), key: "concert" },
  { pattern: phrase("christening|bar\\s+mitzvah|bat\\s+mitzvah|engagement\\s+party|retirement\\s+(?:party|do)|leaving\\s+do|funeral(?:\\s+tea)?|wake|memorial|ceilidh|celebration"), key: "private" },
  { pattern: phrase("dinner|supper|banquet|lunch(?:eon)?|afternoon\\s+tea"), key: "dinner" },
  { pattern: phrase("meeting"), key: "conference", why: "\"Meeting\" read as a conference or meeting; it may be a visit to see the rooms." },
  { pattern: phrase("reception"), key: "reception", why: "\"Reception\" alone may be a wedding reception." },
  { pattern: phrase("party|do"), key: "private", why: "\"Party\" alone read as a private celebration." },
];

function readOccasion(sentence: Sentence): Field<string> | null {
  const found: (Hit & { readonly key: string; readonly why: string | null })[] = [];
  for (const occasion of OCCASIONS) {
    for (const hit of matches(sentence.open, occasion.pattern)) {
      // "do" counts only as "a do" or "the do".
      if (/^do$/iu.test(hit[0]) && !/\b(?:a|the|work|leaving)\s+$/iu.test(sentence.original.slice(0, hit.index))) continue;
      found.push({ start: hit.index, end: hit.index + hit[0].length, key: occasion.key, why: occasion.why ?? null });
      sentence.cover(hit.index, hit.index + hit[0].length);
    }
  }
  found.sort((a, b) => a.start - b.start);
  // A wedding's dinner, reception or ceilidh is the wedding.
  const wedding = found.find((hit) => hit.key === "wedding");
  const first = wedding ?? found[0];
  if (first === undefined) return null;
  const from = sentence.words(first.start, first.end);
  if (wedding !== undefined) return field("wedding", from, null);
  const other = found.find((hit) => hit.key !== first.key);
  if (other !== undefined) {
    const also = `The sentence says "${sentence.words(other.start, other.end)}" too.`;
    return field(first.key, from, first.why === null ? also : `${first.why} ${also}`);
  }
  return field(first.key, from, first.why);
}

// ---------------------------------------------------------------------------
// What was not understood
// ---------------------------------------------------------------------------

/** Small linking words a caller's sentence is held together by: never reported on their own. */
const FILLER = new Set([
  "a", "an", "the", "and", "or", "but", "so", "for", "on", "in", "at", "of", "to", "with", "about", "around", "re", "from",
  "by", "via", "is", "are", "was", "were", "be", "it", "its", "it's", "it’s", "this", "that", "these", "those", "there", "here",
  "call", "called", "calling", "caller", "rang", "ring", "phoned", "spoke", "spoken", "phone", "telephone", "tel", "mobile", "number", "no",
  "email", "e-mail", "mail", "address", "she", "he", "they", "her", "him", "his", "their", "them", "we", "our", "us", "i",
  "me", "my", "would", "wants", "want", "wanted", "like", "likes", "looking", "interested", "enquiry", "enquiring",
  "enquired", "asking", "asked", "date", "dates", "guests", "people", "please", "thanks", "thank", "also", "just", "ok",
  "okay", "has", "have", "had", "got", "needs", "need", "said", "says", "name", "name's", "i'm", "i’m", "am", "after",
  "before", "then", "-", "–", "&", "+",
]);

function notUnderstood(sentence: Sentence): string[] {
  const open = sentence.open;
  const parts: string[] = [];
  // Fragments end where something was read, and at punctuation that ends a phrase.
  const boundary = /\uFFFF+|[;:!?()"“”\n]+|[,.](?=\s|$)|\s[-–]\s/gu;
  let from = 0;
  const pieces: Hit[] = [];
  for (const cut of matches(open, boundary)) {
    pieces.push({ start: from, end: cut.index });
    from = cut.index + cut[0].length;
  }
  pieces.push({ start: from, end: open.length });
  for (const piece of pieces) {
    const tokens = [...matches(open.slice(piece.start, piece.end), /\S+/gu)].map((token) => ({
      start: piece.start + token.index,
      end: piece.start + token.index + token[0].length,
      plain: token[0].toLowerCase().replace(/[.,]+$/u, ""),
    }));
    let first = 0;
    let last = tokens.length - 1;
    while (first <= last && FILLER.has(tokens[first]?.plain ?? "")) first += 1;
    while (last >= first && FILLER.has(tokens[last]?.plain ?? "")) last -= 1;
    const start = tokens[first];
    const end = tokens[last];
    if (start === undefined || end === undefined || first > last) continue;
    parts.push(sentence.words(start.start, end.end));
  }
  return parts;
}

// ---------------------------------------------------------------------------
// A visit to see the rooms: its day is not the event's
// ---------------------------------------------------------------------------

const VISIT = "(?:viewings?|visit(?:ing)?|show\\s?rounds?|site\\s+visit|tour|look\\s+(?:round|around)|(?:come|coming|pop|popping|drop|dropping|call)\\s+(?:in|by|over|round)"
  + "|(?:come|coming|pop|popping|call)\\s+(?:in\\s+)?(?:and|to)\\s+(?:see|look|view)|(?:see|view)\\s+(?:the\\s+)?(?:rooms?|halls?|venue|place|space|building))";
/** The visit, then its day, in one breath: "come and see the Saloon on Thursday". */
const VISIT_THEN_DAY = new RegExp(`(?<![\\w])${VISIT}(?![\\w])[^.,;!?]*$`, "iu");
/** "On Thursday for a viewing", "on Thursday at 2 to see the Saloon". */
const DAY_THEN_VISIT = new RegExp(`^(?:\\s+(?:morning|afternoon|evening))?(?:\\s+(?:at|about|around)\\s+\\d{1,2}(?:[.:]\\d{2})?\\s?(?:am|pm)?)?\\s+(?:to\\s+(?:see|view)(?![\\w])|(?:for|to)\\s+(?:a\\s+|the\\s+)?(?:quick\\s+)?${VISIT}(?![\\w]))`, "iu");
const VISIT_WHY = "The note speaks of a visit, and this may be its day and not the event's.";

function dayOrVisit(text: string, at: number, date: Field<string> | null): Field<string> | null {
  if (date === null) return date;
  if (!VISIT_THEN_DAY.test(text.slice(0, at)) && !DAY_THEN_VISIT.test(text.slice(at + date.from.length))) return date;
  return field(date.value, date.from, date.why === null ? VISIT_WHY : `${date.why} ${VISIT_WHY}`);
}

// ---------------------------------------------------------------------------
// A day to get in touch with somebody: it may not be the event's
// ---------------------------------------------------------------------------

/** Words between getting in touch and its day, none of which turns to what it is about, and no number or address. */
const TOWARDS_THE_DAY = `(?:\\s+(?!(?:about|re|regarding|for|if|whether|from|enquir\\w*|want\\w*|ask\\w*|look\\w*|need\\w*|book\\w*|hop\\w*|think\\w*|wonder\\w*)(?![\\w]))[^\\s,.;:!?\\d@–—-][^\\s,.;:!?\\d@]*)`;
/** "Phone her ", "wants rung back ", "send brochure ", "let her know ", with or without "on the" after it. Not "by phone" or "by email". */
const TO_GET_IN_TOUCH = new RegExp(
  `(?<![\\w])(?<!(?:by|over\\s+the)\\s+)(?:ring|rung|call(?:back)?|phone|text|e-?mail|message|write|speak|talk|contact|chase|follow(?:ing)?[\\s-]?up|send|reply|in\\s+touch|let(?:ting)?${TOWARDS_THE_DAY}{1,4}\\s+know)`
  + `${TOWARDS_THE_DAY}{0,8}\\s+$`,
  "iu",
);
const IN_TOUCH_WHY = "The note speaks of getting in touch, and this may be the day for that and not the event's.";

function dayOrGetInTouch(text: string, at: number, date: Field<string> | null): Field<string> | null {
  if (date === null || date.why?.includes(OF_THE_CALL_WHY) === true) return date;
  const before = text.slice(0, at);
  if (!TO_GET_IN_TOUCH.test(before)) return date;
  // "Send menus, the dinner on 14 June": what stands right before the day says whose it is.
  const words = before.replace(/\s+(?:on\s+(?:the\s+)?)?$/iu, "");
  if (OCCASIONS.some(({ pattern }) => [...matches(words, pattern)].some((hit) => hit.index + hit[0].length === words.length))) return date;
  return field(date.value, date.from, reasons(date.why, IN_TOUCH_WHY));
}

// ---------------------------------------------------------------------------
// A day straight after words that are not the event's: it may not be the event's
// ---------------------------------------------------------------------------

/** What ends a breath: a day belongs to the words said with it. */
const BREATH_ENDS = /[,;:!?()\n]|\.(?=\s|$)|\s[–—-]\s/gu;
/** Linking words that are also whom or where somebody was: "ringing her", "was here", "viewed it". */
const WHOM_OR_WHERE = new Set([
  "her", "him", "them", "us", "me", "i", "it", "here", "there", "was", "were", "call", "called", "calling", "rang", "ring", "phoned", "spoke", "spoken",
  "phone", "telephone", "tel", "mobile", "email", "e-mail", "mail", "said", "says",
]);
/** Words that ask for a day, or name what is held on one, which this reader has no field for. */
const ASKS_FOR_A_DAY = new Set([
  "free", "available", "availability", "if", "whether", "possibly", "maybe", "perhaps", "ideally", "preferably", "probably", "either", "even",
  "definitely", "provisionally", "hold", "held", "book", "booked", "booking", "reserve", "reserved", "married", "marrying", "evening", "afternoon",
  "morning", "night", "day", "lunchtime", "midday", "noon", "event", "function", "ball", "reunion", "fundraiser", "exhibition", "fair", "show", "hire",
  "talk", "rehearsal", "prom", "quiz", "auction", "screening", "class", "do", "keen", "considering", "prefer", "prefers", "preferred", "favour",
  "favours", "fancy", "fancies",
]);
/** "Free on Friday for a chat", "a meeting on 12 January to talk it over", "on Friday she can talk". */
const DAY_THEN_TALK = /^\s+(?:for\s+an?\s+(?:quick\s+|short\s+)?|to\s+|(?:she|he|they|we|you|I)\s+can\s+)(?:chat|call|talk|speak|ring|phone|discuss|catch[\s-]?up|word)(?![\w])/iu;
const NOT_THE_EVENTS_WHY = "The words before it do not say that it is the event's day.";

/** Whether what stands just before the day, or an occasion just after it, says that it is the event's. `spans` is who the caller is and how to reach them. */
function saidOfTheEvent(sentence: Sentence, at: number, end: number, spans: readonly Hit[]): boolean {
  const after = sentence.original.slice(end);
  const opening = /^\s+(?:for\s+an?\s+)?/iu.exec(after)?.[0].length;
  if (opening !== undefined && OCCASIONS.some(({ pattern }) => [...matches(after, pattern)].some((hit) => hit.index === opening))) return true;
  const breathAt = Math.max(0, ...[...matches(sentence.original.slice(0, at), BREATH_ENDS)].map((cut) => cut.index + cut[0].length));
  let until = at;
  let past = false;
  for (;;) {
    until = breathAt + sentence.original.slice(breathAt, until).replace(/(?:^|\s+)(?:on(?:\s+the)?|the)?\s*$/iu, "").length;
    const span = spans.find((one) => one.start >= breathAt && one.end === until);
    if (span === undefined) break;
    until = span.start;
    past = true;
  }
  const word = /\S+$/u.exec(sentence.open.slice(breathAt, until))?.[0].toLowerCase();
  if (word === undefined) return true;
  // "Dinner for Mrs Bain on 14 June"; but "ringing Tom Reid on 12 January", "call from Tom Reid on 12 January".
  if (past) return /(?:^|(?<![\w])(?:for|of))$/iu.test(sentence.original.slice(breathAt, until).trim());
  return word.endsWith(COVERED) || /^\d/u.test(word) || (FILLER.has(word) && !WHOM_OR_WHERE.has(word)) || ASKS_FOR_A_DAY.has(word);
}

/** "The wedding on Saturday was lovely": the day has gone by. */
const WAS_AFTER = /^\s+(?:was|were|went|had\s+been)(?![\w])/iu;

function dayOfSomethingElse(sentence: Sentence, at: number, date: Field<string> | null, whoRang: readonly (Field<string> | null)[]): Field<string> | null {
  if (date?.why !== null) return date;
  const end = at + date.from.length;
  if (WAS_AFTER.test(sentence.original.slice(end))) return field(date.value, date.from, GONE_BY_WHY);
  if (DAY_THEN_TALK.test(sentence.original.slice(end))) return field(date.value, date.from, IN_TOUCH_WHY);
  // A note may name them more than once: any of these may stand before the day.
  const spans = whoRang.flatMap((read) => {
    const found: Hit[] = [];
    if (read === null || read.from === "") return found;
    let start = sentence.original.indexOf(read.from);
    while (start >= 0) {
      const spanEnd = start + read.from.length;
      found.push({ start, end: spanEnd });
      start = sentence.original.indexOf(read.from, spanEnd);
    }
    return found;
  });
  return saidOfTheEvent(sentence, at, end, spans) ? date : field(date.value, date.from, NOT_THE_EVENTS_WHY);
}

// ---------------------------------------------------------------------------
// The reader
// ---------------------------------------------------------------------------

/** Reads one sentence about a call. Pure: the same sentence, today and rooms always read the same. */
export function readEnquirySentence(text: string, context: EnquirySentenceContext): EnquirySentenceReading {
  const sentence = new Sentence(text);
  const email = readEmail(sentence);
  const phone = readPhone(sentence);
  const room = readRoom(sentence, context.rooms);
  const name = readName(sentence, [phone, email].flatMap((read) => (read === null ? [] : [read.from])));
  const { date, at, dayNotRead } = readDate(sentence, context.today);
  const guests = readGuests(sentence);
  const occasion = readOccasion(sentence);
  return {
    today: context.today,
    timeZone: context.timeZone,
    name,
    phone,
    email,
    date: dayOfSomethingElse(sentence, at, dayOrGetInTouch(text, at, dayOrVisit(text, at, date)), [name, phone, email]),
    dayNotRead,
    guests,
    occasion,
    room,
    notUnderstood: notUnderstood(sentence),
  };
}
