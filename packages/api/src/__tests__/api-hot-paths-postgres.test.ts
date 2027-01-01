import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { actionLogRoutes } from "../routes/action-log.js";
import { configurationRoutes } from "../routes/configurations.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { eventRoutes } from "../routes/events.js";
import { placedObjectRoutes } from "../routes/placed-objects.js";
import { publicConfigRoutes } from "../routes/public-configs.js";
import { analyticsRoutes } from "../routes/revenue-analytics.js";
import { calendarRoutes } from "../routes/calendar.js";
import { bookingRoutes } from "../routes/bookings.js";
import { insertBoundBookings } from "../services/event-binding.js";
import { runHoldReminderPass } from "../services/hold-reminders.js";
import { listRequestsForClientEvent } from "../services/requests.js";
import { formatVenueDay } from "../utils/venue-day.js";
import { __resetResendClientForTests, sendEmail, type EmailLogger } from "../services/email.js";

// ---------------------------------------------------------------------------
// API hot paths on the migrated platform database: configuration reads that
// skip the stored thumbnail, the Diary tray's enquiry query, the staff
// dashboard's newest-first enquiry pages and their indexes (migration 0072),
// batched layout summaries, phase graphs without snapshot payloads, dashboard
// aggregates computed in SQL, the foreign-key indexes of migration 0071, the
// requests of one event (migration 0136), and the Diary's calendar read (owners
// by name, the venue-wide decisions list) and hold-reminder pass (T-619).
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("API hot-path tests require the explicit disposable platform database");
  }
}

/** Registered by migration 0067; present in every migrated database. */
const CHAIR = "7f1fb7a2-5210-57b1-9108-11255c059520";
const THUMBNAIL = `data:image/png;base64,${"A".repeat(200_000)}`;
const OUTLINE = [{ x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }];

interface Actor { readonly id: string; readonly role: string; readonly venueId: string | null; readonly platformRole: "none" | "admin" }

