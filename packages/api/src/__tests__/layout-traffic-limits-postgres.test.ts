import { randomUUID } from "node:crypto";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";

// ---------------------------------------------------------------------------
// A layout's own traffic has allowances of its own. Most of what a signed-in
// planner does draws on one allowance of 100 requests a minute; a layout's
// save (POST /configurations/:configId/objects/batch) and its whole read
// (GET /configurations/:id) each have their own, so two people working in one
// layout are not refused, and nothing else a person does can spend them.
//
// This drives the whole app, with the real limiter, on the migrated database.
// Opt-in, disposable PostgreSQL only; .env is never consulted.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Layout traffic limit tests require the explicit disposable platform database");
  }
}

const EVERYTHING_ELSE = 100;
const SAVES = 120;
const READS = 180;
const LONG = 180_000;

interface Layout { readonly id: string; revision: number }

describe.skipIf(target === undefined)("a layout's saves and reads have allowances of their own, through the whole app", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  const venueId = randomUUID();
  const spaceId = randomUUID();
  const chairId = randomUUID();

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `layout_traffic_limits_${randomUUID()}`, max: 4 });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY layout traffic venue", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.assetDefinitions).values({ id: chairId, name: "TEST ONLY layout traffic chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" });
    process.env["DATABASE_URL"] = target;
    process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
    delete process.env["CLERK_SECRET_KEY"];
    const { buildServer } = await import("../index.js");
    server = await buildServer();
  }, LONG);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  /** A signed-in planner of their own, with nothing spent. */
  async function planner(): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.users).values({ id, name: "TEST ONLY layout traffic planner", email: `${id}@layout-traffic.invalid`, role: "planner" });
    return id;
  }

  /** A layout the planner owns. */
  async function layoutOf(ownerId: string): Promise<Layout> {
    const [row] = await db.insert(schema.configurations).values({
      spaceId, venueId, userId: ownerId, name: "TEST ONLY layout traffic", layoutStyle: "custom",
    }).returning({ id: schema.configurations.id, revision: schema.configurations.revision });
    if (row === undefined) throw new Error("Fixture layout not stored");
    return { id: row.id, revision: row.revision };
  }

  async function storedRevision(layout: Layout): Promise<number | undefined> {
    const [row] = await db.select({ revision: schema.configurations.revision })
      .from(schema.configurations).where(eq(schema.configurations.id, layout.id)).limit(1);
    return row?.revision;
  }

  function headers(userId: string | null, address: string): Record<string, string> {
    const sent: Record<string, string> = { "x-forwarded-for": address };
    if (userId !== null) {
      sent["authorization"] = `Bearer ${JSON.stringify({ id: userId, email: `${userId}@layout-traffic.invalid`, role: "planner", platformRole: "none", venueId: null })}`;
    }
    return sent;
  }

  /** Something else a person does: their own account. */
  function me(userId: string, address: string): Promise<LightMyRequestResponse> {
    return server.inject({ method: "GET", url: "/auth/me", headers: headers(userId, address) });
  }

  function read(userId: string | null, address: string, layout: Layout): Promise<LightMyRequestResponse> {
    return server.inject({ method: "GET", url: `/configurations/${layout.id}`, headers: headers(userId, address) });
  }

  /** One autosave as the planner sends it; a save that lands moves the layout's revision on. */
  async function save(userId: string | null, address: string, layout: Layout, x: number): Promise<LightMyRequestResponse> {
    const response = await server.inject({
      method: "POST", url: `/configurations/${layout.id}/objects/batch`, headers: headers(userId, address),
      payload: {
        expectedRevision: layout.revision,
        objects: [{
          assetDefinitionId: chairId, positionX: 1 + (x % 18), positionY: 0, positionZ: 5,
          rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0,
          metadata: { clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null },
        }],
      },
    });
    if (response.statusCode === 200) layout.revision = response.json<{ data: { revision: number } }>().data.revision;
    return response;
  }

  async function statuses(count: number, send: (index: number) => Promise<LightMyRequestResponse>): Promise<number[]> {
    const result: number[] = [];
    for (let index = 0; index < count; index += 1) result.push((await send(index)).statusCode);
    return result;
  }

  /** A token's first request is charged to its address; from then on its requests are the person's. */
  async function signIn(userId: string, address: string): Promise<void> {
    expect((await me(userId, address)).statusCode).toBe(200);
  }

  it("lets a person who has spent the hundred still save a layout and read it", async () => {
    const owner = await planner();
    const layout = await layoutOf(owner);
    const address = "192.0.2.101";
    await signIn(owner, address);
    expect(await statuses(EVERYTHING_ELSE, () => me(owner, address))).toEqual(Array(EVERYTHING_ELSE).fill(200));
    expect((await me(owner, address)).statusCode).toBe(429);

    const saved = await save(owner, address, layout, 1);
    expect(saved.statusCode, saved.body.slice(0, 300)).toBe(200);
    const readBack = await read(owner, address, layout);
    expect(readBack.statusCode, readBack.body.slice(0, 300)).toBe(200);
    expect(readBack.json<{ data: { revision: number } }>().data.revision).toBe(layout.revision);
  }, LONG);

  it("lets a person who has spent the saves still read the layout and do everything else, and stores no refused save", async () => {
    const owner = await planner();
    const layout = await layoutOf(owner);
    const address = "192.0.2.102";
    await signIn(owner, address);
    expect(await statuses(SAVES, (index) => save(owner, address, layout, index))).toEqual(Array(SAVES).fill(200));
    const before = layout.revision;
    const refused = await save(owner, address, layout, SAVES);
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ code: "RATE_LIMITED" });
    expect(await storedRevision(layout)).toBe(before);

    expect((await read(owner, address, layout)).statusCode).toBe(200);
    expect((await me(owner, address)).statusCode).toBe(200);
    expect((await server.inject({ method: "GET", url: "/configurations", headers: headers(owner, address) })).statusCode).toBe(200);
  }, LONG);

  it("refuses each route at its own number, and says each number", async () => {
    const owner = await planner();
    const layout = await layoutOf(owner);
    const address = "192.0.2.103";
    await signIn(owner, address);
    expect(await statuses(READS, () => read(owner, address, layout))).toEqual(Array(READS).fill(200));
    const refused = await read(owner, address, layout);
    expect(refused.statusCode).toBe(429);
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);

    const saved = await save(owner, address, layout, 1);
    expect(saved.statusCode).toBe(200);
    expect(saved.headers["x-ratelimit-limit"]).toBe(String(SAVES));
    const other = await me(owner, address);
    expect(other.statusCode).toBe(200);
    expect(other.headers["x-ratelimit-limit"]).toBe(String(EVERYTHING_ELSE));
    expect(refused.headers["x-ratelimit-limit"]).toBe(String(READS));
  }, LONG);

  it("answers a HEAD of a layout's read with 404, and its GET as before", async () => {
    const owner = await planner();
    const layout = await layoutOf(owner);
    const address = "192.0.2.106";
    await signIn(owner, address);
    const head = await server.inject({ method: "HEAD", url: `/configurations/${layout.id}`, headers: headers(owner, address) });
    expect(head.statusCode).toBe(404);
    const got = await read(owner, address, layout);
    expect(got.statusCode, got.body.slice(0, 300)).toBe(200);
    expect(got.json<{ data: { id: string; revision: number } }>().data).toMatchObject({ id: layout.id, revision: layout.revision });
    expect(got.headers["x-ratelimit-limit"]).toBe(String(READS));
    expect(got.headers["x-ratelimit-remaining"]).toBe(String(READS - 1));
  }, LONG);

  it("gives a person without access to the layout nothing: every read and save is refused, and the allowances still end", async () => {
    const owner = await planner();
    const stranger = await planner();
    const layout = await layoutOf(owner);
    const address = "192.0.2.104";
    await signIn(stranger, address);
    const reads = await statuses(READS, () => read(stranger, address, layout));
    expect(reads.every((status) => status === 403)).toBe(true);
    expect((await read(stranger, address, layout)).statusCode).toBe(429);

    const saves = await statuses(SAVES, (index) => save(stranger, address, layout, index));
    expect(saves.every((status) => status === 403 || status === 404)).toBe(true);
    expect((await save(stranger, address, layout, SAVES)).statusCode).toBe(429);
    expect(await storedRevision(layout)).toBe(1);

    // Without a token every request is refused, and the address's allowance on the route ends the same way.
    const anonymous = "192.0.2.105";
    expect(await statuses(READS, () => read(null, anonymous, layout))).toEqual(Array(READS).fill(401));
    expect((await read(null, anonymous, layout)).statusCode).toBe(429);
  }, LONG);
});
