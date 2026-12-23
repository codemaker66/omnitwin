import { and, asc, eq, gt, inArray, isNull, lt } from "drizzle-orm";
import {
  CAPACITY_FORMATS,
  FloorPlanOutlineSchema,
  PUBLIC_DAY_STATUS_WORDING,
  PUBLIC_ROOM_ASK_THE_TEAM,
  PUBLIC_ROOM_ASK_THE_TEAM_WORDING,
  ROOM_BLOCKING_BOOKING_KINDS,
  ROOM_OPTION_BOOKING_KINDS,
  TRADES_HALL_DATABASE_VENUE_SLUG,
  TRADES_HALL_PUBLIC_PROFILE,
  addRotaDays,
  bookingRoomStatus,
  formatPublishedAddress,
  publicDayStatus,
  publicRoomAnswer,
  publishedRoomCapacity,
  resolveRotaTimeZone,
  rotaInstant,
  rotaLocalDate,
  type FloorPlanPoint,
  type PublicDayStatus,
  type PublicVenueProfile,
  type PublishedPostalAddress,
} from "@omnitwin/types";
import { bookings, forwardBookChecks, spaces, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";

// ---------------------------------------------------------------------------
// Public venue discovery (T-649) — what AI assistants may read about a venue.
//
// Blake's decisions, 8 October 2026: "Yes, read-only" — "Public: venue facts,
// room capacities from venue records, and free/busy dates only (no client
// names). Enquiries still go through staff." — and, for a date carrying only a
// provisional hold, "Say 'held, enquire'": "A third answer, matching how your
// staff reply: someone has an option, and a second option may be possible.
// It reveals that a hold exists, not who holds it." This module is that
// boundary:
//
//   - Only venues in PUBLIC_DISCOVERY_VENUES exist here. Every other tenant is
//     indistinguishable from a venue that does not exist.
//   - A room's dates are described only while the venue's record stands that
//     the room's whole forward book is on the Diary (Blake, 17 October 2026:
//     "hide date status until checked"; routes/forward-book.ts). Every other
//     room answers "ask_the_team", with no date status at all, and its
//     bookings are not read for the answer.
//   - Bookings are read as (room, kind, start, end) of the live kinds that
//     make a room busy (confirmed bookings, the venue's own blocks) or held
//     (provisional options), and nothing else: no title, client, event, owner,
//     note, rank, decision date or count ever leaves the query, so none can
//     reach a response. Each date answers only "busy", "held" or
//     "no_booking_on_our_diary_team_confirms" — never a bare "free": the
//     Diary does not yet hold every booking a venue has taken, so an empty
//     Diary day says so itself (fix-first item 4, 16 October 2026).
//   - Capacities are the venue's published figures with their provenance, or
//     null with a "not published" note. Nothing is estimated.
//   - Reads are cached for a few minutes (the forward-book records for one),
//     so public traffic costs at most a few small queries per venue per cache
//     period.
// ---------------------------------------------------------------------------

/** The venues opted into public discovery, by DATABASE slug. Adding one is a
 *  reviewed code change: the venue must have agreed. Trades Hall is here on
 *  Blake's decision of 8 October 2026; the venue's own agreement is not
 *  recorded, so nothing served claims it (trust check, 28 October 2026). */
export const PUBLIC_DISCOVERY_VENUES: readonly PublicVenueProfile[] = [TRADES_HALL_PUBLIC_PROFILE];

/** The longest range one availability request may cover. */
export const AVAILABILITY_MAX_SPAN_DAYS = 92;
/** How far ahead availability may be asked about, from the venue's today. */
export const AVAILABILITY_HORIZON_DAYS = 730;
/** How long a venue's rooms and busy/held times are reused before re-reading. */
export const PUBLIC_DISCOVERY_CACHE_TTL_MS = 5 * 60_000;
/** How long the venue's forward-book records are reused: short, so a record
 *  that a manager clears hides the room's dates within a minute (the staff
 *  screen says so). */
export const PUBLIC_FORWARD_BOOK_CACHE_TTL_MS = 60_000;
/** The Diary's operational day starts at 04:00 venue-local time
 *  (routes/room-layout-timeline.ts), so an evening that runs past midnight
 *  belongs to the date it started on. Public dates follow the same rule. */
export const VENUE_DAY_START_MINUTE = 4 * 60;
/** A defensive ceiling on busy/held rows per read; far above any venue's two
 *  years. Exceeding it fails the request rather than answer from part of it. */
const ROOM_INTERVAL_ROW_LIMIT = 50_000;

/** The kinds the availability read loads: those that make a date busy or held. */
const ROOM_STATUS_KINDS = [...ROOM_BLOCKING_BOOKING_KINDS, ...ROOM_OPTION_BOOKING_KINDS];

export const VENUE_NOT_AVAILABLE_MESSAGE = "That venue's public information is not available.";
const TEMPORARILY_UNAVAILABLE_MESSAGE =
  "The venue's information could not be read just now. Please try again shortly, or contact the venue team directly.";

// ---------------------------------------------------------------------------
// Records and the store that reads them
// ---------------------------------------------------------------------------

export interface PublicRoomRecord {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  /** Numeric columns arrive as decimal strings. */
  readonly widthM: string;
  readonly lengthM: string;
  readonly heightM: string;
  readonly floorPlanOutline: unknown;
}

export interface PublicVenueRecord {
  readonly id: string;
  readonly slug: string;
  readonly timeZone: string;
  readonly rooms: readonly PublicRoomRecord[];
}

/** When a room is busy (confirmed or closed) or held (a provisional option),
 *  and nothing else about who or why. */
export interface RoomInterval {
  readonly spaceId: string;
  readonly effect: "busy" | "held";
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/** A standing record that a room's whole forward book is on the Diary: the
 *  room and when, and nothing about who recorded it or why. */
export interface ForwardBookStanding {
  readonly spaceId: string;
  readonly recordedAt: Date;
}

export interface PublicDiscoveryStore {
  loadVenue(slug: string): Promise<PublicVenueRecord | null>;
  /** Busy and held intervals overlapping [from, to), half-open as the Diary
   *  reads, from live bookings only. */
  loadRoomIntervals(venueId: string, from: Date, to: Date): Promise<readonly RoomInterval[]>;
  /** The venue's standing forward-book records, one per room at most. */
  loadForwardBookStanding(venueId: string): Promise<readonly ForwardBookStanding[]>;
}

export function drizzlePublicDiscoveryStore(db: Database): PublicDiscoveryStore {
  return {
    async loadVenue(slug) {
      const [venue] = await db
        .select({ id: venues.id, slug: venues.slug, timeZone: venues.timezone })
        .from(venues)
        // A test venue is never told to an assistant or a search engine, even
        // one made under an allowlisted slug.
        .where(and(eq(venues.slug, slug), isNull(venues.deletedAt), isNull(venues.testMailTo)))
        .limit(1);
      if (venue === undefined) return null;
      const rooms = await db
        .select({
          id: spaces.id,
          slug: spaces.slug,
          name: spaces.name,
          widthM: spaces.widthM,
          lengthM: spaces.lengthM,
          heightM: spaces.heightM,
          floorPlanOutline: spaces.floorPlanOutline,
        })
        .from(spaces)
        .where(and(eq(spaces.venueId, venue.id), isNull(spaces.deletedAt)))
        .orderBy(asc(spaces.sortOrder), asc(spaces.name), asc(spaces.id));
      return { ...venue, rooms };
    },
    async loadRoomIntervals(venueId, from, to) {
      // Room, kind, liveness and times only, by construction: the public read
      // cannot carry a title, client, owner, note, rank or decision date
      // because it never selects one. The SQL keeps live rows of the busy and
      // held kinds; bookingRoomStatus then applies the same shared rule again,
      // so the database filter and the rule cannot drift apart.
      const rows = await db
        .select({
          spaceId: bookings.spaceId,
          kind: bookings.kind,
          status: bookings.status,
          deletedAt: bookings.deletedAt,
          startsAt: bookings.startsAt,
          endsAt: bookings.endsAt,
        })
        .from(bookings)
        .where(and(
          eq(bookings.venueId, venueId),
          isNull(bookings.deletedAt),
          eq(bookings.status, "active"),
          inArray(bookings.kind, ROOM_STATUS_KINDS),
          lt(bookings.startsAt, to),
          gt(bookings.endsAt, from),
        ))
        .orderBy(asc(bookings.startsAt), asc(bookings.id))
        .limit(ROOM_INTERVAL_ROW_LIMIT + 1);
      if (rows.length > ROOM_INTERVAL_ROW_LIMIT) {
        throw new Error("Room interval read exceeded its ceiling");
      }
      const intervals: RoomInterval[] = [];
      for (const row of rows) {
        const effect = bookingRoomStatus(row);
        if (effect !== null) intervals.push({ spaceId: row.spaceId, effect, startsAt: row.startsAt, endsAt: row.endsAt });
      }
      return intervals;
    },
    async loadForwardBookStanding(venueId) {
      // The room and the time only: who recorded it and their note are staff
      // facts and never leave the venue's own screens.
      const rows = await db
        .select({ spaceId: forwardBookChecks.spaceId, recordedAt: forwardBookChecks.recordedAt })
        .from(forwardBookChecks)
        .where(and(eq(forwardBookChecks.venueId, venueId), isNull(forwardBookChecks.clearedAt)));
      return rows;
    },
  };
}

// ---------------------------------------------------------------------------
// Dates — the venue's calendar, read through the shared venue-clock helpers
// ---------------------------------------------------------------------------

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

/** A real YYYY-MM-DD calendar date (no 30 February). */
export function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year = 0, month = 0, day = 0] = value.split("-").map(Number);
  if (year < 1970 || year > 9999) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

/** Inclusive count of dates from `from` to `to` (both YYYY-MM-DD). */
export function inclusiveDayCount(from: string, to: string): number {
  const [fy = 0, fm = 1, fd = 1] = from.split("-").map(Number);
  const [ty = 0, tm = 1, td = 1] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000) + 1;
}

