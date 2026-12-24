import { occasionLabel } from "./occasion.js";
import { resolveRotaTimeZone } from "./staff-rota-checks.js";

// ---------------------------------------------------------------------------
// What an event is called (the release lead's ruling of 12 November 2026 on
// #397). An event made for a booking takes the booking's title. A booking can
// have no usable title: rows written before #350 took a public enquiry's
// blank name as their title, so they hold "" or the bare " — <occasion>" the
// enquiry conversion then made of it. Such an event is called by its occasion
// and the venue's own day of its start: "Wedding, 14 March 2027", or "Event,
// 14 March 2027" when there is no occasion.
//
// Only what is known about the event is used, never the enquiry's email or
// anyone's name: the event's name travels to the client, the hallkeeper's
// sheet, supplier passes and notifications. A title holding an email address
// counts as no title, and an occasion typed in free that holds one counts as
// no occasion, when an event is named and when it is shown, so an
// event already stored as "<email> — Wedding" (a guest who gave no name is
// filed under their email) shows as "Wedding, <day>" with no migration.
//
// The wording is the release lead's default and the owner's to change: it is
// written here and nowhere else. The API names a new event with it
// (createEventFor), and every screen that shows an event stored without a
// name shows this one, for display only.
// ---------------------------------------------------------------------------

/** What an event is called when there is no occasion to call it by. */
const NO_OCCASION = "Event";

/** An event's name is at most this long (events.name, CreateEventSchema). */
const MAX_EVENT_NAME_LENGTH = 200;

/** The bare " — <occasion>" an enquiry with a blank name gave a title before
 *  #350: a dash with nothing before it (em dash as written; an en dash or a
 *  hyphen as somebody may type it). */
const BARE_OCCASION_TITLE = /^[—–-]\s*(.*)$/su;

/** An email address anywhere in a title. A guest who gave no name is filed
 *  under their email, and the hold made for them is titled by it ("<email> —
 *  Wedding"); a title holding an address says who asked, never what the event
 *  is, so it counts as no title. */
const EMAIL_ADDRESS = /[^\s@<>()]+@[^\s@<>()]+\.[A-Za-z]{2,}/u;

/** The address, or addresses, a title begins with: who asked, before what the
 *  event is. */
const LEADING_ADDRESSES = new RegExp(`^(?:${EMAIL_ADDRESS.source}\\s*)+`, "u");

/** Whether a text holds an email address, by the rule an event's name is read
 *  by. A name holding one is nobody's name for the event, nor the client's. */
export function holdsEmailAddress(text: string): boolean {
  return EMAIL_ADDRESS.test(text);
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** "14 March 2027": the calendar day of an instant on the venue's clock. A
 *  stored zone no clock knows is read as the house's, as the rota reads it
 *  (resolveRotaTimeZone), so naming an event never throws: the name is made
 *  inside the Diary's read, the room's timeline and a booking's save. */
function venueDay(startsAt: Date | string | null, timeZone: string): string | null {
  if (startsAt === null) return null;
  const instant = typeof startsAt === "string" ? Date.parse(startsAt) : startsAt.getTime();
  if (!Number.isFinite(instant)) return null;
  let format = dayFormats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-GB", { timeZone: resolveRotaTimeZone(timeZone), day: "numeric", month: "long", year: "numeric" });
    dayFormats.set(timeZone, format);
  }
  return format.format(instant);
}

export interface EventNameInput {
  /** The booking's title, or the event's stored name. */
  readonly title: string;
  /** The occasion, as stored: a slug ("wedding") or as typed. */
  readonly eventType: string | null | undefined;
  /** When the event starts; its day names it. */
  readonly startsAt: Date | string | null;
  /** The venue's IANA time zone, whose calendar the day is read on. */
  readonly timeZone: string;
}

/** What a title says of its event. */
interface TitleReading {
  /** The title, trimmed and cut to an event name's length, when it says what
   *  the event is; null when it says nothing of it: blank, the bare
   *  " — <occasion>", or holding an email address. */
  readonly said: string | null;
  /** The occasion a bare " — <occasion>" title names, else ""; "" too when it
   *  holds an email address. */
  readonly occasion: string;
}

