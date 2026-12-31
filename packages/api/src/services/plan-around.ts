import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  ConfigurationReviewStatusSchema, eventDisplayName, evaluateInventoryAvailability, InventoryStockSchema, resolveRotaTimeZone, studioFurnishes, type InventoryWindow,
} from "@omnitwin/types";
import {
  PLAN_AROUND_BOOKED, PLAN_AROUND_EVENTS, PLAN_AROUND_LAYOUTS, type PlanAround, type PlanAroundEvent, type PlanBooked, type PlanStock,
} from "@omnitwin/types/plan-around";
import type { Database } from "../db/client.js";
import { assetDefinitions, bookings, configurations, eventConfigurationLinks, spaces, venueInventoryStock } from "../db/schema.js";
import { canReadInventory, isClientSideRole } from "../utils/query.js";
import { readEventScheduleGrant } from "./client-event-schedule.js";
import { openPlanFor, type PlanCaller, type PlanOpening, type PlanRecord, type Transaction } from "./plan-access.js";

// ---------------------------------------------------------------------------
// What is around a plan: the event it is linked to, and the hall's stock
//
// Who may read an event is decided where it is decided for everybody
// (readEventScheduleGrant, services/client-event-schedule.ts): the venue's own
// people, and a client through a plan of theirs that is linked to it. It also
// says which of the event's plans they can open. Whoever has this plan by its
// address alone, or made it without an account, is told of no event.
//
// All of it is read as it was at one moment, and nothing is written.
// ---------------------------------------------------------------------------

export type PlanAroundRead = { readonly kind: "read"; readonly around: PlanAround } | Exclude<PlanOpening, { readonly kind: "open" }>;

const NOTHING: PlanAround = { events: [], stock: null };

export async function readPlanAround(db: Database, planId: string, caller: PlanCaller): Promise<PlanAroundRead> {
  return db.transaction(async (tx): Promise<PlanAroundRead> => {
    const opening = await openPlanFor(tx, { id: planId }, caller);
    if (opening.kind !== "open") return opening;
    const { plan, reader } = opening;
    if (caller.user === null || reader === "maker" || reader === "link") return { kind: "read", around: NOTHING };
    const events = await eventsOf(tx, plan, caller.user.id);
    const readsStock = !isClientSideRole(caller.user.role) && canReadInventory(caller.user, plan.venue.id);
    const here = events.flatMap(({ booked }) => booked).filter(({ isThisRoom }) => isThisRoom);
    return { kind: "read", around: { events, stock: readsStock ? await stockOf(tx, plan.venue.id, here) : null } };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

async function eventsOf(tx: Transaction, plan: PlanRecord, userId: string): Promise<PlanAroundEvent[]> {
  const linked = await tx.selectDistinct({ id: eventConfigurationLinks.eventId }).from(eventConfigurationLinks)
    .where(eq(eventConfigurationLinks.configurationId, plan.id)).orderBy(asc(eventConfigurationLinks.eventId));
  const events: PlanAroundEvent[] = [];
  for (const { id } of linked) {
    if (events.length === PLAN_AROUND_EVENTS) break;
    // First that this plan is linked to it for them, and not only by a row that no longer counts.
    if (await readEventScheduleGrant(tx, userId, id, plan.id) === null) continue;
    const grant = await readEventScheduleGrant(tx, userId, id);
    if (grant === null) continue;
    const { event, venue } = grant.context;
    const timeZone = resolveRotaTimeZone(venue.timezone);
    events.push({
      id: event.id, name: eventDisplayName(event, timeZone), isCalledOff: event.status === "cancelled" || event.status === "lost", timeZone,
      booked: await bookedFor(tx, event.id, venue.id, plan.space.id),
      layouts: await layoutsOf(tx, plan.venue.slug, grant.links.filter((link) => link.id !== plan.id).map((link) => link.id)),
    });
  }
  return events;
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
