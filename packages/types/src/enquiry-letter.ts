import { isCalendarDate } from "./calendar-date.js";
import { isBookingEnquiry, type EnquiryStatus } from "./enquiry.js";
import { readsAsAName } from "./greetable-name.js";
import { ENQUIRY_OCCASION_KEYS, occasionPhrase } from "./occasion.js";
import { rotaDayMonthYear, rotaWeekdayName } from "./staff-rota-checks.js";

// ---------------------------------------------------------------------------
// The letter an enquiry is answered with (T-1025)
//
// Whoever opens an enquiry finds a reply already written from what the venue
// holds, reads it, changes what they like and sends it. These are its rules:
// no language model, no network, nothing a person did not record. Each part is
// left out when nothing is recorded for it.
//
//   1. The greeting, by the name they gave. Never a guess at who they are.
//   2. Thanks, with what they asked about.
//   3. What the Diary says of the day, only when it was read, and said as of
//      now. Never who else is there.
//   4. One question that moves it on.
//   5. The sender's own name and the venue's.
//
// No price, and no sentence about prices. The day's reading a letter was made
// from travels with it, so a letter that says a room is free can be held back
// when the Diary has moved on (changedOnTheDay).
// ---------------------------------------------------------------------------

/** How a room stands on the day asked for, as far as the client is told. */
export type LetterRoomStanding =
  | "free"
  /** Held, and not confirmed. For any part of the day: the enquiry gives no time, so the letter never says that the whole day has gone. */
  | "held"
  /** Confirmed, or in use, for any part of the day. */
  | "booked"
  /** Held for this same enquiry. */
  | "held_for_them";

export interface LetterRoom {
  readonly id: string;
  readonly name: string;
  readonly standing: LetterRoomStanding;
  /** Held for them: the last day and hour of the hold on the venue's clock, "2027-01-15" and "12:00". Left out where it has none, or none to come. */
  readonly heldUntil?: { readonly day: string; readonly time: string };
}

/** The Diary's answer for one day, room by room. */
export interface LetterDay {
  /** The day it is about, "2027-05-14". */
  readonly iso: string;
  readonly rooms: readonly LetterRoom[];
}

/** What the letter is made from. */
export interface LetterFacts {
  readonly enquiry: {
    readonly name: string;
    readonly status: EnquiryStatus;
    readonly eventType: string | null;
    readonly preferredDate: string | null;
    /** How many the enquiry holds now; null or 0 when nobody has said. */
    readonly guests: number | null;
    /** The room they chose; null when they named none, so the room the
     *  enquiry is only filed under is never called theirs. */
    readonly room: { readonly id: string; readonly name: string } | null;
    /** A colleague wrote it down from a phone call. */
    readonly calledIn: boolean;
    /** The venue has replied already, from here or elsewhere. */
    readonly answered: boolean;
  };
  readonly venueName: string;
  /** Whoever sends it, as their account names them; null leaves the venue alone to sign. */
  readonly senderName: string | null;
  /** Today at the venue, "2026-12-26". */
  readonly today: string;
  /** Null when the Diary has not answered: nothing is then said of the day. */
  readonly day: LetterDay | null;
}

export type EnquiryLetter =
  /** A request that books nothing is answered from the venue's own email: no letter at all. */
  | { readonly kind: "none" }
  /** Answered already, or decided: whoever writes again writes it themselves. */
  | { readonly kind: "blank"; readonly subject: string; readonly body: "" }
  | {
      readonly kind: "written";
      readonly subject: string;
      readonly body: string;
      /** The reading the letter speaks of; null when it says nothing of the day. */
      readonly said: LetterDay | null;
    };

/** The stages in which an enquiry still waits for its answer. */
const WAITING: readonly EnquiryStatus[] = ["submitted", "under_review"];

// --- 1. The greeting --------------------------------------------------------