/** The instants a venue date covers: 04:00 that day to 04:00 the next, on the
 *  venue's clock — 23 or 25 hours long across a clock change. */
export function venueDayWindow(date: string, timeZone: string): { readonly startMs: number; readonly endMs: number } {
  return {
    startMs: rotaInstant(date, VENUE_DAY_START_MINUTE, timeZone),
    endMs: rotaInstant(addRotaDays(date, 1), VENUE_DAY_START_MINUTE, timeZone),
  };
}

export type DayStatus = PublicDayStatus;

/** Free, held or busy for each date, for one room, from the intervals that
 *  overlap the date's window (half-open: touching edges do not overlap).
 *  Busy beats held beats free (publicDayStatus in @omnitwin/types). */
export function roomDayStatuses(
  intervals: readonly RoomInterval[],
  dates: readonly string[],
  timeZone: string,
): Record<string, DayStatus> {
  const statuses: Record<string, DayStatus> = {};
  for (const date of dates) {
    const { startMs, endMs } = venueDayWindow(date, timeZone);
    statuses[date] = publicDayStatus(
      intervals
        .filter((interval) => interval.startsAt.getTime() < endMs && interval.endsAt.getTime() > startMs)
        .map((interval) => interval.effect),
    );
  }
  return statuses;
}