function readTitle(title: string): TitleReading {
  const trimmed = title.trim();
  // What the title says after the address of whoever asked.
  const bare = BARE_OCCASION_TITLE.exec(trimmed.replace(LEADING_ADDRESSES, ""));
  if (trimmed !== "" && bare === null && !holdsEmailAddress(trimmed)) {
    return { said: trimmed.slice(0, MAX_EVENT_NAME_LENGTH), occasion: "" };
  }
  // An occasion with an address in it is left out whole: what stood round the
  // address ("Dinner for") is nobody's name for the event.
  const occasion = bare?.[1]?.trim() ?? "";
  return { said: null, occasion: holdsEmailAddress(occasion) ? "" : occasion };
}

/** The event's own occasion in words; null for none. One typed in free that
 *  holds an email address ("Dinner for <email>") says who asked, as such a
 *  title does, so it counts as none. */
function ownOccasion(eventType: string | null | undefined): string | null {
  const label = occasionLabel(eventType);
  return label === null || holdsEmailAddress(label) ? null : label;
}

/** "<Occasion>, <the venue's day>", or the occasion alone with no day. The
 *  occasion is the event's own, else the one a title's " — <occasion>" names. */
function madeName(reading: TitleReading, eventType: string | null | undefined, startsAt: Date | string | null, timeZone: string): string {
  const occasion = ownOccasion(eventType) ?? (reading.occasion === "" ? NO_OCCASION : reading.occasion);
  const day = venueDay(startsAt, timeZone);
  return (day === null ? occasion : `${occasion}, ${day}`).slice(0, MAX_EVENT_NAME_LENGTH);
}

/**
 * The name a person reads for an event: the title, trimmed, when it says
 * something and holds no email address; otherwise "<Occasion>, <the venue's
 * day>" ("Wedding, 14 March 2027"), "Event, …" with no occasion, and the
 * occasion alone when the event has no start. The occasion is the event's
 * own, else the one a title's " — <occasion>" names.
 */
export function eventNameFor(input: EventNameInput): string {
  const reading = readTitle(input.title);
  return reading.said ?? madeName(reading, input.eventType, input.startsAt, input.timeZone);
}

/** The fields of a stored event its shown name is made from. */
export interface NamedEvent {
  readonly name: string;
  readonly eventType: string | null;
  readonly startsAt: Date | string | null;
}

/**
 * A stored event's name when a person gave it; otherwise the name made from
 * its occasion and `day` (the occasion alone when `day` is null). Whether a
 * person gave it is decided here and nowhere else, so the shown name and the
 * title never disagree. Nobody did when the stored name says nothing of the
 * event (blank, the bare " — <occasion>", or holding an email address), or
 * when it is the very name eventNameFor makes for the event's start on the
 * venue's day: the name the API stored for it (createEventFor) and moves with
 * its day (syncEventStatus). A person who typed exactly those words cannot be
 * told from it, and is read the same way.
 */
function storedEventName(event: NamedEvent, timeZone: string, day: Date | string | null): string {
  const reading = readTitle(event.name);
  if (reading.said !== null && reading.said !== eventNameFor({ title: "", eventType: event.eventType, startsAt: event.startsAt, timeZone })) {
    return reading.said;
  }
  return madeName(reading, event.eventType, day, timeZone);
}

/**
 * The name to show for a stored event: the one a person gave it, or
 * eventNameFor's from its occasion and day. For display only: reads carry the
 * stored name as it is, and display never writes it. The API names an event
 * when it makes it and moves the day of a name it made; nothing else renames.
 */
export function eventDisplayName(event: NamedEvent, timeZone: string): string {
  return storedEventName(event, timeZone, event.startsAt);
}

/**
 * What a booking made for an existing event is titled: the name a person gave
 * the event, else its occasion alone ("Wedding", "Event"), never a day. A
 * booking keeps its title wherever it moves, and a day copied from the
 * event's name would go stale there (a client's proposed hold,
 * window-proposals.ts).
 */
export function eventTitleFor(event: NamedEvent, timeZone: string): string {
  return storedEventName(event, timeZone, null);
}
