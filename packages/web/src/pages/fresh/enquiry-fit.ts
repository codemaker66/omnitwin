import {
  TRADES_HALL_PUBLISHED_ROOM_NAMES,
  TRADES_HALL_ROOM_CAPACITIES,
  TRADES_HALL_WEDDING_PRICING,
  formatPriceGBP,
  type PublishedRoomSlug,
  type RoomCapacity,
} from "@omnitwin/types";

// -----------------------------------------------------------------------------
// enquiry-fit — the thinking half of the Enquiry Composer.
//
// Pure functions only: given an event shape, answer with room fit using the
// venue's published capacities, and compose the enquiry text. Every figure
// comes from trades-hall-venue-truth; every sentence template here is swept
// by the claim guard in the tests, including composed outputs. No
// availability claims — fit is arithmetic on published numbers, nothing more.
// -----------------------------------------------------------------------------

export type EnquiryEventKey = "wedding" | "dinner" | "conference" | "reception";

export interface EnquiryEventType {
  readonly key: EnquiryEventKey;
  readonly label: string;
  /** Which published capacity format this event is measured against. */
  readonly format: keyof RoomCapacity;
  /** Reads naturally after a number: "120 seated for dinner". */
  readonly formatPhrase: string;
}

export const ENQUIRY_EVENT_TYPES: readonly EnquiryEventType[] = [
  {
    key: "wedding",
    label: "Wedding",
    format: "dinner",
    formatPhrase: "seated for the wedding breakfast",
  },
  { key: "dinner", label: "Dinner", format: "dinner", formatPhrase: "seated for dinner" },
  {
    key: "conference",
    label: "Conference",
    format: "theatre",
    formatPhrase: "seated theatre style",
  },
  {
    key: "reception",
    label: "Drinks reception",
    format: "reception",
    formatPhrase: "standing with drinks",
  },
] as const;

/** Display names for every published room: the shared venue truth's names, so
 *  the page, its schema.org description and the public discovery endpoint
 *  name each room alike. */
export const ENQUIRY_ROOM_NAMES: Readonly<Record<PublishedRoomSlug, string>> = TRADES_HALL_PUBLISHED_ROOM_NAMES;

const ROOM_ORDER = Object.keys(ENQUIRY_ROOM_NAMES) as readonly PublishedRoomSlug[];

export interface RoomFit {
  readonly slug: PublishedRoomSlug;
  readonly name: string;
  readonly capacity: number;
  readonly fits: boolean;
}

export interface FitReport {
  readonly eventType: EnquiryEventType;
  readonly guests: number;
  /** Every room with its published capacity for this format, venue order. */
  readonly rooms: readonly RoomFit[];
  /** The snuggest room that fits — smallest adequate capacity, venue order
   *  breaking ties. Null when no single room holds the number. */
  readonly suggestion: RoomFit | null;
  /** The other rooms that also fit, beyond the suggestion. */
  readonly alsoFits: readonly RoomFit[];
  /** The largest published capacity for this format, for honest overflow. */
  readonly largest: RoomFit;
}

function enquiryEventType(eventKey: EnquiryEventKey): EnquiryEventType {
  const eventType =
    ENQUIRY_EVENT_TYPES.find((t) => t.key === eventKey) ?? ENQUIRY_EVENT_TYPES[0];
  if (eventType === undefined) throw new Error("no enquiry event types defined");
  return eventType;
}

export function fitReport(eventKey: EnquiryEventKey, guestsRaw: number): FitReport {
  const eventType = enquiryEventType(eventKey);
  const guests = Math.max(1, Math.round(guestsRaw));
  const rooms: RoomFit[] = ROOM_ORDER.map((slug) => {
    const capacity = TRADES_HALL_ROOM_CAPACITIES[slug][eventType.format];
    return { slug, name: ENQUIRY_ROOM_NAMES[slug], capacity, fits: capacity >= guests };
  });
  const fitting = [...rooms]
    .filter((room) => room.fits)
    .sort((a, b) => a.capacity - b.capacity);
  const suggestion = fitting[0] ?? null;
  const alsoFits = fitting.slice(1);
  const largest = rooms.reduce((top, room) => (room.capacity > top.capacity ? room : top));
  return { eventType, guests, rooms, suggestion, alsoFits, largest };
}

