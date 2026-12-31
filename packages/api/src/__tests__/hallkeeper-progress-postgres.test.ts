import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HallkeeperSheetV2Schema, TickCheckedSinceSchema, TickClearedSinceSchema, TickEventNotServedSchema, USER_ROLES } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { hallkeeperSheetRoutes } from "../routes/hallkeeper-sheet.js";
import { letInTo } from "./helpers/let-in.js";
import { pdfText } from "./helpers/pdf-text.js";

// ---------------------------------------------------------------------------
// A setup sheet's ticks against real PostgreSQL (migration 0101).
//
// hallkeeper_progress keyed a tick on the layout alone, so a layout reused
// for a second event opened with the first event's ticks and the Day Board
// could count a room as set that nobody had touched tonight. Which event a
// tick belongs to is a WHERE clause, a unique key and an ON CONFLICT target —
// none of which a mock can prove — so the routes run here against a
// disposable database.
//
// Never reads DATABASE_URL/.env. Opt in with a separately provisioned,
// disposable local database:
//   VENVIEWER_PROGRESS_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55431/venviewer_progress_test
// ---------------------------------------------------------------------------

// The routes authenticate with the test-mode bearer.
process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PROGRESS_TEST_DATABASE_URL"];

function assertTestTarget(raw: string): void {
  const url = new URL(raw);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_progress_test" || url.search !== "" || url.hash !== "") {
    throw new Error("Sheet tick tests require the explicit loopback venviewer_progress_test database");
  }
}

describe("sheet tick PostgreSQL target guard", () => {
  it.each([
    "postgresql://user@production.example/venviewer_progress_test",
    "postgresql://postgres@127.0.0.1/production",
    "postgresql://postgres@127.0.0.1/venviewer_progress_test?host=production.example",
  ])("rejects an unsafe target: %s", (url) => {
    expect(() => { assertTestTarget(url); }).toThrow();
  });
});

interface ProgressBody { readonly data: { readonly eventId: string | null; readonly linkedEvents: number; readonly checked: Record<string, string>;
  readonly quantities: Record<string, number> } }
interface SummaryBody { readonly data: { readonly total: number; readonly checked: number } }
interface SheetBody { readonly data: { readonly phases: readonly { readonly zones: readonly { readonly rows: readonly { readonly key: string }[] }[] }[] } }