/** Titles that go with a surname: "Dear Mrs Baird," also for "Mrs Fiona Baird". */
const WITH_SURNAME: ReadonlyMap<string, string> = new Map([
  ["mr", "Mr"], ["mrs", "Mrs"], ["ms", "Ms"], ["miss", "Miss"], ["mx", "Mx"], ["dr", "Dr"], ["doctor", "Doctor"], ["prof", "Prof"], ["professor", "Professor"],
]);
/** Titles whose own forms of address differ: the name is used whole, as it was given. */
const USED_WHOLE: ReadonlySet<string> = new Set([
  "sir", "dame", "lord", "lady", "rev", "revd", "reverend", "fr", "father", "sister", "canon", "cllr", "councillor", "bailie", "provost", "convener", "deacon", "collector",
  "sheriff", "judge", "capt", "captain", "major", "colonel", "col", "sgt", "baron", "baroness",
]);
/** Words that open what is nobody's name: "The Smiths", "No name given", "Bride". */
const NOBODYS_FIRST_WORD: ReadonlySet<string> = new Set([
  "the", "a", "an", "no", "not", "none", "nobody", "unknown", "anon", "anonymous", "somebody", "someone", "caller", "tbc", "tba", "na",
  "bride", "groom", "guest", "client", "customer", "enquiry", "wedding", "private", "his", "her", "my", "our", "your", "events", "event", "office", "reception", "test",
  "visit", "scottish", "british", "national", "city", "glasgow", "edinburgh", "historic", "creative", "sport", "uk",
]);
/** Words in the name of a company, a body or a household, never of one person. Ones that are
 *  often a surname (Church, House, Hall) are left out: "Fiona Church" is a person. */
const NOT_ONE_PERSON: ReadonlySet<string> = new Set([
  "ltd", "limited", "llp", "plc", "inc", "co", "company", "group", "events", "society", "association", "university", "college", "school", "council", "trust",
  "foundation", "charity", "committee", "hotel", "catering", "caterers", "productions", "agency", "partners", "partnership", "solutions", "services", "studio", "studios",
  "weddings", "office", "team", "department", "institute", "federation", "guild", "academy", "enterprises", "consulting", "consultants", "holdings",
  "international", "management", "media", "marketing", "network", "organisation", "organization", "orchestra", "choir", "ensemble", "theatre", "museum",
  "gallery", "restaurant", "club", "union", "community", "centre", "center", "family", "sons", "nhs", "incorporation",
  "bank", "design", "architects", "solicitors", "opera", "rotary", "wedding", "party",
]);
/** What can follow a surname and is not one. */
const AFTER_A_SURNAME = /^(?:jr|jnr|snr|sr|esq|phd|dphil|mba|msc|bsc|ma|ba|md|mbe|obe|cbe|kc|qc|jp|dl|ii|iii|iv)$/u;
/** What opens a surname of several words: "van der Berg". */
const SURNAME_PARTICLES: ReadonlySet<string> = new Set([
  "van", "von", "der", "den", "de", "del", "della", "di", "da", "dos", "du", "la", "le", "ter", "ten", "al", "el", "bin", "ibn", "ben", "mac", "mc", "st",
]);

const key = (word: string): string => word.toLowerCase().replaceAll(".", "");
const initials = (word: string): boolean => /^\p{L}\p{M}*$/u.test(word) || /^(?:\p{L}\p{M}*\.)+(?:\p{L}\p{M}*)?$/u.test(word);

