import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { EventPlanningContextResponseSchema } from "@omnitwin/types";
import { PlanAroundSchema, type PlanAround } from "@omnitwin/types/plan-around";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import {
  PLAN_ASKERS, PLAN_ASKER_NAMES, PLAN_CHAIR, PLAN_KINDS, PLAN_KIND_NAMES, PLAN_TABLE, PLAN_WORDS,
  disposablePlatformDatabase, plantPlansAndReaders, serverOn, type PlanAskerName, type PlansAndReaders, type PlantedPlan,
} from "./helpers/plan-readers.js";

// ---------------------------------------------------------------------------
// What is around a plan: GET /plans/:id/around, on the migrated database.
//
// An event in the venue's diary names a customer and a day, so what is proved
// is whom it is told to: every kind of reader at every kind of plan, through
// the whole app. Then what is told, and that it is the same that the event's
// own read tells the same person.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("What is around a plan");

vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const NOON = Date.UTC(2026, 11, 21, 12, 0, 0);
const HOUR_MS = 3_600_000;
const NO_STORE = "private, no-store";
/** The day of the event: 14 January, by the venue's clock and by this one. */
const at = (hour: number): Date => new Date(Date.UTC(2027, 0, 14, hour));
const EVENT = "CANARYEVENT Reid wedding";
const BOOKING = "CANARYBOOKING";
/** Whoever is told of a plan's event, where the plan is somebody's or the venue's own. */
const TOLD: readonly PlanAskerName[] = ["the owner", "the venue's admin", "the venue's manager", "the venue's staff", "the venue's hallkeeper", "a platform administrator"];
/** And whoever is told the hall's stock with it. */
const COUNTS: readonly PlanAskerName[] = ["the venue's admin", "the venue's manager", "the venue's staff", "the venue's hallkeeper"];

