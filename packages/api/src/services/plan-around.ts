import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  ConfigurationReviewStatusSchema, eventDisplayName, evaluateInventoryAvailability, InventoryStockSchema, resolveRotaTimeZone, studioFurnishes, type InventoryWindow,
} from "@omnitwin/types";
import {
  PLAN_AROUND_BOOKED, PLAN_AROUND_EVENTS, PLAN_AROUND_LAYOUTS, type PlanAround, type PlanAroundEvent, type PlanBooked, type PlanStock,
} from "@omnitwin/types/plan-around";
import type { Database } from "../db/client.js";
import { assetDefinitions, bookings, configurations, eventConfigurationLinks, events, spaces, venueInventoryStock } from "../db/schema.js";
import { canReadInventory, canWriteEvents, isClientSideRole } from "../utils/query.js";
import { readEventScheduleGrant } from "./client-event-schedule.js";
import { openPlanFor, type PlanCaller, type PlanOpening, type PlanRecord, type Transaction } from "./plan-access.js";
import { eventsByTheirActs, isCalledOff, readActs, standingsOf, type Standing } from "./plan-acts.js";
import { shownFrom } from "./plan-earlier.js";

// ---------------------------------------------------------------------------
// What is around a plan: the event it is linked to, and the hall's stock
//
// Who may read an event is decided where it is decided for everybody
// (readEventScheduleGrant, services/client-event-schedule.ts): the venue's own
// people, and a client through a plan of theirs that is linked to it. It also
// says which of the event's plans they can open. Whoever has this plan by its
// address alone, or made it without an account, is told of no event.
//
// The acts of its day, and which layout each goes by, are the venue's own
// working order (services/plan-acts.ts): a client is not told of them. For the
// venue, an event with an act that goes by this plan is around it too, linked
// or not.
//
// All of it is read as it was at one moment, and nothing is written.
// ---------------------------------------------------------------------------

export type PlanAroundRead = { readonly kind: "read"; readonly around: PlanAround } | Exclude<PlanOpening, { readonly kind: "open" }>;

const NOTHING: PlanAround = { revision: null, events: [], further: 0, stock: null };