/** A name inside a sentence: "the Robert Adam Room", "the Maltmen". */
function nameInSentence(name: string): string {
  return name.replace(/^The /u, "the ");
}

/** The room a visitor came from: of a plan they were sent, or one whose own
 *  window they asked from. The answer treats both alike; the letter says which. */
export interface EnquiryRoom {
  readonly slug: PublishedRoomSlug;
  readonly from: "plan" | "asked";
}

/** The room they came from, as the report measures it. */
function ownRoomFit(report: FitReport, ownRoom: PublishedRoomSlug | null): RoomFit | undefined {
  return ownRoom === null ? undefined : report.rooms.find((room) => room.slug === ownRoom);
}

/** What a room is published for, before the visitor has given a number: it
 *  calls no number theirs. */
export function publishedForSentence(eventKey: EnquiryEventKey, room: PublishedRoomSlug): string {
  const { format, formatPhrase } = enquiryEventType(eventKey);
  return `${ENQUIRY_ROOM_NAMES[room]} is published for ${String(TRADES_HALL_ROOM_CAPACITIES[room][format])} ${formatPhrase}.`;
}

/** One sentence answering the visitor's numbers, from published figures. When
 *  they came from one room it answers for that room, the one their letter
 *  names and their enquiry is filed under, never for another. */
export function fitSentence(report: FitReport, ownRoom: PublishedRoomSlug | null = null): string {
  const { eventType, guests, suggestion, largest } = report;
  const who = `${String(guests)} ${eventType.formatPhrase}`;
  const shown = ownRoomFit(report, ownRoom);
  if (shown !== undefined) {
    const name = nameInSentence(shown.name);
    if (shown.capacity === guests) return `For ${who}, ${name} holds exactly your number — published capacity ${String(shown.capacity)}.`;
    if (shown.fits) return `For ${who}, ${name} holds your number — published capacity ${String(shown.capacity)}.`;
    return `For ${who}, ${name} is published for ${String(shown.capacity)}, fewer than your number.`;
  }
  if (suggestion === null) {
    return `For ${who}, no single room reaches that number — ${largest.name} is the largest published at ${String(largest.capacity)}. Speak with the team about larger evenings.`;
  }
  if (suggestion.capacity === guests) {
    return `For ${who}, ${suggestion.name} holds exactly your number — published capacity ${String(suggestion.capacity)}.`;
  }
  return `For ${who}, ${suggestion.name} is the right scale — published capacity ${String(suggestion.capacity)}.`;
}