function bearer(actor: Actor): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify({ ...actor, email: `${actor.id}@hot-paths.invalid` })}` };
}

describe.skipIf(target === undefined)("API hot paths through real routes and PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  const statements: string[] = [];
  const statementParams: unknown[][] = [];

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `api_hot_paths_${randomUUID()}` });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema, logger: { logQuery: (query, params) => { statements.push(query); statementParams.push(params); } } });
    server = Fastify();
    await server.register(configurationRoutes, { db, prefix: "/configurations" });
    await server.register(placedObjectRoutes, { db, prefix: "/configurations/:configId/objects" });
    await server.register(actionLogRoutes, { db, prefix: "/configurations/:configId/actions" });
    await server.register(publicConfigRoutes, { db, prefix: "/public" });
    await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
    await server.register(eventRoutes, { db, prefix: "/events" });
    await server.register(analyticsRoutes, { db, prefix: "/analytics" });
    await server.register(calendarRoutes, { db, prefix: "/calendar" });
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.ready();
  });
  beforeEach(() => { statements.length = 0; statementParams.length = 0; });
  afterAll(async () => { await server?.close(); await pool?.end(); });

  async function venue(label: string) {
    const venueId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: `TEST ONLY ${label}`, slug: `hot-paths-${venueId}`, address: "Disposable fixture" });
    const rooms = [randomUUID(), randomUUID()];
    await db.insert(schema.spaces).values(rooms.map((id, index) => ({
      id, venueId, name: `Room ${String(index)}`, slug: `room-${id}`, widthM: "20", lengthM: "10", heightM: "6",
      floorPlanOutline: OUTLINE, sortOrder: index,
    })));
    const actor = async (role: string, platformRole: "none" | "admin" = "none", venueScope: string | null = venueId): Promise<Actor> => {
      const id = randomUUID();
      await db.insert(schema.users).values({ id, email: `${id}@hot-paths.invalid`, name: "Fixture", role, platformRole, venueId: venueScope });
      return { id, role, venueId: venueScope, platformRole };
    };
    return { venueId, rooms, actor };
  }

  async function configuration(input: { venueId: string; spaceId: string; userId: string | null; isPublicPreview?: boolean; deleted?: boolean }) {
    const [row] = await db.insert(schema.configurations).values({
      venueId: input.venueId, spaceId: input.spaceId, userId: input.userId, name: `Layout ${randomUUID().slice(0, 8)}`,
      layoutStyle: "custom", thumbnailUrl: THUMBNAIL, isPublicPreview: input.isPublicPreview ?? false,
      visibility: input.isPublicPreview === true ? "public" : "private", metadata: { instructions: { specialInstructions: "Keep" } },
      deletedAt: input.deleted === true ? new Date() : null,
    }).returning();
    if (row === undefined) throw new Error("Configuration fixture missing");
    const objects = await db.insert(schema.placedObjects).values([0, 1, 2].map((index) => ({
      configurationId: row.id, assetDefinitionId: CHAIR, positionX: String(index * 2), positionY: "0", positionZ: "1",
      sortOrder: index, coordinateWriteToken: randomUUID(),
    }))).returning();
    return { ...row, objects };
  }

  function configurationSelects(): string[] {
    return statements.filter((sql) => /^select\b/i.test(sql) && sql.includes('from "configurations"'));
  }

  it("serves planner saves, reads, audit flushes and metadata edits without reading the stored thumbnail", async () => {
    const v = await venue("thumbnail reads");
    const planner = await v.actor("planner", "none", null);
    const owned = await configuration({ venueId: v.venueId, spaceId: v.rooms[0] ?? "", userId: planner.id });
    const preview = await configuration({ venueId: v.venueId, spaceId: v.rooms[0] ?? "", userId: null, isPublicPreview: true });
    const doomed = await configuration({ venueId: v.venueId, spaceId: v.rooms[0] ?? "", userId: planner.id });
    const batch = (objects: typeof owned.objects) => ({ expectedRevision: 1, objects: objects.map((object) => ({
      id: object.id, assetDefinitionId: CHAIR, positionX: Number(object.positionX) + 0.5, positionY: 0, positionZ: 1,
      rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: object.sortOrder,
    })) });

    const reads = await server.inject({ method: "GET", url: `/configurations/${owned.id}/objects`, headers: bearer(planner) });
    expect(reads.statusCode, reads.body).toBe(200);
    expect(reads.json<{ data: unknown[] }>().data).toHaveLength(3);
    const saved = await server.inject({ method: "POST", url: `/configurations/${owned.id}/objects/batch`, headers: bearer(planner), payload: batch(owned.objects) });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json<{ data: { revision: number } }>().data.revision).toBe(2);
    const audit = await server.inject({ method: "POST", url: `/configurations/${owned.id}/actions`, headers: bearer(planner), payload: {
      batchId: randomUUID(), revision: 2, actions: [{ id: randomUUID(), actor: { kind: "operator" }, intent: "object.move",
        payload: { x: 1 }, inverse: { x: 0 }, provenance: { surface: "planner" }, ts: "2026-09-24T10:00:00.000Z" }],
    } });
    expect(audit.statusCode, audit.body).toBe(200);
    const guest = await server.inject({ method: "POST", url: `/public/configurations/${preview.id}/objects/batch`, payload: batch(preview.objects) });
    expect(guest.statusCode, guest.body).toBe(200);
    const edited = await server.inject({ method: "PATCH", url: `/configurations/${owned.id}`, headers: bearer(planner),
      payload: { metadata: { instructions: { specialInstructions: "Keep", accessNotes: "Side door" } }, instructionsBase: { specialInstructions: "Keep" } } });
    expect(edited.statusCode, edited.body).toBe(200);
    const removed = await server.inject({ method: "DELETE", url: `/configurations/${doomed.id}`, headers: bearer(planner) });
    expect(removed.statusCode, removed.body).toBe(204);

    expect(configurationSelects().length).toBeGreaterThanOrEqual(6);
    expect(configurationSelects().filter((sql) => sql.includes('"thumbnail_url"'))).toEqual([]);
    // Responses that return the whole layout still carry the thumbnail.
    const updated = edited.json<{ data: { thumbnailUrl: string; metadata: { instructions: { accessNotes: string } } } }>().data;
    expect(updated.thumbnailUrl).toBe(THUMBNAIL);
    expect(updated.metadata.instructions.accessNotes).toBe("Side door");
    const loaded = await server.inject({ method: "GET", url: `/configurations/${owned.id}`, headers: bearer(planner) });
    expect(loaded.json<{ data: { thumbnailUrl: string } }>().data.thumbnailUrl).toBe(THUMBNAIL);
  });

  describe("GET /enquiries for the Diary tray", () => {
    async function trayFixture() {
      const a = await venue("tray A");
      const b = await venue("tray B");
      const staff = await a.actor("staff");
      const admin = await a.actor("admin", "admin", null);
      const planner = await a.actor("planner", "none", null);
      const start = Date.parse("2026-09-01T09:00:00.000Z");
      const insert = (venueId: string, spaceId: string, state: string, minute: number, userId: string | null = null) =>
        db.insert(schema.enquiries).values({ venueId, spaceId, userId, state, name: `${state} ${String(minute)}`, email: "t@hot-paths.invalid",
          createdAt: new Date(start + minute * 60_000), updatedAt: new Date(start + (100 - minute) * 60_000) }).returning({ id: schema.enquiries.id });
      for (let minute = 0; minute < 25; minute += 1) await insert(a.venueId, a.rooms[0] ?? "", minute % 2 === 0 ? "submitted" : "under_review", minute);
      for (const [index, state] of ["draft", "approved", "withdrawn", "rejected", "archived", "draft", "approved", "withdrawn", "rejected", "archived"].entries()) {
        await insert(a.venueId, a.rooms[1] ?? "", state, 30 + index);
      }
      for (let minute = 0; minute < 5; minute += 1) await insert(b.venueId, b.rooms[0] ?? "", "submitted", 50 + minute);
      await insert(a.venueId, a.rooms[0] ?? "", "submitted", 60, planner.id);
      await insert(a.venueId, a.rooms[0] ?? "", "draft", 61, planner.id);
      return { a, b, staff, admin, planner };
    }
    const tray = (venueId: string) => `/enquiries?states=submitted,under_review&order=created_desc&limit=51&venueId=${venueId}`;
    type Page = { data: { state: string; name: string; venueId: string; createdAt: string }[]; meta: { total: number; limit: number } };

    it("returns exactly the open states, newest first, within the caller's own scope", async () => {
      const f = await trayFixture();
      const own = await server.inject({ method: "GET", url: tray(f.a.venueId), headers: bearer(f.staff) });
      expect(own.statusCode, own.body).toBe(200);
      const page = own.json<Page>();
      expect(page.meta).toMatchObject({ total: 26, limit: 51 });
      expect(page.data).toHaveLength(26);
      expect(page.data.every((row) => row.venueId === f.a.venueId && ["submitted", "under_review"].includes(row.state))).toBe(true);
      const created = page.data.map((row) => Date.parse(row.createdAt));
      expect(created).toEqual([...created].sort((left, right) => right - left));
      expect(page.data[0]?.name).toBe("submitted 60");

      // venueId narrows; it never widens a venue team's scope.
      const foreign = await server.inject({ method: "GET", url: tray(f.b.venueId), headers: bearer(f.staff) });
      expect(foreign.json<Page>()).toMatchObject({ data: [], meta: { total: 0 } });
      const platform = await server.inject({ method: "GET", url: tray(f.b.venueId), headers: bearer(f.admin) });
      expect(platform.json<Page>().data.map((row) => row.venueId)).toEqual(Array(5).fill(f.b.venueId));
      const mine = await server.inject({ method: "GET", url: tray(f.a.venueId), headers: bearer(f.planner) });
      expect(mine.json<Page>().data.map((row) => row.name)).toEqual(["submitted 60"]);
    });

    it("keeps the original default: every visible state, least recently updated first, 20 rows", async () => {
      const f = await trayFixture();
      const response = await server.inject({ method: "GET", url: "/enquiries", headers: bearer(f.staff) });
      const page = response.json<{ data: { state: string; updatedAt: string }[]; meta: { total: number; limit: number } }>();
      expect(page.meta).toMatchObject({ total: 37, limit: 20 });
      expect(page.data).toHaveLength(20);
      const updated = page.data.map((row) => Date.parse(row.updatedAt));
      expect(updated).toEqual([...updated].sort((left, right) => left - right));
      expect(new Set(page.data.map((row) => row.state)).size).toBeGreaterThan(2);
    });

    it("rejects invalid tray queries", async () => {
      const staff = await (await venue("tray validation")).actor("staff");
      for (const query of ["states=bogus", "states=", "states=submitted,", "status=draft&states=submitted", "order=sideways", "venueId=not-a-uuid"]) {
        const response = await server.inject({ method: "GET", url: `/enquiries?${query}`, headers: bearer(staff) });
        expect(response.statusCode, query).toBe(400);
      }
    });
  });

  describe("GET /enquiries for the staff dashboard list", () => {
    type ListPage = { data: { id: string; venueId: string }[]; meta: { total: number; limit: number; offset: number; order: string } };

    async function dashboardFixture() {
      const a = await venue("dashboard A");
      const b = await venue("dashboard B");
      const staff = await a.actor("staff");
      const start = Date.parse("2026-08-01T09:00:00.000Z");
      // 45 enquiries a minute apart, except five created in one instant, which
      // straddle the first page boundary and can only be ordered by id.
      await db.insert(schema.enquiries).values(Array.from({ length: 45 }, (_, index) => ({
        venueId: a.venueId, spaceId: a.rooms[index % 2] ?? "", state: index % 3 === 0 ? "submitted" : "approved",
        name: `Dashboard ${String(index)}`, email: "d@hot-paths.invalid",
        createdAt: new Date(start + (index >= 22 && index <= 26 ? 24 : index) * 60_000),
        updatedAt: new Date(start + (45 - index) * 60_000),
      })));
      // now() records microseconds, which a JavaScript Date cannot tell apart.
      await pool.query(
        `INSERT INTO enquiries (venue_id, space_id, state, name, email, created_at)
         SELECT $1, $2, 'submitted', 'Microsecond ' || n, 'd@hot-paths.invalid',
                timestamptz '2026-08-01 09:10:30.123+00' + n * interval '1 microsecond'
         FROM generate_series(1, 3) AS n`, [a.venueId, a.rooms[0]]);
      // Another venue's newer enquiries are neither listed nor counted.
      await db.insert(schema.enquiries).values(Array.from({ length: 5 }, (_, index) => ({
        venueId: b.venueId, spaceId: b.rooms[0] ?? "", state: "submitted", name: `Foreign ${String(index)}`,
        email: "f@hot-paths.invalid", createdAt: new Date(start + (100 + index) * 60_000),
      })));
      return { a, staff };
    }

    async function pages(staff: Actor, query: string, limit: number, count: number): Promise<ListPage[]> {
      const served: ListPage[] = [];
      for (let offset = 0; offset < count * limit; offset += limit) {
        const response = await server.inject({ method: "GET", url: `/enquiries?${query}&limit=${String(limit)}&offset=${String(offset)}`, headers: bearer(staff) });
        expect(response.statusCode, response.body).toBe(200);
        served.push(response.json<ListPage>());
      }
      return served;
    }

    async function newestFirst(venueId: string, state?: string): Promise<string[]> {
      const rows = await pool.query<{ id: string }>(
        `SELECT id FROM enquiries WHERE venue_id = $1 AND ($2::text IS NULL OR state = $2)
         ORDER BY created_at DESC, id DESC`, [venueId, state ?? null]);
      return rows.rows.map((row) => row.id);
    }

    it("pages a venue newest first without repeating or skipping an enquiry", async () => {
      const f = await dashboardFixture();
      const served = await pages(f.staff, "order=created_desc", 20, 3);
      expect(served.map((page) => page.meta)).toEqual([0, 20, 40].map((offset) => ({ total: 48, limit: 20, offset, order: "created_desc" })));
      const listed = served.flatMap((page) => page.data);
      expect(listed.every((row) => row.venueId === f.a.venueId)).toBe(true);
      expect(listed.map((row) => row.id)).toEqual(await newestFirst(f.a.venueId));
      expect(new Set(listed.map((row) => row.id)).size).toBe(48);
    });

    it("pages one status newest first with its own total", async () => {
      const f = await dashboardFixture();
      const served = await pages(f.staff, "status=submitted&order=created_desc", 10, 2);
      expect(served.map((page) => page.meta.total)).toEqual([18, 18]);
      expect(served.map((page) => page.data.length)).toEqual([10, 8]);
      expect(served.flatMap((page) => page.data).map((row) => row.id)).toEqual(await newestFirst(f.a.venueId, "submitted"));
    });

    it("reads each page of the route from a 0072 index, with or without a status", async () => {
      const indexes = await pool.query<{ indexdef: string }>(
        "SELECT indexdef FROM pg_indexes WHERE indexname = ANY($1) ORDER BY indexname",
        [["enquiries_venue_created_idx", "enquiries_venue_state_created_idx"]],
      );
      expect(indexes.rows.map((row) => row.indexdef)).toEqual([
        "CREATE INDEX enquiries_venue_created_idx ON public.enquiries USING btree (venue_id, created_at, id)",
        "CREATE INDEX enquiries_venue_state_created_idx ON public.enquiries USING btree (venue_id, state, created_at, id)",
      ]);

      const house = await venue("dashboard plans");
      const staff = await house.actor("staff");
      const plans: string[] = [];
      for (const [query, index] of [
        ["order=created_desc&limit=25&offset=15", "enquiries_venue_created_idx"],
        ["status=withdrawn&order=created_desc&limit=20&offset=0", "enquiries_venue_state_created_idx"],
      ] as const) {
        statements.length = 0;
        statementParams.length = 0;
        const response = await server.inject({ method: "GET", url: `/enquiries?${query}`, headers: bearer(staff) });
        expect(response.statusCode, response.body).toBe(200);
        const position = statements.findIndex((text) => text.includes('from "enquiries"') && text.includes("order by"));
        const routeSql = statements[position];
        if (routeSql === undefined) throw new Error(`The route issued no ordered enquiry select for ${query}`);
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          // For a venue without enquiries both indexes cost the same, and either may be taken. This one has
          // eight hundred, one in forty of them withdrawn; they go again with the transaction.
          await client.query(
            `INSERT INTO enquiries (venue_id, space_id, state, name, email, created_at)
             SELECT $1, $2, CASE WHEN n % 40 = 0 THEN 'withdrawn' ELSE 'submitted' END, 'Planned ' || n, 'p@hot-paths.invalid',
                    timestamptz '2026-07-01 09:00:00+00' + n * interval '1 hour'
             FROM generate_series(1, 800) AS n`, [house.venueId, house.rooms[0]]);
          await client.query("ANALYZE enquiries");
          // Planner choice depends on table size. With scans and sorts priced
          // out, the plan shows an index can serve the route's own statement in order.
          await client.query("SET LOCAL enable_seqscan = off");
          await client.query("SET LOCAL enable_bitmapscan = off");
          await client.query("SET LOCAL enable_sort = off");
          const plan = (await client.query<{ "QUERY PLAN": string }>(`EXPLAIN ${routeSql}`, statementParams[position]))
            .rows.map((row) => row["QUERY PLAN"]).join("\n");
          plans.push(plan);
          expect(plan).toContain(`Index Scan Backward using ${index}`);
          expect(plan).not.toMatch(/\bSort\b/);
        } finally {
          await client.query("ROLLBACK");
          client.release();
        }
      }
      expect(plans).toHaveLength(2);
    });
  });

  it("summarises only the layouts the caller could open, in request order", async () => {
    const a = await venue("summaries A");
    const b = await venue("summaries B");
    const staff = await a.actor("staff");
    const planner = await a.actor("planner", "none", null);
    const first = await configuration({ venueId: a.venueId, spaceId: a.rooms[1] ?? "", userId: null });
    const second = await configuration({ venueId: a.venueId, spaceId: a.rooms[0] ?? "", userId: planner.id });
    const deleted = await configuration({ venueId: a.venueId, spaceId: a.rooms[0] ?? "", userId: null, deleted: true });
    const foreign = await configuration({ venueId: b.venueId, spaceId: b.rooms[0] ?? "", userId: null });
    const ownedElsewhere = await configuration({ venueId: b.venueId, spaceId: b.rooms[0] ?? "", userId: planner.id });
    const ids = [second.id, deleted.id, foreign.id, randomUUID(), first.id, ownedElsewhere.id, second.id];
    const summaries = (actor: Actor) => server.inject({ method: "GET", url: `/configurations/summaries?ids=${ids.join(",")}`, headers: bearer(actor) });

    const venueTeam = await summaries(staff);
    expect(venueTeam.statusCode, venueTeam.body).toBe(200);
    expect(venueTeam.json()).toEqual({ data: [
      { id: second.id, name: second.name, spaceId: second.spaceId, venueId: a.venueId },
      { id: first.id, name: first.name, spaceId: first.spaceId, venueId: a.venueId },
    ] });
    expect(JSON.stringify(venueTeam.json())).not.toContain("data:image");
    const owner = await summaries(planner);
    expect(owner.json<{ data: { id: string }[] }>().data.map((row) => row.id)).toEqual([second.id, ownedElsewhere.id]);

    for (const query of ["ids=", "ids=not-a-uuid", `ids=${Array.from({ length: 101 }, () => randomUUID()).join(",")}`]) {
      expect((await server.inject({ method: "GET", url: `/configurations/summaries?${query}`, headers: bearer(staff) })).statusCode).toBe(400);
    }
    expect((await server.inject({ method: "GET", url: `/configurations/summaries?ids=${first.id}` })).statusCode).toBe(401);
  });

  it("omits phase snapshot payloads on request without changing anything else or who may read the graph", async () => {
    const a = await venue("phase graph A");
    const b = await venue("phase graph B");
    const staff = await a.actor("staff");
    const outsider = await b.actor("staff");
    const layout = await configuration({ venueId: a.venueId, spaceId: a.rooms[0] ?? "", userId: null });
    const [event] = await db.insert(schema.events).values({ venueId: a.venueId, name: "Phase fixture" }).returning();
    if (event === undefined) throw new Error("Event fixture missing");
    const [phase] = await db.insert(schema.eventPhases).values({ eventId: event.id, spaceId: a.rooms[0] ?? null, name: "Dinner", sortOrder: 0 }).returning();
    if (phase === undefined) throw new Error("Phase fixture missing");
    const payload = { objects: Array.from({ length: 50 }, (_, index) => ({ id: randomUUID(), x: index })) };
    await db.insert(schema.phaseLayoutSnapshots).values([
      { eventPhaseId: phase.id, configurationId: layout.id, status: "stale", objectCount: 50, payload, createdAt: new Date("2026-09-01T10:00:00Z") },
      { eventPhaseId: phase.id, configurationId: layout.id, status: "frozen", objectCount: 50, payload, createdAt: new Date("2026-09-02T10:00:00Z"),
        frozenAt: new Date("2026-09-02T10:00:00Z") },
    ]);
    type Graph = { data: { phaseLayoutSnapshots: { payload: unknown }[] } };

    const full = await server.inject({ method: "GET", url: `/events/${event.id}/phase-graph`, headers: bearer(staff) });
    const summary = await server.inject({ method: "GET", url: `/events/${event.id}/phase-graph?snapshotPayloads=omit`, headers: bearer(staff) });
    expect(full.statusCode, full.body).toBe(200);
    expect(summary.statusCode, summary.body).toBe(200);
    expect(full.json<Graph>().data.phaseLayoutSnapshots.map((snapshot) => snapshot.payload)).toEqual([payload, payload]);
    expect(summary.json<Graph>().data.phaseLayoutSnapshots.map((snapshot) => snapshot.payload)).toEqual([null, null]);
    const withoutPayloads = (graph: Graph) => ({ ...graph.data,
      phaseLayoutSnapshots: graph.data.phaseLayoutSnapshots.map((snapshot) => ({ ...snapshot, payload: null })) });
    expect(withoutPayloads(summary.json<Graph>())).toEqual(withoutPayloads(full.json<Graph>()));
    expect(summary.body.length).toBeLessThan(full.body.length - 2 * JSON.stringify(payload).length + 100);

    expect((await server.inject({ method: "GET", url: `/events/${event.id}/phase-graph?snapshotPayloads=some`, headers: bearer(staff) })).statusCode).toBe(400);
    expect((await server.inject({ method: "GET", url: `/events/${event.id}/phase-graph?snapshotPayloads=omit`, headers: bearer(outsider) })).statusCode).toBe(403);
  });

  it("computes the venue dashboard's totals in SQL, with pipeline value from open opportunities and room figures from the diary", async () => {
    const a = await venue("dashboard A");
    const b = await venue("dashboard B");
    const staff = await a.actor("staff");
    const [roomOne, roomTwo] = a.rooms;
    if (roomOne === undefined || roomTwo === undefined) throw new Error("Room fixtures missing");
    // Quotes stay in the fixture on purpose: they total 700, and none of it is
    // pipeline. Pipeline value is the one shared definition the Pipeline tab
    // also reads (services/commercial-pipeline.ts): open opportunities.
    const quote = (spaceId: string | null, status: string, totalMinor: number, deleted = false) => ({
      venueId: a.venueId, name: `Quote ${status}`, spaceId, status, subtotalMinor: totalMinor, totalMinor, deletedAt: deleted ? new Date() : null,
    });
    await db.insert(schema.quotes).values([
      quote(roomOne, "issued", 100), quote(roomOne, "accepted", 250), quote(roomTwo, "accepted", 300),
      quote(null, "draft", 50), quote(roomOne, "accepted", 999, true),
    ]);
    const opportunity = (venueId: string, stage: string, estimatedValueMinor: number, deleted = false) => ({
      venueId, title: `Opportunity ${stage}`, stage, estimatedValueMinor, deletedAt: deleted ? new Date() : null,
    });
    await db.insert(schema.opportunities).values([
      opportunity(a.venueId, "new", 1_200), opportunity(a.venueId, "negotiation", 3_400),
      opportunity(a.venueId, "won", 9_000), opportunity(a.venueId, "lost", 4_000),
      opportunity(a.venueId, "qualified", 800, true), opportunity(b.venueId, "new", 5_000),
    ]);
    const proposal = (status: string, deleted = false) => ({
      venueId: a.venueId, title: `Proposal ${status}`, status, sentAt: status === "draft" ? null : new Date(), deletedAt: deleted ? new Date() : null,
    });
    await db.insert(schema.proposals).values([proposal("sent"), proposal("accepted"), proposal("draft"), proposal("accepted"), proposal("accepted", true)]);
    await db.insert(schema.enquiries).values(Array.from({ length: 4 }, (_, index) => ({
      venueId: a.venueId, spaceId: roomOne, name: `Enquiry ${String(index)}`, email: "d@hot-paths.invalid",
    })));
    // Utilisation reads the diary over the route's 90 venue days (04:00 to
    // 04:00, Europe/London) from the venue's operational today: active
    // confirmed ("ink") days, with prospects and holds
    // beside them as demand. Released, cancelled, deleted and out-of-window
    // bookings are none of these.
    const now = new Date();
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const at = (day: number, hour: number) => new Date(today + day * 86_400_000 + hour * 3_600_000);
    const booking = (spaceId: string, kind: "prospect" | "hold" | "ink", from: Date, to: Date,
      status: "active" | "released" | "cancelled" = "active", deleted = false) => ({
      venueId: a.venueId, spaceId, kind, status, title: `Booking ${kind}`, startsAt: from, endsAt: to, deletedAt: deleted ? new Date() : null,
    });
    await insertBoundBookings(db, [
      booking(roomOne, "ink", at(1, 10), at(1, 18)),
      booking(roomOne, "prospect", at(3, 10), at(3, 18)), booking(roomOne, "hold", at(4, 10), at(4, 18)),
      booking(roomOne, "ink", at(5, 10), at(5, 18), "released"), booking(roomOne, "hold", at(6, 10), at(6, 18), "cancelled"),
      booking(roomOne, "ink", at(7, 10), at(7, 18), "active", true), booking(roomOne, "ink", at(200, 10), at(200, 18)),
      booking(roomTwo, "ink", at(10, 9), at(11, 17)), booking(roomTwo, "hold", at(12, 10), at(12, 18)),
      booking(roomTwo, "ink", at(-3, 9), at(-2, 17)),
    ]);
    const layoutOne = await configuration({ venueId: a.venueId, spaceId: roomOne, userId: null });
    const layoutTwo = await configuration({ venueId: a.venueId, spaceId: roomTwo, userId: null, deleted: true });
    const foreignLayout = await configuration({ venueId: b.venueId, spaceId: b.rooms[0] ?? "", userId: null });
    await db.insert(schema.revenueScenarios).values([
      { venueId: a.venueId, configurationId: layoutOne.id, name: "One", reviewGateCount: 2 },
      { venueId: a.venueId, configurationId: layoutTwo.id, name: "Two", reviewGateCount: 1 },
      { venueId: a.venueId, configurationId: null, name: "Unplaced", reviewGateCount: 3 },
      { venueId: a.venueId, configurationId: foreignLayout.id, name: "Foreign layout", reviewGateCount: 5 },
    ]);
    statements.length = 0;

    const pipeline = await server.inject({ method: "GET", url: "/analytics/pipeline-summary", headers: bearer(staff) });
    expect(pipeline.statusCode, pipeline.body).toBe(200);
    expect(pipeline.json()).toEqual({ data: {
      currency: "GBP", pipelineValueMinor: 4_600, enquiryCount: 4, proposalCount: 4, acceptedProposalCount: 2,
      conversionPercent: 50, proposalStatusCounts: { accepted: 2, draft: 1, sent: 1 },
    } });
    const rooms = await server.inject({ method: "GET", url: "/analytics/room-utilisation", headers: bearer(staff) });
    expect(rooms.statusCode, rooms.body).toBe(200);
    const byName = (rows: { roomName: string }[]) => [...rows].sort((left, right) => left.roomName.localeCompare(right.roomName));
    // One confirmed day of 90 is 1%; a booking over two calendar days is 2%.
    expect(byName(rooms.json<{ data: { roomName: string }[] }>().data)).toEqual([
      { spaceId: roomOne, roomName: "Room 0", bookedEvents: 1, proposedEvents: 2, utilisationPercent: 1, reviewBottlenecks: 2 },
      { spaceId: roomTwo, roomName: "Room 1", bookedEvents: 1, proposedEvents: 1, utilisationPercent: 2, reviewBottlenecks: 1 },
    ]);
    const dashboard = await server.inject({ method: "GET", url: "/analytics/venue-dashboard", headers: bearer(staff) });
    expect(dashboard.statusCode, dashboard.body).toBe(200);
    expect(dashboard.json<{ data: Record<string, unknown> }>().data).toMatchObject({
      pipelineValueMinor: 4_600, enquiryConversionPercent: 50, proposalStatusCounts: { accepted: 2, draft: 1, sent: 1 },
    });
    // Aggregated in SQL: no statement reads the venue's rows one by one, and
    // no quote total is read at all, so no quote can leak into the pipeline.
    expect(statements.filter((sql) => /select "id" from "enquiries"|select "status" from "proposals"|select "estimated_value_minor" from "opportunities"/.test(sql))).toEqual([]);
    expect(statements.filter((sql) => sql.includes('from "quotes"'))).toEqual([]);
  });

  it("reads the requests of one event from an index, newest first (migration 0136)", async () => {
    const house = await venue("requests of an event");
    const office = await house.actor("staff");
    statements.length = 0;
    statementParams.length = 0;
    await listRequestsForClientEvent(db, { ...office, name: "Office" }, randomUUID());
    const position = statements.findIndex((text) => text.includes('from "requests"') && text.includes("order by"));
    const read = statements[position];
    if (read === undefined) throw new Error("The reading issued no ordered select of requests");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Planner choice depends on table size. With scans and sorts priced out, the plan shows that an index
      // can serve the reading's own statement in its order.
      for (const way of ["seqscan", "bitmapscan", "sort"]) await client.query(`SET LOCAL enable_${way} = off`);
      const plan = (await client.query<{ "QUERY PLAN": string }>(`EXPLAIN ${read}`, statementParams[position])).rows.map((row) => row["QUERY PLAN"]).join("\n");
      expect(plan).toContain("Index Scan Backward using requests_event_idx");
      expect(plan).not.toMatch(/\bSort\b/);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("indexes enquiries and proposals by configuration for their real lookups (migration 0071)", async () => {
    const indexes = await pool.query<{ indexname: string; indexdef: string }>(
      "SELECT indexname, indexdef FROM pg_indexes WHERE indexname = ANY($1) ORDER BY indexname",
      [["enquiries_configuration_created_idx", "proposals_configuration_idx"]],
    );
    expect(indexes.rows.map((row) => row.indexdef)).toEqual([
      "CREATE INDEX enquiries_configuration_created_idx ON public.enquiries USING btree (configuration_id, created_at)",
      "CREATE INDEX proposals_configuration_idx ON public.proposals USING btree (configuration_id)",
    ]);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Planner choice depends on table size; this proves the lookups can use them.
      await client.query("SET LOCAL enable_seqscan = off");
      const timing = await client.query<{ "QUERY PLAN": string }>(
        "EXPLAIN SELECT preferred_date FROM enquiries WHERE configuration_id = $1 ORDER BY created_at DESC LIMIT 1", [randomUUID()]);
      expect(timing.rows.map((row) => row["QUERY PLAN"]).join("\n")).toContain("enquiries_configuration_created_idx");
      const unlink = await client.query<{ "QUERY PLAN": string }>(
        "EXPLAIN UPDATE proposals SET configuration_id = NULL WHERE configuration_id = $1", [randomUUID()]);
      expect(unlink.rows.map((row) => row["QUERY PLAN"]).join("\n")).toContain("proposals_configuration_idx");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  describe("the Diary's calendar read and hold reminders (T-619)", () => {
    const DAY = 86_400_000;
    const HOUR = 3_600_000;

    async function diaryFixture() {
      const a = await venue("diary A");
      const b = await venue("diary B");
      const staff = await a.actor("staff");
      const otherStaff = await b.actor("staff");
      const now = Date.now();
      const fiona = randomUUID();
      const elaine = randomUUID();
      await db.insert(schema.users).values([
        { id: fiona, email: `${fiona}@hot-paths.invalid`, name: "Fiona Coordinator", displayName: "Fiona", role: "staff", venueId: a.venueId },
        // A blank display name falls back to the account's name.
        { id: elaine, email: `${elaine}@hot-paths.invalid`, name: "Elaine Gray", displayName: "  ", role: "staff", venueId: a.venueId },
      ]);
      const [roomA0, roomA1] = [a.rooms[0] ?? "", a.rooms[1] ?? ""];
      const hold = (venueId: string, spaceId: string, title: string, startsInDays: number, decisionInDays: number,
        extra: Partial<typeof schema.bookings.$inferInsert> = {}): typeof schema.bookings.$inferInsert => ({
        venueId, spaceId, kind: "hold", title, rank: 1, ownerUserId: fiona, nextAction: "Call the client.",
        nextActionDueAt: new Date(now + DAY), decisionAt: new Date(now + decisionInDays * DAY),
        startsAt: new Date(now + startsInDays * DAY), endsAt: new Date(now + startsInDays * DAY + 4 * HOUR), ...extra,
      });
      const rows = await insertBoundBookings(db, [
        hold(a.venueId, roomA0, "In range, decision in 3 days", 2, 3),
        hold(a.venueId, roomA1, "Six months out, decision overdue", 180, -1, { ownerUserId: elaine, rank: 2 }),
        hold(a.venueId, roomA1, "Nobody owns this, decision tomorrow", 60, 1, { ownerUserId: null, jointFlag: true }),
        hold(a.venueId, roomA0, "Decision next month", 200, 30),
        hold(a.venueId, roomA0, "Released, decision overdue", 190, -2, { status: "released" }),
        hold(a.venueId, roomA0, "Deleted, decision overdue", 191, -3, { deletedAt: new Date(now) }),
        { venueId: a.venueId, spaceId: roomA1, kind: "ink", title: "Confirmed dinner",
          startsAt: new Date(now + 3 * DAY), endsAt: new Date(now + 3 * DAY + 4 * HOUR), decisionAt: new Date(now - DAY) },
        hold(b.venueId, b.rooms[0] ?? "", "Other venue, decision overdue", 30, -1, { ownerUserId: null }),
      ]);
      const id = (title: string): string => rows.find((row) => row.title === title)?.id ?? "";
      return { a, b, staff, otherStaff, now, id, roomA0, roomA1 };
    }

    type CalendarPayload = { data: {
      entries: { id: string; ownerName?: string | null }[];
      decisionsDue: { holds: { id: string; title: string; ownerName?: string | null; decisionAt: string }[]; total: number };
    } };
    const calendarUrl = (venueId: string, now: number, extra = "") =>
      `/calendar?venueId=${venueId}&from=${new Date(now - DAY).toISOString()}&to=${new Date(now + 7 * DAY).toISOString()}${extra}`;

    it("names owners and lists the venue's decisions due, whatever the booking's date", async () => {
      const f = await diaryFixture();
      const response = await server.inject({ method: "GET", url: calendarUrl(f.a.venueId, f.now), headers: bearer(f.staff) });
      expect(response.statusCode, response.body).toBe(200);
      const { data } = response.json<CalendarPayload>();
      expect(data.entries.find((row) => row.id === f.id("In range, decision in 3 days"))?.ownerName).toBe("Fiona");
      // Overdue first, then by decision date; out-of-range holds included;
      // released, deleted, confirmed and far-off decisions left out.
      expect(data.decisionsDue.holds.map((row) => row.title)).toEqual([
        "Six months out, decision overdue",
        "Nobody owns this, decision tomorrow",
        "In range, decision in 3 days",
      ]);
      expect(data.decisionsDue.total).toBe(3);
      expect(data.decisionsDue.holds.map((row) => row.ownerName ?? null)).toEqual(["Elaine Gray", null, "Fiona"]);
    });

    it("keeps the list to the caller's venue, and to the venue rather than the lanes asked for", async () => {
      const f = await diaryFixture();
      const lanes = await server.inject({ method: "GET", url: calendarUrl(f.a.venueId, f.now, `&spaceIds=${f.roomA0}`), headers: bearer(f.staff) });
      expect(lanes.statusCode, lanes.body).toBe(200);
      expect(lanes.json<CalendarPayload>().data.decisionsDue.total).toBe(3);
      const foreign = await server.inject({ method: "GET", url: calendarUrl(f.b.venueId, f.now), headers: bearer(f.staff) });
      expect(foreign.statusCode).toBe(403);
      const other = await server.inject({ method: "GET", url: calendarUrl(f.b.venueId, f.now), headers: bearer(f.otherStaff) });
      expect(other.json<CalendarPayload>().data.decisionsDue.holds.map((row) => row.title)).toEqual(["Other venue, decision overdue"]);
    });

    it("lists the venue's holds whose next action is overdue or due this week, whatever the booking's date (roadmap N3)", async () => {
      const a = await venue("attention A");
      const b = await venue("attention B");
      const staff = await a.actor("staff");
      const now = Date.now();
      const [room0, room1] = [a.rooms[0] ?? "", a.rooms[1] ?? ""];
      const hold = (venueId: string, spaceId: string, title: string, startsInDays: number, nextActionInDays: number | null,
        extra: Partial<typeof schema.bookings.$inferInsert> = {}): typeof schema.bookings.$inferInsert => ({
        venueId, spaceId, kind: "hold", title, rank: 1, nextAction: `Next step for ${title}.`,
        nextActionDueAt: nextActionInDays === null ? null : new Date(now + nextActionInDays * DAY),
        startsAt: new Date(now + startsInDays * DAY), endsAt: new Date(now + startsInDays * DAY + 4 * HOUR), ...extra,
      });
      await insertBoundBookings(db, [
        hold(a.venueId, room0, "In range, next action in 3 days", 2, 3),
        hold(a.venueId, room1, "Six months out, next action overdue", 180, -2),
        hold(a.venueId, room0, "Next action in 10 days", 60, 10),
        hold(a.venueId, room1, "No next action date", 30, null),
        hold(a.venueId, room0, "Released, next action overdue", 190, -3, { status: "released" }),
        hold(a.venueId, room0, "Deleted, next action overdue", 191, -4, { deletedAt: new Date(now) }),
        { venueId: a.venueId, spaceId: room1, kind: "ink", title: "Confirmed, next action overdue", nextAction: "Send the contract.",
          nextActionDueAt: new Date(now - DAY), startsAt: new Date(now + 3 * DAY), endsAt: new Date(now + 3 * DAY + 4 * HOUR) },
        hold(b.venueId, b.rooms[0] ?? "", "Other venue, next action overdue", 30, -1),
      ]);
      type AttentionPayload = { data: { nextActionsDue: { holds: { title: string; nextAction: string | null }[]; total: number } } };
      const url = `/calendar?venueId=${a.venueId}&from=${new Date(now - DAY).toISOString()}&to=${new Date(now + 7 * DAY).toISOString()}`;
      const response = await server.inject({ method: "GET", url, headers: bearer(staff) });
      expect(response.statusCode, response.body).toBe(200);
      const { nextActionsDue } = response.json<AttentionPayload>().data;
      // Most overdue first; out-of-range holds included; released, deleted,
      // confirmed, undated, far-off and other venues' left out.
      expect(nextActionsDue.holds.map((row) => row.title)).toEqual([
        "Six months out, next action overdue",
        "In range, next action in 3 days",
      ]);
      expect(nextActionsDue.holds[0]?.nextAction).toBe("Next step for Six months out, next action overdue.");
      expect(nextActionsDue.total).toBe(2);
      // The list is the venue's, not the lanes asked for.
      const lanes = await server.inject({ method: "GET", url: `${url}&spaceIds=${room0}`, headers: bearer(staff) });
      expect(lanes.json<AttentionPayload>().data.nextActionsDue.total).toBe(2);
    });

    it("lists the venue's contested dates for the year ahead, each with its ladder (roadmap N3)", async () => {
      const a = await venue("contest A");
      const b = await venue("contest B");
      const staff = await a.actor("staff");
      const now = Date.now();
      const [room0, room1] = [a.rooms[0] ?? "", a.rooms[1] ?? ""];
      const at = (days: number, hours: number): Date => new Date(now + days * DAY + hours * HOUR);
      const booking = (venueId: string, spaceId: string, title: string, days: number, from: number, to: number,
        extra: Partial<typeof schema.bookings.$inferInsert> = {}): typeof schema.bookings.$inferInsert => ({
        venueId, spaceId, kind: "hold", title, rank: 1, startsAt: at(days, from), endsAt: at(days, to), ...extra,
      });
      await insertBoundBookings(db, [
        // Six months out, two holds cross: the 1st option first.
        booking(a.venueId, room0, "Six months, 2nd option", 180, 13, 20, { rank: 2 }),
        booking(a.venueId, room0, "Six months, 1st option", 180, 12, 18),
        // A hold behind a confirmed dinner next week: the dinner first.
        booking(a.venueId, room1, "Behind the dinner", 7, 16, 21),
        booking(a.venueId, room1, "Confirmed dinner", 7, 18, 23, { kind: "ink", rank: null }),
        // None of these is contested: times that only touch, and bookings
        // that are interest only, released or deleted.
        booking(a.venueId, room0, "Morning", 30, 8, 12),
        booking(a.venueId, room0, "Afternoon", 30, 12, 17),
        booking(a.venueId, room0, "Interest only", 30, 9, 11, { kind: "prospect", rank: null }),
        booking(a.venueId, room0, "Released", 30, 9, 11, { status: "released" }),
        booking(a.venueId, room0, "Deleted", 30, 9, 11, { deletedAt: new Date(now) }),
        // Contested, but past, beyond the year, or another venue's.
        booking(a.venueId, room0, "Past 1st", -10, 12, 18),
        booking(a.venueId, room0, "Past 2nd", -10, 13, 19, { rank: 2 }),
        booking(a.venueId, room0, "Next year 1st", 400, 12, 18),
        booking(a.venueId, room0, "Next year 2nd", 400, 13, 19, { rank: 2 }),
        booking(b.venueId, b.rooms[0] ?? "", "Other venue 1st", 20, 12, 18),
        booking(b.venueId, b.rooms[0] ?? "", "Other venue 2nd", 20, 13, 19, { rank: 2 }),
      ]);
      type ContestedPayload = { data: { contested: {
        dates: { spaceId: string; startsAt: string; endsAt: string; bookings: { title: string }[] }[];
        total: number;
      } } };
      const url = `/calendar?venueId=${a.venueId}&from=${new Date(now - DAY).toISOString()}&to=${new Date(now + 7 * DAY).toISOString()}`;
      const response = await server.inject({ method: "GET", url, headers: bearer(staff) });
      expect(response.statusCode, response.body).toBe(200);
      const { contested } = response.json<ContestedPayload>().data;
      // Soonest first, whatever the range asked for; each date whole, from
      // its first start to its last end.
      expect(contested.dates.map((date) => [date.spaceId, date.bookings.map((row) => row.title)])).toEqual([
        [room1, ["Confirmed dinner", "Behind the dinner"]],
        [room0, ["Six months, 1st option", "Six months, 2nd option"]],
      ]);
      expect(contested.dates[1]?.startsAt).toBe(at(180, 12).toISOString());
      expect(contested.dates[1]?.endsAt).toBe(at(180, 20).toISOString());
      expect(contested.total).toBe(2);
      // The list is the venue's, not the lanes asked for.
      const lanes = await server.inject({ method: "GET", url: `${url}&spaceIds=${room0}`, headers: bearer(staff) });
      expect(lanes.json<ContestedPayload>().data.contested.total).toBe(2);
    });

    it("keeps a hold's owner inside its venue: create, edit and conversion refuse another venue's user or a hallkeeper", async () => {
      const a = await venue("owners A");
      const b = await venue("owners B");
      const staff = await a.actor("staff");
      const colleague = await a.actor("sales");
      const hallkeeper = await a.actor("hallkeeper");
      const elsewhere = await b.actor("staff");
      const now = Date.now();
      const hold = (ownerUserId: string) => ({
        venueId: a.venueId, spaceId: a.rooms[0] ?? "", kind: "hold", title: "Owner check", rank: 1,
        startsAt: new Date(now + 30 * DAY).toISOString(), endsAt: new Date(now + 30 * DAY + 4 * HOUR).toISOString(),
        decisionAt: new Date(now + 10 * DAY).toISOString(), ownerUserId, nextAction: "Call the client.",
        nextActionDueAt: new Date(now + 2 * DAY).toISOString(),
      });
      for (const owner of [elsewhere, hallkeeper]) {
        const refused = await server.inject({ method: "POST", url: "/bookings", headers: bearer(staff), payload: hold(owner.id) });
        expect(refused.statusCode, refused.body).toBe(400);
        expect(refused.json<{ code: string; error: string }>()).toMatchObject({ code: "OWNER_VENUE_MISMATCH", error: "Choose an owner who works at this venue." });
      }
      const created = await server.inject({ method: "POST", url: "/bookings", headers: bearer(staff), payload: hold(colleague.id) });
      expect(created.statusCode, created.body).toBe(201);
      const bookingId = created.json<{ data: { id: string } }>().data.id;

      // A new owner is checked; keeping the owner it has is not.
      const moved = await server.inject({ method: "PATCH", url: `/bookings/${bookingId}`, headers: bearer(staff), payload: { ownerUserId: elsewhere.id } });
      expect(moved.statusCode, moved.body).toBe(400);
      expect(moved.json<{ code: string }>().code).toBe("OWNER_VENUE_MISMATCH");
      const kept = await server.inject({ method: "PATCH", url: `/bookings/${bookingId}`, headers: bearer(staff), payload: { ownerUserId: colleague.id, title: "Owner kept" } });
      expect(kept.statusCode, kept.body).toBe(200);

      const [enquiry] = await db.insert(schema.enquiries).values({
        venueId: a.venueId, spaceId: a.rooms[0] ?? "", state: "submitted", name: "Owner check enquiry", email: "o@hot-paths.invalid",
      }).returning({ id: schema.enquiries.id });
      const { venueId: _venue, kind: _kind, ...convert } = hold(elsewhere.id);
      const conversion = await server.inject({
        method: "POST", url: "/bookings/from-enquiry", headers: bearer(staff), payload: { ...convert, enquiryId: enquiry?.id },
      });
      expect(conversion.statusCode, conversion.body).toBe(400);
      expect(conversion.json<{ code: string }>().code).toBe("OWNER_VENUE_MISMATCH");
      const [written] = await db.select({ count: sql<number>`count(*)::int` }).from(schema.bookings).where(eq(schema.bookings.venueId, a.venueId));
      expect(written?.count).toBe(1);
    });

    it("holds an enquiry whose guest named no room only in a room someone chose, titled in words (roadmap N6)", async () => {
      const a = await venue("roomless A");
      const staff = await a.actor("staff");
      const now = Date.now();
      const [filedRoom, chosenRoom] = [a.rooms[0] ?? "", a.rooms[1] ?? ""];
      const [roomless] = await db.insert(schema.enquiries).values({
        venueId: a.venueId, spaceId: filedRoom, roomChosen: false, state: "approved", name: "Elaine Fraser",
        email: "e@hot-paths.invalid", eventType: "corporate",
      }).returning({ id: schema.enquiries.id });
      const hold = (extra: Record<string, unknown>) => ({
        enquiryId: roomless?.id, rank: 1,
        startsAt: new Date(now + 30 * DAY).toISOString(), endsAt: new Date(now + 30 * DAY + 4 * HOUR).toISOString(),
        decisionAt: new Date(now + 10 * DAY).toISOString(), ownerUserId: staff.id, nextAction: "Call the client.",
        nextActionDueAt: new Date(now + 2 * DAY).toISOString(), ...extra,
      });
      const held = () => db.select({ spaceId: schema.bookings.spaceId, title: schema.bookings.title })
        .from(schema.bookings).where(eq(schema.bookings.venueId, a.venueId));

      // The room it is filed under is not the guest's choice, so a hold asks for one.
      const refused = await server.inject({ method: "POST", url: "/bookings/from-enquiry", headers: bearer(staff), payload: hold({}) });
      expect(refused.statusCode, refused.body).toBe(400);
      expect(refused.json<{ code: string; error: string }>()).toMatchObject({
        code: "ROOM_NOT_CHOSEN", error: "Choose a room for this hold. The guest did not choose one.",
      });
      expect(await held()).toEqual([]);

      const converted = await server.inject({
        method: "POST", url: "/bookings/from-enquiry", headers: bearer(staff), payload: hold({ spaceId: chosenRoom }),
      });
      expect(converted.statusCode, converted.body).toBe(201);
      expect(await held()).toEqual([{ spaceId: chosenRoom, title: "Elaine Fraser — Corporate event" }]);

      // A guest who chose a room keeps it when none is sent. The room's first
      // option for that time is Elaine Fraser's, so this one is the second.
      const [chosen] = await db.insert(schema.enquiries).values({
        venueId: a.venueId, spaceId: chosenRoom, state: "submitted", name: "Ross MacLeod", email: "r@hot-paths.invalid",
      }).returning({ id: schema.enquiries.id });
      const kept = await server.inject({
        method: "POST", url: "/bookings/from-enquiry", headers: bearer(staff), payload: hold({ enquiryId: chosen?.id, rank: 2 }),
      });
      expect(kept.statusCode, kept.body).toBe(201);
      expect(kept.json<{ data: { spaceId: string; title: string } }>().data).toMatchObject({ spaceId: chosenRoom, title: "Ross MacLeod" });
    });

    it("makes interest only provisional only with a hold's details, the owner defaulting to whoever does it (roadmap N3)", async () => {
      const a = await venue("promotion A");
      const b = await venue("promotion B");
      const staff = await a.actor("staff");
      const elsewhere = await b.actor("staff");
      const now = Date.now();
      const [prospect] = await db.insert(schema.bookings).values({
        venueId: a.venueId, spaceId: a.rooms[0] ?? "", kind: "prospect", title: "Law Society dinner",
        startsAt: new Date(now + 40 * DAY), endsAt: new Date(now + 40 * DAY + 4 * HOUR),
      }).returning({ id: schema.bookings.id });
      const url = `/bookings/${prospect?.id ?? ""}/transition`;

      // Nothing given: the hold would lack its decision date and dated next
      // action (the owner is whoever makes it provisional).
      const bare = await server.inject({ method: "POST", url, headers: bearer(staff), payload: { toState: "hold" } });
      expect(bare.statusCode, bare.body).toBe(400);
      expect(bare.json<{ code: string; details: string[] }>()).toMatchObject({
        code: "HOLD_HYGIENE_REQUIRED", details: ["decisionAt", "nextAction", "nextActionDueAt"],
      });

      const details = {
        decisionAt: new Date(now + 5 * DAY).toISOString(), nextAction: "Send the dinner menus.",
        nextActionDueAt: new Date(now + DAY).toISOString(), rank: 2,
      };
      const foreign = await server.inject({ method: "POST", url, headers: bearer(staff), payload: { toState: "hold", hold: { ...details, ownerUserId: elsewhere.id } } });
      expect(foreign.statusCode, foreign.body).toBe(400);
      expect(foreign.json<{ code: string }>().code).toBe("OWNER_VENUE_MISMATCH");
      const wrongTarget = await server.inject({ method: "POST", url, headers: bearer(staff), payload: { toState: "ink", hold: details } });
      expect(wrongTarget.statusCode, wrongTarget.body).toBe(400);

      const promoted = await server.inject({ method: "POST", url, headers: bearer(staff), payload: { toState: "hold", hold: details } });
      expect(promoted.statusCode, promoted.body).toBe(200);
      expect(promoted.json<{ data: Record<string, unknown> }>().data).toMatchObject({
        state: "hold", rank: 2, ownerUserId: staff.id, nextAction: "Send the dinner menus.",
        decisionAt: details.decisionAt, nextActionDueAt: details.nextActionDueAt,
      });
      // So the venue-wide lists find it.
      const calendar = await server.inject({
        method: "GET", headers: bearer(staff),
        url: `/calendar?venueId=${a.venueId}&from=${new Date(now - DAY).toISOString()}&to=${new Date(now + 7 * DAY).toISOString()}`,
      });
      const lists = calendar.json<{ data: { decisionsDue: { holds: { title: string }[] }; nextActionsDue: { holds: { title: string }[] } } }>().data;
      expect(lists.decisionsDue.holds.map((hold) => hold.title)).toContain("Law Society dinner");
      expect(lists.nextActionsDue.holds.map((hold) => hold.title)).toContain("Law Society dinner");
    });

    it("dry-runs the reminder pass from the database: who is told, about what, and never an address", async () => {
      const f = await diaryFixture();
      // One minute after the T-3 instant of the 3-day decision (and the T-1
      // instant of tomorrow's); the overdue decision earns nothing.
      const summary = await runHoldReminderPass({ db, dryRun: true, now: new Date(f.now + 60_000) });
      const mine = summary.reminders.filter((row) => [
        f.id("In range, decision in 3 days"), f.id("Nobody owns this, decision tomorrow"), f.id("Six months out, decision overdue"),
      ].includes(row.bookingId));
      expect(mine).toEqual([
        {
          bookingId: f.id("In range, decision in 3 days"), holdTitle: "In range, decision in 3 days", spaceName: "Room 0",
          holdDate: formatVenueDay(new Date(f.now + 2 * DAY), "Europe/London"), decisionDate: formatVenueDay(new Date(f.now + 3 * DAY), "Europe/London"),
          daysBefore: 3, ownerName: "Fiona", idempotencyKey: expect.stringMatching(/:t-3$/u), outcome: "dry_run",
        },
        {
          bookingId: f.id("Nobody owns this, decision tomorrow"), holdTitle: "Nobody owns this, decision tomorrow", spaceName: "Room 1",
          holdDate: formatVenueDay(new Date(f.now + 60 * DAY), "Europe/London"), decisionDate: formatVenueDay(new Date(f.now + DAY), "Europe/London"),
          daysBefore: 1, ownerName: null, idempotencyKey: expect.stringMatching(/:t-1$/u), outcome: "no_owner",
        },
      ]);
      expect(JSON.stringify(summary)).not.toContain("@hot-paths.invalid");
      // A dry run writes nothing: no send row exists for these reminders.
      const sends = await pool.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM email_sends WHERE idempotency_key LIKE $1 OR idempotency_key LIKE $2",
        [`hold-reminder:${f.id("In range, decision in 3 days")}:%`, `hold-reminder:${f.id("Nobody owns this, decision tomorrow")}:%`],
      );
      expect(sends.rows[0]?.count).toBe(0);
    });

    // T-695 api-diary-bookings-7: a two-day event's bookings in one room were
    // one span, so another client's dinner between its days was never
    // measured. The route passes the venue's own days to the engine.
    it("measures the changeover before another client's dinner between a two-day event's days", async () => {
      const a = await venue("two-day room");
      const staff = await a.actor("staff");
      const room = a.rooms[0] ?? "";
      const ink = (title: string, startsAt: string, hours: number, eventId?: string): typeof schema.bookings.$inferInsert => ({
        venueId: a.venueId, spaceId: room, kind: "ink", title, startsAt: new Date(startsAt),
        endsAt: new Date(Date.parse(startsAt) + hours * HOUR), ...(eventId === undefined ? {} : { eventId }),
      });
      // Friday 17 and Saturday 18 September 2027, 09:00 to 17:00 BST; the dinner 19:00 to 23:00 BST on the Friday.
      const [friday] = await insertBoundBookings(db, [ink("Conference, day one", "2027-09-17T08:00:00.000Z", 8)]);
      if (friday?.eventId === null || friday?.eventId === undefined) throw new Error("The conference has no event");
      const [, dinner] = await insertBoundBookings(db, [
        ink("Conference, day two", "2027-09-18T08:00:00.000Z", 8, friday.eventId),
        ink("Dinner", "2027-09-17T18:00:00.000Z", 4),
      ]);
      if (dinner === undefined) throw new Error("The dinner was not booked");
      await db.insert(schema.turnaroundRules).values({ venueId: a.venueId, spaceId: null, eventType: null, name: "House changeover", minutes: 180 });

      const response = await server.inject({
        method: "GET", headers: bearer(staff),
        url: `/calendar?venueId=${a.venueId}&from=2027-09-16T23:00:00.000Z&to=2027-09-19T23:00:00.000Z`,
      });
      expect(response.statusCode, response.body).toBe(200);
      const report = response.json<{ data: { conflicts: { conflicts: { type: string; entryIds: string[] }[] } } }>().data.conflicts;
      expect(report.conflicts.filter((conflict) => conflict.type === "insufficient_turnaround").map((conflict) => conflict.entryIds))
        .toEqual([[friday.id, dinner.id]]);
    });

    // T-695 review D4: the route reads the venue's own zone. A New York
    // evening ending 21:00 EDT and its 09:00 EDT morning are two New York
    // days, but one London day (02:00 and 14:00 BST): read in London, they
    // would join and a 07:00 show-round between them would be warned.
    // Review Y3: the same two days in the other room, with no show-round
    // there, give a signal that does not rest on viewings: an occupancy is
    // named by its last booking, so the changeover from another client's
    // reception before the evening names the evening only when the days part.
    it("parts an event's days at the venue's own midnight, not London's", async () => {
      const a = await venue("New York room");
      await db.update(schema.venues).set({ timezone: "America/New_York" }).where(eq(schema.venues.id, a.venueId));
      const staff = await a.actor("staff");
      const [room, otherRoom] = [a.rooms[0] ?? "", a.rooms[1] ?? ""];
      const piece = (title: string, kind: "ink" | "viewing", startsAt: string, hours: number, eventId?: string, spaceId = room): typeof schema.bookings.$inferInsert => ({
        venueId: a.venueId, spaceId, kind, title, startsAt: new Date(startsAt),
        endsAt: new Date(Date.parse(startsAt) + hours * HOUR), ...(eventId === undefined ? {} : { eventId }),
      });
      // Friday 17 September 2027 18:00-21:00 EDT, then Saturday 09:00-12:00 EDT; a show-round Saturday 07:00 EDT.
      const [evening] = await insertBoundBookings(db, [piece("Gala, evening", "ink", "2027-09-17T22:00:00.000Z", 3)]);
      if (evening?.eventId === null || evening?.eventId === undefined) throw new Error("The gala has no event");
      await insertBoundBookings(db, [
        piece("Gala, morning", "ink", "2027-09-18T13:00:00.000Z", 3, evening.eventId),
        piece("Show-round", "viewing", "2027-09-18T11:00:00.000Z", 0.5),
      ]);
      // The other room: the same evening and morning of a dinner dance, and another client's reception 16:00-17:30 EDT on the Friday.
      const [danceEvening] = await insertBoundBookings(db, [piece("Dinner dance, evening", "ink", "2027-09-17T22:00:00.000Z", 3, undefined, otherRoom)]);
      if (danceEvening?.eventId === null || danceEvening?.eventId === undefined) throw new Error("The dinner dance has no event");
      const [, reception] = await insertBoundBookings(db, [
        piece("Dinner dance, morning", "ink", "2027-09-18T13:00:00.000Z", 3, danceEvening.eventId, otherRoom),
        piece("Reception", "ink", "2027-09-17T20:00:00.000Z", 1.5, undefined, otherRoom),
      ]);
      if (reception === undefined) throw new Error("The reception was not booked");
      await db.insert(schema.turnaroundRules).values({ venueId: a.venueId, spaceId: null, eventType: null, name: "House changeover", minutes: 60 });

      const response = await server.inject({
        method: "GET", headers: bearer(staff),
        url: `/calendar?venueId=${a.venueId}&from=2027-09-17T04:00:00.000Z&to=2027-09-19T04:00:00.000Z`,
      });
      expect(response.statusCode, response.body).toBe(200);
      const report = response.json<{ data: { conflicts: { conflicts: { type: string; entryIds: string[] }[] } } }>().data.conflicts;
      // Read in London (or UTC) the dance's days join and the pair would be [reception, the dance's morning].
      expect(report.conflicts.filter((conflict) => conflict.type === "insufficient_turnaround").map((conflict) => conflict.entryIds))
        .toEqual([[reception.id, danceEvening.id]]);
      expect(report.conflicts.filter((conflict) => conflict.type === "viewing_overlap")).toEqual([]);
    });

    // T-695 review Y4: a zone the column holds but no clock knows (written by
    // hand, or before writes were checked) is read as the house's, as the
    // rota and the room day read it; the Diary does not answer 500.
    it("reads the Diary of a venue whose stored zone no clock knows", async () => {
      const a = await venue("unreadable zone");
      await db.update(schema.venues).set({ timezone: "Nowhere/Never_Land" }).where(eq(schema.venues.id, a.venueId));
      const staff = await a.actor("staff");
      const room = a.rooms[0] ?? "";
      const ink = (title: string, startsAt: string, eventId?: string): typeof schema.bookings.$inferInsert => ({
        venueId: a.venueId, spaceId: room, kind: "ink", title, startsAt: new Date(startsAt),
        endsAt: new Date(Date.parse(startsAt) + 3 * HOUR), ...(eventId === undefined ? {} : { eventId }),
      });
      // Two pieces of one event that do not touch, so the engine asks which day each is.
      const [first] = await insertBoundBookings(db, [ink("Conference, day one", "2027-09-17T08:00:00.000Z")]);
      if (first?.eventId === null || first?.eventId === undefined) throw new Error("The conference has no event");
      await insertBoundBookings(db, [ink("Conference, day two", "2027-09-18T08:00:00.000Z", first.eventId)]);

      const response = await server.inject({
        method: "GET", headers: bearer(staff),
        url: `/calendar?venueId=${a.venueId}&from=2027-09-16T23:00:00.000Z&to=2027-09-19T23:00:00.000Z`,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json<{ data: { entries: { id: string }[] } }>().data.entries.map((entry) => entry.id)).toContain(first.id);
    });

    // T-695 api-diary-bookings-5: the owner recorded on a hold may since have
    // moved to another venue or stopped working the Diary. Such a hold is
    // reported as nobody's, as the reminder's own rule says, never emailed.
    it("tells no owner who has moved venue or role: those holds are reported as having no owner", async () => {
      const a = await venue("reminder owners A");
      const b = await venue("reminder owners B");
      const now = Date.now();
      const stays = await a.actor("staff");
      const moved = await a.actor("sales");
      const demoted = await a.actor("manager");
      const hold = (ownerUserId: string, title: string, inDays: number): typeof schema.bookings.$inferInsert => ({
        venueId: a.venueId, spaceId: a.rooms[0] ?? "", kind: "hold", title, rank: 1, ownerUserId,
        decisionAt: new Date(now + 3 * DAY), startsAt: new Date(now + inDays * DAY), endsAt: new Date(now + inDays * DAY + 4 * HOUR),
      });
      const rows = await insertBoundBookings(db, [
        hold(stays.id, "Owner still here", 10), hold(moved.id, "Owner moved venue", 11), hold(demoted.id, "Owner no longer on the Diary", 12),
      ]);
      await db.update(schema.users).set({ venueId: b.venueId }).where(eq(schema.users.id, moved.id));
      await db.update(schema.users).set({ role: "client" }).where(eq(schema.users.id, demoted.id));

      const sentTo: string[] = [];
      const summary = await runHoldReminderPass({
        db, dryRun: false, now: new Date(now + 60_000),
        send: (payload) => { sentTo.push(payload.to); return Promise.resolve(true); },
      });
      const outcomes = Object.fromEntries(summary.reminders
        .filter((row) => rows.some((booking) => booking.id === row.bookingId))
        .map((row) => [row.holdTitle, row.outcome]));
      expect(outcomes).toEqual({ "Owner still here": "sent", "Owner moved venue": "no_owner", "Owner no longer on the Diary": "no_owner" });
      expect(sentTo).toContain(`${stays.id}@hot-paths.invalid`);
      expect(sentTo).not.toContain(`${moved.id}@hot-paths.invalid`);
      expect(sentTo).not.toContain(`${demoted.id}@hot-paths.invalid`);
    });

    // A pass sends one reminder after another, and each send takes time. The
    // owner is read again just before their reminder goes, by the same rule:
    // moved to another venue, or out of the roles that own holds, each alone.
    it.each([
      ["moved to another venue", "venue"],
      ["no longer in a role that owns holds", "role"],
    ] as const)("tells no owner %s while the pass was sending earlier reminders", async (_what, removal) => {
      const a = await venue(`reminder owner removed mid-pass: ${removal}`);
      const elsewhere = await venue(`reminder owner removed mid-pass: ${removal}, elsewhere`);
      const now = Date.now();
      const stays = await a.actor("staff");
      const removed = await a.actor("staff");
      // The first decides half a minute sooner, so its reminder goes first.
      const hold = (ownerUserId: string, title: string, laterMs: number): typeof schema.bookings.$inferInsert => ({
        venueId: a.venueId, spaceId: a.rooms[0] ?? "", kind: "hold", title, rank: 1, ownerUserId,
        decisionAt: new Date(now + 3 * DAY + laterMs), startsAt: new Date(now + 10 * DAY + laterMs), endsAt: new Date(now + 10 * DAY + laterMs + 4 * HOUR),
      });
      const rows = await insertBoundBookings(db, [hold(stays.id, "Reminder sent first", 0), hold(removed.id, "Owner removed meanwhile", 30_000)]);

      const sentTo: string[] = [];
      const summary = await runHoldReminderPass({
        db, dryRun: false, now: new Date(now + 60_000),
        send: async (payload) => {
          sentTo.push(payload.to);
          // While the first reminder is on its way, the second hold's owner
          // moves to another venue, or out of the roles that own holds.
          if (payload.to === `${stays.id}@hot-paths.invalid`) {
            await db.update(schema.users).set(removal === "venue" ? { venueId: elsewhere.venueId } : { role: "client" })
              .where(eq(schema.users.id, removed.id));
          }
          return true;
        },
      });
      const mine = summary.reminders.filter((row) => rows.some((booking) => booking.id === row.bookingId));
      expect(Object.fromEntries(mine.map((row) => [row.holdTitle, [row.outcome, row.ownerName]]))).toEqual({
        "Reminder sent first": ["sent", "Fixture"],
        "Owner removed meanwhile": ["no_owner", null],
      });
      expect(sentTo).toContain(`${stays.id}@hot-paths.invalid`);
      expect(sentTo).not.toContain(`${removed.id}@hot-paths.invalid`);
      // The summary's counts agree with its lines.
      expect(summary.sent + summary.failed).toBe(summary.due);
      expect(summary.noOwner).toBe(summary.reminders.filter((row) => row.outcome === "no_owner").length);
    });

    // The hold itself is read again too: one confirmed, released, deleted or
    // given another decision date while earlier reminders were being sent is
    // not reminded about as it was read. A new date earns its own reminders
    // on a later pass.
    it("sends no reminder for a hold confirmed, released, deleted or extended while the pass was sending earlier ones", async () => {
      const a = await venue("reminder hold changed mid-pass");
      const now = Date.now();
      const owner = await a.actor("staff");
      // Each decides ten seconds after the one before, so the first goes first;
      // each on its own evening, so none shares a ladder.
      const hold = (title: string, order: number): typeof schema.bookings.$inferInsert => ({
        venueId: a.venueId, spaceId: a.rooms[0] ?? "", kind: "hold", title, rank: 1, ownerUserId: owner.id,
        decisionAt: new Date(now + 3 * DAY + order * 10_000),
        startsAt: new Date(now + (10 + order) * DAY), endsAt: new Date(now + (10 + order) * DAY + 4 * HOUR),
      });
      const rows = await insertBoundBookings(db, [
        hold("Reminder sent first", 0), hold("Confirmed meanwhile", 1), hold("Released meanwhile", 2),
        hold("Deleted meanwhile", 3), hold("Extended meanwhile", 4),
      ]);
      const idOf = (title: string): string => rows.find((row) => row.title === title)?.id ?? "";

      const sentTitles: string[] = [];
      const summary = await runHoldReminderPass({
        db, dryRun: false, now: new Date(now + 60_000),
        send: async (_payload, options) => {
          const mineSent = rows.find((row) => options.idempotencyKey.startsWith(`hold-reminder:${row.id}:`));
          if (mineSent === undefined) return true;
          sentTitles.push(mineSent.title);
          // While the first reminder is on its way, colleagues take the other
          // holds on: one confirmed, one released, one deleted, one given a
          // decision date a day later.
          if (mineSent.title === "Reminder sent first") {
            await db.update(schema.bookings).set({ kind: "ink", rank: null }).where(eq(schema.bookings.id, idOf("Confirmed meanwhile")));
            await db.update(schema.bookings).set({ status: "released" }).where(eq(schema.bookings.id, idOf("Released meanwhile")));
            await db.update(schema.bookings).set({ deletedAt: new Date() }).where(eq(schema.bookings.id, idOf("Deleted meanwhile")));
            await db.update(schema.bookings).set({ decisionAt: new Date(now + 4 * DAY + 40_000) })
              .where(eq(schema.bookings.id, idOf("Extended meanwhile")));
          }
          return true;
        },
      });
      const mine = summary.reminders.filter((row) => rows.some((booking) => booking.id === row.bookingId));
      expect(Object.fromEntries(mine.map((row) => [row.holdTitle, row.outcome]))).toEqual({
        "Reminder sent first": "sent",
        "Confirmed meanwhile": "changed",
        "Released meanwhile": "changed",
        "Deleted meanwhile": "changed",
        "Extended meanwhile": "changed",
      });
      expect(sentTitles).toEqual(["Reminder sent first"]);
      // The summary's counts agree with its lines.
      expect(summary.sent + summary.failed).toBe(summary.due);
      expect(summary.changed).toBe(summary.reminders.filter((row) => row.outcome === "changed").length);
    });

    // A send the provider may yet take is tried again after a pause. Before
    // each retry the mailer asks whether the reminder is still to go: an owner
    // removed during the pause is not told.
    it("hands the mailer a check, for each retry, that answers no once the owner is removed", async () => {
      const a = await venue("reminder owner removed during a retry");
      const now = Date.now();
      const owner = await a.actor("staff");
      const [row] = await insertBoundBookings(db, [{
        venueId: a.venueId, spaceId: a.rooms[0] ?? "", kind: "hold", title: "Owner removed during a retry", rank: 1, ownerUserId: owner.id,
        decisionAt: new Date(now + 3 * DAY), startsAt: new Date(now + 10 * DAY), endsAt: new Date(now + 10 * DAY + 4 * HOUR),
      }]);
      const answers: (boolean | undefined)[] = [];
      await runHoldReminderPass({
        db, dryRun: false, now: new Date(now + 60_000),
        send: async (_payload, options) => {
          if (row === undefined || !options.idempotencyKey.startsWith(`hold-reminder:${row.id}:`)) return true;
          answers.push(await options.stillWanted?.());
          await db.update(schema.users).set({ role: "client" }).where(eq(schema.users.id, owner.id));
          answers.push(await options.stillWanted?.());
          return false;
        },
      });
      expect(answers).toEqual([true, false]);
    });

    it("lets one replay retry a failed reminder send, dedupes the others, and never reclaims a sent one", async () => {
      // No provider in this gate: a reclaimed send ends as dev_mode, which is
      // how the test sees that the provider step was reached again.
      const savedKey = process.env["RESEND_API_KEY"];
      delete process.env["RESEND_API_KEY"];
      __resetResendClientForTests();
      try {
        const failedKey = `hold-reminder:${randomUUID()}:2030-01-01:t-3`;
        const sentKey = `hold-reminder:${randomUUID()}:2030-01-01:t-1`;
        await pool.query(
          `INSERT INTO email_sends (idempotency_key, recipient, subject, status, attempt_count, last_error)
           VALUES ($1, 'owner@hot-paths.invalid', 'Hold decision', 'failed', 5, 'provider refused'),
                  ($2, 'owner@hot-paths.invalid', 'Hold decision', 'sent', 1, NULL)`,
          [failedKey, sentKey],
        );
        const events: string[] = [];
        const record = (entry: Record<string, unknown>): void => { events.push(String(entry["event"])); };
        const logger: EmailLogger = { info: record, warn: record, error: record };
        const payload = { to: "owner@hot-paths.invalid", subject: "Hold decision", html: "<p>Decide</p>" };

        const replays = await Promise.all([1, 2, 3].map(() => sendEmail(payload, { db, idempotencyKey: failedKey, logger })));
        expect(replays).toEqual([true, true, true]);
        expect(events.filter((event) => event === "email.retry_after_failure")).toHaveLength(1);
        expect(events.filter((event) => event === "email.dedup_skip")).toHaveLength(2);

        expect(await sendEmail(payload, { db, idempotencyKey: sentKey, logger })).toBe(true);
        const rows = await pool.query<{ idempotency_key: string; status: string; last_error: string | null }>(
          "SELECT idempotency_key, status, last_error FROM email_sends WHERE idempotency_key = ANY($1) ORDER BY idempotency_key",
          [[failedKey, sentKey]],
        );
        expect(Object.fromEntries(rows.rows.map((row) => [row.idempotency_key, [row.status, row.last_error]]))).toEqual({
          [failedKey]: ["dev_mode", null],
          [sentKey]: ["sent", null],
        });
      } finally {
        if (savedKey === undefined) delete process.env["RESEND_API_KEY"];
        else process.env["RESEND_API_KEY"] = savedKey;
        __resetResendClientForTests();
      }
    });
  });
});