// ---------------------------------------------------------------------------
// Rooms — measured record plus published capacities
// ---------------------------------------------------------------------------

/** Area of a simple polygon in square metres (shoelace), or null if the
 *  outline is not a valid floor plan. */
export function floorAreaM2(outline: unknown): number | null {
  const parsed = FloorPlanOutlineSchema.safeParse(outline);
  if (!parsed.success) return null;
  const points: readonly FloorPlanPoint[] = parsed.data;
  let twiceArea = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    if (current === undefined || next === undefined) return null;
    twiceArea += current.x * next.y - next.x * current.y;
  }
  const area = Math.abs(twiceArea) / 2;
  return area > 0 ? Math.round(area * 10) / 10 : null;
}

function metres(value: string): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** What public discovery states as a room's floor size: metres, and square metres. */
export interface PublicRoomSize {
  readonly widthM: number | null;
  readonly lengthM: number | null;
  readonly floorAreaM2: number | null;
}

/**
 * THE ONE PLACE that decides what public discovery says about the size of a
 * room whose stored row is its planning floor rather than a size to publish.
 * Blake chose to keep today's figures (4 December 2026; T-793, D1 in T-773's
 * design), which is what these entries hold.
 *
 * Until T-773's data release, each of Trades Hall's three shaped rooms was
 * stored as the rectangle of its published size, and discovery published that
 * row: its width and length, and the area of its outline. The release stores
 * each room's drawn floor instead (Saloon 13.10 x 6.90, Reception Room
 * 9.60 x 12.00, Robert Adam Room 11.40 x 12.70), so publishing the row would
 * change what AI assistants are told as a side effect of a planning fix. These
 * entries keep the figures discovery published before it, exactly: each is
 * what describeRoom gave for the room's seed row (a test pins them to it).
 * Height is still the row's, which the release does not change.
 *
 * Changing that decision is a change here alone. To publish the venue's own
 * record, the entries take their figures from TRADES_HALL_ROOM_DIMENSIONS (the
 * Reception Room's size withheld, so null; area only where the venue publishes
 * one); to publish the planning floor, the entries go and the rows speak.
 *
 * Keyed by DATABASE venue slug, then room slug: another venue's room of the
 * same name or slug is described from its own row.
 */
