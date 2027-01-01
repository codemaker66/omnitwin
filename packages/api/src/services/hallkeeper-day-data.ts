import { and, asc, desc, eq, exists, gt, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { EVENT_ENDED_STATUSES, addRotaDays, eventDisplayName, resolveRotaTimeZone, rotaInstant, sheetEventNumbersOf, type HallkeeperSheetV2, type SheetEventNumbers, type Timing } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import {
  bookings,
  configurationSheetSnapshots,
  configurations,
  eventConfigurationLinks,
  eventPhases,
  events,
  layoutVariants,
  phaseLayoutSnapshots,
  spaces,
  venueSettings,
  venues,
} from "../db/schema.js";
import { dayMembership, sortDayUses, type DayBooking, type DaySheets, type DaySpan, type DayUse, type DayWork, type HallkeeperDay } from "./hallkeeper-day-facts.js";
import { ApprovedSnapshotUnavailableError, assembleSheetDataV2, resolveBookingTiming, sheetAsServed } from "./hallkeeper-sheet-v2-data.js";
import { FOR_THE_VENUE } from "../lib/sheet-line-changes.js";
import { lineChangesFor } from "./sheet-line-changes.js";
import { buildSheetPaperCheck } from "./sheet-paper-check.js";

// ---------------------------------------------------------------------------
// A venue day read from the Diary, for the day's PDF.
//
// Two steps, so that a day too large to print is refused before any sheet is
// assembled: listDayUses reads the day's bookings and each one's layouts, and
// assembleDay reads the sheets. The day is the Day Board's: it begins at the
// venue's own boundary hour, on the venue's clock, and leaves out what the
// board leaves out (prospects, released, cancelled and deleted bookings). What
// an event needs a room for with no booking there that day, such as tonight's
// set-up for tomorrow, is on it too, as on the board's cards.
//
// A layout belongs to a booking when it serves the booking's event (linked,
// a live variant, or the plan last frozen onto one of the event's phases, as
// linkedEventIds reads them for one layout) and is drawn for the booking's
// room. Every read names the venue, so a stray link to another venue's layout
// prints nothing.
//
// The caller has checked who is asking: nothing here reads the reader.
// ---------------------------------------------------------------------------

/**
 * The most event sheets one day's PDF prints. Measured on 6 December 2026 on
 * a day where every sheet has its own words: 40 sheets were still ready within
 * the route's 30 seconds with other work going on, and 35 leaves room below
 * that. The busiest day the venue's rooms can hold is about 20.
 */
export const MAX_DAY_SHEETS = 35;
/** The most bookings a day is read for: far above any day's, so a day over it is refused and never cut short. */
export const DAY_BOOKING_CEILING = 4 * MAX_DAY_SHEETS;
/** How many days one person may ask for in a minute: as many full days as the server drew one after another in that time. */
export const DAY_SHEET_RATE_PER_MINUTE = 7;
/** How many sheets are assembled at a time: each makes several reads, and the pool serves every other request too. */
const SHEETS_AT_ONCE = 4;

export interface DayVenue {
  readonly id: string;
  readonly name: string;
  /** Its zone, or the house's when its own is blank or unknown. */
  readonly timeZone: string;
  /** The hour its board's day begins: midnight for a venue without settings, as the Day Board reads it. */
  readonly dayBoundaryHour: number;
}

export interface ListedUse {
  readonly booking: DayBooking;
  readonly continues: boolean;
  readonly work: DayWork | null;
  /** How many the booking's own event is for, as it stands now; null when it has none going ahead, and for work. */
  readonly numbers: SheetEventNumbers | null;
  /** The booking's own layouts, by name; null when it has no event going ahead, began on an earlier day, or is work. */
  readonly layouts: readonly { readonly id: string; readonly name: string }[] | null;
}

export interface DayListing {
  readonly venue: DayVenue;
  readonly date: string;
  readonly window: HallkeeperDay["window"];
  readonly uses: readonly ListedUse[];
  /** The sheets the day would print, counted before any is assembled. */
  readonly sheetCount: number;
  /** More bookings than the day is read for: `uses` is not the whole day. */
  readonly overCeiling: boolean;
}

/** The venue, unless it is gone. */
export async function loadDayVenue(db: Database, venueId: string): Promise<DayVenue | null> {
  const [venue] = await db.select({ id: venues.id, name: venues.name, timezone: venues.timezone, dayBoundaryHour: venueSettings.dayBoundaryHour })
    .from(venues)
    .leftJoin(venueSettings, eq(venueSettings.venueId, venues.id))
    .where(and(eq(venues.id, venueId), isNull(venues.deletedAt)))
    .limit(1);
  if (venue === undefined) return null;
  return { id: venue.id, name: venue.name, timeZone: resolveRotaTimeZone(venue.timezone), dayBoundaryHour: venue.dayBoundaryHour ?? 0 };
}

/** The instants a day covers: from the venue's boundary hour that date to the same hour the next, 23 or 25 hours across a clock change. */
export function dayWindow(venue: Pick<DayVenue, "timeZone" | "dayBoundaryHour">, date: string): HallkeeperDay["window"] {
  const minute = venue.dayBoundaryHour * 60;
  return { startMs: rotaInstant(date, minute, venue.timeZone), endMs: rotaInstant(addRotaDays(date, 1), minute, venue.timeZone) };
}

/** The day's window with the midnights in it, for dayMembership. */
export function daySpan(venue: DayVenue, date: string): DaySpan {
  return { ...dayWindow(venue, date), midnightMs: rotaInstant(date, 0, venue.timeZone), nextMidnightMs: rotaInstant(addRotaDays(date, 1), 0, venue.timeZone) };
}

export interface EventLayout { readonly eventId: string; readonly spaceId: string; readonly id: string; readonly name: string; /** When it was linked, made a variant or frozen. */ readonly joinedAt: Date }

/** Every layout that serves one of these events, in the venue: linked to it, a live variant of it, or the plan last frozen onto one of its phases in the layout's own room. `approvedOnly` leaves out those whose page serves no approved sheet (hallkeeper-sheet-v2-data.ts loadLatestApprovedSnapshot). */
export async function layoutsOf(db: Database, venueId: string, eventIds: readonly string[], options: { readonly approvedOnly?: boolean } = {}): Promise<readonly EventLayout[]> {
  if (eventIds.length === 0) return [];
  const ids = [...eventIds];
  const approved = options.approvedOnly !== true ? undefined : and(
    eq(configurations.reviewStatus, "approved"),
    exists(db.select({ id: configurationSheetSnapshots.id }).from(configurationSheetSnapshots)
      .where(and(eq(configurationSheetSnapshots.configurationId, configurations.id), isNotNull(configurationSheetSnapshots.approvedAt)))),
  );
  const live = and(eq(configurations.venueId, venueId), isNull(configurations.deletedAt), approved);
  const layout = { spaceId: configurations.spaceId, id: configurations.id, name: configurations.name };
  const recorded = sql<Date>`coalesce(${phaseLayoutSnapshots.frozenAt}, ${phaseLayoutSnapshots.createdAt})`.mapWith(phaseLayoutSnapshots.createdAt);
  // Each phase's latest recorded layout: an older frozen one must not revive a phase that has since moved to another.
  const latest = db.selectDistinctOn([phaseLayoutSnapshots.eventPhaseId], {
    eventPhaseId: phaseLayoutSnapshots.eventPhaseId,
    configurationId: phaseLayoutSnapshots.configurationId,
    status: phaseLayoutSnapshots.status,
    joinedAt: recorded.as("joined_at"),
  })
    .from(phaseLayoutSnapshots)
    .where(inArray(
      phaseLayoutSnapshots.eventPhaseId,
      db.select({ id: eventPhases.id }).from(eventPhases).where(inArray(eventPhases.eventId, ids)),
    ))
    .orderBy(
      phaseLayoutSnapshots.eventPhaseId,
      desc(recorded),
      desc(phaseLayoutSnapshots.id),
    )
    .as("latest_phase_layout");
  const [linked, variants, frozen] = await Promise.all([
    db.select({ eventId: eventConfigurationLinks.eventId, ...layout, joinedAt: eventConfigurationLinks.createdAt })
      .from(eventConfigurationLinks)
      .innerJoin(configurations, eq(configurations.id, eventConfigurationLinks.configurationId))
      .leftJoin(layoutVariants, eq(layoutVariants.id, eventConfigurationLinks.layoutVariantId))
      // A link made for a variant goes with it into the archive, as on the board.
      .where(and(inArray(eventConfigurationLinks.eventId, ids), or(isNull(layoutVariants.id), ne(layoutVariants.status, "archived")), live)),
    db.select({ eventId: layoutVariants.eventId, ...layout, joinedAt: layoutVariants.createdAt })
      .from(layoutVariants)
      .innerJoin(configurations, eq(configurations.id, layoutVariants.configurationId))
      .where(and(inArray(layoutVariants.eventId, ids), ne(layoutVariants.status, "archived"), live)),
    db.select({ eventId: eventPhases.eventId, ...layout, joinedAt: latest.joinedAt })
      .from(latest)
      .innerJoin(eventPhases, eq(eventPhases.id, latest.eventPhaseId))
      .innerJoin(configurations, eq(configurations.id, latest.configurationId))
      .where(and(eq(latest.status, "frozen"), eq(eventPhases.spaceId, configurations.spaceId), live)),
  ]);
  return [...linked, ...variants, ...frozen];
}

/** A booking's layouts: its event's, in its room, each once, by name. */
export function layoutsFor(all: readonly EventLayout[], booking: { readonly eventId: string | null; readonly room: { readonly id: string } }): NonNullable<ListedUse["layouts"]> {
  const own = new Map(all
    .filter((layout) => layout.eventId === booking.eventId && layout.spaceId === booking.room.id)
    .map((layout) => [layout.id, { id: layout.id, name: layout.name }]));
  return [...own.values()].sort((a, b) => a.name.localeCompare(b.name, "en-GB") || (a.id < b.id ? -1 : 1));
}

/**
 * What the day's events need a room for, read as the Day Board reads it
 * (routes/calendar.ts): every timed phase in one of the venue's rooms, of an
 * event going ahead that has a booking or a provisional option live on any
 * day. An event with neither is only a prospect, and needs no room yet.
 */
async function workOf(db: Database, venue: DayVenue, window: HallkeeperDay["window"]): Promise<readonly ListedUse[]> {
  const rows = await db.select({
    id: eventPhases.id,
    name: eventPhases.name,
    startsAt: eventPhases.startsAt,
    durationMinutes: eventPhases.durationMinutes,
    roomId: spaces.id,
    roomName: spaces.name,
    sortOrder: spaces.sortOrder,
    eventId: events.id,
    eventName: events.name,
    eventType: events.eventType,
    eventStartsAt: events.startsAt,
  })
    .from(eventPhases)
    .innerJoin(events, eq(events.id, eventPhases.eventId))
    .innerJoin(spaces, and(eq(spaces.id, eventPhases.spaceId), eq(spaces.venueId, events.venueId), isNull(spaces.deletedAt)))
    .where(and(
      eq(events.venueId, venue.id),
      isNull(events.deletedAt),
      notInArray(events.status, [...EVENT_ENDED_STATUSES]),
      lt(eventPhases.startsAt, new Date(window.endMs)),
      gt(sql`${eventPhases.startsAt} + make_interval(mins => ${eventPhases.durationMinutes})`, new Date(window.startMs)),
    ))
    .orderBy(asc(eventPhases.startsAt), asc(eventPhases.id));
  if (rows.length === 0) return [];
  const live = await db.selectDistinct({ eventId: bookings.eventId, kind: bookings.kind })
    .from(bookings)
    .where(and(
      eq(bookings.venueId, venue.id),
      inArray(bookings.eventId, [...new Set(rows.map((row) => row.eventId))]),
      inArray(bookings.kind, ["ink", "hold"]),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
    ));
  return rows.flatMap((row): ListedUse[] => {
    const kinds = live.filter((booking) => booking.eventId === row.eventId).map((booking) => booking.kind);
    if (row.startsAt === null || kinds.length === 0) return [];
    return [{
      booking: {
        bookingId: row.id,
        eventId: row.eventId,
        eventNotGoingAhead: false,
        room: { id: row.roomId, name: row.roomName, sortOrder: row.sortOrder },
        kind: "work",
        rank: null,
        jointFlag: false,
        title: titleOf({ ...row, title: row.eventName }, venue.timeZone),
        startsAt: row.startsAt.toISOString(),
        endsAt: new Date(row.startsAt.getTime() + row.durationMinutes * 60_000).toISOString(),
      },
      continues: false,
      work: { name: row.name.replace(/\s+/gu, " ").trim(), provisional: !kinds.includes("ink") },
      numbers: null,
      layouts: null,
    }];
  });
}

/** The venue's bookings for one day, each with its layouts, how many sheets that makes, and the work no booking holds. */
export async function listDayUses(db: Database, venue: DayVenue, date: string): Promise<DayListing> {
  const window = dayWindow(venue, date);
  const span = daySpan(venue, date);
  const working = workOf(db, venue, window);
  // Awaited below: a failure of the read beside it must not leave this one's unheard.
  working.catch(() => undefined);
  const rows = await db.select({
    id: bookings.id,
    kind: bookings.kind,
    rank: bookings.rank,
    jointFlag: bookings.jointFlag,
    title: bookings.title,
    startsAt: bookings.startsAt,
    endsAt: bookings.endsAt,
    roomId: spaces.id,
    roomName: spaces.name,
    sortOrder: spaces.sortOrder,
    eventId: events.id,
    eventName: events.name,
    eventType: events.eventType,
    eventStartsAt: events.startsAt,
    eventStatus: events.status,
    guestCount: events.guestCount,
    headcountGuaranteed: events.headcountGuaranteed,
    headcountExpected: events.headcountExpected,
    headcountSetFor: events.headcountSetFor,
  })
    .from(bookings)
    .innerJoin(spaces, and(eq(spaces.id, bookings.spaceId), isNull(spaces.deletedAt)))
    // An event deleted, cancelled or lost has no sheets to print; its booking still holds the room, so it stays on the board.
    .leftJoin(events, and(eq(events.id, bookings.eventId), eq(events.venueId, bookings.venueId), isNull(events.deletedAt)))
    .where(and(
      eq(bookings.venueId, venue.id),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
      lt(bookings.startsAt, new Date(window.endMs)),
      gt(bookings.endsAt, new Date(window.startMs)),
    ))
    .orderBy(asc(bookings.startsAt), asc(bookings.id))
    .limit(DAY_BOOKING_CEILING + 1);

  const listed = rows.slice(0, DAY_BOOKING_CEILING).flatMap((row) => {
    if (row.kind === "prospect") return [];
    const ended = EVENT_ENDED_STATUSES.some((status) => status === row.eventStatus);
    const booking: DayBooking = {
      bookingId: row.id,
      eventId: ended ? null : row.eventId,
      eventNotGoingAhead: ended,
      room: { id: row.roomId, name: row.roomName, sortOrder: row.sortOrder },
      kind: row.kind,
      rank: row.rank,
      jointFlag: row.jointFlag,
      title: titleOf(row, venue.timeZone),
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
    };
    const membership = dayMembership(booking, span);
    // The booking names its event (none that is deleted, ended or another venue's): its numbers are the ones its sheets print.
    const numbers = booking.eventId === null || row.guestCount === null ? null : sheetEventNumbersOf({ ...row, guestCount: row.guestCount });
    return membership === "outside" ? [] : [{ booking, continues: membership === "continuing", numbers }];
  });
  // A booking begun on an earlier day prints no sheets here: they belong to the day it started.
  const own = listed.filter(({ booking, continues }) => !continues && booking.eventId !== null);
  const layouts = await layoutsOf(db, venue.id, [...new Set(own.flatMap(({ booking }) => (booking.eventId === null ? [] : [booking.eventId])))]);
  // Work in a room its event has booked that day goes with the booking: its card and its sheet give the times.
  const held = new Set(listed.map(({ booking }) => `${booking.eventId ?? ""}|${booking.room.id}`));
  const loose = (await working).filter(({ booking }) => !held.has(`${booking.eventId ?? ""}|${booking.room.id}`));
  const uses = [...listed.map(({ booking, continues, numbers }): ListedUse => ({
    booking,
    continues,
    work: null,
    numbers,
    layouts: continues || booking.eventId === null ? null : layoutsFor(layouts, booking),
  })), ...loose];
  return {
    venue,
    date,
    window,
    uses,
    sheetCount: uses.reduce((sum, use) => sum + (use.layouts?.length ?? 0), 0),
    overCeiling: rows.length > DAY_BOOKING_CEILING || uses.length > DAY_BOOKING_CEILING,
  };
}

/** What a booking stored without a title is called: its event by its own name or occasion and day; nothing is known of one with no event. */
export function titleOf(row: { readonly title: string; readonly eventId: string | null; readonly eventName: string | null; readonly eventType: string | null; readonly eventStartsAt: Date | null }, timeZone: string): string {
  const title = row.title.replace(/\s+/gu, " ").trim();
  if (title.length > 0) return title;
  return row.eventId === null ? "No title entered" : eventDisplayName({ name: row.eventName ?? "", eventType: row.eventType, startsAt: row.eventStartsAt }, timeZone);
}

/** Runs `work` over the items, at most `atOnce` at a time, the results in the items' order; the first failure stops the rest from starting. */
async function eachAtOnce<T, R>(items: readonly T[], atOnce: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let from = 0; from < items.length; from += atOnce) results.push(...await Promise.all(items.slice(from, from + atOnce).map(work)));
  return results;
}