/** One word of a name typed all in capitals or all in small letters, as a name is written. */
function nameCase(word: string): string {
  const eased = word.toLowerCase().replace(/(^|[-'’])(\p{L})/gu, (_, before: string, letter: string) => `${before}${letter.toUpperCase()}`);
  return eased.replace(/^Mc(\p{Ll})/u, (_, letter: string) => `Mc${letter.toUpperCase()}`);
}

function surnameOf(words: readonly string[]): string | null {
  const named = [...words];
  while (named.length > 1 && AFTER_A_SURNAME.test(key(named.at(-1) ?? ""))) named.pop();
  const last = named.pop();
  if (last === undefined || initials(last)) return null;
  const surname = [last];
  while (SURNAME_PARTICLES.has(key(named.at(-1) ?? ""))) surname.unshift(named.pop() ?? "");
  return surname.join(" ");
}

/**
 * Who a letter greets: "Fiona" for "Fiona Baird", "Mrs Baird" for "Mrs Fiona
 * Baird", "Mr and Mrs Baird" as it stands. Null for what is no person's name:
 * a number, an address, a company, a title or an initial alone, and two names
 * joined, which a couple and a firm write alike ("Reid and Moss").
 */
export function greetedAs(fullName: string): string | null {
  const given = fullName.trim().replace(/\s+/gu, " ").replace(/ [&+] /gu, " and ");
  if (!readsAsAName(given)) return null;
  const shouted = given === given.toUpperCase();
  const oneCase = shouted || given === given.toLowerCase();
  const words = given.split(" ").map((word) => (!oneCase ? word : key(word) === "and" ? "and" : nameCase(word)));
  const keys = words.map(key);
  const [first = "", second, third] = keys;
  if (NOBODYS_FIRST_WORD.has(first) || keys.some((word, index) => index > 0 && NOT_ONE_PERSON.has(word))) return null;

  const title = WITH_SURNAME.get(first);
  const otherTitle = second === "and" && third !== undefined ? WITH_SURNAME.get(third) : undefined;
  if (title !== undefined && otherTitle !== undefined) {
    const rest = words.slice(3);
    if (rest.length === 0 || rest.includes("and")) return null;
    const surname = surnameOf(rest);
    return surname === null ? null : `${title} and ${otherTitle} ${surname}`;
  }
  if (keys.includes("and")) return null;
  if (title !== undefined) {
    const surname = surnameOf(words.slice(1));
    return surname === null ? null : `${title} ${surname}`;
  }
  if (USED_WHOLE.has(first)) return words.length > 1 ? words.join(" ") : null;
  const own = words[0] ?? "";
  // Two letters typed in capitals are a short name or two initials, and nobody can say which.
  if (initials(own) || (shouted && own.length <= 2)) return null;
  return NOT_ONE_PERSON.has(first) ? null : own;
}

// --- 2. What they asked about ------------------------------------------------

/** "Friday 14 May 2027". */
const dayInFull = (iso: string): string => `${rotaWeekdayName(iso)} ${rotaDayMonthYear(iso)}`;
/** "the Grand Hall"; a name that already begins with "The" as it is. */
const the = (name: string): string => (/^the\s/iu.test(name) ? name : `the ${name}`);
const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
/** "the Saloon", "the Saloon and the Grand Hall", "a, b and c". */
function listed(names: readonly string[]): string {
  const last = names.at(-1) ?? "";
  return names.length < 2 ? last : `${names.slice(0, -1).join(", ")} and ${last}`;
}
/** "1 guest", "120 guests", "1,200 guests". */
function guestsInWords(count: number): string {
  return `${String(count).replace(/\B(?=(?:\d{3})+$)/gu, ",")} guest${count === 1 ? "" : "s"}`;
}

/** Words somebody typed for the occasion that can stand in a sentence: short, on one line, and no link or address. */
const A_FEW_PLAIN_WORDS = /^[\p{L}\p{M}\p{N} '’&,()-]{2,60}$/u;

/** "a wedding", "your 80th birthday party"; "an event" when nobody said what, or it says nothing of itself. */
function occasionAsked(eventType: string | null): string {
  const typed = eventType?.trim() ?? "";
  const offered = typed.toLowerCase();
  if (typed === "" || offered === "other") return "an event";
  if (ENQUIRY_OCCASION_KEYS.includes(offered)) return occasionPhrase(offered) ?? "an event";
  const named = typed.replace(/^(?:an?|the|our|my|your)\s+/iu, "");
  return A_FEW_PLAIN_WORDS.test(named) && /\p{L}/u.test(named) ? `your ${named}` : "an event";
}

/** The day they asked for: one still to come, one that has passed, or none the calendar has. */
function dateAsked(iso: string | null, today: string): { readonly iso: string; readonly passed: boolean } | null {
  return iso === null || !isCalendarDate(iso) ? null : { iso, passed: iso < today };
}

// --- 3. What the Diary says ---------------------------------------------------

/** The rooms a client is told are free: all of them, a few by name, or how many. `ours` is "rooms", or "other rooms" beside the one they asked for. */
const NAMED_AT_MOST = 5;
function freeRoomsInWords(rooms: readonly LetterRoom[], ours: "rooms" | "other rooms"): string {
  const free = rooms.filter((room) => room.standing === "free").map((room) => the(room.name));
  if (free.length === 0) return `none of our ${ours} is free that day`;
  if (free.length > 2 && free.length === rooms.length) return `all ${String(free.length)} of our ${ours} are free that day`;
  if (free.length > NAMED_AT_MOST) return `${String(free.length)} of our ${String(rooms.length)} ${ours} are free that day`;
  return `${listed(free)} ${free.length === 1 ? "is" : "are"} free that day`;
}

/** "12:00 on Friday 15 January 2027". */
const lastHour = (until: NonNullable<LetterRoom["heldUntil"]>): string => `${until.time} on ${dayInFull(until.day)}`;

function standingInWords(room: LetterRoom): string {
  switch (room.standing) {
    case "free": return `${the(room.name)} is free that day`;
    case "held": return `${the(room.name)} already has a booking that day, not confirmed yet`;
    case "booked": return `${the(room.name)} already has a booking that day`;
    case "held_for_them": return `${the(room.name)} is held for you that day${room.heldUntil === undefined ? "" : `. The hold lasts until ${lastHour(room.heldUntil)}`}`;
  }
}

interface TheDay {
  /** The room the letter is about: the one they chose, another that is held for them, or the venue's only one. */
  readonly room: LetterRoom | null;
  /** The rooms its words go by. */
  readonly spokenOf: readonly LetterRoom[];
  readonly words: string;
  readonly anyFree: boolean;
}

/** What is said of the day: the room they asked for, and what is free when it is not; with no room asked for, what is free.
 *  Where they asked for none, or theirs is taken, and another is held for them, it is about the one held. */
function ofTheDay(day: LetterDay, roomId: string | null): TheDay | null {
  if (day.rooms.length === 0) return null;
  const room = roomId === null ? (day.rooms.length === 1 ? day.rooms[0] : undefined) : day.rooms.find((each) => each.id === roomId);
  // The room they chose is not one the Diary answers for: nothing is said of the day.
  if (room === undefined && roomId !== null) return null;
  const others = room === undefined ? day.rooms : day.rooms.filter((each) => each.id !== room.id);
  const freeOthers = others.filter((each) => each.standing === "free");
  const held = room?.standing === "free" || room?.standing === "held_for_them" ? undefined : others.find((each) => each.standing === "held_for_them");
  if (held !== undefined) {
    const words = room === undefined ? standingInWords(held) : `${standingInWords(room)}. ${capital(standingInWords(held))}`;
    return { room: held, spokenOf: room === undefined ? [held] : [room, held], words: `As I write, ${words}.`, anyFree: freeOthers.length > 0 };
  }
  if (room === undefined) {
    const words = `As I write, ${freeRoomsInWords(day.rooms, "rooms")}.`;
    const offer = freeOthers.length === 0 ? "" : " I have not held one for you: tell me if you would like me to.";
    return { room: null, spokenOf: others, words: `${words}${offer}`, anyFree: freeOthers.length > 0 };
  }
  if (room.standing === "free") {
    return { room, spokenOf: [room], words: `As I write, ${standingInWords(room)}. I have not held it for you: tell me if you would like me to.`, anyFree: true };
  }
  if (room.standing === "held_for_them") {
    return { room, spokenOf: [room], words: `As I write, ${standingInWords(room)}.`, anyFree: freeOthers.length > 0 };
  }
  // Theirs is taken, so another that comes free is news as well.
  const spokenOf = [room, ...others];
  if (freeOthers.length === 0) return { room, spokenOf, words: `As I write, ${standingInWords(room)}.`, anyFree: false };
  const words = `As I write, ${standingInWords(room)}. ${capital(freeRoomsInWords(others, "other rooms"))}.`;
  const offer = ` I have not held ${freeOthers.length === 1 ? "it" : "one"} for you: tell me if you would like me to.`;
  return { room, spokenOf, words: `${words}${offer}`, anyFree: true };
}

// --- 4. The one question ------------------------------------------------------

function theQuestion(facts: LetterFacts, date: ReturnType<typeof dateAsked>, day: TheDay | null): string {
  if (date === null) return "Which date do you have in mind?";
  if (date.passed) return `The date we have for you, ${dayInFull(date.iso)}, has passed. Which date do you have in mind?`;
  // Nothing they could have that day: how many are coming, or a visit, can wait until there is a day.
  if (day !== null && !day.anyFree && day.room?.standing !== "held_for_them") return "Would another date suit you?";
  if (day !== null && day.room !== null && (day.room.standing === "held" || day.room.standing === "booked")) {
    return "Would another of our rooms suit you, or would you rather look at another date?";
  }
  if ((facts.enquiry.guests ?? 0) <= 0) return "About how many guests do you expect?";
  const room = day?.room?.name ?? facts.enquiry.room?.name ?? null;
  if (room === null) return "Do you have one of our rooms in mind?";
  return `Would you like to come and see ${the(room)}? If so, tell me a day that would suit you.`;
}

// --- The letter ---------------------------------------------------------------

/** "Your enquiry to Trades Hall Glasgow, Friday 14 May 2027"; without the date when there is none to come. */
export function replySubject(venueName: string, preferredDate: string | null, today: string): string {
  const date = dateAsked(preferredDate, today);
  return date === null || date.passed ? `Your enquiry to ${venueName}` : `Your enquiry to ${venueName}, ${dayInFull(date.iso)}`;
}

/** The letter an enquiry is answered with, or why there is none. */
export function writeEnquiryLetter(facts: LetterFacts): EnquiryLetter {
  const { enquiry, venueName } = facts;
  if (!isBookingEnquiry(enquiry.eventType)) return { kind: "none" };
  const subject = replySubject(venueName, enquiry.preferredDate, facts.today);
  if (enquiry.answered || !WAITING.includes(enquiry.status)) return { kind: "blank", subject, body: "" };

  const date = dateAsked(enquiry.preferredDate, facts.today);
  const toCome = date !== null && !date.passed ? date.iso : null;
  // A reading of another day, or of one that has passed, says nothing about theirs.
  const reading = toCome !== null && facts.day?.iso === toCome ? facts.day : null;
  const day = reading === null ? null : ofTheDay(reading, enquiry.room?.id ?? null);

  const guests = enquiry.guests !== null && enquiry.guests > 0 ? `, for ${guestsInWords(enquiry.guests)}` : "";
  const asked = `${occasionAsked(enquiry.eventType)} at ${venueName}${toCome === null ? "" : ` on ${dayInFull(toCome)}`}${guests}`
    + (enquiry.room === null ? "" : `${guests === "" ? "," : ""} in ${the(enquiry.room.name)}`);
  const greeted = greetedAs(enquiry.name);
  // An account can be named by its email address, which is no way to sign.
  const signedBy = facts.senderName?.trim() ?? "";

  const paragraphs = [
    greeted === null ? "Hello," : `Dear ${greeted},`,
    `Thank you for ${enquiry.calledIn ? "calling" : "your enquiry"} about ${asked}.`,
    ...(day === null ? [] : [day.words]),
    theQuestion(facts, date, day),
    "Kind regards,",
    [...(signedBy === "" || signedBy.includes("@") ? [] : [signedBy]), venueName].join("\n"),
  ];
  return { kind: "written", subject, body: paragraphs.join("\n\n"), said: day === null ? null : reading };
}

// --- When the Diary has moved on ----------------------------------------------

const STANDS: Readonly<Record<LetterRoomStanding, string>> = {
  free: "free", held: "held", booked: "booked", held_for_them: "held for this enquiry",
};

/**
 * What has changed on the day since the letter was made, in the words the desk
 * says it in, or null when what the letter says of it is still so. The room
 * they asked for is what the letter speaks of; with none, or when it was not
 * free, the letter speaks of the others as well, or of the one held for them.
 * The letter itself is never reworded: the person who is about to send it
 * decides.
 */
export function changedOnTheDay(said: LetterDay, now: LetterDay, askedRoomId: string | null): string | null {
  const before = ofTheDay(said, askedRoomId);
  if (before === null || said.iso !== now.iso || before.words === ofTheDay(now, askedRoomId)?.words) return null;
  const after = new Map(now.rooms.map((room) => [room.id, room]));
  const changes = before.spokenOf.flatMap((room) => {
    const stands = after.get(room.id);
    const standing = stands?.standing;
    if (standing === room.standing) {
      // Still held for them. The letter's last day binds the venue, so another one is news.
      if (stands?.heldUntil?.day === room.heldUntil?.day && stands?.heldUntil?.time === room.heldUntil?.time) return [];
      const hold = `The hold on ${the(room.name)}`;
      if (stands?.heldUntil !== undefined) return [`${hold} lasts until ${lastHour(stands.heldUntil)} now.`];
      return [`${hold} has no last day to come any more. This letter names one.`];
    }
    const then = `${capital(the(room.name))} was ${STANDS[room.standing]} when this letter was written and is`;
    return [standing === undefined ? `${then} no longer in the Diary.` : `${then} ${STANDS[standing]} now.`];
  });
  return changes.length === 0 ? "The rooms in the Diary have changed since this letter was written." : changes.join(" ");
}
