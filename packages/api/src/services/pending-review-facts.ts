import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  bookings,
  configurationReviewHistory,
  eventConfigurationLinks,
  layoutVariants,
  spaces,
  users,
  venues,
} from "../db/schema.js";
import { bookingForSheet } from "./hallkeeper-sheet-v2-data.js";

// ---------------------------------------------------------------------------
// What the Layout reviews desk shows on each row of its queue (roadmap X2):
// the room, the planner, the event's date, and who moved the review into
// the stage it is in, and when. A reviewer weighs a submission by "which
// day, which room, whose plan, how long has it waited". Somebody who sees
// every venue's layouts in one queue needs to know whose each one is, so the
// venue is named too.
//
// The event date follows the setup sheet's own rule (bookingForSheet in
// hallkeeper-sheet-v2-data.ts): of the live bookings that hold this layout's
// room in its venue, for an event the layout is linked to, either directly or
// as a layout variant that is not archived, the one that starts first among
// those not over yet; when all are over, the last one to start. Prospect
// bookings (the sales pipeline) and released or cancelled rows are not the
// event.
//
// Each fact is read once for the whole queue, never once a row. The line on
// the Day Board about tight gangways (gangways-on-the-floor.ts) goes by the
// same rule, so that the two name the same event and day.
// ---------------------------------------------------------------------------

export interface PendingReviewRow {
  readonly id: string;
  readonly venueId: string;
  readonly spaceId: string;
  readonly userId: string | null;
  readonly reviewStatus: string;
}

export interface PendingReviewFacts {
  /** The name of the venue the layout is for, or null if the venue has gone. */
  readonly venueName: string | null;
  /** The room's name, or null if the room has gone. */
  readonly spaceName: string | null;
  /** The planner's display name, or null when the layout has no planner account. */
  readonly plannerName: string | null;
  /** When the event starts, or null when no live booking holds the room for it. */
  readonly eventStartsAt: string | null;
  /** When the review entered the stage it is in, or null when unrecorded. */
  readonly stageSince: string | null;
  /** Who moved it there, or null for a system move or a removed account. */
  readonly stageByName: string | null;
}

const NO_FACTS: PendingReviewFacts = {
  venueName: null, spaceName: null, plannerName: null, eventStartsAt: null, stageSince: null, stageByName: null,
};

/** The events of each layout: those it is linked to, and those it is a variant of that is not archived. */
export async function eventsOfLayouts(db: Database, configIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  if (configIds.length === 0) return new Map();
  const [linkRows, variantRows] = await Promise.all([
    db.select({ configurationId: eventConfigurationLinks.configurationId, eventId: eventConfigurationLinks.eventId })
      .from(eventConfigurationLinks).where(inArray(eventConfigurationLinks.configurationId, [...configIds])),
    db.select({ configurationId: layoutVariants.configurationId, eventId: layoutVariants.eventId })
      .from(layoutVariants)
      .where(and(inArray(layoutVariants.configurationId, [...configIds]), ne(layoutVariants.status, "archived"))),
  ]);
  const eventIdsByConfig = new Map<string, Set<string>>();
  for (const link of [...linkRows, ...variantRows]) {
    if (link.configurationId === null) continue;
    const events = eventIdsByConfig.get(link.configurationId) ?? new Set<string>();
    events.add(link.eventId);
    eventIdsByConfig.set(link.configurationId, events);
  }
  return eventIdsByConfig;
}