export const PUBLISHED_ROOM_SIZES: Readonly<Record<string, Readonly<Record<string, PublicRoomSize>>>> = {
  [TRADES_HALL_DATABASE_VENUE_SLUG]: {
    saloon: { widthM: 12, lengthM: 7, floorAreaM2: 84 },
    "reception-room": { widthM: 13.4, lengthM: 11.2, floorAreaM2: 150.1 },
    "robert-adam-room": { widthM: 9.7, lengthM: 5.6, floorAreaM2: 54.3 },
  },
};

/** The size discovery states for a room: its venue's recorded entry (PUBLISHED_ROOM_SIZES), else its row's. */
export function publicRoomSize(venueSlug: string, room: PublicRoomRecord): PublicRoomSize {
  const venue = Object.prototype.hasOwnProperty.call(PUBLISHED_ROOM_SIZES, venueSlug) ? PUBLISHED_ROOM_SIZES[venueSlug] : undefined;
  const recorded = venue !== undefined && Object.prototype.hasOwnProperty.call(venue, room.slug) ? venue[room.slug] : undefined;
  if (recorded !== undefined) return recorded;
  return { widthM: metres(room.widthM), lengthM: metres(room.lengthM), floorAreaM2: floorAreaM2(room.floorPlanOutline) };
}

export interface PublicCapacity {
  readonly layout: string;
  readonly label: string;
  readonly description: string;
  /** The venue's published figure, or null where none is published. */
  readonly maxGuests: number | null;
  readonly note: string | null;
}

export interface PublicRoomDescription {
  readonly slug: string;
  readonly name: string;
  readonly dimensions: {
    readonly widthM: number | null;
    readonly lengthM: number | null;
    readonly heightM: number | null;
    readonly floorAreaM2: number | null;
  };
  readonly capacities: readonly PublicCapacity[];
  readonly capacitySource: {
    readonly publishedBy: string;
    readonly statement: string;
    readonly url: string;
  } | null;
}