describe.skipIf(target === undefined)("a setup sheet's ticks belong to the event the room was set for", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    assertTestTarget(target);
    pool = new Pool({ connectionString: target });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database)
      .toBe("venviewer_progress_test");
    db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    server = Fastify();
    await server.register(hallkeeperSheetRoutes, { db, prefix: "/hallkeeper" });
    await server.ready();
  }, 120000);

  afterAll(async () => { await server?.close(); await pool?.end(); });

  /** One room and one layout of one chair (one sheet row), linked to `eventCount` events. */
  async function layout(eventCount: number) {
    const venueId = randomUUID(); const roomId = randomUUID(); const userId = randomUUID();
    const configId = randomUUID(); const assetId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "DEMO ONLY venue", slug: venueId, address: "Test only" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Room", slug: `room-${roomId}`, widthM: "10", lengthM: "10", heightM: "3",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    await db.insert(schema.users).values({ id: userId, venueId, name: "Test hallkeeper", email: `${userId}@demo.invalid`, role: "hallkeeper" });
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId: roomId, userId: null,
      name: "DEMO ONLY plan", slug: `plan-${configId}`, layoutStyle: "custom" });
    await db.insert(schema.assetDefinitions).values({ id: assetId, name: "Chair", category: "chair", widthM: ".45", depthM: ".45", heightM: ".9", collisionType: "box" });
    await db.insert(schema.placedObjects).values({ configurationId: configId, assetDefinitionId: assetId,
      positionX: "1", positionY: "0", positionZ: "1", coordinateWriteToken: randomUUID() });
    const eventIds: string[] = [];
    for (let index = 0; index < eventCount; index += 1) {
      const eventId = randomUUID();
      await db.insert(schema.events).values({ id: eventId, venueId, createdBy: userId, name: `DEMO ONLY event ${String(index)}` });
      await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, linkType: "variant_configuration" });
      eventIds.push(eventId);
    }
    const headers = { authorization: `Bearer ${JSON.stringify({ id: userId, name: "Test hallkeeper", email: `${userId}@demo.invalid`, role: "hallkeeper", venueId })}` };
    const sheet = await server.inject({ method: "GET", url: `/hallkeeper/${configId}/v2`, headers });
    expect(sheet.statusCode, sheet.body).toBe(200);
    const rowKey = sheet.json<SheetBody>().data.phases[0]?.zones[0]?.rows[0]?.key;
    if (rowKey === undefined) throw new Error("The fixture layout must have a sheet row");
    return { configId, userId, eventIds, headers, rowKey };
  }
  type Layout = Awaited<ReturnType<typeof layout>>;

  const query = (eventId: string | null): string => eventId === null ? "" : `?eventId=${eventId}`;

  async function tick(f: Layout, eventId: string | null, checked?: boolean): Promise<void> {
    const response = await server.inject({ method: "PATCH", url: `/hallkeeper/${f.configId}/progress${query(eventId)}`,
      headers: f.headers, payload: checked === undefined ? { rowKey: f.rowKey } : { rowKey: f.rowKey, checked } });
    expect(response.statusCode, response.body).toBe(200);
  }

  async function progress(f: Layout, eventId: string | null): Promise<ProgressBody["data"]> {
    const response = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/progress${query(eventId)}`, headers: f.headers });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<ProgressBody>().data;
  }

  async function summary(f: Layout, eventId: string | null): Promise<SummaryBody["data"]> {
    const response = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/summary${query(eventId)}`, headers: f.headers });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SummaryBody>().data;
  }

  async function storedEvents(f: Layout): Promise<(string | null)[]> {
    const rows = await db.select({ eventId: schema.hallkeeperProgress.eventId }).from(schema.hallkeeperProgress)
      .where(eq(schema.hallkeeperProgress.configId, f.configId));
    return rows.map((row) => row.eventId).sort((a, b) => String(a).localeCompare(String(b)));
  }

  it("a reused layout opens tonight with nothing ticked, and last night's ticks stay last night's", async () => {
    const f = await layout(2);
    const [lastNight, tonight] = f.eventIds as [string, string];
    await tick(f, lastNight, true);

    expect(await progress(f, tonight)).toEqual({ configId: f.configId, eventId: tonight, linkedEvents: 2, checked: {}, quantities: {} });
    expect(await summary(f, tonight)).toMatchObject({ total: 1, checked: 0 });

    const earlier = await progress(f, lastNight);
    expect(earlier.eventId).toBe(lastNight);
    expect(Object.keys(earlier.checked)).toEqual([f.rowKey]);
    expect(await summary(f, lastNight)).toMatchObject({ total: 1, checked: 1 });
  });

  it("keeps one tick per row per event: a replayed tick stays one, and unticking one event leaves the other", async () => {
    const f = await layout(2);
    const [first, second] = f.eventIds as [string, string];
    await tick(f, first, true);
    await tick(f, first, true);
    await tick(f, second, true);
    expect(await storedEvents(f)).toEqual([first, second].sort());

    await tick(f, second, false);
    expect(await storedEvents(f)).toEqual([first]);
    // The legacy toggle keeps to the event too.
    await tick(f, second);
    expect(await storedEvents(f)).toEqual([first, second].sort());
  });

  it("a sheet opened without an event keeps the layout's only event's ticks", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    await tick(f, null, true);

    expect(await storedEvents(f)).toEqual([only]);
    expect(Object.keys((await progress(f, only)).checked)).toEqual([f.rowKey]);
    expect(await summary(f, only)).toMatchObject({ checked: 1 });
  });

  it("never counts older ticks that carry no event towards an event", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    await db.insert(schema.hallkeeperProgress).values({ configId: f.configId, eventId: null, rowKey: f.rowKey, checkedBy: f.userId });

    expect(await summary(f, only)).toMatchObject({ total: 1, checked: 0 });
    expect(await progress(f, null)).toEqual({ configId: f.configId, eventId: only, linkedEvents: 1, checked: {}, quantities: {} });
  });

  // The Day Board can offer a layout for an event that reaches it only through
  // a frozen phase plan, with no link row: that event's ticks are its own.
  // Any other event of the venue is not the layout's (T-695 api-eventday-sheet-6).
  it("keeps ticks for an event the layout reaches only through a frozen phase plan as that event's own", async () => {
    const f = await layout(1);
    const [linked] = f.eventIds as [string];
    const [{ venueId, spaceId }] = await db.select({ venueId: schema.configurations.venueId, spaceId: schema.configurations.spaceId })
      .from(schema.configurations).where(eq(schema.configurations.id, f.configId)) as [{ venueId: string; spaceId: string }];
    const frozenOnly = randomUUID(); const phaseId = randomUUID();
    await db.insert(schema.events).values({ id: frozenOnly, venueId, createdBy: f.userId, name: "DEMO ONLY frozen-plan event" });
    await db.insert(schema.eventPhases).values({ id: phaseId, eventId: frozenOnly, spaceId, name: "Dinner", sortOrder: 0, durationMinutes: 180 });
    const frozenAt = new Date("2026-11-20T10:00:00.000Z");
    await db.insert(schema.phaseLayoutSnapshots).values({ eventPhaseId: phaseId, configurationId: f.configId, status: "frozen", frozenBy: f.userId, createdAt: frozenAt, frozenAt });

    await tick(f, frozenOnly, true);
    expect(await storedEvents(f)).toEqual([frozenOnly]);
    expect(await summary(f, frozenOnly)).toMatchObject({ checked: 1 });
    expect(await summary(f, linked)).toMatchObject({ checked: 0 });
    expect(await progress(f, frozenOnly)).toMatchObject({ eventId: frozenOnly, linkedEvents: 2 });

    // An event of the same venue the layout does not serve is a stale link.
    const unrelated = randomUUID();
    await db.insert(schema.events).values({ id: unrelated, venueId, createdBy: f.userId, name: "DEMO ONLY unrelated event" });
    expect(await progress(f, unrelated)).toMatchObject({ eventId: null, linkedEvents: 2 });
  });

  it("ignores another venue's event, keeping to the layout's own", async () => {
    const f = await layout(1);
    const [linked] = f.eventIds as [string];
    const elsewhere = await layout(1);
    const [foreign] = elsewhere.eventIds as [string];

    await tick(f, foreign, true);
    expect(await storedEvents(f)).toEqual([linked]);
    expect(await progress(f, foreign)).toMatchObject({ eventId: linked });
  });

  it("keeps a layout with several events and none named to its own eventless ticks, once per row", async () => {
    const f = await layout(2);
    await tick(f, null, true);
    await tick(f, null, true);
    // An event the layout is not linked to is ignored, as the sheet's own times ignore it.
    await tick(f, randomUUID(), true);
    expect(await storedEvents(f)).toEqual([null]);

    const eventless = await progress(f, null);
    expect(eventless.eventId).toBeNull();
    // The sheet uses this to say these ticks count on no Day Board.
    expect(eventless.linkedEvents).toBe(2);
    expect(Object.keys(eventless.checked)).toEqual([f.rowKey]);
    for (const eventId of f.eventIds) expect(await summary(f, eventId)).toMatchObject({ checked: 0 });
  });

  // Release audit tenancy-f-2: the checklist is the venue crew's record of
  // its own work. The layout's owner reads it; only the venue's floor ticks.
  async function ownedBy(f: Layout, role: string, venueId: string | null) {
    const ownerId = randomUUID();
    await db.insert(schema.users).values({ id: ownerId, venueId, name: "Layout owner", email: `${ownerId}@demo.invalid`, role });
    await db.update(schema.configurations).set({ userId: ownerId }).where(eq(schema.configurations.id, f.configId));
    return { authorization: `Bearer ${JSON.stringify({ id: ownerId, name: "Layout owner", email: `${ownerId}@demo.invalid`, role, venueId })}` };
  }

  /** The account in a request's own headers. */
  function ownerOf(headers: { readonly authorization: string }): string {
    return (JSON.parse(headers.authorization.slice("Bearer ".length)) as { id: string }).id;
  }

  function patchAs(f: Layout, headers: { authorization: string }, eventId: string | null, checked?: boolean) {
    return server.inject({ method: "PATCH", url: `/hallkeeper/${f.configId}/progress${query(eventId)}`,
      headers, payload: checked === undefined ? { rowKey: f.rowKey } : { rowKey: f.rowKey, checked } });
  }

  it.each(["client", "planner"])("a %s who owns the layout reads its checklist and cannot tick it", async (role) => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const owner = await ownedBy(f, role, null);

    for (const checked of [true, undefined]) {
      const refused = await patchAs(f, owner, only, checked);
      expect(refused.statusCode, refused.body).toBe(403);
      expect(refused.json<{ code: string }>().code).toBe("FORBIDDEN");
    }
    expect(await storedEvents(f)).toEqual([]);

    // Reading stays theirs.
    const read = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/progress${query(only)}`, headers: owner });
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json<ProgressBody>().data.checked).toEqual({});
    const sheet = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/summary${query(only)}`, headers: owner });
    expect(sheet.statusCode, sheet.body).toBe(200);
  });

  it("a hallkeeper's tick survives the owner's untick, and the Day Board's count with it", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const owner = await ownedBy(f, "client", null);
    // Let in to the event, they read its ticks as the floor does.
    await letInTo(db, only, ownerOf(owner));
    await tick(f, only, true);

    expect((await patchAs(f, owner, only, false)).statusCode).toBe(403);
    // The legacy toggle would have flipped it off.
    expect((await patchAs(f, owner, only)).statusCode).toBe(403);
    expect(await storedEvents(f)).toEqual([only]);
    expect(await summary(f, only)).toMatchObject({ total: 1, checked: 1 });

    const read = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/progress${query(only)}`, headers: owner });
    expect(Object.keys(read.json<ProgressBody>().data.checked)).toEqual([f.rowKey]);
  });

  it("another venue's staff who own a layout here read it and cannot tick it", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const elsewhere = randomUUID();
    await db.insert(schema.venues).values({ id: elsewhere, name: "DEMO ONLY other venue", slug: elsewhere, address: "Test only" });
    const owner = await ownedBy(f, "staff", elsewhere);

    expect((await patchAs(f, owner, only, true)).statusCode).toBe(403);
    expect(await storedEvents(f)).toEqual([]);
    expect((await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/progress${query(only)}`, headers: owner })).statusCode).toBe(200);
  });

  it.each(["staff", "manager", "admin"])("the venue's %s ticks as the hallkeeper does", async (role) => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const [{ venueId }] = await db.select({ venueId: schema.configurations.venueId }).from(schema.configurations)
      .where(eq(schema.configurations.id, f.configId)) as [{ venueId: string }];
    const id = randomUUID();
    await db.insert(schema.users).values({ id, venueId, name: "Venue floor", email: `${id}@demo.invalid`, role });
    const headers = { authorization: `Bearer ${JSON.stringify({ id, name: "Venue floor", email: `${id}@demo.invalid`, role, venueId })}` };
    const response = await patchAs(f, headers, only, true);
    expect(response.statusCode, response.body).toBe(200);
    expect(await storedEvents(f)).toEqual([only]);
  });

  // The API's rule for reading a sheet: the venue's floor reads every sheet
  // of its venue; anyone else reads a sheet only of a layout they own,
  // whatever their role, and only the floor ticks.
  it.each([...USER_ROLES])("a %s reads a sheet of the venue only from its floor or as the layout's owner", async (role) => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const [{ venueId }] = await db.select({ venueId: schema.configurations.venueId }).from(schema.configurations)
      .where(eq(schema.configurations.id, f.configId)) as [{ venueId: string }];
    const id = randomUUID();
    await db.insert(schema.users).values({ id, venueId, name: "Venue member", email: `member-${id}`, role });
    const member = { authorization: `Bearer ${JSON.stringify({ id, name: "Venue member", email: `member-${id}`, role, venueId })}` };
    const floor = ["admin", "manager", "staff", "hallkeeper"].includes(role);
    for (const path of ["v2", "summary", "progress"]) {
      const read = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/${path}${query(only)}`, headers: member });
      expect(read.statusCode, `${path}: ${read.body}`).toBe(floor ? 200 : 403);
    }

    const owner = await ownedBy(f, role, null);
    for (const path of ["v2", "summary", "progress"]) {
      const read = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/${path}${query(only)}`, headers: owner });
      expect(read.statusCode, `${path}: ${read.body}`).toBe(200);
    }
    // Owning it gives no tick.
    expect((await patchAs(f, owner, only, true)).statusCode).toBe(403);
  });

  // A planner tab left open on an event since cancelled, which the layout
  // still links, opens the sheet for it. The sheet reads it as an event the
  // layout does not serve: the live event's hours, never the cancelled
  // event's as though it were going ahead. Its ticks are the case below.
  it("reads a cancelled event the layout still links as one it does not serve, in its times", async () => {
    const f = await layout(2);
    const [live, cancelled] = f.eventIds as [string, string];
    const [config] = await db.select({ venueId: schema.configurations.venueId, spaceId: schema.configurations.spaceId })
      .from(schema.configurations).where(eq(schema.configurations.id, f.configId));
    if (config === undefined) throw new Error("fixture");
    const booking = (eventId: string, startsAt: string, status: "active" | "released") => ({
      venueId: config.venueId, spaceId: config.spaceId, eventId, kind: "ink" as const, status, title: "DEMO ONLY booking",
      startsAt: new Date(startsAt), endsAt: new Date(new Date(startsAt).getTime() + 4 * 60 * 60_000),
    });
    await db.insert(schema.bookings).values([
      booking(live, "2026-09-19T09:00:00.000Z", "active"),
      booking(cancelled, "2026-09-19T16:00:00.000Z", "released"),
    ]);
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, cancelled));

    const sheet = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/v2${query(cancelled)}`, headers: f.headers });
    expect(sheet.statusCode, sheet.body).toBe(200);
    expect(sheet.json<{ data: { timing: { eventStart: string } | null } }>().data.timing?.eventStart).toBe("2026-09-19T09:00:00.000Z");
    // Its own sheet, opened for the live event, is as before.
    expect((await progress(f, live)).eventId).toBe(live);
  });

  // A layout reused for a morning event, since cancelled, whose arrival was
  // at 09:00, and an evening event booked from 16:00 with no arrival of its
  // own. The morning's arrival is no setup time for the evening: the sheet
  // opened for the cancelled event, or with no event named, never prints
  // "Setup from 09:00".
  it("never takes a cancelled event's phase for the sheet's setup time, opened for it or with no event named", async () => {
    const f = await layout(2);
    const [evening, morning] = f.eventIds as [string, string];
    const [config] = await db.select({ venueId: schema.configurations.venueId, spaceId: schema.configurations.spaceId })
      .from(schema.configurations).where(eq(schema.configurations.id, f.configId));
    if (config === undefined) throw new Error("fixture");
    await db.insert(schema.bookings).values({
      venueId: config.venueId, spaceId: config.spaceId, eventId: evening, kind: "ink", status: "active", title: "DEMO ONLY booking",
      startsAt: new Date("2026-09-19T16:00:00.000Z"), endsAt: new Date("2026-09-19T20:00:00.000Z"),
    });
    await db.insert(schema.eventPhases).values({ eventId: morning, spaceId: config.spaceId, templateKey: "arrival", name: "Arrival",
      sortOrder: 0, startsAt: new Date("2026-09-19T09:00:00.000Z"), durationMinutes: 60 });
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, morning));

    for (const [opened, eventId] of [["for the cancelled event", morning], ["with no event named", null]] as const) {
      const sheet = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/v2${query(eventId)}`, headers: f.headers });
      expect(sheet.statusCode, sheet.body).toBe(200);
      const timing = sheet.json<{ data: { timing: { eventStart: string; setupBy: string | null } | null } }>().data.timing;
      expect(timing?.eventStart, opened).toBe("2026-09-19T16:00:00.000Z");
      expect(timing?.setupBy, opened).toBeNull();
    }
  });

  // The PDF says what the screen says of the event it was opened for (T-1041).
  // The sheet's own data does not hold it (it can be a frozen, approved copy),
  // so the route reads the event: of this venue, and only for its own floor.
  const NOT_GOING_AHEAD = "The requested event is no longer going ahead.";

  /** The words of the PDF served for a sheet, runs of white space made one space. */
  async function paper(f: Layout, eventId: string | null, headers: { authorization: string } = f.headers): Promise<string> {
    const response = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/sheet${query(eventId)}`, headers });
    expect(response.statusCode, response.body.slice(0, 300)).toBe(200);
    return pdfText(response.rawPayload).replace(/\s+/gu, " ");
  }

  it.each(["cancelled", "lost"] as const)("prints that the event is no longer going ahead, for one %s", async (status) => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    await db.update(schema.events).set({ status }).where(eq(schema.events.id, only));

    const words = await paper(f, only);
    expect(words).toContain(NOT_GOING_AHEAD);
    expect(words).toContain("No longer going ahead");
  });

  it("prints it beside the hours of the event left", async () => {
    const f = await layout(2);
    const [live, cancelled] = f.eventIds as [string, string];
    const [config] = await db.select({ venueId: schema.configurations.venueId, spaceId: schema.configurations.spaceId })
      .from(schema.configurations).where(eq(schema.configurations.id, f.configId));
    if (config === undefined) throw new Error("fixture");
    const booking = (eventId: string, startsAt: string, status: "active" | "released") => ({
      venueId: config.venueId, spaceId: config.spaceId, eventId, kind: "ink" as const, status, title: "DEMO ONLY booking",
      startsAt: new Date(startsAt), endsAt: new Date(new Date(startsAt).getTime() + 4 * 60 * 60_000),
    });
    await db.insert(schema.bookings).values([
      booking(live, "2026-09-19T09:00:00.000Z", "active"),
      booking(cancelled, "2026-09-19T16:00:00.000Z", "released"),
    ]);
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, cancelled));

    const words = await paper(f, cancelled);
    expect(words).toContain(NOT_GOING_AHEAD);
    // 09:00 UTC on the clock of the venue's default zone: the live event's hour.
    expect(words).toContain("GUESTS IN 10:00");
  });

  it("says nothing of it for an event going ahead, for none named, or for another venue's event", async () => {
    const live = await layout(1);
    expect(await paper(live, live.eventIds[0] ?? null), "an event going ahead").not.toMatch(/going ahead/iu);

    const f = await layout(1);
    const [only] = f.eventIds as [string];
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, only));
    // The screen is silent there too: nobody asked for that event.
    expect(await paper(f, null), "no event named").not.toMatch(/going ahead/iu);

    // Which of another venue's events was cancelled is that venue's to know.
    expect(await paper(live, only), "another venue's event").not.toMatch(/going ahead/iu);

    // An event taken off the records is no longer there to be spoken of.
    await db.update(schema.events).set({ deletedAt: new Date() }).where(eq(schema.events.id, only));
    expect(await paper(f, only), "an event taken off the records").not.toMatch(/going ahead/iu);
  });

  it("does not tell the customer who owns the layout", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const owner = await ownedBy(f, "client", null);
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, only));

    expect(await paper(f, only, owner)).not.toMatch(/going ahead/iu);
  });

  // A floor plan of one's own opens no event (services/event-participation.ts).
  // Its owner reads their sheet, and the hours and ticks of the events they are
  // let in to; of another it says to ask the venue, never that there are none.
  describe("a client's own plan, for an event they are not let in to", () => {
    const HOURS = [{ startsAt: "2027-06-12T09:00:00.000Z", clock: "10:00" }, { startsAt: "2027-06-12T16:00:00.000Z", clock: "17:00" }] as const;

    /** Each event of the plan holds the room, the first at 10:00 on the venue's clock and the second at 17:00, and has a tick. */
    async function booked(eventCount: 1 | 2) {
      const f = await layout(eventCount);
      const [config] = await db.select({ venueId: schema.configurations.venueId, spaceId: schema.configurations.spaceId })
        .from(schema.configurations).where(eq(schema.configurations.id, f.configId));
      if (config === undefined) throw new Error("fixture");
      for (const [index, eventId] of f.eventIds.entries()) {
        const startsAt = new Date(HOURS[index]?.startsAt ?? "");
        await db.insert(schema.bookings).values({ venueId: config.venueId, spaceId: config.spaceId, eventId, kind: "ink", title: "DEMO ONLY booking",
          startsAt, endsAt: new Date(startsAt.getTime() + 4 * 60 * 60_000) });
        await tick(f, eventId, true);
      }
      return f;
    }

    /** Everything the four reads of the sheet say to one person, opened for one event or for none. */
    async function reads(f: Layout, eventId: string | null, headers: { authorization: string }) {
      const get = async (path: string): Promise<{ readonly text: string; readonly data: unknown }> => {
        const response = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/${path}${query(eventId)}`, headers });
        expect(response.statusCode, response.body).toBe(200);
        return { text: response.body, data: response.json<{ data: unknown }>().data };
      };
      const [v2, short, ticks] = [await get("v2"), await get("summary"), await get("progress")];
      const sheet = HallkeeperSheetV2Schema.parse(v2.data);
      return {
        start: sheet.timing?.eventStart ?? null,
        askTheVenue: sheet.hoursWithVenue === true,
        summary: short.data as { readonly eventStart: string | null; readonly checked: number },
        progress: ticks.data as ProgressBody["data"],
        texts: `${v2.text}${short.text}${ticks.text}`,
        paper: await paper(f, eventId, headers),
      };
    }

    it.each(["client", "planner"])("a %s reads nothing of the event, and is sent to the venue for its hours", async (role) => {
      const f = await booked(1);
      const [only] = f.eventIds as [string];
      const owner = await ownedBy(f, role, null);
      for (const opened of [only, null]) {
        const read = await reads(f, opened, owner);
        expect(read).toMatchObject({ start: null, askTheVenue: true, summary: { eventStart: null, checked: 0 } });
        expect(read.progress.checked).toEqual({});
        expect(read.progress).toMatchObject({ eventId: null, linkedEvents: 0 });
        expect(read.texts).not.toContain(only);
        // The short form is read strictly by the Day Board, and has no such word.
        expect(read.summary).not.toHaveProperty("hoursWithVenue");
        expect(read.paper).toContain("Ask the venue for the hours");
        expect(read.paper).not.toMatch(/GUESTS IN 10|12 June|12 Jun|No booking holds|Date not set|Confirm the time first/u);
      }
      // The venue's own people read what they always read, and no such word.
      const floor = await reads(f, only, f.headers);
      expect(floor).toMatchObject({ start: HOURS[0].startsAt, askTheVenue: false, summary: { eventStart: HOURS[0].startsAt, checked: 1 } });
      expect(floor.paper).toContain(`GUESTS IN ${HOURS[0].clock}`);
    });

    it("a colleague from another venue, whose own plan it is, reads nothing of the event either", async () => {
      const f = await booked(1);
      const [only] = f.eventIds as [string];
      const elsewhere = randomUUID();
      await db.insert(schema.venues).values({ id: elsewhere, name: "DEMO ONLY other venue", slug: elsewhere, address: "Test only" });
      const read = await reads(f, only, await ownedBy(f, "staff", elsewhere));
      expect(read).toMatchObject({ start: null, askTheVenue: true, summary: { eventStart: null, checked: 0 }, progress: { eventId: null, checked: {} } });
      expect(read.texts).not.toContain(only);
    });

    it("let in to it, they read its hours and its ticks", async () => {
      const f = await booked(1);
      const [only] = f.eventIds as [string];
      const owner = await ownedBy(f, "client", null);
      await letInTo(db, only, ownerOf(owner));
      for (const opened of [only, null]) {
        const read = await reads(f, opened, owner);
        expect(read).toMatchObject({ start: HOURS[0].startsAt, askTheVenue: false, summary: { eventStart: HOURS[0].startsAt, checked: 1 }, progress: { eventId: only, linkedEvents: 1 } });
        expect(read.paper).toContain(`GUESTS IN ${HOURS[0].clock}`);
        expect(read.paper).not.toContain("Ask the venue for the hours");
      }
    });

    it("of two events of the plan they read the one they are let in to, and the other's hours and ticks are never given for it", async () => {
      const f = await booked(2);
      const [theirs, another] = f.eventIds as [string, string];
      const owner = await ownedBy(f, "client", null);
      await letInTo(db, theirs, ownerOf(owner));
      for (const opened of [theirs, null]) {
        expect(await reads(f, opened, owner)).toMatchObject({ start: HOURS[0].startsAt, askTheVenue: false, progress: { eventId: theirs, linkedEvents: 1 } });
      }
      const other = await reads(f, another, owner);
      expect(other).toMatchObject({ start: null, askTheVenue: true, summary: { eventStart: null, checked: 0 }, progress: { eventId: null } });
      expect(other.progress.checked).toEqual({});
      expect(other.paper).toContain("Ask the venue for the hours");
      expect(other.paper).not.toMatch(/GUESTS IN 1|12 June|12 Jun/u);
    });

    it("a plan whose event no booking holds yet, or that serves none, says what it said before", async () => {
      const none = await layout(0);
      const owner = await ownedBy(none, "client", null);
      expect(await reads(none, null, owner)).toMatchObject({ start: null, askTheVenue: false });
      expect(await paper(none, null, owner)).toContain("No booking holds this room yet");
      const unbooked = await layout(1);
      const [only] = unbooked.eventIds as [string];
      const other = await ownedBy(unbooked, "client", null);
      await letInTo(db, only, ownerOf(other));
      expect(await reads(unbooked, only, other)).toMatchObject({ start: null, askTheVenue: false });
    });
  });

  // Only events going ahead count for the ticks. The sheet opened for a
  // cancelled event beside a live one keeps its ticks with the live event, and
  // the layout reads as serving one event, so the sheet never says it serves
  // more than one and was opened from none.
  it("counts only events going ahead: a cancelled event's sheet keeps its ticks with the live event beside it", async () => {
    const f = await layout(2);
    const [live, cancelled] = f.eventIds as [string, string];
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, cancelled));

    expect(await progress(f, cancelled)).toMatchObject({ eventId: live, linkedEvents: 1 });
    expect(await progress(f, null)).toMatchObject({ eventId: live, linkedEvents: 1 });
    await tick(f, cancelled, true);
    expect(await storedEvents(f)).toEqual([live]);
    expect(await summary(f, live)).toMatchObject({ checked: 1 });

    // A layout whose only event is lost serves none going ahead: its ticks are
    // its own, eventless, as its times are none, and no board counts them.
    const alone = await layout(1);
    const [only] = alone.eventIds as [string];
    await db.update(schema.events).set({ status: "lost" }).where(eq(schema.events.id, only));
    expect(await progress(alone, only)).toMatchObject({ eventId: null, linkedEvents: 0 });
  });

  // The sheet opened for a cancelled event beside two live ones: the server
  // answers for no event, with two linked. The page knows which event it was
  // opened for, so it says that event is not going ahead, not that none was
  // named (the page's cases).
  it("answers no event, with two linked, to a sheet opened for a cancelled event beside two live ones", async () => {
    const f = await layout(3);
    const [cancelled] = f.eventIds as [string, string, string];
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, cancelled));

    expect(await progress(f, cancelled)).toEqual({ configId: f.configId, eventId: null, linkedEvents: 2, checked: {}, quantities: {} });
  });

  // A sheet opened with no event names none to the server, which chooses the
  // layout's scope again on every read and every write. Cancelling one of two
  // events going ahead moves it under a sheet that is open: the same request
  // is now answered for the event left, with the colleague's tick under it; a
  // write lands there, and says so; and what the sheet ticked before stays
  // with no event, in no read. The sheet says all this in words (the page's
  // cases); here the server's decision is held to what those words say.
  it("moves a no-event sheet to the event left when one of two is cancelled: its colleague's tick shows, its write lands there, its earlier tick stays with no event", async () => {
    const f = await layout(2);
    const [left, cancelled] = f.eventIds as [string, string];
    await tick(f, null, true);
    expect(await progress(f, null)).toMatchObject({ eventId: null, linkedEvents: 2 });
    expect(await storedEvents(f)).toEqual([null]);

    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, cancelled));
    // The same request, now: the event left, and none of the earlier tick.
    expect(await progress(f, null)).toEqual({ configId: f.configId, eventId: left, linkedEvents: 1, checked: {}, quantities: {} });

    // A colleague's sheet, opened for the event left, ticks the row: this sheet reads it.
    await tick(f, left, true);
    const read = await progress(f, null);
    expect(read).toMatchObject({ eventId: left, linkedEvents: 1 });
    expect(Object.keys(read.checked)).toEqual([f.rowKey]);
    const stored = await storedEvents(f);
    expect(stored).toHaveLength(2);
    expect(stored).toContain(null);
    expect(stored).toContain(left);

    // This sheet unticks the row it now shows: the write lands on the event left, and says so.
    const write = await server.inject({ method: "PATCH", url: `/hallkeeper/${f.configId}/progress`,
      headers: f.headers, payload: { rowKey: f.rowKey, checked: false } });
    expect(write.statusCode, write.body).toBe(200);
    expect(write.json<{ data: { eventId: string | null; checked: boolean } }>().data).toMatchObject({ eventId: left, checked: false });
    expect(await storedEvents(f)).toEqual([null]);
  });

  it("moves a no-event sheet to the event booked again when the layout's only event, cancelled, is booked again: its colleague's tick shows, its earlier tick stays with no event", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, only));
    expect(await progress(f, null)).toMatchObject({ eventId: null, linkedEvents: 0 });
    await tick(f, null, true);
    expect(await storedEvents(f)).toEqual([null]);

    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, only));
    expect(await progress(f, null)).toEqual({ configId: f.configId, eventId: only, linkedEvents: 1, checked: {}, quantities: {} });

    await tick(f, only, true);
    const read = await progress(f, null);
    expect(read).toMatchObject({ eventId: only, linkedEvents: 1 });
    expect(Object.keys(read.checked)).toEqual([f.rowKey]);
    const stored = await storedEvents(f);
    expect(stored).toHaveLength(2);
    expect(stored).toContain(null);
    expect(stored).toContain(only);
  });

  // A sheet asks by its own address, never by the scope it learned. So that
  // every sheet at one address is answered alike, whatever it was opened
  // before or after, the server's answer to an address changes only when the
  // layout's events do. Two events going ahead, one cancelled, then booked
  // again: a sheet at no event is answered with no event, then the event left,
  // then no event again, and a sheet that went on asking for the event it had
  // followed to would be answered with that event's ticks while every other
  // sheet shows no event's, two checklists for one room.
  it("answers every sheet at one address alike as the layout's events are cancelled and booked again, and answers the scope a sheet learned differently", async () => {
    const f = await layout(2);
    const [cancelled, left] = f.eventIds as [string, string];
    // A sheet opened with no event ticks the row: kept with no event.
    await tick(f, null, true);
    const first = await progress(f, null);
    expect(first).toMatchObject({ eventId: null, linkedEvents: 2 });
    expect(Object.keys(first.checked)).toEqual([f.rowKey]);

    // One event is cancelled. A colleague's sheet, opened for the event left, ticks the row and unticks it again.
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, cancelled));
    await tick(f, left, true);
    // The sheet opened before the change and the one opened after it are answered alike: the event left, with its tick.
    const before = await progress(f, null);
    const inBetween = await progress(f, null);
    expect(before).toEqual(inBetween);
    expect(before).toMatchObject({ eventId: left, linkedEvents: 1 });
    expect(Object.keys(before.checked)).toEqual([f.rowKey]);
    await tick(f, left, false);
    expect(await progress(f, null)).toEqual({ configId: f.configId, eventId: left, linkedEvents: 1, checked: {}, quantities: {} });

    // The cancelled event is booked again: the same address is answered with no event, and its earlier tick.
    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, cancelled));
    const again = await progress(f, null);
    expect(again).toMatchObject({ eventId: null, linkedEvents: 2 });
    expect(Object.keys(again.checked)).toEqual([f.rowKey]);
    // The scope a sheet had learned, asked for by name, is answered with that event's own ticks: none.
    expect(await progress(f, left)).toEqual({ configId: f.configId, eventId: left, linkedEvents: 2, checked: {}, quantities: {} });
  });

  // The other way: a sheet at no event that went to the layout's only event
  // going ahead. Booking the second event moves the address to no event, and a
  // sheet that kept asking for the first by name would stay on it while sheets
  // opened after are answered with no event.
  it("answers a sheet at no event with no event once a second event goes ahead, and the event it had followed only when asked for by name", async () => {
    const f = await layout(2);
    const [kept, booked] = f.eventIds as [string, string];
    // The second event is cancelled: a colleague's sheet at no event ticks the row, kept with the event left.
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, booked));
    await tick(f, null, true);
    expect(await storedEvents(f)).toEqual([kept]);
    const alone = await progress(f, null);
    expect(alone).toMatchObject({ eventId: kept, linkedEvents: 1 });
    expect(Object.keys(alone.checked)).toEqual([f.rowKey]);

    // It is booked again: two go ahead, and no tick was ever kept with no event.
    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, booked));
    // Asking by the address, a sheet is answered with no event and no tick, as a sheet opened now is.
    expect(await progress(f, null)).toEqual({ configId: f.configId, eventId: null, linkedEvents: 2, checked: {}, quantities: {} });
    // Asking by the name it learned, it would still be answered with the event's tick: two checklists for one room.
    const named = await progress(f, kept);
    expect(named).toMatchObject({ eventId: kept, linkedEvents: 2 });
    expect(Object.keys(named.checked)).toEqual([f.rowKey]);
    expect(await storedEvents(f)).toEqual([kept]);
  });

  // T-1042: the row's key says what stands where and not how many, so a row
  // ticked at 2 stayed ticked, and counted, when the layout went to 12.

  /** The layout's one row now reads this many: chairs are added beside the first, or taken away. */
  async function chairs(f: Layout, count: number): Promise<void> {
    const pieces = await db.select({ id: schema.placedObjects.id, asset: schema.placedObjects.assetDefinitionId })
      .from(schema.placedObjects).where(eq(schema.placedObjects.configurationId, f.configId));
    const [first] = pieces;
    if (first === undefined) throw new Error("The fixture layout must have a chair");
    for (const piece of pieces.slice(count)) await db.delete(schema.placedObjects).where(eq(schema.placedObjects.id, piece.id));
    for (let index = pieces.length; index < count; index += 1) {
      await db.insert(schema.placedObjects).values({ configurationId: f.configId, assetDefinitionId: first.asset,
        positionX: "1", positionY: "0", positionZ: "1", coordinateWriteToken: randomUUID() });
    }
    const sheet = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/v2`, headers: f.headers });
    const row = sheet.json<{ data: { phases: { zones: { rows: { key: string; qty: number }[] }[] }[] } }>().data.phases[0]?.zones[0]?.rows[0];
    expect([row?.key, row?.qty], "the row keeps its key and changes its number").toEqual([f.rowKey, count]);
  }

  /** Somebody else on the venue's floor, with the headers they sign in with. */
  async function colleague(f: Layout, name: string): Promise<{ readonly id: string; readonly headers: { authorization: string } }> {
    const [config] = await db.select({ venueId: schema.configurations.venueId }).from(schema.configurations)
      .where(eq(schema.configurations.id, f.configId));
    if (config === undefined) throw new Error("fixture");
    const id = randomUUID();
    const person = { id, name, email: `${id}@demo.invalid`, role: "hallkeeper", venueId: config.venueId };
    await db.insert(schema.users).values(person);
    return { id, headers: { authorization: `Bearer ${JSON.stringify(person)}` } };
  }

  function send(f: Layout, eventId: string | null, payload: Record<string, unknown>, headers: { authorization: string } = f.headers) {
    return server.inject({ method: "PATCH", url: `/hallkeeper/${f.configId}/progress${query(eventId)}`, headers, payload: { rowKey: f.rowKey, ...payload } });
  }

  async function stored(f: Layout) {
    return db.select({ eventId: schema.hallkeeperProgress.eventId, quantity: schema.hallkeeperProgress.quantity, by: schema.hallkeeperProgress.checkedBy,
      at: schema.hallkeeperProgress.checkedAt }).from(schema.hallkeeperProgress).where(eq(schema.hallkeeperProgress.configId, f.configId));
  }

  it("opens a ticked row when its number changes, up or down, tells the number it was set at, and is set again by the next press", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    await chairs(f, 2);
    expect((await send(f, only, { checked: true, quantity: 2 })).statusCode).toBe(200);
    expect(await progress(f, only)).toMatchObject({ quantities: { [f.rowKey]: 2 } });
    expect(await summary(f, only)).toMatchObject({ total: 1, checked: 1 });

    for (const now of [12, 1]) {
      await chairs(f, now);
      // The sheet reads the tick and its number, and leaves the row open; the board's count does the same.
      expect(await progress(f, only), String(now)).toMatchObject({ quantities: { [f.rowKey]: 2 } });
      expect(await summary(f, only), String(now)).toMatchObject({ total: 1, checked: 0 });
    }

    // A colleague sets the twelve: the tick is theirs, at the time they pressed.
    await chairs(f, 12);
    const fiona = await colleague(f, "Fiona");
    const [before] = await stored(f);
    expect((await send(f, only, { checked: true, quantity: 12 }, fiona.headers)).statusCode).toBe(200);
    const after = await stored(f);
    expect(after).toEqual([{ eventId: only, quantity: 12, by: fiona.id, at: expect.any(Date) as Date }]);
    expect((after[0]?.at.getTime() ?? 0)).toBeGreaterThan(before?.at.getTime() ?? Number.POSITIVE_INFINITY);
    expect(await summary(f, only)).toMatchObject({ checked: 1 });
  });

  it("leaves a tick whose it was when the same number is ticked again", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    expect((await send(f, only, { checked: true, quantity: 1 })).statusCode).toBe(200);
    const once = await stored(f);
    const fiona = await colleague(f, "Fiona");
    expect((await send(f, only, { checked: true, quantity: 1 }, fiona.headers)).statusCode).toBe(200);
    expect(await stored(f)).toEqual(once);
  });

  it("counts a tick with no number whatever the row reads, and an older page's press changes no number", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    // From before ticks carried a number, or from a page that sends none.
    await tick(f, only, true);
    expect(await stored(f)).toMatchObject([{ quantity: null }]);
    await chairs(f, 12);
    expect(await progress(f, only)).toMatchObject({ checked: { [f.rowKey]: expect.any(String) as string }, quantities: {} });
    expect(await summary(f, only)).toMatchObject({ total: 1, checked: 1 });
    // It stands, so a colleague's press at the same moment takes nothing over.
    const standing = await stored(f);
    const fiona = await colleague(f, "Fiona");
    expect((await send(f, only, { checked: true, quantity: 12 }, fiona.headers)).statusCode).toBe(200);
    expect(await stored(f)).toEqual(standing);

    // The older page over a tick that has one: nothing written, as before.
    await db.update(schema.hallkeeperProgress).set({ quantity: 2 }).where(eq(schema.hallkeeperProgress.configId, f.configId));
    await tick(f, only, true);
    expect(await stored(f)).toMatchObject([{ quantity: 2 }]);
    // Its toggle, which has no desired state, takes the tick off as it did, and gives one back without a number.
    await tick(f, only);
    expect(await stored(f)).toEqual([]);
    await tick(f, only);
    expect(await stored(f)).toMatchObject([{ quantity: null }]);
  });

  it("keeps one tick, with one of the two numbers, when two devices press a row at once", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const fiona = await colleague(f, "Fiona");
    for (const numbers of [[12, 12], [2, 12]] as const) {
      const answers = await Promise.all([
        send(f, only, { checked: true, quantity: numbers[0] }),
        send(f, only, { checked: true, quantity: numbers[1] }, fiona.headers),
      ]);
      expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200]);
      const rows = await stored(f);
      expect(rows).toHaveLength(1);
      expect(numbers).toContain(rows[0]?.quantity);
      expect((await send(f, only, { checked: false })).statusCode).toBe(200);
    }
  });

  it.each([-1, 1.5, 2_147_483_648, "12"])("refuses %s as a number of pieces, and keeps nothing of it", async (quantity) => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const refused = await send(f, only, { checked: true, quantity });
    expect(refused.statusCode, refused.body).toBe(400);
    expect(await stored(f)).toEqual([]);
  });

  // T-1042: a tick that waited on a tablet landed over a colleague's later
  // correction, because taking a tick off left nothing to hold it against.

  const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

  async function lastUnticks(f: Layout) {
    return db.select({ eventId: schema.hallkeeperUnticks.eventId, by: schema.hallkeeperUnticks.untickedBy, at: schema.hallkeeperUnticks.untickedAt })
      .from(schema.hallkeeperUnticks).where(eq(schema.hallkeeperUnticks.configId, f.configId));
  }

  it("refuses a tick that waited where a colleague cleared the row after it was pressed, and says who and when", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const fiona = await colleague(f, "Fiona");
    await tick(f, only, true);
    const before = Date.now();
    expect((await send(f, only, { checked: false }, fiona.headers)).statusCode).toBe(200);
    const [cleared] = await lastUnticks(f);
    expect(cleared).toMatchObject({ eventId: only, by: fiona.id });
    expect(cleared?.at.getTime()).toBeGreaterThanOrEqual(before);

    const refused = await send(f, only, { checked: true, quantity: 1, pressedAt: ago(20) });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(TickClearedSinceSchema.parse(refused.json())).toEqual({
      code: "TICK_CLEARED_SINCE", details: { clearedBy: "Fiona", clearedAt: cleared?.at.toISOString() },
    });
    expect(await stored(f)).toEqual([]);
    expect(await summary(f, only)).toMatchObject({ checked: 0 });

    // Asked again from the sheet, it is a press made now, which meets none of this.
    expect((await send(f, only, { checked: true, quantity: 1 })).statusCode).toBe(200);
    expect(await stored(f)).toMatchObject([{ by: f.userId, quantity: 1 }]);
  });

  it("takes a tick that waited and was pressed after the row was last cleared, by the clearing's own moment and not when it arrived", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    // Checked an hour ago, and cleared at twenty to on a tablet that sent it only now.
    expect((await send(f, only, { checked: true, pressedAt: ago(60) })).statusCode).toBe(200);
    const clearedAt = ago(20);
    expect((await send(f, only, { checked: false, pressedAt: clearedAt })).statusCode).toBe(200);
    expect((await lastUnticks(f)).map((row) => row.at.toISOString())).toEqual([clearedAt]);

    // An older clearing that comes after it is not the last one.
    expect((await send(f, only, { checked: false, pressedAt: ago(40) })).statusCode).toBe(200);
    expect((await lastUnticks(f)).map((row) => row.at.toISOString())).toEqual([clearedAt]);
    expect((await send(f, only, { checked: true, pressedAt: ago(30) })).statusCode).toBe(409);

    expect((await send(f, only, { checked: true, pressedAt: ago(10) })).statusCode).toBe(200);
    expect(await stored(f)).toHaveLength(1);
  });

  // T-1042: a clearing still on its way took off the tick that a colleague gave
  // to the new number after it was pressed.
  it("leaves a tick given after the clearing was pressed, and tells a tick given before it what stands", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    await chairs(f, 12);
    const fiona = await colleague(f, "Fiona");
    const setAt = ago(5);
    expect((await send(f, only, { checked: true, quantity: 12, pressedAt: setAt }, fiona.headers)).statusCode).toBe(200);
    const standing = await stored(f);

    const refused = await send(f, only, { checked: false, pressedAt: ago(10) });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(TickCheckedSinceSchema.safeParse(refused.json()).success, refused.body).toBe(true);
    expect(await stored(f)).toEqual(standing);
    expect(await lastUnticks(f)).toEqual([]);

    const older = await send(f, only, { checked: true, quantity: 2, pressedAt: ago(10) });
    expect(older.statusCode, older.body).toBe(200);
    expect(older.json()).toMatchObject({ data: { checked: true, checkedAt: setAt, quantity: 12 } });
    expect(await stored(f)).toEqual(standing);

    // One pressed after the tick, and one from a page that names no moment, take it off as ever.
    for (const pressed of [{ pressedAt: ago(1) }, {}]) {
      expect((await send(f, only, { checked: false, ...pressed })).statusCode).toBe(200);
      expect(await stored(f)).toEqual([]);
      await tick(f, only, true);
    }
  });

  it("holds a tick against its own event's clearing alone, and forgets a clearing with its event", async () => {
    const f = await layout(2);
    const [first, second] = f.eventIds as [string, string];
    await tick(f, first, false);
    await tick(f, null, false);
    expect((await send(f, second, { checked: true, pressedAt: ago(20) })).statusCode).toBe(200);
    expect((await send(f, first, { checked: true, pressedAt: ago(20) })).statusCode).toBe(409);
    expect((await send(f, null, { checked: true, pressedAt: ago(20) })).statusCode).toBe(409);
    await db.delete(schema.events).where(eq(schema.events.id, first));
    expect((await lastUnticks(f)).map((row) => row.eventId)).toEqual([null]);
  });

  it("asks where the press says a moment that has not come, and names nobody whose account is gone", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const ahead = { checked: true, pressedAt: ago(-60) };
    // With no clearing on the row there is nothing to go over.
    expect((await send(f, only, ahead)).statusCode).toBe(200);
    const fiona = await colleague(f, "Fiona");
    // Such a clearing is one made now.
    expect((await send(f, only, { checked: false, pressedAt: ago(-60) }, fiona.headers)).statusCode).toBe(200);
    expect((await lastUnticks(f))[0]?.at.getTime()).toBeLessThanOrEqual(Date.now());
    await db.delete(schema.users).where(eq(schema.users.id, fiona.id));
    const refused = await send(f, only, ahead);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(TickClearedSinceSchema.parse(refused.json()).details.clearedBy).toBeNull();
  });

  it("does not let a tick that waited take over one given to another number after it", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const fiona = await colleague(f, "Fiona");
    expect((await send(f, only, { checked: true, quantity: 12 }, fiona.headers)).statusCode).toBe(200);
    expect((await send(f, only, { checked: true, quantity: 2, pressedAt: ago(20) })).statusCode).toBe(200);
    expect(await stored(f)).toMatchObject([{ by: fiona.id, quantity: 12 }]);
    // Given before the press, it does.
    await db.update(schema.hallkeeperProgress).set({ checkedAt: new Date(Date.now() - 40 * 60_000) }).where(eq(schema.hallkeeperProgress.configId, f.configId));
    expect((await send(f, only, { checked: true, quantity: 2, pressedAt: ago(20) })).statusCode).toBe(200);
    expect(await stored(f)).toMatchObject([{ by: f.userId, quantity: 2 }]);
  });

  // T-1042: a tick that waited was kept at the moment it arrived, so the older
  // of two stood as the newer one, and the later was taken as said already.
  it.each([["the older", [0, 1]], ["the later", [1, 0]]] as const)("keeps the later of two ticks that waited, at the moment it was pressed, when %s arrives first", async (_which, order) => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    await chairs(f, 12);
    const fiona = await colleague(f, "Fiona");
    const [older, later] = [ago(60), ago(30)];
    const waited = [
      () => send(f, only, { checked: true, quantity: 2, pressedAt: older }),
      () => send(f, only, { checked: true, quantity: 12, pressedAt: later }, fiona.headers),
    ] as const;
    for (const which of order) expect((await waited[which]()).statusCode).toBe(200);
    expect(await stored(f)).toEqual([{ eventId: only, quantity: 12, by: fiona.id, at: new Date(later) }]);
    // What every sheet judges the next word that waited by.
    expect((await progress(f, only)).checked).toEqual({ [f.rowKey]: later });
    expect(await summary(f, only)).toMatchObject({ total: 1, checked: 1 });
  });

  it("keeps a tick that waited at its press and never later than now, so that a clearing pressed after it is known to be the later", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const fiona = await colleague(f, "Fiona");
    const [pressedAt, clearedAt] = [ago(60), ago(30)];
    expect((await send(f, only, { checked: true, quantity: 1, pressedAt })).statusCode).toBe(200);
    expect((await progress(f, only)).checked).toEqual({ [f.rowKey]: pressedAt });
    expect((await send(f, only, { checked: false, pressedAt: clearedAt }, fiona.headers)).statusCode).toBe(200);
    expect(await stored(f)).toEqual([]);
    // The tick again, because its answer was lost: it does not go over the clearing.
    expect((await send(f, only, { checked: true, quantity: 1, pressedAt })).statusCode).toBe(409);

    // One that says it is still to come is one made now, on a clear row and over another number.
    for (const quantity of [1, 2]) {
      expect((await send(f, only, { checked: true, quantity, pressedAt: ago(-4) })).statusCode).toBe(200);
      const [now] = await stored(f);
      expect(now?.quantity).toBe(quantity);
      expect(now?.at.getTime()).toBeLessThanOrEqual(Date.now());
    }
  });

  it("leaves the row clear when a colleague clears it at the very moment the tick that waited arrives", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const fiona = await colleague(f, "Fiona");
    for (let round = 0; round < 8; round += 1) {
      await tick(f, only, true);
      const [cleared, waited] = await Promise.all([
        send(f, only, { checked: false }, fiona.headers),
        send(f, only, { checked: true, pressedAt: ago(1) }),
      ]);
      expect(cleared.statusCode, cleared.body).toBe(200);
      // First, it found the row checked and wrote nothing; second, it is told of the clearing.
      expect([200, 409], waited.body).toContain(waited.statusCode);
      expect(await stored(f), `round ${String(round)}`).toEqual([]);
    }
  });

  it("waits for a clearing on its way before it answers a tick that waited", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const fiona = await colleague(f, "Fiona");
    await tick(f, only, true);
    // The clearing as the route makes it, held open before it is committed.
    const clearing = await pool.connect();
    try {
      await clearing.query("BEGIN");
      await clearing.query("DELETE FROM hallkeeper_progress WHERE config_id = $1", [f.configId]);
      await clearing.query(`INSERT INTO hallkeeper_unticks (config_id, event_id, row_key, unticked_by, unticked_at)
        VALUES ($1, $2, $3, $4, now())`, [f.configId, only, f.rowKey, fiona.id]);
      const waited = send(f, only, { checked: true, pressedAt: ago(1) });
      const answered = await Promise.race([waited.then(() => true), new Promise<boolean>((resolve_) => { setTimeout(() => { resolve_(false); }, 300); })]);
      expect(answered).toBe(false);
      await clearing.query("COMMIT");
      expect((await waited).statusCode).toBe(409);
    } finally {
      clearing.release();
    }
    expect(await stored(f)).toEqual([]);
  });

  // T-1042: with no tick on the row there was nothing for the two to wait for each
  // other at, so neither saw the other, and the tick stayed over the later clearing.
  it("lets a clearing stand over the older tick that arrives at the same moment, on rows with none, many at once and beside whoever deletes a layout", async () => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    const fiona = await colleague(f, "Fiona");
    const deleting = await pool.connect();
    try {
      for (let round = 0; round < 4; round += 1) {
        // The layout is held first and its ticks after it, as a deletion takes them.
        await deleting.query("BEGIN");
        await deleting.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [f.configId]);
        const rows = Array.from({ length: 24 }, (_, index) => `furniture|Centre|Chair ${String(round)}.${String(index)}|0`);
        const arrived = Promise.all(rows.flatMap((rowKey) => [
          send(f, only, { rowKey, checked: true, quantity: 1, pressedAt: ago(10) }),
          send(f, only, { rowKey, checked: false, pressedAt: ago(5) }, fiona.headers),
        ]));
        await new Promise((resolve_) => { setTimeout(resolve_, 50); });
        await deleting.query("DELETE FROM hallkeeper_progress WHERE config_id = $1", [f.configId]);
        await deleting.query("DELETE FROM hallkeeper_unticks WHERE config_id = $1", [f.configId]);
        await deleting.query("COMMIT");

        const answers = await arrived;
        expect(answers.filter((_, index) => index % 2 === 1).map((answer) => answer.statusCode), `round ${String(round)}`).toEqual(rows.map(() => 200));
        // First, the tick was taken off; second, it is told of the clearing.
        for (const ticked of answers.filter((_, index) => index % 2 === 0)) expect([200, 409], ticked.body).toContain(ticked.statusCode);
        expect(await stored(f), `round ${String(round)}`).toEqual([]);
        expect(await lastUnticks(f), `round ${String(round)}`).toHaveLength(rows.length);
      }
    } finally {
      deleting.release();
    }
  });

  // T-1042: a tick pressed for one event was given to the next one, when the
  // layout had stopped serving its own while it waited.
  it.each([[true], [false]])("gives a tick (checked: %s) pressed for one event to no other when the layout stops serving it", async (checked) => {
    const f = await layout(2);
    const [dinner, lunch] = f.eventIds as [string, string];
    if (!checked) await tick(f, lunch, true);
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, dinner));
    const before = await storedEvents(f);

    const refused = await send(f, dinner, { checked, forEvent: dinner, pressedAt: ago(20) });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(TickEventNotServedSchema.parse(refused.json())).toEqual({ code: "TICK_EVENT_NOT_SERVED" });
    // One pressed now is refused too, and nothing of either is kept, a clearing of the lunch's row included.
    expect((await send(f, dinner, { checked, forEvent: dinner })).statusCode).toBe(409);
    expect(await storedEvents(f)).toEqual(before);
    expect(await lastUnticks(f)).toEqual([]);

    // Its event goes ahead again, and it is that one's.
    await db.update(schema.events).set({ status: "confirmed" }).where(eq(schema.events.id, dinner));
    expect((await send(f, dinner, { checked, forEvent: dinner, pressedAt: ago(20) })).statusCode).toBe(200);
    expect(await summary(f, lunch)).toMatchObject({ checked: checked ? 0 : 1 });
    expect(await summary(f, dinner)).toMatchObject({ checked: checked ? 1 : 0 });
  });

  it("takes a tick pressed for the event the sheet shows, and one that names none as before", async () => {
    const f = await layout(2);
    const [dinner, lunch] = f.eventIds as [string, string];
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, dinner));
    // The dinner's sheet shows the lunch's checks: what is pressed there is for the lunch.
    expect((await send(f, dinner, { checked: true, forEvent: lunch })).statusCode).toBe(200);
    expect(await storedEvents(f)).toEqual([lunch]);
    // A page from before ticks said it.
    expect((await send(f, dinner, { checked: false })).statusCode).toBe(200);
    expect(await storedEvents(f)).toEqual([]);
    expect((await send(f, dinner, { checked: true, forEvent: "tonight" })).statusCode).toBe(400);
  });

  it.each(["yesterday", 1_700_000_000_000, "2026-10-10"])("refuses %s as the moment of a press", async (pressedAt) => {
    const f = await layout(1);
    const [only] = f.eventIds as [string];
    expect((await send(f, only, { checked: true, pressedAt })).statusCode).toBe(400);
    expect(await stored(f)).toEqual([]);
  });

  it("removes an event's ticks with the event", async () => {
    const f = await layout(2);
    const [kept, removed] = f.eventIds as [string, string];
    await tick(f, kept, true);
    await tick(f, removed, true);

    await db.delete(schema.events).where(eq(schema.events.id, removed));
    expect(await storedEvents(f)).toEqual([kept]);
  });
});