type SheetRead =
  | { readonly state: "printed"; readonly sheet: HallkeeperSheetV2 }
  | { readonly state: "unavailable"; readonly name: string }
  /** Removed since it was listed. */
  | { readonly state: "gone" };

/**
 * One layout's sheet as its own page serves it, but for the day: the
 * booking's own times, its event's numbers and the lines changed for that event
 * (a layout may serve an event with two bookings in one room, or two events),
 * the day's one printed minute, and the day's clock, so no two times on
 * the paper are read on different ones.
 */
async function readSheet(db: Database, day: DayListing, layout: { readonly id: string; readonly name: string }, own: { readonly eventId: string | null; readonly timing: Timing | null; readonly numbers: SheetEventNumbers | null }, baseUrl: string, printedAt: Date): Promise<SheetRead> {
  const { eventId, timing, numbers } = own;
  try {
    const result = await assembleSheetDataV2(db, layout.id, baseUrl, null, { timing: false });
    if (result === null || result.authPivot.venueId !== day.venue.id) return { state: "gone" };
    const lineChanges = await lineChangesFor(db, layout.id, eventId, result.issue);
    // The booking's own hours and changes, as printed below: the payload was read without any.
    const paperCheck = await buildSheetPaperCheck(baseUrl, layout.id, result.issue, timing, lineChanges);
    const { payload } = result;
    return {
      state: "printed",
      sheet: {
        ...sheetAsServed({ payload, eventNumbers: numbers, lineChanges, gangwayDecisions: result.gangwayDecisions, issue: result.issue }, FOR_THE_VENUE),
        timing,
        venue: { ...payload.venue, timezone: day.venue.timeZone },
        generatedAt: printedAt.toISOString(),
        ...(paperCheck === null ? {} : { paperCheck }),
      },
    };
  } catch (error) {
    // An approved layout whose frozen sheet is missing or damaged is named, and never replaced by its live edits.
    if (error instanceof ApprovedSnapshotUnavailableError) return { state: "unavailable", name: layout.name };
    throw error;
  }
}