export interface PublicVenueDescription {
  readonly venue: {
    readonly slug: string;
    readonly name: string;
    readonly alternateName: string;
    readonly address: PublishedPostalAddress & { readonly text: string };
    readonly timeZone: string;
    readonly officialWebsite: string;
    readonly venviewerPage: string;
  };
  readonly rooms: readonly PublicRoomDescription[];
  readonly notes: {
    readonly dimensions: string;
    readonly capacities: string;
    readonly availability: string;
    readonly enquiries: string;
  };
}

const NOT_PUBLISHED_NOTE =
  "Not published: the venue has not published a capacity for this room in this layout. Ask the venue team.";

export function describeRoom(profile: PublicVenueProfile, room: PublicRoomRecord): PublicRoomDescription {
  const published = publishedRoomCapacity(profile, room.slug);
  const size = publicRoomSize(profile.dbSlug, room);
  return {
    slug: room.slug,
    name: room.name,
    dimensions: {
      widthM: size.widthM,
      lengthM: size.lengthM,
      heightM: metres(room.heightM),
      floorAreaM2: size.floorAreaM2,
    },
    capacities: CAPACITY_FORMATS.map((format) => {
      const figure = published === null ? null : published[format.key];
      return {
        layout: format.key,
        label: format.label,
        description: format.description,
        maxGuests: figure,
        note: figure === null ? NOT_PUBLISHED_NOTE : null,
      };
    }),
    capacitySource: published === null
      ? null
      : { publishedBy: profile.name, statement: profile.capacityProvenance, url: profile.officialWebsite },
  };
}

export function describeVenue(profile: PublicVenueProfile, record: PublicVenueRecord): PublicVenueDescription {
  return {
    venue: {
      slug: profile.dbSlug,
      name: profile.name,
      alternateName: profile.alternateName,
      address: { ...profile.address, text: formatPublishedAddress(profile.address) },
      timeZone: resolveRotaTimeZone(record.timeZone),
      officialWebsite: profile.officialWebsite,
      venviewerPage: profile.venviewerUrl,
    },
    rooms: record.rooms.map((room) => describeRoom(profile, room)),
    notes: {
      dimensions:
        // True for every room: most rooms' figures are their stored row and its outline's area; Trades Hall's
        // three shaped rooms keep the figures their records gave before they were redrawn (PUBLISHED_ROOM_SIZES,
        // T-793), which the note says.
        "Room dimensions and floor areas are the venue's room records in Venviewer, in metres and square metres; for a few rooms, the figures those records gave before the room was redrawn.",
      capacities:
        "Capacities are only the venue's own published figures, cited with their source. A layout without one is null and marked not published; final numbers depend on the layout agreed with the venue team.",
      availability: "Use check_availability. For a room whose diary the venue team has confirmed holds every booking it has, it says what Venviewer's diary holds for each date: booked, held, or nothing on our diary (which the venue team confirms). For any other room it says to ask the venue team, and nothing about its dates. It never shows who has booked or holds a date, or why.",
      enquiries: "Use how_to_enquire. Enquiries go to the venue team; nothing here can hold or book a date.",
    },
  };
}

// ---------------------------------------------------------------------------
// Enquiries — the staff path, described
// ---------------------------------------------------------------------------

export interface EnquiryGuide {
  readonly venue: string;
  readonly name: string;
  readonly enquiryUrl: string;
  readonly howItWorks: string;
  readonly include: readonly string[];
  readonly otherWays: {
    readonly telephone: string;
    readonly email: string;
    readonly officialWebsite: string;
  };
}

