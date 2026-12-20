import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { opsHandoffRoutes } from "../routes/ops-handoff.js";
import { approveSnapshot, createSnapshot } from "../services/sheet-snapshot.js";

// ---------------------------------------------------------------------------
// Who may compile and read a handoff pack, as the rule stands
// (docs/engineering/event-client-access.md): the floor of the layout's own
// venue (admin, manager, staff, hallkeeper) and a platform admin; and the
// layout's owner, for a pack bound to no event. A pack bound to an event also
// needs the event's own authority, which a customer never holds. Nobody else,
// and nobody from another venue.
//
// Proved through the real routes on the migrated disposable platform
// database, one request per person per action, because the guarantee is a
// tenancy boundary read from persisted rows. Opt-in only; never reads
// DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("Handoff access tests require the explicitly owned disposable platform database");
  }
}

const OUTLINE = [{ x: -6, y: -4 }, { x: 6, y: -4 }, { x: 6, y: 4 }, { x: -6, y: 4 }];

interface Person { readonly id: string; readonly headers: { readonly authorization: string } }

describe.skipIf(target === undefined)("who may compile and read a handoff pack, on disposable PostgreSQL", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  let venueId: string;
  let configId: string;
  let eventId: string;
  /** A pack of the layout bound to no event, and one bound to the event, both compiled by the venue's admin. */
  let standalonePackId: string;
  let eventPackId: string;
  const people = new Map<string, Person>();

  async function person(name: string, role: string, atVenue: string | null, platformRole: "none" | "admin" = "none"): Promise<Person> {
    const id = randomUUID();
    const email = `${id}@handoff-access.invalid`;
    await db.insert(schema.users).values({ id, venueId: atVenue, email, name: `TEST ONLY ${name}`, role, platformRole });
    const made = { id, headers: { authorization: `Bearer ${JSON.stringify({ id, email, role, platformRole, venueId: atVenue })}` } };
    people.set(name, made);
    return made;
  }

  function as(name: string): Person {
    const found = people.get(name);
    if (found === undefined) throw new Error(`No such person in the fixture: ${name}`);
    return found;
  }

  async function compile(name: string, forEvent: boolean): Promise<number> {
    const response = await server.inject({
      method: "POST", url: `/ops/handoff-packs/from-configuration/${configId}`, headers: as(name).headers,
      payload: forEvent ? { eventId } : {},
    });
    return response.statusCode;
  }

  async function read(name: string, packId: string): Promise<number> {
    return (await server.inject({ method: "GET", url: `/ops/handoff-packs/${packId}`, headers: as(name).headers })).statusCode;
  }

  /** What each action answers one person: compile with no event, compile for the event, read each pack. */
  async function answers(name: string) {
    return {
      compile: await compile(name, false),
      compileForEvent: await compile(name, true),
      read: await read(name, standalonePackId),
      readEventPack: await read(name, eventPackId),
    };
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, application_name: `ops-handoff-access-${randomUUID()}`, max: 4 });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(opsHandoffRoutes, { db, prefix: "/ops" });
    await server.ready();

    venueId = randomUUID();
    const otherVenueId = randomUUID();
    const roomId = randomUUID();
    await db.insert(schema.venues).values([
      { id: venueId, name: "TEST ONLY handoff venue", slug: `handoff-${venueId}`, address: "Disposable fixture" },
      { id: otherVenueId, name: "TEST ONLY other venue", slug: `handoff-${otherVenueId}`, address: "Disposable fixture" },
    ]);
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "TEST ONLY hall", slug: `hall-${roomId}`, widthM: "12", lengthM: "8", heightM: "6", floorPlanOutline: OUTLINE });

    // The venue's own people, the same roles at a second venue, customers, and a platform admin.
    for (const role of ["admin", "manager", "staff", "hallkeeper", "sales", "caterer"]) {
      await person(`the venue's ${role}`, role, venueId);
      await person(`another venue's ${role}`, role, otherVenueId);
    }
    await person("the client who owns the layout", "client", null);
    await person("another client", "client", null);
    await person("another planner", "planner", null);
    await person("a platform admin with no venue", "planner", null, "admin");

    // One approved layout, owned by a client, linked to the venue's event.
    const owner = as("the client who owns the layout");
    const admin = as("the venue's admin");
    configId = randomUUID();
    eventId = randomUUID();
    const tableAssetId = randomUUID();
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId: roomId, userId: owner.id,
      name: "TEST ONLY dinner", layoutStyle: "custom", slug: `dinner-${configId}` });
    await db.insert(schema.assetDefinitions).values({ id: tableAssetId, name: "TEST ONLY round table", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.76", collisionType: "cylinder" });
    await db.insert(schema.placedObjects).values({ configurationId: configId, assetDefinitionId: tableAssetId,
      positionX: "1", positionY: "0", positionZ: "1", coordinateSpace: "real_m_v1", coordinateWriteToken: randomUUID() });
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: admin.id, name: "TEST ONLY dinner", startsAt: new Date("2026-12-04T18:00:00.000Z") });
    await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, linkType: "source_configuration" });
    const created = await createSnapshot(db, { configId, createdBy: admin.id, baseUrl: "http://localhost:3009" });
    await approveSnapshot(db, created.snapshot.id, admin.id);

    const standalone = await server.inject({ method: "POST", url: `/ops/handoff-packs/from-configuration/${configId}`, headers: admin.headers, payload: {} });
    expect(standalone.statusCode, standalone.body).toBe(201);
    standalonePackId = standalone.json<{ data: { pack: { id: string } } }>().data.pack.id;
    const bound = await server.inject({ method: "POST", url: `/ops/handoff-packs/from-configuration/${configId}`, headers: admin.headers, payload: { eventId } });
    expect(bound.statusCode, bound.body).toBe(201);
    eventPackId = bound.json<{ data: { pack: { id: string } } }>().data.pack.id;
  }, 120000);
  afterAll(async () => { await server?.close(); await pool?.end(); });

  // A compile that changes nothing returns the standing pack (200); both that and 201 are a yes.
  const YES = { compile: 200, compileForEvent: 200, read: 200, readEventPack: 200 };
  const NO = { compile: 403, compileForEvent: 403, read: 403, readEventPack: 403 };

  it.each(["admin", "manager", "staff", "hallkeeper"])("answers the venue's %s: compile and read, with and without the event", async (role) => {
    expect(await answers(`the venue's ${role}`)).toEqual(YES);
  });

  it("answers a platform admin at any venue", async () => {
    expect(await answers("a platform admin with no venue")).toEqual(YES);
  });

  it.each(["sales", "caterer"])("refuses the venue's %s, who are off its floor", async (role) => {
    expect(await answers(`the venue's ${role}`)).toEqual(NO);
  });

  it.each(["admin", "manager", "staff", "hallkeeper", "sales", "caterer"])("refuses another venue's %s", async (role) => {
    expect(await answers(`another venue's ${role}`)).toEqual(NO);
  });

  it.each(["client", "planner"])("refuses a %s who does not own the layout", async (role) => {
    expect(await answers(`another ${role}`)).toEqual(NO);
  });

  // The one place a customer is answered. Ownership governs a pack bound to
  // no event; the event's pack, and a compile for the event, need the venue.
  it("answers the layout's owner for a pack bound to no event, and never for the event's", async () => {
    expect(await answers("the client who owns the layout")).toEqual({ compile: 200, compileForEvent: 403, read: 200, readEventPack: 403 });
  });

  it("makes no pack for a refused compile", async () => {
    const before = await pool.query<{ packs: number }>("SELECT count(*)::int AS packs FROM handoff_packs WHERE config_id = $1", [configId]);
    expect(await compile("another client", false)).toBe(403);
    expect(await compile("the venue's sales", true)).toBe(403);
    const after = await pool.query<{ packs: number }>("SELECT count(*)::int AS packs FROM handoff_packs WHERE config_id = $1", [configId]);
    expect(after.rows[0]?.packs).toBe(before.rows[0]?.packs);
  });
});