export async function readPlanAround(db: Database, planId: string, caller: PlanCaller, now = new Date()): Promise<PlanAroundRead> {
  return db.transaction(async (tx): Promise<PlanAroundRead> => {
    const opening = await openPlanFor(tx, { id: planId }, caller);
    if (opening.kind !== "open") return opening;
    const { plan, reader } = opening;
    if (caller.user === null || reader === "maker" || reader === "link") return { kind: "read", around: NOTHING };
    const standing = reader === "venue" || reader === "platform" ? standingsOf(tx, plan, await shownFrom(tx, plan, reader)) : null;
    const found = await eventsOf(tx, plan, caller.user, standing, now);
    const readsStock = !isClientSideRole(caller.user.role) && canReadInventory(caller.user, plan.venue.id);
    const here = found.events.flatMap(({ booked }) => booked).filter(({ isThisRoom }) => isThisRoom);
    return { kind: "read", around: { revision: plan.revision, ...found, stock: readsStock ? await stockOf(tx, plan.venue.id, here) : null } };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/** The next to come first. Then those that have no day yet, and then the past ones, the last of them first. */
async function nearestFirst(tx: Transaction, ids: readonly string[], now: Date): Promise<readonly string[]> {
  if (ids.length === 0) return [];
  const rows = await tx.select({ id: events.id, startsAt: events.startsAt, endsAt: events.endsAt }).from(events).where(inArray(events.id, [...ids]));
  const placed = rows.map(({ id, startsAt, endsAt }) => {
    const begins = (startsAt ?? endsAt)?.getTime(), isOver = begins !== undefined && Math.max(begins, endsAt?.getTime() ?? begins) < now.getTime();
    return { id, kind: begins === undefined ? 1 : isOver ? 2 : 0, at: isOver ? -begins : begins ?? 0 };
  });
  return placed.sort((one, other) => one.kind - other.kind || one.at - other.at || (one.id < other.id ? -1 : 1)).map(({ id }) => id);
}

/** `standing`: how the versions of this plan that acts go by stand to it, for whoever is told of the acts. */
async function eventsOf(tx: Transaction, plan: PlanRecord, user: NonNullable<PlanCaller["user"]>, standing: Standing | null, now: Date): Promise<Pick<PlanAround, "events" | "further">> {
  const linked = await tx.selectDistinct({ id: eventConfigurationLinks.eventId }).from(eventConfigurationLinks).where(eq(eventConfigurationLinks.configurationId, plan.id));
  // A layout that was chosen for an act is that event's too, though no link says so.
  const byTheirActs = new Set(standing === null ? [] : await eventsByTheirActs(tx, plan));
  // First that this plan is linked to it for them, and not only by a row that no longer counts.
  const isTheirs = async (id: string): Promise<boolean> => byTheirActs.has(id) || await readEventScheduleGrant(tx, user.id, id, plan.id) !== null;
  const told: PlanAroundEvent[] = [];
  let further = 0;
  for (const id of await nearestFirst(tx, [...new Set([...linked.map((link) => link.id), ...byTheirActs])], now)) {
    if (!await isTheirs(id)) continue;
    if (told.length === PLAN_AROUND_EVENTS) {
      further += 1;
      continue;
    }
    const grant = await readEventScheduleGrant(tx, user.id, id);
    if (grant === null) continue;
    const { event, venue } = grant.context;
    const timeZone = resolveRotaTimeZone(venue.timezone);
    told.push({
      id: event.id, name: eventDisplayName(event, timeZone), isCalledOff: isCalledOff(event), timeZone,
      booked: await bookedFor(tx, event.id, venue.id, plan.space.id),
      layouts: await layoutsOf(tx, plan.venue.slug, grant.links.filter((link) => link.id !== plan.id).map((link) => link.id)),
      acts: standing === null ? null : await readActs(tx, plan, event.id, standing),
      mayChoose: standing !== null && canWriteEvents(user, venue.id),
    });
  }
  return { events: told, further };
}

/** The rooms that are kept for an event: what the venue has confirmed and what it holds, in rooms that it still uses. */
async function bookedFor(tx: Transaction, eventId: string, venueId: string, roomId: string): Promise<PlanBooked[]> {
  const rows = await tx.select({ kind: bookings.kind, startsAt: bookings.startsAt, endsAt: bookings.endsAt, room: { id: spaces.id, name: spaces.name, slug: spaces.slug } })
    .from(bookings)
    .innerJoin(spaces, and(eq(spaces.id, bookings.spaceId), eq(spaces.venueId, venueId), isNull(spaces.deletedAt)))
    .where(and(eq(bookings.eventId, eventId), eq(bookings.venueId, venueId), eq(bookings.status, "active"), isNull(bookings.deletedAt),
      inArray(bookings.kind, ["hold", "ink"])))
    .orderBy(asc(bookings.startsAt), asc(bookings.id)).limit(PLAN_AROUND_BOOKED);
  return rows.map((row) => ({
    isConfirmed: row.kind === "ink", roomName: row.room.name, roomSlug: row.room.slug, isThisRoom: row.room.id === roomId,
    startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(),
  }));
}

/** The event's other plans that they can open. One that was put away is left out: nobody goes on with it. */
async function layoutsOf(tx: Transaction, venueSlug: string, ids: readonly string[]): Promise<PlanAroundEvent["layouts"]> {
  if (ids.length === 0) return [];
  const rows = await tx.select({ id: configurations.id, name: configurations.name, room: { name: spaces.name, slug: spaces.slug }, reviewStatus: configurations.reviewStatus })
    .from(configurations).innerJoin(spaces, eq(spaces.id, configurations.spaceId))
    .where(and(inArray(configurations.id, [...ids]), ne(configurations.reviewStatus, "archived")))
    .orderBy(asc(configurations.name), asc(configurations.id)).limit(PLAN_AROUND_LAYOUTS);
  return rows.map(({ id, name, room, reviewStatus }) => ({
    id, name, roomName: room.name, reviewStatus: ConfigurationReviewStatusSchema.parse(reviewStatus), opensHere: studioFurnishes(venueSlug, room.slug),
  }));
}

/**
 * How many of each piece the venue can use for as long as the room is kept for the event, with what it has hired for that
 * time. With no time kept, what it has of its own. What other events take of it on the same day is not in this number.
 */
async function stockOf(tx: Transaction, venueId: string, kept: readonly InventoryWindow[]): Promise<PlanStock[]> {
  const rows = await tx.select({ row: venueInventoryStock, name: assetDefinitions.name }).from(venueInventoryStock)
    .innerJoin(assetDefinitions, eq(assetDefinitions.id, venueInventoryStock.assetDefinitionId))
    .where(eq(venueInventoryStock.venueId, venueId)).orderBy(asc(venueInventoryStock.assetDefinitionId));
  return rows.flatMap(({ row: { updatedBy: _updatedBy, ...row }, name }): PlanStock[] => {
    const read = InventoryStockSchema.safeParse({ ...row, effectiveAt: row.effectiveAt.toISOString() });
    if (!read.success) return [];
    const stock = read.data;
    // What the venue had before it counted is not known. An event may have a day that is past and one to come.
    const since = kept.filter(({ startsAt }) => Date.parse(startsAt) >= row.effectiveAt.getTime());
    if (since.length === 0 && kept.length > 0) return [];
    const own = stock.status === "retired" ? 0 : stock.ownedQuantity - stock.damagedQuantity - stock.unavailableQuantity;
    const usable = kept.length === 0 ? own
      : Math.min(...since.map(({ startsAt, endsAt }) => evaluateInventoryAvailability(stock, [], { startsAt, endsAt }).minimumRemainingQuantity));
    return [{ assetDefinitionId: stock.assetDefinitionId, name, usable }];
  });
}
