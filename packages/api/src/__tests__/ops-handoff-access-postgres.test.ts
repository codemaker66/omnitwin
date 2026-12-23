import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { getUserByClerkId } from "../middleware/auth.js";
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
// tenancy boundary read from persisted rows. Every request carries the person
// as the production sign-in bridge reads their account at that moment
// (getUserByClerkId), so a role or venue taken away in the database is what
// the route sees. Each venue has its own layout and event, so the event's
// venue is checked on its own, apart from the layout's. Opt-in only; never
// reads DATABASE_URL or .env.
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

interface Person { readonly id: string; readonly email: string }

/** An approved layout linked to its own event, with a pack bound to no event and one bound to the event. */
interface Layout { readonly configId: string; readonly eventId: string; readonly standalonePackId: string; readonly eventPackId: string }

const clerkIdOf = (id: string): string => `user_${id.replaceAll("-", "")}`;

describe.skipIf(target === undefined)("who may compile and read a handoff pack, on disposable PostgreSQL", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  let venueId: string;
  let otherVenueId: string;
  let tableAssetId: string;
  /** The venue's layout, owned by a client; another venue's own layout; the venue's layout owned by a planner. */
  let main: Layout;
  let other: Layout;
  let plannerOwned: Layout;
  const people = new Map<string, Person>();

  async function person(name: string, role: string, atVenue: string | null, platformRole: "none" | "operator" | "admin" = "none"): Promise<Person> {
    const id = randomUUID();
    const email = `${id}@handoff-access.invalid`;
    await db.insert(schema.users).values({ id, venueId: atVenue, email, name: `TEST ONLY ${name}`, role, platformRole, clerkId: clerkIdOf(id) });
    const made = { id, email };
    people.set(name, made);
    return made;
  }

  function as(name: string): Person {
    const found = people.get(name);
    if (found === undefined) throw new Error(`No such person in the fixture: ${name}`);
    return found;
  }

  /** The person as the production sign-in bridge reads their account now, handed to the routes through the test token seam. */
  async function headersOf(name: string): Promise<{ authorization: string }> {
    const who = as(name);
    const current = await getUserByClerkId(db, clerkIdOf(who.id), who.email);
    if (current === null) throw new Error(`The sign-in bridge found no account for ${name}`);
    return { authorization: `Bearer ${JSON.stringify(current)}` };
  }

  async function compileAs(name: string, configId: string, eventId: string | null, clientNotes?: string): Promise<number> {
    const response = await server.inject({
      method: "POST", url: `/ops/handoff-packs/from-configuration/${configId}`, headers: await headersOf(name),
      payload: { ...(eventId === null ? {} : { eventId }), ...(clientNotes === undefined ? {} : { clientNotes }) },
    });
    return response.statusCode;
  }

  async function read(name: string, packId: string): Promise<number> {
    return (await server.inject({ method: "GET", url: `/ops/handoff-packs/${packId}`, headers: await headersOf(name) })).statusCode;
  }

  /** What each action answers one person on a layout: compile with no event, compile for its event, read each pack. */
  async function answers(name: string, layout: Layout = main) {
    return {
      compile: await compileAs(name, layout.configId, null),
      compileForEvent: await compileAs(name, layout.configId, layout.eventId),
      read: await read(name, layout.standalonePackId),
      readEventPack: await read(name, layout.eventPackId),
    };
  }

  /** A room of the venue with one approved layout in it, owned by `owner` and linked to a new event of the venue. */
  async function approvedLayout(atVenue: string, owner: string, approver: string): Promise<{ configId: string; eventId: string }> {
    const roomId = randomUUID();
    const configId = randomUUID();
    const eventId = randomUUID();
    await db.insert(schema.spaces).values({ id: roomId, venueId: atVenue, name: "TEST ONLY hall", slug: `hall-${roomId}`, widthM: "12", lengthM: "8", heightM: "6", floorPlanOutline: OUTLINE });
    await db.insert(schema.configurations).values({ id: configId, venueId: atVenue, spaceId: roomId, userId: as(owner).id,
      name: "TEST ONLY dinner", layoutStyle: "custom", slug: `dinner-${configId}` });
    await db.insert(schema.placedObjects).values({ configurationId: configId, assetDefinitionId: tableAssetId,
      positionX: "1", positionY: "0", positionZ: "1", coordinateSpace: "real_m_v1", coordinateWriteToken: randomUUID() });
    await db.insert(schema.events).values({ id: eventId, venueId: atVenue, createdBy: as(approver).id, name: "TEST ONLY dinner", startsAt: new Date("2026-12-04T18:00:00.000Z") });
    await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, linkType: "source_configuration" });
    const created = await createSnapshot(db, { configId, createdBy: as(approver).id, baseUrl: "http://localhost:3009" });
    await approveSnapshot(db, created.snapshot.id, as(approver).id);
    return { configId, eventId };
  }

  /** An approved layout with both its packs, compiled by `compiler`. */
  async function layoutWithPacks(atVenue: string, owner: string, compiler: string): Promise<Layout> {
    const { configId, eventId } = await approvedLayout(atVenue, owner, compiler);
    const packOf = async (forEvent: boolean): Promise<string> => {
      const response = await server.inject({ method: "POST", url: `/ops/handoff-packs/from-configuration/${configId}`,
        headers: await headersOf(compiler), payload: forEvent ? { eventId } : {} });
      expect(response.statusCode, response.body).toBe(201);
      return response.json<{ data: { pack: { id: string } } }>().data.pack.id;
    };
    return { configId, eventId, standalonePackId: await packOf(false), eventPackId: await packOf(true) };
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    // No sign-in by approved email domain: every account here is a persisted row.
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "");
    pool = new Pool({ connectionString: target, application_name: `ops-handoff-access-${randomUUID()}`, max: 4 });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(opsHandoffRoutes, { db, prefix: "/ops" });
    await server.ready();

    venueId = randomUUID();
    otherVenueId = randomUUID();
    tableAssetId = randomUUID();
    await db.insert(schema.venues).values([
      { id: venueId, name: "TEST ONLY handoff venue", slug: `handoff-${venueId}`, address: "Disposable fixture" },
      { id: otherVenueId, name: "TEST ONLY other venue", slug: `handoff-${otherVenueId}`, address: "Disposable fixture" },
    ]);
    await db.insert(schema.assetDefinitions).values({ id: tableAssetId, name: "TEST ONLY round table", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.76", collisionType: "cylinder" });

    // The venue's own people, the same roles at a second venue, customers, and the platform's own.
    for (const role of ["admin", "manager", "staff", "hallkeeper", "sales", "caterer"]) {
      await person(`the venue's ${role}`, role, venueId);
      await person(`another venue's ${role}`, role, otherVenueId);
    }
    await person("the client who owns the layout", "client", null);
    await person("the planner who owns a layout", "planner", null);
    await person("another client", "client", null);
    await person("another planner", "planner", null);
    await person("a platform admin with no venue", "planner", null, "admin");
    await person("a platform operator with no venue", "planner", null, "operator");

    main = await layoutWithPacks(venueId, "the client who owns the layout", "the venue's admin");
    other = await layoutWithPacks(otherVenueId, "another venue's admin", "another venue's admin");
    plannerOwned = await layoutWithPacks(venueId, "the planner who owns a layout", "the venue's admin");
  }, 120000);
  afterAll(async () => { await server?.close(); await pool?.end(); vi.unstubAllEnvs(); });

  // A compile that changes nothing returns the standing pack (200); both that and 201 are a yes.
  const YES = { compile: 200, compileForEvent: 200, read: 200, readEventPack: 200 };
  const NO = { compile: 403, compileForEvent: 403, read: 403, readEventPack: 403 };
  /** The owner of a layout: its pack bound to no event, never the event's. */
  const OWNER = { compile: 200, compileForEvent: 403, read: 200, readEventPack: 403 };

  it.each(["admin", "manager", "staff", "hallkeeper"])("answers the venue's %s: compile and read, with and without the event", async (role) => {
    expect(await answers(`the venue's ${role}`)).toEqual(YES);
  });

  it("answers a platform admin at any venue", async () => {
    expect(await answers("a platform admin with no venue")).toEqual(YES);
  });

  it("refuses a platform operator with no venue", async () => {
    expect(await answers("a platform operator with no venue")).toEqual(NO);
  });

  // Refused here because none of them owns this layout: a layout's owner is
  // answered for its pack bound to no event whatever their role (below).
  it.each(["sales", "caterer"])("refuses the venue's %s, who are off its floor and do not own the layout", async (role) => {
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
    expect(await answers("the client who owns the layout")).toEqual(OWNER);
  });

  it("answers a planner who owns a layout for its pack bound to no event, and never for the event's", async () => {
    expect(await answers("the planner who owns a layout", plannerOwned)).toEqual(OWNER);
    expect(await answers("another planner", plannerOwned)).toEqual(NO);
  });

  // Each venue's people pass the layout's gate for their own layout, so only
  // the event's own venue can refuse these.
  it("refuses a layout its compiler may reach when it is compiled for another venue's event, both ways", async () => {
    expect(await answers("another venue's admin", other)).toEqual(YES);
    expect(await compileAs("another venue's admin", other.configId, main.eventId)).toBe(403);
    expect(await compileAs("the venue's admin", main.configId, other.eventId)).toBe(403);
    expect(await read("the venue's admin", other.eventPackId)).toBe(403);
  });

  it("refuses a hallkeeper once the account's role is taken away, and one moved to another venue, as sign-in reads them now", async () => {
    const demoted = await person("a hallkeeper whose role is taken away", "hallkeeper", venueId);
    const moved = await person("a hallkeeper moved to another venue", "hallkeeper", venueId);
    expect(await answers("a hallkeeper whose role is taken away")).toEqual(YES);
    expect(await answers("a hallkeeper moved to another venue")).toEqual(YES);

    await db.update(schema.users).set({ role: "client" }).where(eq(schema.users.id, demoted.id));
    await db.update(schema.users).set({ venueId: otherVenueId }).where(eq(schema.users.id, moved.id));
    expect(await answers("a hallkeeper whose role is taken away")).toEqual(NO);
    expect(await answers("a hallkeeper moved to another venue")).toEqual(NO);
  });

  // On a layout never compiled, any compile that ran would make a pack, so a
  // refusal that leaves none behind refused before the compiler. The same
  // request from the venue's admin then makes one, with its audit row.
  it("makes no pack and records no compile for a refused compile, where the same request from the venue makes one", async () => {
    const fresh = await approvedLayout(venueId, "the client who owns the layout", "the venue's admin");
    const notes = `TEST ONLY notes ${randomUUID()}`;
    const written = async () => (await pool.query<{ packs: number; audits: number }>(
      `SELECT (SELECT count(*)::int FROM handoff_packs WHERE config_id = $1) AS packs,
              (SELECT count(*)::int FROM general_audit_log WHERE action = 'ops_handoff.compiled' AND metadata->>'configId' = $1::text) AS audits`,
      [fresh.configId])).rows[0];

    const refused: readonly [string, boolean][] = [
      ["another client", false], ["another planner", false], ["the venue's sales", true], ["the venue's caterer", false],
      ["another venue's admin", true], ["a platform operator with no venue", false], ["the client who owns the layout", true],
    ];
    for (const [name, forEvent] of refused) {
      expect(await compileAs(name, fresh.configId, forEvent ? fresh.eventId : null, notes), name).toBe(403);
    }
    expect(await written()).toEqual({ packs: 0, audits: 0 });

    expect(await compileAs("the venue's admin", fresh.configId, fresh.eventId, notes)).toBe(201);
    expect(await compileAs("the venue's admin", fresh.configId, null, notes)).toBe(201);
    expect(await written()).toEqual({ packs: 2, audits: 2 });
  });
});
