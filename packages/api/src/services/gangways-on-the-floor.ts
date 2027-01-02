import { and, desc, eq, gt, inArray, isNull, min, notInArray, sql } from "drizzle-orm";
import {
  CONFIGURATION_REVIEW_STATUSES,
  EVENT_ENDED_STATUSES,
  GANGWAYS_WAITING_MAX,
  GangwayReviewSchema,
  eventTitleFor,
  gangwaysFloorPlanOf,
  holdsEmailAddress,
  resolveRotaTimeZone,
  type ConfigurationReviewStatus,
  type ConfigurationSheetSnapshot,
  type GangwaysPlan,
  type GangwaysWaiting,
  type GangwaysWaitingLayout,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { configurationReviewHistory, configurationSheetSnapshots, configurations, events, spaces, users, venues } from "../db/schema.js";
import { decisionsByLayout, gangwaysBeingDecided, gangwaysWaitingOn } from "./gangway-decisions.js";
import { bookingOfLayout, eventsOfLayouts, liveBookingsOf } from "./pending-review-facts.js";

// ---------------------------------------------------------------------------
// What the floor is given to decide a tight gangway
//
// Two reads, for whoever decides on a venue's gangways: which layouts have one
// that nobody has decided, for a line on the Day Board, and one layout's plan
// for the page that the line opens.
//
// A hallkeeper reads a layout as it was approved, and nothing of a version
// that the venue still looks at. These give them of such a version what a
// decision needs and no more. So nothing here hands a version on: the list
// takes one part out of it, and the plan goes through gangwaysFloorPlanOf,
// which names what it carries: no note, and nothing that is typed on a chair.
// ---------------------------------------------------------------------------

/** The states in which a place can be decided. */
const BEING_DECIDED = CONFIGURATION_REVIEW_STATUSES.filter(gangwaysBeingDecided);

interface Layout { readonly id: string; readonly venueId: string; readonly spaceId: string }

/** The event that a layout is for, as somebody on the floor would call it. */
interface ItsEvent {
  readonly id: string;
  readonly name: string;
  readonly startsAt: Date | null;
  readonly over: boolean;
}

/**
 * The event of each layout: the one whose booking gives it its day, else the one it is linked to. Null where it has
 * none, or several and no booking says which. "ended" where every event it was drawn for was called off.
 */
async function eventsOfEach(db: Database, layouts: readonly Layout[], now: Date): Promise<ReadonlyMap<string, ItsEvent | "ended" | null>> {
  const linked = await eventsOfLayouts(db, layouts.map(({ id }) => id));
  const eventIds = [...new Set([...linked.values()].flatMap((ids) => [...ids]))];
  if (eventIds.length === 0) return new Map(layouts.map(({ id }) => [id, null]));
  const [going, live] = await Promise.all([
    db.select({ id: events.id, venueId: events.venueId, name: events.name, eventType: events.eventType, startsAt: events.startsAt, timeZone: venues.timezone })
      .from(events)
      .innerJoin(venues, eq(venues.id, events.venueId))
      .where(and(inArray(events.id, eventIds), isNull(events.deletedAt), notInArray(events.status, [...EVENT_ENDED_STATUSES]))),
    liveBookingsOf(db, eventIds),
  ]);
  return new Map(layouts.map((layout): [string, ItsEvent | "ended" | null] => {
    const ids = linked.get(layout.id);
    const its = going.filter((event) => event.venueId === layout.venueId && ids?.has(event.id) === true);
    if (its.length === 0) return [layout.id, ids === undefined ? null : "ended"];
    const booking = bookingOfLayout(layout, new Set(its.map(({ id }) => id)), live, now);
    const event = booking === null ? (its.length === 1 ? its[0] : undefined) : its.find(({ id }) => id === booking.eventId);
    return [layout.id, event === undefined ? null : {
      id: event.id,
      // Without a day: the day stands beside it, and it is the booking's.
      name: eventTitleFor(event, resolveRotaTimeZone(event.timeZone)),
      startsAt: booking?.startsAt ?? null,
      over: booking !== null && booking.endsAt.getTime() <= now.getTime(),
    }];
  }));
}

/** What a layout is called here. An address that somebody has typed as its name is not told on the floor. */
const layoutTitle = (name: string, roomName: string | null): string =>
  !holdsEmailAddress(name) ? name : roomName === null ? "A layout" : `A layout in ${roomName}`;

/** The earlier first; what has no time last. */
const byTime = (a: Date | null, b: Date | null): number =>
  a === null || b === null ? Number(a === null) - Number(b === null) : a.getTime() - b.getTime();

/**
 * The venue's layouts with a gangway that nobody has decided, the soonest event first. One whose event is over or was
 * called off is left out: nobody sets that room any more. It stays with whoever reviews it.
 */
export async function gangwaysWaitingAt(db: Database, venueId: string, now: Date = new Date()): Promise<GangwaysWaiting> {
  const newest = await db.selectDistinctOn([configurations.id], {
    id: configurations.id,
    venueId: configurations.venueId,
    spaceId: configurations.spaceId,
    name: configurations.name,
    submittedAt: configurations.submittedAt,
    roomName: spaces.name,
    review: sql<unknown>`${configurationSheetSnapshots.payload} -> 'gangwayReview'`,
  })
    .from(configurations)
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.configurationId, configurations.id))
    .leftJoin(spaces, eq(spaces.id, configurations.spaceId))
    .where(and(eq(configurations.venueId, venueId), isNull(configurations.deletedAt), inArray(configurations.reviewStatus, BEING_DECIDED)))
    .orderBy(configurations.id, desc(configurationSheetSnapshots.version));
  const listed = newest.flatMap((layout) => {
    const review = GangwayReviewSchema.safeParse(layout.review);
    return review.success && review.data.items.length > 0 ? [{ layout, review: review.data }] : [];
  });
  const decisions = await decisionsByLayout(db, listed.map(({ layout }) => layout.id));
  const waiting = listed.map(({ layout, review }) => ({ layout, gangways: gangwaysWaitingOn(review, decisions.get(layout.id) ?? []) }))
    .filter(({ gangways }) => gangways > 0);
  const itsEvent = await eventsOfEach(db, waiting.map(({ layout }) => layout), now);
  const told = waiting.flatMap(({ layout, gangways }) => {
    const event = itsEvent.get(layout.id) ?? null;
    return event === "ended" || event?.over === true ? [] : [{ layout, gangways, event }];
  }).sort((a, b) => byTime(a.event?.startsAt ?? null, b.event?.startsAt ?? null)
    || byTime(a.layout.submittedAt, b.layout.submittedAt)
    || (a.layout.id < b.layout.id ? -1 : 1));
  return {
    total: told.length,
    layouts: told.slice(0, GANGWAYS_WAITING_MAX).map(({ layout, gangways, event }): GangwaysWaitingLayout => ({
      configurationId: layout.id,
      name: event?.name ?? layoutTitle(layout.name, layout.roomName),
      eventId: event?.id ?? null,
      startsAt: event?.startsAt?.toISOString() ?? null,
      roomId: layout.spaceId,
      roomName: layout.roomName,
      gangways,
    })),
  };
}