export function enquiryGuide(profile: PublicVenueProfile): EnquiryGuide {
  return {
    venue: profile.dbSlug,
    name: profile.name,
    enquiryUrl: profile.enquiryUrl,
    howItWorks:
      "Enquiries go to the venue's own events team, who reply directly. This service cannot send an enquiry, hold a date or make a booking: nothing is reserved until the team confirms it with you.",
    include: [
      "The occasion: for example a wedding, dinner, conference or drinks reception.",
      "Your preferred date, and any alternative dates.",
      "Roughly how many guests.",
      "The room you have in mind, if any (get_venue lists them).",
      "Your name and email address, and a phone number if you would like a call.",
    ],
    otherWays: {
      telephone: profile.telephone,
      email: profile.email,
      officialWebsite: profile.officialWebsite,
    },
  };
}

// ---------------------------------------------------------------------------
// The service: allowlist, cache, availability
// ---------------------------------------------------------------------------

export type DiscoveryOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/** Every public answer says when it was true: `asOf` is when the facts in it
 *  were read (the venue's rooms, its diary) or, for the venue's published
 *  contact details, when the answer was given. */
export type Dated<T> = T & { readonly asOf: string };

export interface AvailabilityRequest {
  readonly venue: string;
  readonly from: string;
  readonly to: string;
  readonly room?: string | undefined;
}

/** One room's answer: its dates, while the venue's forward-book record for it
 *  stands, or "ask the team" and nothing about its dates. */
export type RoomAvailability =
  | {
    readonly room: string;
    readonly name: string;
    readonly answer: "dates";
    /** When the venue team recorded that this room's whole forward book is
     *  on the diary. */
    readonly diaryCheckedAt: string;
    readonly days: Readonly<Record<string, DayStatus>>;
  }
  | {
    readonly room: string;
    readonly name: string;
    readonly answer: typeof PUBLIC_ROOM_ASK_THE_TEAM;
  };

export interface AvailabilityReport {
  readonly venue: string;
  readonly timeZone: string;
  readonly from: string;
  readonly to: string;
  /** When the facts in this answer were read: the venue's forward-book
   *  records and, when any room shows dates, its diary; the older of the two. */
  readonly asOf: string;
  readonly dayRule: string;
  readonly meaning: Readonly<Record<DayStatus | typeof PUBLIC_ROOM_ASK_THE_TEAM, string>>;
  readonly rooms: readonly RoomAvailability[];
  readonly enquire: string;
  readonly telephone: string;
  readonly email: string;
}

interface CacheEntry<T> {
  readonly loadedAtMs: number;
  readonly value: Promise<T>;
}

interface IntervalWindow {
  readonly fromMs: number;
  readonly toMs: number;
  readonly intervals: readonly RoomInterval[];
}

export interface PublicDiscoveryOptions {
  readonly store: PublicDiscoveryStore;
  readonly venues?: readonly PublicVenueProfile[];
  readonly now?: () => number;
  readonly cacheTtlMs?: number;
  /** How long forward-book records are reused; PUBLIC_FORWARD_BOOK_CACHE_TTL_MS by default. */
  readonly forwardBookCacheTtlMs?: number;
  /** Told when a read fails; the caller sees only a plain message. */
  readonly onReadError?: (error: unknown) => void;
}

export class PublicDiscovery {
  readonly venues: readonly PublicVenueProfile[];
  private readonly store: PublicDiscoveryStore;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly forwardBookTtlMs: number;
  private readonly onReadError: (error: unknown) => void;
  private readonly venueCache = new Map<string, CacheEntry<PublicVenueRecord | null>>();
  private readonly intervalCache = new Map<string, CacheEntry<IntervalWindow>>();
  private readonly forwardBookCache = new Map<string, CacheEntry<readonly ForwardBookStanding[]>>();

  constructor(options: PublicDiscoveryOptions) {
    this.venues = options.venues ?? PUBLIC_DISCOVERY_VENUES;
    if (this.venues.length === 0) throw new Error("Public discovery needs at least one opted-in venue");
    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.ttlMs = options.cacheTtlMs ?? PUBLIC_DISCOVERY_CACHE_TTL_MS;
    this.forwardBookTtlMs = options.forwardBookCacheTtlMs ?? PUBLIC_FORWARD_BOOK_CACHE_TTL_MS;
    this.onReadError = options.onReadError ?? (() => undefined);
  }