/** "The Saloon (60), The Reception Room (60) and The Grand Hall (180)". */
function roomList(rooms: readonly RoomFit[]): string {
  const names = rooms.map((r) => `${r.name} (${String(r.capacity)})`);
  return names.length === 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`;
}

/** The quieter second line: what else would hold them. Empty when nothing.
 *  When they came from one room it names the other rooms that would, snuggest
 *  first; when none would and their own room does not, it says so. */
export function alsoFitsSentence(report: FitReport, ownRoom: PublishedRoomSlug | null = null): string {
  const shown = ownRoomFit(report, ownRoom);
  if (shown === undefined) {
    return report.alsoFits.length === 0 ? "" : `${roomList(report.alsoFits)} would also hold you.`;
  }
  const others = [report.suggestion, ...report.alsoFits]
    .filter((room): room is RoomFit => room !== null && room.slug !== shown.slug);
  if (others.length > 0) return `${roomList(others)} would ${shown.fits ? "also " : ""}hold you.`;
  if (shown.fits) return "";
  return shown.slug === report.largest.slug
    ? "No room is published for more. Speak with the team about larger evenings."
    : `No single room reaches that number — ${nameInSentence(report.largest.name)} is the largest published at ${String(report.largest.capacity)}. Speak with the team about larger evenings.`;
}

/** Published wedding room-hire band for the chosen year, or null when the
 *  venue has published no rates that far out — never extrapolate. */
export function weddingRateLine(year: number | null): string | null {
  if (year === null) return null;
  const season = TRADES_HALL_WEDDING_PRICING.seasons.find((s) =>
    s.years === "2027/28" ? year === 2027 || year === 2028 : s.years === String(year),
  );
  if (season === undefined) return null;
  const prices = season.rates.map((r) => r.priceGBP);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return `Published ${season.years} wedding room hire runs ${formatPriceGBP(min)}–${formatPriceGBP(max)} by package.`;
}

/** Wedding packages are published for up to 180 guests — say so when asked
 *  for more, rather than letting the rate line imply otherwise. */
export function weddingScopeNote(guests: number): string | null {
  return guests > 180
    ? "Published wedding packages cover up to 180 guests — beyond that, talk to the team."
    : null;
}

export interface EnquiryDraft {
  /** The occasion, or null when the visitor has chosen none. */
  readonly eventKey: EnquiryEventKey | null;
  /** The number of guests, or null when the visitor has given none. */
  readonly guests: number | null;
  /** ISO date (yyyy-mm-dd) from the date input, or empty when undecided. */
  readonly dateISO: string;
  /** The room they came from, when they came from one and keep it. */
  readonly room?: EnquiryRoom | null;
  /** The Craft the quiz drew ("The Maltmen"), when they ask to be introduced to it. */
  readonly craft?: string | null;
}

export function prettyEnquiryDate(dateISO: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (match === null) return null;
  const [, y, m, d] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(date);
}

export function enquiryYear(dateISO: string): number | null {
  const match = /^(\d{4})-/.exec(dateISO);
  return match === null ? null : Number(match[1]);
}

export interface ComposedEnquiry {
  readonly subject: string;
  readonly body: string;
}

/** What the letter says of the numbers and the date: each as it was given, or
 *  named as still open. */
function numbersAndDate(guests: number | null, when: string | null): string {
  if (guests !== null) return `${String(guests)} guests, ${when === null ? "date still open" : `on ${when}`}`;
  return when === null ? "guest numbers and date still open" : `on ${when}, guest numbers still open`;
}

/** The letter's line about a room, or null when it has none to say. A letter
 *  about the room they came from names that room and no other, and says so when
 *  their numbers are beyond it. That they have been looking at a plan is true
 *  for whoever drew it as much as for whoever was sent it; somebody who asked
 *  from the room's own window has seen no plan, and asks about the room.
 *  Without such a room the numbers suggest one, and only an occasion and a
 *  count together are numbers to measure (`report` is null until both are
 *  given). */
function roomLine(report: FitReport | null, room: EnquiryRoom | null): string | null {
  if (room !== null) {
    const name = nameInSentence(ENQUIRY_ROOM_NAMES[room.slug]);
    const named = room.from === "plan" ? `We've been looking at a plan of ${name}.` : `We'd like to ask about ${name}.`;
    return report !== null && ownRoomFit(report, room.slug)?.fits === false
      ? `${named} We know we're beyond its published capacity and would value your advice.`
      : named;
  }
  if (report === null) return null;
  return report.suggestion === null
    ? "We know we're beyond a single room's published capacity and would value your advice."
    : `${report.suggestion.name} looks the right scale for our numbers.`;
}

/** The enquiry, written out — visible on the page before it is sent, and
 *  copyable. It says what the visitor gave and names what is still open: no
 *  occasion, number or date is written that they did not give. Somebody who
 *  asks to be introduced to a Craft asks for that first, and for nothing else
 *  while nothing about an event is given. T-616 dropped the third field, a
 *  mailto href: the composer posts to /public/enquiries now, and a link that
 *  opened the visitor's own mail app beside the send button was a second way
 *  out of the page which left no row in `enquiries` for the team to answer
 *  from. */
