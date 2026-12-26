import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { configurations, handoffPacks, spaces } from "../db/schema.js";

// ---------------------------------------------------------------------------
// Which handoff pack stands for an event: one definition (T-695 review H1).
//
// The Event Day board shows it, the supplier passes compare against it to say
// the plan changed, a proposal's change to the event is recorded against it
// (and the hallkeeper asked to acknowledge it, routes/proposals.ts), and the
// compiler returns it unchanged only when it is already the event's. Each once
// had its own rule (the board and a proposal took any pack of the event; the
// compiler took the layout's own), so a recompile could return a pack the
// board did not show (review H1, K1, I5).
//
// An event in two rooms has a pack for each (T-1110). The newest of them all
// stands for the event, as above. The newest of one room holds that room's
// tasks: the board shows each room's to a page that asks, a setup sheet reads
// its own, and the compiler takes a room's ticks from it. A pack's room is its
// layout's.
// ---------------------------------------------------------------------------

/** Statuses whose pack still stands. Nothing writes the others today. */
export const STANDING_HANDOFF_PACK_STATUSES = ["compiled", "exported"] as const;

/** An event's packs, from any live layout of the event's venue. */
interface EventScope {
  readonly eventId: string;
  readonly venueId: string;
}

export type HandoffPackScope =
  /** An event's packs; with `spaceId`, only those of the layouts in that room. */
  | EventScope & { readonly spaceId?: string }
  /** A layout's own pack, compiled with no event. */
  | { readonly eventId: null; readonly configId: string };

export interface NewestHandoffPack {
  readonly id: string;
  readonly configId: string;
  readonly snapshotId: string;
  readonly compiledAt: Date;
}

/** The packs of the scope that stand; the query joins each to its layout. */
function standingIn(scope: HandoffPackScope) {
  return and(
    scope.eventId === null
      ? and(eq(handoffPacks.configId, scope.configId), isNull(handoffPacks.eventId))
      : and(
        eq(handoffPacks.eventId, scope.eventId),
        eq(configurations.venueId, scope.venueId),
        scope.spaceId === undefined ? undefined : eq(configurations.spaceId, scope.spaceId),
      ),
    isNull(configurations.deletedAt),
    inArray(handoffPacks.status, [...STANDING_HANDOFF_PACK_STATUSES]),
  );
}

/** Newest first: by compile time, then id. */
const NEWEST_FIRST = [desc(handoffPacks.compiledAt), desc(handoffPacks.id)] as const;

/** The newest standing pack in the scope, by compile time, then id; or null. */
export async function newestHandoffPack(db: Database, scope: HandoffPackScope): Promise<NewestHandoffPack | null> {
  const [row] = await db.select({
    id: handoffPacks.id,
    configId: handoffPacks.configId,
    snapshotId: handoffPacks.snapshotId,
    compiledAt: handoffPacks.compiledAt,
  })
    .from(handoffPacks)
    .innerJoin(configurations, eq(handoffPacks.configId, configurations.id))
    .where(standingIn(scope))
    .orderBy(...NEWEST_FIRST)
    .limit(1);
  return row ?? null;
}

/** A room of an event, and the pack that stands for it there. */
export interface RoomHandoffPack {
  readonly id: string;
  readonly configId: string;
  readonly version: number;
  readonly sourceLabel: string;
  readonly spaceId: string;
  readonly roomName: string;
  /** Whether it is the event's newest pack too: the one newestHandoffPack gives. */
  readonly newestOfEvent: boolean;
}

/**
 * Each room's newest standing pack of the event, by the rule and the order of
 * newestHandoffPack, with the room's name; the rooms in the venue's order
 * (sort order, name, id).
 *
 * The event's own newest pack is always one of them, and is named here rather
 * than asked for on its own: a compile between two questions would answer them
 * with packs that do not belong together.
 */
export async function newestHandoffPackOfEachRoom(db: Database, scope: EventScope): Promise<readonly RoomHandoffPack[]> {
  const ofEachRoom = db.selectDistinctOn([configurations.spaceId], {
    id: handoffPacks.id,
    configId: handoffPacks.configId,
    version: handoffPacks.version,
    sourceLabel: handoffPacks.sourceLabel,
    spaceId: configurations.spaceId,
    roomName: spaces.name,
    roomOrder: spaces.sortOrder,
    // Counted over every standing pack of the event, before one is kept for each room.
    newestOfEvent: sql<boolean>`row_number() over (order by ${sql.join([...NEWEST_FIRST], sql`, `)}) = 1`.as("newest_of_event"),
  })
    .from(handoffPacks)
    .innerJoin(configurations, eq(handoffPacks.configId, configurations.id))
    .innerJoin(spaces, eq(spaces.id, configurations.spaceId))
    .where(standingIn(scope))
    .orderBy(configurations.spaceId, ...NEWEST_FIRST)
    .as("of_each_room");
  return db.select({
    id: ofEachRoom.id,
    configId: ofEachRoom.configId,
    version: ofEachRoom.version,
    sourceLabel: ofEachRoom.sourceLabel,
    spaceId: ofEachRoom.spaceId,
    roomName: ofEachRoom.roomName,
    newestOfEvent: ofEachRoom.newestOfEvent,
  })
    .from(ofEachRoom)
    .orderBy(asc(ofEachRoom.roomOrder), asc(ofEachRoom.roomName), asc(ofEachRoom.spaceId));
}
