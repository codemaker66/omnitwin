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
// today. A reading that chose between meanings, or filled in what the
// sentence left out, is "guessed" and says why.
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

// ---------------------------------------------------------------------------
// The sentence, with what has been read covered
// ---------------------------------------------------------------------------

/** A covered character (a noncharacter): matches neither \w, \s nor a letter, so no rule reads across it. */
const COVERED = "\uFFFF";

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

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/gu;

function readEmail(sentence: Sentence): Field<string> | null {
  const found = [...matches(sentence.open, EMAIL)];
  const [first, ...others] = found;
  if (first === undefined) return null;
  for (const hit of found) sentence.cover(hit.index, hit.index + hit[0].length);
  const value = normaliseEmail(first[0]);
  if (value === null) return null;
  const other = others[0];
  return field(value, first[0], other === undefined ? null : `The sentence holds another address too: ${other[0]}.`);
}

/** A run that could hold a phone number: "+", "(0" or "0" and then digits, spaces, hyphens and brackets. */
const PHONE_RUN = /(?<![\w@+.,/£$€])(?:\+\s?\d|\(0|0)[\d\s()-]{5,30}\d/gu;
/** A date written with hyphens ("07-01-2027"), which a phone run would otherwise take. */
const DASHED_DATE = /^\d{1,2}-\d{1,2}-(?:\d{4}|\d{2})(?!\d)/u;
/** The words that make the number before them a guest count. */
const GUEST_NOUNS = "(?:guests?|people|persons|pax|covers|attendees|delegates|adults|heads|diners|folk|of\\s+us|seated|standing)";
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

function readPhone(sentence: Sentence): Field<string> | null {
  const found: PhoneHit[] = [];
  for (const run of matches(sentence.open, PHONE_RUN)) {
    const hit = phoneIn(sentence.open, run[0], run.index);
    if (hit !== null) found.push(hit);
  }
  const [first, ...others] = found;
  if (first === undefined) return null;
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
const WEEKDAY_ANY = "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";

function monthNumber(word: string): number | null {
  const lower = word.toLowerCase().replace(/\.$/u, "");
  for (const [number, pattern] of MONTHS) if (pattern.test(lower)) return number;
  return null;
}

function weekdayNumber(word: string): number | null {
  const lower = word.toLowerCase().replace(/\.$/u, "");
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
  "I", "We", "She", "He", "They", "The", "A", "An", "And", "Or", "But", "For", "On", "In", "At", "About", "Re", "Hi", "Hello",
  "Looking", "Calling", "Ringing", "Wedding", "Dinner", "Conference", "Party", "Email", "Phone", "Mobile", "Tel", "Call",
  "Tomorrow", "Today", "Tonight", "Next", "This", "Birthday", "Christening", "Drinks", "Gala", "Meeting", "Concert",
  "Reception", "Ceremony", "Funeral", "Graduation", "Christmas",
]);
/** Words that make a run of capitals a company, a school or a place of work, not a person. */
const ORGANISATION_WORDS = new Set([
  "ltd", "limited", "plc", "llp", "inc", "co", "company", "group", "university", "college", "school", "academy", "council",
  "church", "society", "club", "trust", "association", "events", "hotel", "agency", "bank", "partners", "foundation",
  "institute", "nhs", "services", "solutions", "consulting", "studio", "studios",
]);

interface NameHit extends Hit {
  /** Where the name's own words begin (after "this is", "from" and the like). */
  readonly nameStart: number;
  readonly value: string;
  readonly why: string | null;
}

/** The capitalised words of a name starting at `from` in the open sentence. */
function nameAt(open: string, from: number): { readonly end: number; readonly words: readonly string[] } | null {
  const words: string[] = [];
  let end = from;
  let at = from;
  for (;;) {
    const next = /^[^\s,;:.!?()\uFFFF]+/u.exec(open.slice(at));
    if (next === null) break;
    const word = next[0];
    const after = open.slice(at + word.length);
    const following = /^\s+(\S+)/u.exec(after)?.[1] ?? "";
    const isMonthBeforeDay = monthNumber(word) !== null && /^\d/u.test(following);
    if (NAME_PARTICLES.has(word) && words.length > 0 && NAME_WORD.test(following.replace(/[,;:.!?]+$/u, ""))) {
      words.push(word);
    } else if (NAME_WORD.test(word) && !ABBREVIATION.test(word) && !NOT_NAMES.has(word) && !isMonthBeforeDay
      && !WEEKDAYS.includes(word.toLowerCase())) {
      words.push(word);
      end = at + word.length;
    } else {
      break;
    }
    if (words.length >= 4) break;
    const gap = /^ (?=\S)/u.exec(after);
    if (gap === null) break;
    at += word.length + 1;
  }
  while (words.length > 0 && NAME_PARTICLES.has(words[words.length - 1] ?? "")) words.pop();
  return words.length === 0 ? null : { end, words };
}

const TITLED = new RegExp(`(?<![\\w])${TITLES}\\.?(?:\\s+(?:and|&)\\s+${TITLES}\\.?)?\\s+(?=\\p{Lu})`, "gu");
const NAME_CUES = /(?<![\w'])(?:(?:(?:phone\s+)?call|message|enquiry|voicemail|email)\s+from|this\s+is|it['’]?s|it\s+is|my\s+name\s+is|name\s+is|name['’]s|i['’]m|i\s+am|caller\s+is|caller:|from)\s+(?=\p{L})/giu;

function readName(sentence: Sentence): Field<string> | null {
  const found: NameHit[] = [];
  for (const titled of matches(sentence.open, TITLED)) {
    const start = titled.index + titled[0].length;
    const name = nameAt(sentence.open, start);
    if (name === null) continue;
    found.push({
      start: titled.index,
      end: name.end,
      nameStart: titled.index,
      value: sentence.words(titled.index, name.end).replace(/\s+/gu, " "),
      why: null,
    });
  }
  for (const hit of found) sentence.cover(hit.start, hit.end);
  for (const cue of matches(sentence.open, NAME_CUES)) {
    const start = cue.index + cue[0].length;
    const name = nameAt(sentence.open, start);
    if (name === null) continue;
    if (name.words.some((word) => ORGANISATION_WORDS.has(word.toLowerCase()))) continue;
    const bareFrom = /^from\s/iu.test(cue[0]);
    found.push({
      start: cue.index,
      end: name.end,
      nameStart: start,
      value: name.words.join(" "),
      why: bareFrom ? "Read after \"from\", which can also name a place or a company." : null,
    });
    sentence.cover(cue.index, name.end);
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

function fullYear(written: string): number {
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

/** A day the sentence names with its month: the year as said, or the next such. */
function dayWithMonth(today: Day, month: number, dayOfMonth: number, year: string | undefined, weekday: string | undefined): DateReading | null {
  const day = year === undefined ? nextOf(today, month, dayOfMonth) : realDay(fullYear(year), month, dayOfMonth);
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

const ORDINAL = "(?:st|nd|rd|th)";
/** A year after a day and month: this century or the last, and never a guest count ("14 March, 1200 guests"). */
const YEAR_AFTER = `((?:19|20)\\d{2}|['’]\\d{2})(?![\\w])(?!\\s+${GUEST_NOUNS})`;
const DAY_MONTH = new RegExp(
  `(?<![\\w])(?:(${WEEKDAY_ANY})\\.?,?\\s+)?(?:the\\s+)?(\\d{1,2})${ORDINAL}?\\s+(?:of\\s+)?(${MONTH})\\.?(?![\\w])(?:,?\\s+${YEAR_AFTER})?`,
  "giu",
);
const MONTH_DAY = new RegExp(
  `(?<![\\w])(?:(${WEEKDAY_ANY})\\.?,?\\s+)?(${MONTH})\\.?\\s+(?:the\\s+)?(\\d{1,2})${ORDINAL}?(?![\\w])(?:,?\\s+${YEAR_AFTER})?`,
  "giu",
);
/** "14/3", "14/03/2027", "12.12.27", "07-01-2027", with or without a weekday before it. */
const NUMERIC_DAY = new RegExp(
  `(?<![\\w/.£$€,-])(?:(${WEEKDAY_ANY})\\.?,?\\s+)?(?:(\\d{1,2})([/.])(\\d{1,2})(?:\\3(\\d{4}|\\d{2}))?|(\\d{1,2})-(\\d{1,2})-(\\d{4}|\\d{2}))(?![\\w/-]|\\.\\d|\\s*(?:am|pm|a\\.m|p\\.m)(?![\\w]))`,
  "giu",
);
const RELATIVE_DAY = new RegExp(`(?<![\\w])(?:(this\\s+coming|this|next|on|coming)\\s+(${WEEKDAY_FULL})|(tomorrow|today|tonight))(?![\\w])`, "giu");
const WEEKDAY_AND_DAY = new RegExp(`(?<![\\w])(${WEEKDAY_FULL})\\s+(?:the\\s+)?(\\d{1,2})${ORDINAL}(?![\\w])`, "giu");
const BARE_DAY = new RegExp(`(?<![\\w])the\\s+(\\d{1,2})${ORDINAL}(?![\\w])(?!\\s+(?:birthday|anniversary|wedding\\s+anniversary|year|century))`, "giu");

function readNumericDay(today: Day, found: RegExpExecArray): DateReading | null {
  const weekday = found[1];
  const dashed = found[6] !== undefined;
  const first = Number(dashed ? found[6] : found[2]);
  const second = Number(dashed ? found[7] : found[4]);
  const year = dashed ? found[8] : found[5];
  // "7.30" is a time: a date written with dots carries its year.
  if (!dashed && found[3] === "." && year === undefined) return null;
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

function readRelativeDay(today: Day, found: RegExpExecArray): DateReading | null {
  const word = (found[3] ?? "").toLowerCase();
  if (word === "today" || word === "tonight") return { day: today, why: null };
  if (word === "tomorrow") return { day: fromSerial(serial(today) + 1), why: null };
  const target = weekdayNumber(found[2] ?? "");
  if (target === null) return null;
  const daysOn = (target - weekdayOf(today) + 7) % 7;
  const ahead = daysOn === 0 ? 7 : daysOn;
  const coming = fromSerial(serial(today) + ahead);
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

/** "Saturday the 14th" or "the 14th": the next such day, over the next three years. */
function readDayOnly(today: Day, dayOfMonth: number, weekday: string | undefined): DateReading | null {
  const target = weekday === undefined ? null : weekdayNumber(weekday);
  for (let months = 0; months < 36; months += 1) {
    const month = ((today.month - 1 + months) % 12) + 1;
    const year = today.year + Math.floor((today.month - 1 + months) / 12);
    const day = realDay(year, month, dayOfMonth);
    if (day === null || serial(day) < serial(today)) continue;
    if (target !== null && weekdayOf(day) !== target) continue;
    const name = target === null ? `the next ${ordinal(dayOfMonth)}` : `the next ${WEEKDAY_NAMES[target] ?? ""} the ${ordinal(dayOfMonth)}`;
    return { day, why: `No month was said: read as ${name}, ${spoken(day)}.` };
  }
  return null;
}

function readDate(sentence: Sentence, todayIso: string): Field<string> | null {
  const today = parseIsoDay(todayIso);
  const found: (Hit & DateReading)[] = [];
  const take = (hit: RegExpExecArray, reading: DateReading | null): void => {
    if (reading === null) return;
    found.push({ start: hit.index, end: hit.index + hit[0].length, ...reading });
    sentence.cover(hit.index, hit.index + hit[0].length);
  };
  for (const hit of matches(sentence.open, DAY_MONTH)) {
    take(hit, dayWithMonth(today, monthNumber(hit[3] ?? "") ?? 0, Number(hit[2]), hit[4], hit[1]));
  }
  for (const hit of matches(sentence.open, MONTH_DAY)) {
    take(hit, dayWithMonth(today, monthNumber(hit[2] ?? "") ?? 0, Number(hit[3]), hit[4], hit[1]));
  }
  for (const hit of matches(sentence.open, NUMERIC_DAY)) take(hit, readNumericDay(today, hit));
  // "Saturday the 14th" before "on Saturday", so the weekday is not read alone.
  for (const hit of matches(sentence.open, WEEKDAY_AND_DAY)) take(hit, readDayOnly(today, Number(hit[2]), hit[1]));
  for (const hit of matches(sentence.open, RELATIVE_DAY)) take(hit, readRelativeDay(today, hit));
  for (const hit of matches(sentence.open, BARE_DAY)) take(hit, readDayOnly(today, Number(hit[1]), undefined));
  found.sort((a, b) => a.start - b.start);
  const [first, ...others] = found;
  if (first === undefined) return null;
  const from = sentence.words(first.start, first.end);
  const other = others.find((hit) => serial(hit.day) !== serial(first.day));
  if (other !== undefined) {
    const also = `The sentence names ${spoken(other.day)} too.`;
    return field(isoOf(first.day), from, first.why === null ? also : `${first.why} ${also}`);
  }
  return field(isoOf(first.day), from, first.why);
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
const NUMBER_WORDS = `(?:(?:a|an|${UNIT_WORD})\\s+hundred(?:\\s+(?:and\\s+)?${UNDER_HUNDRED})?|(?:a|${UNIT_WORD})\\s+dozen|${UNDER_HUNDRED})`;
const NUMBER = `(?:\\d{1,3}(?:,\\d{3})+|[1-9]\\d{0,4}|${NUMBER_WORDS})`;

function numberValue(written: string): number | null {
  const plain = written.replace(/,/gu, "");
  if (/^\d+$/u.test(plain)) return Number(plain);
  const words = written.toLowerCase().split(/[\s-]+/u).filter((word) => word !== "and");
  let total = 0;
  for (const word of words) {
    if (word === "a" || word === "an") total = Math.max(total, 1);
    else if (word === "dozen") total = Math.max(total, 1) * 12;
    else if (word === "hundred") total = Math.max(total, 1) * 100;
    else if (Object.hasOwn(UNITS, word)) total += UNITS[word] ?? 0;
    else if (Object.hasOwn(TENS, word)) total += TENS[word] ?? 0;
    else return null;
  }
  return total > 0 ? total : null;
}

const ABOUT = "(?:about|around|roughly|approximately|approx\\.?|circa|some|up\\s+to|maximum(?:\\s+of)?|max\\.?|nearly|almost|maybe|possibly|over|under|just\\s+over|just\\s+under)";
const RANGE = `(?:\\s*(?:-|–|to|or)\\s*|\\s+(?:to|or)\\s+)`;
/** What makes a number something other than people: a time, a length of stay, tables, money. */
const COUNTS_OTHER_THINGS = "(?:[.:]\\d|am\\b|pm\\b|a\\.m|p\\.m|%|o['’]clock|nights?\\b|days?\\b|weeks?\\b|months?\\b|years?\\b|yrs\\b|hours?\\b|hrs\\b|mins?\\b|minutes\\b|courses?\\b|rooms?\\b|tables?\\b|pounds\\b|quid\\b|k\\b|st\\b|nd\\b|rd\\b|th\\b)";
/** A range that ends in a time ("7 to 10 pm") is hours, not people. */
const NOT_GUESTS_AFTER = `(?!\\s*${COUNTS_OTHER_THINGS})(?!\\s*(?:-|–|to|or|until|till)\\s*\\d{1,2}(?:[.:]\\d{2})?\\s*(?:am|pm|a\\.m|p\\.m)(?![\\w]))`;
const GUESTS_WITH_NOUN = new RegExp(
  `(?<![\\w£$€.,])(?:between\\s+(${NUMBER})\\s+and\\s+(${NUMBER})|(?:${ABOUT}\\s+)?(${NUMBER})(?:${RANGE}(${NUMBER}))?)\\s+${GUEST_NOUNS}(?![\\w])`,
  "giu",
);
const GUESTS_AFTER_CUE = new RegExp(
  `(?<![\\w])(for|party\\s+of|group\\s+of|numbers?\\s+(?:of|around|about)|guests?:?|headcount:?|${ABOUT})\\s+(?:${ABOUT}\\s+)?(?:between\\s+)?(${NUMBER})(?:(?:${RANGE}|\\s+and\\s+)(${NUMBER}))?(?![\\w]|,\\d)${NOT_GUESTS_AFTER}`,
  "giu",
);

interface GuestReading extends Hit {
  readonly value: number;
  readonly why: string | null;
}

function guestReading(start: number, end: number, low: string | undefined, high: string | undefined): GuestReading | null {
  const lowValue = low === undefined ? null : numberValue(low);
  const highValue = high === undefined ? null : numberValue(high);
  if (lowValue === null) return null;
  if (highValue === null || highValue === lowValue) return { start, end, value: lowValue, why: null };
  const larger = Math.max(lowValue, highValue);
  const smaller = Math.min(lowValue, highValue);
  return { start, end, value: larger, why: `A range, ${String(smaller)} to ${String(larger)}: the larger is kept, so the room fits.` };
}

const ROUGH_CUES = /^(?:about|around|roughly|approximately|approx\.?|circa|some|up\s+to|maximum(?:\s+of)?|max\.?|nearly|almost|maybe|possibly|over|under|just\s+over|just\s+under)$/iu;

function isYear(value: number): boolean {
  return value >= 1900 && value <= 2100;
}

function readGuests(sentence: Sentence): Field<number> | null {
  const found: GuestReading[] = [];
  for (const hit of matches(sentence.open, GUESTS_WITH_NOUN)) {
    const reading = hit[1] !== undefined
      ? guestReading(hit.index, hit.index + hit[0].length, hit[1], hit[2])
      : guestReading(hit.index, hit.index + hit[0].length, hit[3], hit[4]);
    if (reading === null) continue;
    found.push(reading);
    sentence.cover(reading.start, reading.end);
  }
  for (const hit of matches(sentence.open, GUESTS_AFTER_CUE)) {
    const reading = guestReading(hit.index, hit.index + hit[0].length, hit[2], hit[3]);
    if (reading === null) continue;
    // A year after "for" is not a guest count, and "about 7" is more often a time.
    if (isYear(reading.value)) continue;
    if (ROUGH_CUES.test((hit[1] ?? "").trim()) && reading.value < 10) continue;
    found.push(reading);
    sentence.cover(reading.start, reading.end);
  }
  found.sort((a, b) => a.start - b.start);
  const [first, ...others] = found;
  if (first === undefined) return readLoneNumber(sentence);
  const from = sentence.words(first.start, first.end);
  const other = others.find((hit) => hit.value !== first.value);
  if (other !== undefined) {
    const also = `The sentence says ${String(other.value)} too.`;
    return field(first.value, from, first.why === null ? also : `${first.why} ${also}`);
  }
  return field(first.value, from, first.why);
}

const LONE_NUMBER = new RegExp(
  `(?<![\\w£$€.,:/'’-]|\\b(?:at|from|until|till|by|after|before|no\\.?|number|flat|unit|room)\\s)([1-9]\\d{1,3})(?![\\w%:/'’]|[.,]\\d)(?!\\s*${COUNTS_OTHER_THINGS})`,
  "giu",
);

/** A number standing alone, the only one left: the guest count, as a guess. */
function readLoneNumber(sentence: Sentence): Field<number> | null {
  const lone = [...matches(sentence.open, LONE_NUMBER)].filter((hit) => {
    const value = Number(hit[1]);
    return value >= 10 && value <= 1500 && !isYear(value);
  });
  const [only] = lone;
  if (only === undefined || lone.length > 1) return null;
  sentence.cover(only.index, only.index + only[0].length);
  return field(Number(only[1]), only[0], "A number on its own: read as the guest count.");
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
  { pattern: phrase("(?:\\d{1,3}(?:st|nd|rd|th)\\s+)?birthday(?:\\s+(?:party|dinner|celebration|do))?"), key: "private" },
  { pattern: phrase("(?:conference|corporate|awards|gala|charity|burns|christmas|festive|anniversary)\\s+dinner(?:\\s+dance)?|dinner\\s+dance|burns\\s+(?:supper|night)|gala"), key: "dinner" },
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
  "call", "called", "calling", "caller", "rang", "ring", "phoned", "phone", "telephone", "tel", "mobile", "number", "no",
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
// The reader
// ---------------------------------------------------------------------------

/** Reads one sentence about a call. Pure: the same sentence, today and rooms always read the same. */
export function readEnquirySentence(text: string, context: EnquirySentenceContext): EnquirySentenceReading {
  const sentence = new Sentence(text);
  const email = readEmail(sentence);
  const phone = readPhone(sentence);
  const room = readRoom(sentence, context.rooms);
  const name = readName(sentence);
  const date = readDate(sentence, context.today);
  const guests = readGuests(sentence);
  const occasion = readOccasion(sentence);
  return {
    today: context.today,
    timeZone: context.timeZone,
    name,
    phone,
    email,
    date,
    guests,
    occasion,
    room,
    notUnderstood: notUnderstood(sentence),
  };
}