export function composeEnquiry(draft: EnquiryDraft): ComposedEnquiry {
  const { eventKey, guests, room = null, craft = null } = draft;
  const occasion = eventKey === null ? null : enquiryEventType(eventKey).label;
  const when = prettyEnquiryDate(draft.dateISO);
  const introduction = craft === null ? [] : [`Could you introduce me to ${nameInSentence(craft)}?`, ""];
  if (craft !== null && occasion === null && guests === null && when === null && room === null) {
    return {
      subject: "Enquiry — an introduction",
      body: ["Hello,", "", ...introduction, "Thank you,"].join("\n"),
    };
  }
  const about = occasion === null
    ? guests === null ? null : `${String(guests)} guests`
    : guests === null ? occasion : `${occasion} for ${String(guests)}`;
  const known = [about, when].filter((part) => part !== null).join(", ");
  const subject = known === "" ? "Enquiry" : `Enquiry — ${known}`;
  const aboutRoom = roomLine(
    eventKey === null || guests === null ? null : fitReport(eventKey, guests),
    room,
  );
  const body = [
    "Hello,",
    "",
    ...introduction,
    `${craft === null ? "We're" : "We're also"} considering Trades Hall for ${
      occasion === null ? "an event" : `a ${occasion.toLowerCase()}`
    } — ${numbersAndDate(guests, when)}.`,
    ...(aboutRoom === null ? [] : [aboutRoom]),
    "",
    "Could you tell us about availability and next steps?",
    "",
    "Thank you,",
  ].join("\n");
  return { subject, body };
}

/** Everything this module can say, for the page's claim-guard sweep —
 *  static labels plus composed samples across the fit boundaries. */
export function allEnquiryFitCopy(): readonly string[] {
  const samples: string[] = [];
  for (const type of ENQUIRY_EVENT_TYPES) {
    for (const guests of [2, 40, 60, 61, 120, 180, 250, 400]) {
      const report = fitReport(type.key, guests);
      samples.push(fitSentence(report), alsoFitsSentence(report));
      const composed = composeEnquiry({ eventKey: type.key, guests, dateISO: "2027-03-14" });
      samples.push(composed.subject, composed.body);
    }
  }
  // Each occasion and none, with and without a number, a date, a room (come to
  // in either way) and a Craft.
  const ownRooms: readonly (EnquiryRoom | null)[] = [
    ...ROOM_ORDER.flatMap((slug) => [{ slug, from: "plan" }, { slug, from: "asked" }] as const),
    null,
  ];
  for (const eventKey of [...ENQUIRY_EVENT_TYPES.map((type) => type.key), null]) {
    for (const guests of [120, null]) {
      for (const dateISO of ["2027-03-14", ""]) {
        for (const room of ownRooms) {
          for (const craft of ["The Maltmen", null]) {
            const composed = composeEnquiry({ eventKey, guests, dateISO, room, craft });
            samples.push(composed.subject, composed.body);
          }
        }
      }
    }
  }
  const rateLines = [2026, 2027, 2028]
    .map((year) => weddingRateLine(year))
    .filter((line): line is string => line !== null);
  for (const slug of ROOM_ORDER) {
    for (const type of ENQUIRY_EVENT_TYPES) {
      for (const guests of [40, 60, 61, 150, 250, 400]) {
        const report = fitReport(type.key, guests);
        samples.push(fitSentence(report, slug), alsoFitsSentence(report, slug));
        samples.push(composeEnquiry({ eventKey: type.key, guests, dateISO: "", room: { slug, from: "plan" } }).body);
      }
    }
  }
  for (const slug of ROOM_ORDER) {
    for (const type of ENQUIRY_EVENT_TYPES) samples.push(publishedForSentence(type.key, slug));
  }
  const scopeNote = weddingScopeNote(200);
  return [
    ...Object.values(ENQUIRY_ROOM_NAMES),
    ...ENQUIRY_EVENT_TYPES.flatMap((t) => [t.label, t.formatPhrase]),
    ...samples.filter((s) => s !== ""),
    ...rateLines,
    ...(scopeNote === null ? [] : [scopeNote]),
  ];
}