  /** The opted-in profile for a DATABASE slug; undefined for anything else. */
  profile(slug: string): PublicVenueProfile | undefined {
    return this.venues.find((venue) => venue.dbSlug === slug);
  }

  async describe(slug: string): Promise<DiscoveryOutcome<Dated<PublicVenueDescription>>> {
    const profile = this.profile(slug);
    if (profile === undefined) return { ok: false, message: VENUE_NOT_AVAILABLE_MESSAGE };
    try {
      const { value: record, loadedAtMs } = await this.cached(this.venueCache, slug, () => this.store.loadVenue(slug));
      if (record === null) return { ok: false, message: VENUE_NOT_AVAILABLE_MESSAGE };
      return { ok: true, value: { ...describeVenue(profile, record), asOf: new Date(loadedAtMs).toISOString() } };
    } catch (error) {
      this.onReadError(error);
      return { ok: false, message: TEMPORARILY_UNAVAILABLE_MESSAGE };
    }
  }

  guide(slug: string): DiscoveryOutcome<Dated<EnquiryGuide>> {
    const profile = this.profile(slug);
    return profile === undefined
      ? { ok: false, message: VENUE_NOT_AVAILABLE_MESSAGE }
      : { ok: true, value: { ...enquiryGuide(profile), asOf: new Date(this.now()).toISOString() } };
  }