export interface LiveBooking {
  readonly eventId: string | null;
  readonly spaceId: string;
  readonly venueId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/** The live bookings of these events, the first to start first. */
export async function liveBookingsOf(db: Database, eventIds: readonly string[]): Promise<readonly LiveBooking[]> {
  if (eventIds.length === 0) return [];
  return db.select({
    eventId: bookings.eventId,
    spaceId: bookings.spaceId,
    venueId: bookings.venueId,
    startsAt: bookings.startsAt,
    endsAt: bookings.endsAt,
  })
    .from(bookings)
    .where(and(
      inArray(bookings.eventId, [...eventIds]),
      eq(bookings.status, "active"),
      ne(bookings.kind, "prospect"),
      isNull(bookings.deletedAt),
    ))
    .orderBy(asc(bookings.startsAt), asc(bookings.id));
}

/** The booking that gives a layout its day: of those that hold its room in its venue for one of its events. */
export function bookingOfLayout(
  layout: { readonly venueId: string; readonly spaceId: string },
  events: ReadonlySet<string> | undefined,
  live: readonly LiveBooking[],
  now: Date,
): LiveBooking | null {
  const held = events === undefined ? [] : live.filter((booking) =>
    booking.eventId !== null && events.has(booking.eventId)
    && booking.spaceId === layout.spaceId && booking.venueId === layout.venueId);
  return bookingForSheet(held, now);
}

export async function pendingReviewFacts(
  db: Database,
  rows: readonly PendingReviewRow[],
  now: Date = new Date(),
): Promise<ReadonlyMap<string, PendingReviewFacts>> {
  if (rows.length === 0) return new Map();
  const configIds = rows.map((row) => row.id);
  const venueIds = [...new Set(rows.map((row) => row.venueId))];
  const spaceIds = [...new Set(rows.map((row) => row.spaceId))];
  const plannerIds = [...new Set(rows.flatMap((row) => row.userId === null ? [] : [row.userId]))];

  const [venueRows, roomRows, plannerRows, eventIdsByConfig, historyRows] = await Promise.all([
    db.select({ id: venues.id, name: venues.name }).from(venues).where(inArray(venues.id, venueIds)),
    db.select({ id: spaces.id, name: spaces.name }).from(spaces).where(inArray(spaces.id, spaceIds)),
    plannerIds.length === 0 ? [] : db.select({ id: users.id, name: users.name, displayName: users.displayName })
      .from(users).where(inArray(users.id, plannerIds)),
    eventsOfLayouts(db, configIds),
    // Newest first, so the first row into a review's current stage is the
    // move that put it there.
    db.select({
      configurationId: configurationReviewHistory.configurationId,
      toStatus: configurationReviewHistory.toStatus,
      createdAt: configurationReviewHistory.createdAt,
      changedByDisplayName: users.displayName,
      changedByName: users.name,
    })
      .from(configurationReviewHistory)
      .leftJoin(users, eq(configurationReviewHistory.changedBy, users.id))
      .where(inArray(configurationReviewHistory.configurationId, configIds))
      .orderBy(desc(configurationReviewHistory.createdAt)),
  ]);

  const bookingRows = await liveBookingsOf(db, [...new Set([...eventIdsByConfig.values()].flatMap((events) => [...events]))]);

  const venueName = new Map(venueRows.map((venue) => [venue.id, venue.name]));
  const roomName = new Map(roomRows.map((room) => [room.id, room.name]));
  const plannerName = new Map(plannerRows.map((planner) => [planner.id, planner.displayName ?? planner.name]));

  const facts = new Map<string, PendingReviewFacts>();
  for (const row of rows) {
    const booking = bookingOfLayout(row, eventIdsByConfig.get(row.id), bookingRows, now);
    const move = historyRows.find((entry) => entry.configurationId === row.id && entry.toStatus === row.reviewStatus);
    facts.set(row.id, {
      ...NO_FACTS,
      venueName: venueName.get(row.venueId) ?? null,
      spaceName: roomName.get(row.spaceId) ?? null,
      plannerName: row.userId === null ? null : plannerName.get(row.userId) ?? null,
      eventStartsAt: booking === null ? null : booking.startsAt.toISOString(),
      stageSince: move === undefined ? null : move.createdAt.toISOString(),
      stageByName: move === undefined ? null : move.changedByDisplayName ?? move.changedByName,
    });
  }
  return facts;
}