/** Who sent this version last, and when. A layout that is sent again unchanged keeps its version. */
async function lastSent(db: Database, configId: string, version: number): Promise<{ readonly by: string | null; readonly at: Date } | null> {
  const [moves, [next]] = await Promise.all([
    db.select({ at: configurationReviewHistory.createdAt, name: users.name, displayName: users.displayName })
      .from(configurationReviewHistory)
      .leftJoin(users, eq(users.id, configurationReviewHistory.changedBy))
      .where(and(eq(configurationReviewHistory.configurationId, configId), eq(configurationReviewHistory.toStatus, "submitted")))
      .orderBy(desc(configurationReviewHistory.createdAt)),
    db.select({ at: min(configurationSheetSnapshots.createdAt) })
      .from(configurationSheetSnapshots)
      .where(and(eq(configurationSheetSnapshots.configurationId, configId), gt(configurationSheetSnapshots.version, version))),
  ]);
  // A version and the move that sent it are written at one time (versionsByTime, routes/configuration-reviews.ts).
  const after = next?.at ?? null;
  const move = moves.find(({ at }) => after === null || at.getTime() < after.getTime());
  if (move === undefined) return null;
  // Somebody who gave no name may be filed under their address, and that is not told here.
  const by = [move.displayName, move.name].map((name) => name?.trim() ?? "").find((name) => name !== "" && !holdsEmailAddress(name));
  return { by: by ?? null, at: move.at };
}

/** One layout, for whoever decides on its gangways: whose event it is, and the plan of the version they are given. */
export async function gangwaysPlanOf(
  db: Database,
  layout: Layout & { readonly name: string; readonly reviewStatus: ConfigurationReviewStatus },
  version: ConfigurationSheetSnapshot | null,
  now: Date = new Date(),
): Promise<GangwaysPlan> {
  const [itsEvent, [room], [venue], sent] = await Promise.all([
    eventsOfEach(db, [layout], now),
    db.select({ name: spaces.name }).from(spaces).where(eq(spaces.id, layout.spaceId)).limit(1),
    db.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, layout.venueId)).limit(1),
    version === null ? null : lastSent(db, layout.id, version.version),
  ]);
  const event = itsEvent.get(layout.id) ?? null;
  const floorPlan = version?.payload.floorPlan ?? null;
  return {
    reviewStatus: layout.reviewStatus,
    timeZone: resolveRotaTimeZone(venue?.timeZone),
    layoutName: layoutTitle(layout.name, room?.name ?? null),
    event: event === null || event === "ended" ? null : { id: event.id, name: event.name, startsAt: event.startsAt?.toISOString() ?? null },
    roomName: room?.name ?? null,
    version: version === null ? null : {
      snapshotId: version.id,
      version: version.version,
      sentBy: sent?.by ?? null,
      sentAt: sent?.at.toISOString() ?? null,
      floorPlan: floorPlan === null ? null : gangwaysFloorPlanOf(floorPlan),
    },
  };
}