  async availability(request: AvailabilityRequest): Promise<DiscoveryOutcome<AvailabilityReport>> {
    const profile = this.profile(request.venue);
    if (profile === undefined) return { ok: false, message: VENUE_NOT_AVAILABLE_MESSAGE };
    try {
      const { value: record } = await this.cached(this.venueCache, request.venue, () => this.store.loadVenue(request.venue));
      if (record === null) return { ok: false, message: VENUE_NOT_AVAILABLE_MESSAGE };
      const timeZone = resolveRotaTimeZone(record.timeZone);
      const nowMs = this.now();
      const today = rotaLocalDate(nowMs, timeZone);
      const horizon = addRotaDays(today, AVAILABILITY_HORIZON_DAYS);
      if (request.from < today) {
        return { ok: false, message: `"from" must be today (${today}, venue time) or later.` };
      }
      if (request.to > horizon) {
        return {
          ok: false,
          message: `"to" can be at most ${String(AVAILABILITY_HORIZON_DAYS)} days ahead (${horizon}); the venue team can advise on later dates.`,
        };
      }
      const rooms = request.room === undefined
        ? record.rooms
        : record.rooms.filter((room) => room.slug === request.room);
      if (rooms.length === 0) {
        const known = record.rooms.map((room) => `${room.slug} (${room.name})`).join(", ");
        return { ok: false, message: `There is no room "${request.room ?? ""}" at this venue. Rooms: ${known}.` };
      }

      // Which rooms' dates may be described at all: only those whose
      // forward-book record stands. Read on a short cache, so a cleared
      // record hides the room's dates within a minute.
      const { value: standing, loadedAtMs: standingReadAtMs } = await this.cached(
        this.forwardBookCache,
        record.id,
        () => this.store.loadForwardBookStanding(record.id),
        undefined,
        this.forwardBookTtlMs,
      );
      const checkedAt = new Map(standing.map((entry) => [entry.spaceId, entry.recordedAt]));
      const shown = rooms.filter((room) => publicRoomAnswer(checkedAt.get(room.id)) === "dates");

      // The diary is read only when some room shows its dates. One cached
      // read covers every date a request may ask about: yesterday through the
      // horizon (plus a day), so the cache stays one entry per venue whatever
      // ranges callers choose.
      let window: IntervalWindow | null = null;
      let diaryReadAtMs: number | null = null;
      if (shown.length > 0) {
        const windowFrom = venueDayWindow(addRotaDays(today, -1), timeZone).startMs;
        const windowTo = venueDayWindow(addRotaDays(horizon, 1), timeZone).endMs;
        const requestFrom = venueDayWindow(request.from, timeZone).startMs;
        const requestTo = venueDayWindow(request.to, timeZone).endMs;
        const read = await this.cached(
          this.intervalCache,
          record.id,
          async () => ({
            fromMs: windowFrom,
            toMs: windowTo,
            intervals: await this.store.loadRoomIntervals(record.id, new Date(windowFrom), new Date(windowTo)),
          }),
          (cached) => cached.fromMs <= requestFrom && cached.toMs >= requestTo,
        );
        window = read.value;
        diaryReadAtMs = read.loadedAtMs;
      }

      const dates: string[] = [];
      for (let date = request.from; date <= request.to; date = addRotaDays(date, 1)) dates.push(date);

      const answers: RoomAvailability[] = rooms.map((room): RoomAvailability => {
        const recordedAt = checkedAt.get(room.id);
        if (window === null || recordedAt === undefined) {
          return { room: room.slug, name: room.name, answer: PUBLIC_ROOM_ASK_THE_TEAM };
        }
        return {
          room: room.slug,
          name: room.name,
          answer: "dates",
          diaryCheckedAt: recordedAt.toISOString(),
          days: roomDayStatuses(window.intervals.filter((interval) => interval.spaceId === room.id), dates, timeZone),
        };
      });

      return {
        ok: true,
        value: {
          venue: profile.dbSlug,
          timeZone,
          from: request.from,
          to: request.to,
          asOf: new Date(Math.min(standingReadAtMs, diaryReadAtMs ?? standingReadAtMs)).toISOString(),
          dayRule: `Each date runs from 04:00 to 04:00 the next morning, venue time (${timeZone}), as the venue's own diary counts a day, so an evening that runs past midnight belongs to the date it started on.`,
          // The one wording the web uses too (@omnitwin/types), so the two
          // can never say different things about a date or a room.
          meaning: {
            no_booking_on_our_diary_team_confirms: PUBLIC_DAY_STATUS_WORDING.no_booking_on_our_diary_team_confirms.meaning,
            held: PUBLIC_DAY_STATUS_WORDING.held.meaning,
            busy: PUBLIC_DAY_STATUS_WORDING.busy.meaning,
            [PUBLIC_ROOM_ASK_THE_TEAM]: PUBLIC_ROOM_ASK_THE_TEAM_WORDING.meaning,
          },
          rooms: answers,
          enquire: profile.enquiryUrl,
          telephone: profile.telephone,
          email: profile.email,
        },
      };
    } catch (error) {
      this.onReadError(error);
      return { ok: false, message: TEMPORARILY_UNAVAILABLE_MESSAGE };
    }
  }

  /** A per-key read reused for the TTL; concurrent misses share one read, and
   *  a failed read is forgotten so the next request tries again. */
  private async cached<T>(
    cache: Map<string, CacheEntry<T>>,
    key: string,
    load: () => Promise<T>,
    covers?: (value: T) => boolean,
    ttlMs: number = this.ttlMs,
  ): Promise<{ readonly value: T; readonly loadedAtMs: number }> {
    const nowMs = this.now();
    const existing = cache.get(key);
    if (existing !== undefined && nowMs - existing.loadedAtMs < ttlMs) {
      const value = await existing.value;
      if (covers === undefined || covers(value)) return { value, loadedAtMs: existing.loadedAtMs };
    }
    const entry: CacheEntry<T> = { loadedAtMs: nowMs, value: load() };
    cache.set(key, entry);
    void entry.value.catch(() => {
      if (cache.get(key) === entry) cache.delete(key);
    });
    return { value: await entry.value, loadedAtMs: nowMs };
  }
}