/**
 * The listed day with each booking's own times and sheets. `signal` stops it
 * between two groups of reads once the request has closed or run out of time.
 */
export async function assembleDay(db: Database, listing: DayListing, baseUrl: string, printedAt: Date, signal?: AbortSignal): Promise<HallkeeperDay> {
  const { venue } = listing;
  const timings = new Map(await eachAtOnce(listing.uses.filter((use) => use.layouts !== null), SHEETS_AT_ONCE, async ({ booking }) => {
    signal?.throwIfAborted();
    const timing = booking.eventId === null ? null : await resolveBookingTiming(db, {
      id: booking.bookingId, eventId: booking.eventId, spaceId: booking.room.id, venueId: venue.id,
    });
    return [booking.bookingId, timing] as const;
  }));
  const wanted = listing.uses.flatMap((use) => (use.layouts ?? []).map((layout) => ({ bookingId: use.booking.bookingId, eventId: use.booking.eventId, numbers: use.numbers, layout })));
  const reads = await eachAtOnce(wanted, SHEETS_AT_ONCE, async ({ bookingId, eventId, numbers, layout }) => {
    signal?.throwIfAborted();
    return { bookingId, read: await readSheet(db, listing, layout, { eventId, timing: timings.get(bookingId) ?? null, numbers }, baseUrl, printedAt) };
  });
  const sheetsOf = (bookingId: string): DaySheets => {
    const own = reads.filter((entry) => entry.bookingId === bookingId).map((entry) => entry.read);
    return {
      printed: own.flatMap((read) => (read.state === "printed" ? [read.sheet] : [])),
      unavailable: own.flatMap((read) => (read.state === "unavailable" ? [read.name] : [])),
    };
  };
  return {
    venue: { id: venue.id, name: venue.name, timeZone: venue.timeZone },
    date: listing.date,
    window: listing.window,
    printedAt: printedAt.toISOString(),
    uses: sortDayUses(listing.uses.map(({ booking, continues, work, numbers, layouts }): DayUse => ({
      booking,
      continues,
      work,
      numbers,
      sheets: layouts === null ? null : sheetsOf(booking.bookingId),
      timing: timings.get(booking.bookingId) ?? null,
    }))),
  };
}