describe.skipIf(target === undefined)("what is around a plan, on the migrated database", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  let them: PlansAndReaders;
  let clock = NOON;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock);
    pool = new Pool({ connectionString: target, application_name: `plan_around_${randomUUID()}`, max: 6 });
    db = drizzle(pool, { schema });
    them = await plantPlansAndReaders(pool, db, new Date(NOON - HOUR_MS));
    server = await serverOn(target, () => { /* what it logs is another suite's */ });
  }, 180_000);
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    clock += HOUR_MS + 1_000;
    vi.setSystemTime(clock);
    // One room is booked once at a time, so what the case before this one booked goes first.
    await db.delete(schema.bookings).where(eq(schema.bookings.title, BOOKING));
  });
  afterEach(() => { vi.useRealTimers(); });
  afterAll(async () => {
    vi.useRealTimers();
    await server?.close();
    await them?.giveBack();
    await pool?.end();
  });

  const as = (asker: PlanAskerName, plan: PlantedPlan): Record<string, string> => them.headersFor(PLAN_ASKERS[asker], plan);
  const ask = (plan: PlantedPlan, headers: Record<string, string>) => server.inject({ method: "GET", url: `/plans/${plan.id}/around`, headers });
  async function around(asker: PlanAskerName, plan: PlantedPlan): Promise<PlanAround> {
    const answer = await ask(plan, as(asker, plan));
    expect([answer.statusCode, answer.headers["cache-control"]], `${asker}: ${answer.body}`).toEqual([200, NO_STORE]);
    return PlanAroundSchema.strict().parse(answer.json<{ readonly data: unknown }>().data);
  }

  /** An event of the venue, or of another one. */
  async function event(more: Partial<typeof schema.events.$inferInsert> = {}): Promise<string> {
    const id = more.id ?? randomUUID();
    await db.insert(schema.events).values({
      id, venueId: them.venueId, name: EVENT, eventType: "wedding", status: "in_planning", startsAt: at(14), endsAt: at(23),
      clientName: "CANARYCLIENT", notes: "CANARYNOTES", guestCount: 120, ...more,
    });
    return id;
  }
  const link = async (eventId: string, plan: PlantedPlan, linkType = "source_configuration", layoutVariantId: string | null = null): Promise<void> => {
    await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: plan.id, linkType, layoutVariantId });
  };
  const saloon = async (): Promise<string> => {
    const [room] = await db.select({ id: schema.spaces.id }).from(schema.spaces).where(and(eq(schema.spaces.slug, "saloon"), eq(schema.spaces.venueId, them.venueId))).limit(1);
    if (room === undefined) throw new Error("No saloon");
    return room.id;
  };
  const book = async (eventId: string, spaceId: string, from: number, to: number, more: Partial<typeof schema.bookings.$inferInsert> = {}): Promise<void> => {
    await db.insert(schema.bookings).values({
      venueId: them.venueId, spaceId, eventId, kind: "ink", status: "active", title: BOOKING, notes: "CANARYNOTES", startsAt: at(from), endsAt: at(to),
      ownerUserId: them.readers.staff.id, createdBy: them.readers.staff.id, ...more,
    });
  };
  const theirs = (more: { readonly review?: "archived" | "approved" | "draft"; readonly deleted?: boolean; readonly preview?: boolean } = {}): Promise<PlantedPlan> =>
    them.insertPlan({ ownerId: them.readers.owner.id, ...more });
  const count = async (assetDefinitionId: string, owned: number, more: Partial<typeof schema.venueInventoryStock.$inferInsert> = {}): Promise<void> => {
    await db.delete(schema.venueInventoryStock).where(eq(schema.venueInventoryStock.assetDefinitionId, assetDefinitionId));
    await db.insert(schema.venueInventoryStock).values({
      venueId: them.venueId, assetDefinitionId, revision: 1, ownedQuantity: owned, damagedQuantity: 0, unavailableQuantity: 0, hires: [],
      storageLocation: "CANARYSTORE", status: "active", effectiveAt: new Date(NOON - 24 * HOUR_MS), updatedBy: them.readers.admin.id, ...more,
    });
  };

  it.each(PLAN_KIND_NAMES)("%s: every reader is told of its event, or of none, or is refused as by the load", async (name) => {
    const plan = them.plan(name);
    const id = await event();
    await link(id, plan);
    await book(id, them.hallId, 14, 23);
    await count(PLAN_CHAIR, 40);
    const isNobodys = "preview" in PLAN_KINDS[name];
    for (const asker of PLAN_ASKER_NAMES) {
      const where = `${asker} at ${name}`;
      const [answer, load] = await Promise.all([ask(plan, as(asker, plan)), server.inject({ method: "GET", url: `/plans/${plan.id}`, headers: as(asker, plan) })]);
      expect([answer.statusCode, answer.headers["cache-control"]], where).toEqual([load.statusCode, NO_STORE]);
      if (answer.statusCode !== 200) {
        expect(answer.body, where).toBe(load.body);
        continue;
      }
      const said = PlanAroundSchema.strict().parse(answer.json<{ readonly data: unknown }>().data);
      expect(said.events.map((one) => one.id), where).toEqual(!isNobodys && TOLD.includes(asker) ? [id] : []);
      expect(said.stock === null, where).toBe(!COUNTS.includes(asker));
      if (said.events.length === 0) expect(answer.body, where).not.toMatch(/CANARYEVENT|2027-01-14/u);
      expect(answer.body, where).not.toMatch(/CANARYCLIENT|CANARYNOTES|CANARYBOOKING|CANARYSTORE/u);
    }
  });

  it("the rooms that are kept for it: what is confirmed and what is held, in the order of their times, and nothing else in the diary", async () => {
    const plan = await theirs(), id = await event(), other = await event({ name: "CANARYOTHER" });
    const upstairs = await saloon();
    await link(id, plan);
    await book(id, them.hallId, 14, 23);
    await book(id, upstairs, 9, 12, { kind: "hold", rank: 2 });
    await book(id, upstairs, 1, 2, { kind: "hold", rank: 1, status: "released" });
    await book(id, upstairs, 3, 4, { kind: "prospect" });
    await book(id, them.hallId, 5, 6, { deletedAt: new Date(NOON) });
    await book(other, them.hallId, 7, 8);
    const expected = [
      { isConfirmed: false, roomName: "Saloon", roomSlug: "saloon", isThisRoom: false, startsAt: at(9).toISOString(), endsAt: at(12).toISOString() },
      { isConfirmed: true, roomName: "Grand Hall", roomSlug: "grand-hall", isThisRoom: true, startsAt: at(14).toISOString(), endsAt: at(23).toISOString() },
    ];
    for (const asker of ["the owner", "the venue's staff"] as const) {
      const [one] = (await around(asker, plan)).events;
      expect(one, asker).toMatchObject({ id, name: EVENT, timeZone: "Europe/London", booked: expected });
      // The event's own read says the same to the same person.
      const own = await server.inject({ method: "GET", url: `/events/${id}/planning-context`, headers: as(asker, plan) });
      const { slots } = EventPlanningContextResponseSchema.parse(own.json()).data.data;
      expect(one?.booked.map((kept) => [kept.isConfirmed ? "ink" : "hold", kept.roomName, kept.startsAt, kept.endsAt]), asker)
        .toEqual(slots.map((slot) => [slot.kind, slot.room.name, slot.startsAt, slot.endsAt]));
    }
  });

  it("an event that nobody named has the name that the diary shows for it", async () => {
    const plan = await theirs(), id = await event({ name: " " });
    await link(id, plan);
    expect((await around("the owner", plan)).events[0]?.name).toMatch(/^Wedding\b.*14 January/u);
  });

  it("its other layouts: the venue has all that are still gone on with, a client their own, and nobody one that was put away or removed", async () => {
    const id = await event(), plan = await theirs(), second = await theirs({ review: "approved" }), stranger = await them.insertPlan({ ownerId: them.readers.stranger.id });
    const venues = await them.insertPlan({ ownerId: null });
    for (const one of [plan, second, stranger, venues, await theirs({ review: "archived" }), await theirs({ deleted: true }), await them.insertPlan({ preview: true })]) await link(id, one);
    const layouts = async (asker: PlanAskerName) => (await around(asker, plan)).events[0]?.layouts ?? [];
    expect((await layouts("the owner")).map((one) => one.id)).toEqual([second.id]);
    expect(await layouts("the owner")).toEqual([{ id: second.id, name: PLAN_WORDS.name, roomName: "Grand Hall", reviewStatus: "approved", opensHere: true }]);
    expect((await layouts("the venue's staff")).map((one) => one.id).sort()).toEqual([second.id, stranger.id, venues.id].sort());
    // Each of them opens for whoever was told of it.
    for (const asker of ["the owner", "the venue's staff"] as const) for (const one of await layouts(asker)) {
      expect((await server.inject({ method: "GET", url: `/plans/${one.id}`, headers: as(asker, plan) })).statusCode, asker).toBe(200);
    }
  });

  it("one in a room that this planner does not lay out is said to open in the other", async () => {
    const id = await event(), plan = await theirs(), upstairs = await them.insertPlan({ ownerId: them.readers.owner.id, spaceId: await saloon() });
    await link(id, plan);
    await link(id, upstairs);
    expect((await around("the owner", plan)).events[0]?.layouts).toEqual([{ id: upstairs.id, name: PLAN_WORDS.name, roomName: "Saloon", reviewStatus: "draft", opensHere: false }]);
  });

  it("a room that the venue has taken out of use is not told", async () => {
    const id = await event(), plan = await theirs(), upstairs = await saloon();
    await link(id, plan);
    await book(id, them.hallId, 14, 23);
    await book(id, upstairs, 9, 12);
    const rooms = async (): Promise<readonly string[]> => (await around("the owner", plan)).events[0]?.booked.map((one) => one.roomName) ?? [];
    expect(await rooms()).toEqual(["Saloon", "Grand Hall"]);
    await db.update(schema.spaces).set({ deletedAt: new Date(NOON) }).where(eq(schema.spaces.id, upstairs));
    try { expect(await rooms()).toEqual(["Grand Hall"]); }
    finally { await db.update(schema.spaces).set({ deletedAt: null }).where(eq(schema.spaces.id, upstairs)); }
  });

  it("a link that no longer counts, and an event that is gone, tell nothing", async () => {
    const plan = await theirs(), let_go = await event(), gone = await event({ deletedAt: new Date(NOON) }), another = await event({ venueId: them.otherVenueId, name: "CANARYELSEWHERE" });
    const variant = randomUUID();
    await db.insert(schema.layoutVariants).values({ id: variant, eventId: let_go, configurationId: plan.id, name: "First idea", status: "archived" });
    await link(let_go, plan, "variant_configuration", variant);
    await link(gone, plan);
    await link(another, plan);
    for (const asker of ["the owner", "the venue's admin", "a platform administrator"] as const) expect((await around(asker, plan)).events, asker).toEqual([]);
    // However many of them there are, they do not stand before one that counts: its id is the last of all.
    for (let more = 0; more < 4; more += 1) await link(await event({ deletedAt: new Date(NOON) }), plan);
    const last = await event({ id: `ffffffff-ffff-4fff-bfff-${randomUUID().slice(24)}` });
    await link(last, plan);
    expect((await around("the owner", plan)).events.map((one) => one.id)).toEqual([last]);
  });

  it("whether the event still goes ahead: called off by the venue, or every option on it gone", async () => {
    const plan = await theirs(), id = await event();
    await link(id, plan);
    const isCalledOff = async (): Promise<boolean | undefined> => (await around("the owner", plan)).events[0]?.isCalledOff;
    expect(await isCalledOff()).toBe(false);
    for (const status of ["cancelled", "lost"]) {
      await db.update(schema.events).set({ status }).where(eq(schema.events.id, id));
      expect(await isCalledOff(), status).toBe(true);
    }
  });

  it("how many of a piece the hall can use: what is whole, with what is hired for as long as the room is kept", async () => {
    const plan = await theirs(), id = await event();
    await link(id, plan);
    const usable = async (assetDefinitionId = PLAN_CHAIR): Promise<number | undefined> =>
      (await around("the venue's staff", plan)).stock?.find((one) => one.assetDefinitionId === assetDefinitionId)?.usable;
    const hired = (quantity: number, from: number, to: number) => ({ id: randomUUID(), quantity, startsAt: at(from).toISOString(), endsAt: at(to).toISOString() });
    await count(PLAN_CHAIR, 200, { damagedQuantity: 15, unavailableQuantity: 5, hires: [hired(50, 12, 24)] });
    expect((await around("the venue's staff", plan)).stock?.find((one) => one.assetDefinitionId === PLAN_CHAIR)?.name).toBeTruthy();
    // No time is kept yet: what it has of its own.
    expect(await usable()).toBe(180);
    // Nor by a time in another room.
    await book(id, await saloon(), 14, 23);
    expect(await usable()).toBe(180);
    await book(id, them.hallId, 14, 23);
    expect(await usable()).toBe(230);
    // It is kept for longer than the hired ones are there.
    await book(id, them.hallId, 8, 10);
    expect(await usable()).toBe(180);
    await count(PLAN_CHAIR, 200, { status: "retired" });
    expect(await usable()).toBe(0);
    // Nobody has counted these, and those were counted after the day.
    expect(await usable(PLAN_TABLE)).toBeUndefined();
    await count(PLAN_CHAIR, 200, { effectiveAt: at(20) });
    expect(await usable()).toBeUndefined();
    // Counted between two of its days: it is known for the later one.
    await count(PLAN_CHAIR, 200, { effectiveAt: at(12), hires: [hired(30, 13, 24)] });
    expect(await usable()).toBe(230);
    // What this server cannot read of one piece takes nothing from the others.
    await count(PLAN_TABLE, 12);
    await db.execute(sql`UPDATE venue_inventory_stock SET hires = '[{"id":"no"}]'::jsonb WHERE asset_definition_id = ${PLAN_CHAIR}`);
    expect([await usable(), await usable(PLAN_TABLE)]).toEqual([undefined, 12]);
  });

  it("asks by the plan's id alone, and writes nothing", async () => {
    const plan = await theirs(), id = await event();
    await link(id, plan);
    const before = (await pool.query("SELECT xmin, updated_at FROM configurations WHERE id = $1", [plan.id])).rows;
    await around("the owner", plan);
    expect((await pool.query("SELECT xmin, updated_at FROM configurations WHERE id = $1", [plan.id])).rows).toEqual(before);
    const byCode = await server.inject({ method: "GET", url: `/plans/${plan.code}/around`, headers: as("the owner", plan) });
    expect([byCode.statusCode, byCode.headers["cache-control"]]).toEqual([400, NO_STORE]);
  });
});
