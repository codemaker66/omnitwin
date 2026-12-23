import { randomInt, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { spaceRoutes } from "../routes/spaces.js";
import { venueRoutes } from "../routes/venues.js";
import { insertBoundBookings } from "../services/event-binding.js";

// ---------------------------------------------------------------------------
// Rooms and venues on migrated PostgreSQL (admin-venues-3, -4, -5): a room
// still booked ahead cannot be deleted out from under its Diary; a room's or
// a venue's address that is already held answers 409, never 500, deleted
// holders included; a deleted room can be restored; and a venue's rooms come
// back in the venue's own order however the rows sit on disk. A venue still
// booked ahead is not deleted either; a save made over details that somebody
// else has changed since is refused, whole, with what is stored now; and the
// list of venues has each of them once, however many pages it takes.
//
// Never loads .env and never falls back to DATABASE_URL. The target is the
// explicitly named disposable cluster the request tests use.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_REQUESTS_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1"
    || parsed.pathname !== "/venviewer_lane9_test" || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Room tests require the explicit disposable database venviewer_lane9_test on 127.0.0.1");
  }
}

const OUTLINE = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

describe.skipIf(target === undefined)("rooms and venues on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `rooms_${randomUUID()}`, max: 8, options: "-c statement_timeout=10000" });
    const name = (await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name;
    expect(name).toBe("venviewer_lane9_test");
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(venueRoutes, { db, prefix: "/venues" });
    await server.register(spaceRoutes, { db, prefix: "/venues/:venueId/spaces" });
    await server.ready();
  }, 120_000);

  afterAll(async () => {
    if (server !== undefined) await server.close();
    if (pool !== undefined) await pool.end();
  });

  interface Person { readonly id: string; readonly role: string; readonly venueId: string | null; readonly platformRole?: string }

  function as(person: Person): { authorization: string } {
    return { authorization: `Bearer ${JSON.stringify({ id: person.id, email: `${person.id}@rooms.invalid`, name: "Fixture person", role: person.role, venueId: person.venueId, platformRole: person.platformRole ?? "none" })}` };
  }

  async function fixture() {
    const venueId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY rooms", slug: venueId, address: "Disposable fixture" });
    const admin: Person = { id: randomUUID(), role: "admin", venueId };
    const hallkeeper: Person = { id: randomUUID(), role: "hallkeeper", venueId };
    for (const person of [admin, hallkeeper]) {
      await db.insert(schema.users).values({ id: person.id, venueId, name: "Fixture person", email: `${person.id}@rooms.invalid`, role: person.role });
    }
    return { venueId, admin, hallkeeper };
  }

  async function addRoom(venueId: string, by: Person, name: string, sortOrder = 0) {
    return server.inject({
      method: "POST", url: `/venues/${venueId}/spaces`, headers: as(by),
      payload: { name, slug: name.toLowerCase().replaceAll(" ", "-"), heightM: 7, floorPlanOutline: OUTLINE, sortOrder },
    });
  }

  async function roomId(venueId: string, by: Person, name: string, sortOrder = 0): Promise<string> {
    const res = await addRoom(venueId, by, name, sortOrder);
    expect(res.statusCode, res.body).toBe(201);
    return (JSON.parse(res.body) as { data: { id: string } }).data.id;
  }

  async function roomNames(venueId: string): Promise<readonly string[]> {
    const res = await server.inject({ method: "GET", url: `/venues/${venueId}` });
    expect(res.statusCode).toBe(200);
    return (JSON.parse(res.body) as { data: { spaces: readonly { name: string }[] } }).data.spaces.map((space) => space.name);
  }

  const remove = (venueId: string, id: string, by: Person) => server.inject({ method: "DELETE", url: `/venues/${venueId}/spaces/${id}`, headers: as(by) });

  it("refuses to delete a room still booked ahead, says what holds it, and deletes it once the booking is released (admin-venues-3)", async () => {
    const f = await fixture();
    const hall = await roomId(f.venueId, f.admin, "Grand Hall");
    const [booking] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: hall, kind: "ink", title: "The Smith wedding", createdBy: f.admin.id,
      startsAt: new Date(Date.now() + 30 * 86_400_000), endsAt: new Date(Date.now() + 30 * 86_400_000 + 6 * 3_600_000),
    }]);
    if (booking === undefined) throw new Error("expected a booking");

    const refused = await remove(f.venueId, hall, f.admin);
    expect(refused.statusCode).toBe(409);
    expect(JSON.parse(refused.body)).toEqual({
      error: "Grand Hall has 1 booking still to come. Release or move them on the Diary before deleting the room.",
      code: "ROOM_HAS_BOOKINGS", details: { bookings: 1, phases: 0 },
    });
    expect(await roomNames(f.venueId)).toEqual(["Grand Hall"]);

    // A phase of an event still to come holds it too.
    await db.update(schema.bookings).set({ status: "released" }).where(eq(schema.bookings.id, booking.id));
    const [event] = await db.insert(schema.events).values({ venueId: f.venueId, name: "Spring fair", createdBy: f.admin.id }).returning();
    if (event === undefined) throw new Error("expected an event");
    const [phase] = await db.insert(schema.eventPhases).values({
      eventId: event.id, spaceId: hall, name: "Doors", sortOrder: 0, startsAt: new Date(Date.now() + 86_400_000), durationMinutes: 60,
    }).returning();
    const byPhase = await remove(f.venueId, hall, f.admin);
    expect(byPhase.statusCode).toBe(409);
    expect((JSON.parse(byPhase.body) as { details: unknown }).details).toEqual({ bookings: 0, phases: 1 });

    // Once nothing is to come, and only by the venue's administrators.
    await db.update(schema.eventPhases).set({ startsAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(schema.eventPhases.id, phase?.id ?? ""));
    expect((await remove(f.venueId, hall, f.hallkeeper)).statusCode).toBe(403);
    expect((await remove(f.venueId, hall, f.admin)).statusCode).toBe(204);
    expect(await roomNames(f.venueId)).toEqual([]);
  });

  it("answers a deleted room's address with 409, never 500, and restores the room it belongs to (admin-venues-3)", async () => {
    const f = await fixture();
    const hall = await roomId(f.venueId, f.admin, "Grand Hall");
    expect((await remove(f.venueId, hall, f.admin)).statusCode).toBe(204);

    const again = await addRoom(f.venueId, f.admin, "Grand Hall");
    expect(again.statusCode).toBe(409);
    expect(JSON.parse(again.body)).toEqual({
      error: "\"Grand Hall\" was deleted and still has this room's address. Restore it, or give the new room another name.",
      code: "SLUG_EXISTS", details: { deletedSpaceId: hall, deletedSpaceName: "Grand Hall" },
    });

    const restore = (by: Person) => server.inject({ method: "POST", url: `/venues/${f.venueId}/spaces/${hall}/restore`, headers: as(by) });
    expect((await restore(f.hallkeeper)).statusCode).toBe(403);
    const restored = await restore(f.admin);
    expect(restored.statusCode).toBe(200);
    expect((JSON.parse(restored.body) as { data: { id: string } }).data.id).toBe(hall);
    expect(await roomNames(f.venueId)).toEqual(["Grand Hall"]);
    expect((await restore(f.admin)).statusCode).toBe(404);
    // A live room's address is refused in plain words too.
    expect(JSON.parse((await addRoom(f.venueId, f.admin, "Grand Hall")).body)).toMatchObject({ code: "SLUG_EXISTS" });
  });

  it("lets one of two rooms added at once with the same address in, and answers the other 409 (admin-venues-3)", async () => {
    const f = await fixture();
    const results = await Promise.all([addRoom(f.venueId, f.admin, "Robert Adam Room"), addRoom(f.venueId, f.admin, "Robert Adam Room")]);
    expect(results.map((res) => res.statusCode).sort()).toEqual([201, 409]);
  });

  it("returns a venue's rooms in its own order, whichever row was written last (admin-venues-4)", async () => {
    const f = await fixture();
    const first = await roomId(f.venueId, f.admin, "Grand Hall", 0);
    await roomId(f.venueId, f.admin, "Robert Adam Room", 1);
    await roomId(f.venueId, f.admin, "Saloon", 2);
    await roomId(f.venueId, f.admin, "Courtyard", 2);
    // An update writes the row anew, at the end of the table.
    const patched = await server.inject({ method: "PATCH", url: `/venues/${f.venueId}/spaces/${first}`, headers: as(f.admin), payload: { description: "The main hall" } });
    expect(patched.statusCode).toBe(200);
    const order = ["Grand Hall", "Robert Adam Room", "Courtyard", "Saloon"];
    expect(await roomNames(f.venueId)).toEqual(order);
    const listed = await server.inject({ method: "GET", url: `/venues/${f.venueId}/spaces` });
    expect((JSON.parse(listed.body) as { data: readonly { name: string }[] }).data.map((space) => space.name)).toEqual(order);
  });

  it("answers a deleted venue's slug, and the loser of two creates at once, with 409, never 500 (admin-venues-5)", async () => {
    const platform: Person = { id: randomUUID(), role: "admin", venueId: null, platformRole: "admin" };
    await db.insert(schema.users).values({ id: platform.id, venueId: null, name: "Fixture person", email: `${platform.id}@rooms.invalid`, role: "admin", platformRole: "admin" });
    const create = (slug: string) => server.inject({ method: "POST", url: "/venues", headers: as(platform), payload: { name: "TEST ONLY venue", slug, address: "Disposable fixture" } });

    const slug = `fixture-${randomUUID().slice(0, 8)}`;
    const made = await create(slug);
    expect(made.statusCode, made.body).toBe(201);
    const id = (JSON.parse(made.body) as { data: { id: string } }).data.id;
    expect((await server.inject({ method: "DELETE", url: `/venues/${id}`, headers: as(platform) })).statusCode).toBeLessThan(300);
    const again = await create(slug);
    expect(again.statusCode).toBe(409);
    expect(JSON.parse(again.body)).toMatchObject({ code: "SLUG_EXISTS" });

    const raced = `fixture-${randomUUID().slice(0, 8)}`;
    const results = await Promise.all([create(raced), create(raced)]);
    expect(results.map((res) => res.statusCode).sort()).toEqual([201, 409]);
  });

  async function platformAdmin(): Promise<Person> {
    const person: Person = { id: randomUUID(), role: "admin", venueId: null, platformRole: "admin" };
    await db.insert(schema.users).values({ id: person.id, venueId: null, name: "Fixture person", email: `${person.id}@rooms.invalid`, role: "admin", platformRole: "admin" });
    return person;
  }
  const inHours = (hours: number): Date => new Date(Date.now() + hours * 3_600_000);

  it("refuses to delete a venue still booked ahead, says what holds it, and deletes it once nothing is to come", async () => {
    const f = await fixture();
    const platform = await platformAdmin();
    const hall = await roomId(f.venueId, f.admin, "Grand Hall");
    const drop = () => server.inject({ method: "DELETE", url: `/venues/${f.venueId}`, headers: as(platform) });
    const [ahead] = await insertBoundBookings(db, [
      { venueId: f.venueId, spaceId: hall, kind: "ink", title: "The Smith wedding", createdBy: f.admin.id, startsAt: inHours(720), endsAt: inHours(726) },
      { venueId: f.venueId, spaceId: hall, kind: "ink", title: "Last year's ball", createdBy: f.admin.id, startsAt: inHours(-726), endsAt: inHours(-720) },
    ]);
    if (ahead === undefined) throw new Error("expected a booking");

    const refused = await drop();
    expect(refused.statusCode, refused.body).toBe(409);
    expect(JSON.parse(refused.body)).toEqual({
      error: "TEST ONLY rooms has 1 booking still to come. Release them on the Diary before deleting the venue.",
      code: "VENUE_HAS_BOOKINGS", details: { bookings: 1, phases: 0 },
    });
    expect(await roomNames(f.venueId)).toEqual(["Grand Hall"]);

    await db.update(schema.bookings).set({ status: "released" }).where(eq(schema.bookings.id, ahead.id));
    const [event] = await db.insert(schema.events).values({ venueId: f.venueId, name: "Spring fair", createdBy: f.admin.id }).returning();
    if (event === undefined) throw new Error("expected an event");
    await db.insert(schema.eventPhases).values({ eventId: event.id, spaceId: hall, name: "Doors", sortOrder: 0, startsAt: inHours(24), durationMinutes: 60 });
    const byPhase = await drop();
    expect(byPhase.statusCode).toBe(409);
    expect((JSON.parse(byPhase.body) as { details: unknown }).details).toEqual({ bookings: 0, phases: 1 });

    // The event is called off: nothing is to come, and last year's ball holds nothing.
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, event.id));
    expect((await drop()).statusCode).toBe(204);
    expect((await drop()).statusCode).toBe(404);
    expect((await server.inject({ method: "GET", url: `/venues/${f.venueId}` })).statusCode).toBe(404);
  });

  it("counts only the venue's own bookings when it is deleted", async () => {
    const platform = await platformAdmin();
    const busy = await fixture();
    const quiet = await fixture();
    const hall = await roomId(busy.venueId, busy.admin, "Grand Hall");
    await insertBoundBookings(db, [{ venueId: busy.venueId, spaceId: hall, kind: "ink", title: "Theirs", createdBy: busy.admin.id, startsAt: inHours(48), endsAt: inHours(50) }]);
    expect((await server.inject({ method: "DELETE", url: `/venues/${quiet.venueId}`, headers: as(platform) })).statusCode).toBe(204);
  });

  const editVenue = (venueId: string, by: Person, payload: Record<string, unknown>) => server.inject({ method: "PATCH", url: `/venues/${venueId}`, headers: as(by), payload });
  const editRoom = (venueId: string, id: string, by: Person, payload: Record<string, unknown>) => server.inject({ method: "PATCH", url: `/venues/${venueId}/spaces/${id}`, headers: as(by), payload });
  const storedVenue = async (venueId: string) => (await db.select().from(schema.venues).where(eq(schema.venues.id, venueId)))[0];
  const storedRoom = async (id: string) => (await db.select().from(schema.spaces).where(eq(schema.spaces.id, id)))[0];

  it("refuses a venue save made over a colleague's newer address, saves none of it, and answers with what is stored", async () => {
    const f = await fixture();
    expect((await editVenue(f.venueId, f.admin, { address: "85 Glassford Street", expected: { address: "Disposable fixture" } })).statusCode).toBe(200);
    const stale = await editVenue(f.venueId, f.admin, {
      address: "1 George Square", brandColour: "#c9a96a", expected: { address: "Disposable fixture", brandColour: null },
    });
    expect(stale.statusCode).toBe(409);
    expect(JSON.parse(stale.body)).toEqual({
      error: "The venue's details changed after you opened them. Nothing of yours has been saved.",
      code: "VENUE_CHANGED",
      details: { changed: ["address"], name: "TEST ONLY rooms", address: "85 Glassford Street", logoUrl: null, brandColour: null },
    });
    expect(await storedVenue(f.venueId)).toMatchObject({ address: "85 Glassford Street", brandColour: null });
  });

  it("lets two people save different fields of one venue, and lets a save be made again after a lost answer", async () => {
    const f = await fixture();
    expect((await editVenue(f.venueId, f.admin, { address: "85 Glassford Street", expected: { address: "Disposable fixture" } })).statusCode).toBe(200);
    expect((await editVenue(f.venueId, f.admin, { brandColour: "#c9a96a", expected: { brandColour: null } })).statusCode).toBe(200);
    // The first save once more, as a page sends it that never heard the answer.
    expect((await editVenue(f.venueId, f.admin, { address: "85 Glassford Street", expected: { address: "Disposable fixture" } })).statusCode).toBe(200);
    // Emptying a field over a value the form never showed is refused too.
    expect((await editVenue(f.venueId, f.admin, { brandColour: null, expected: { brandColour: "#000000" } })).statusCode).toBe(409);
    expect(await storedVenue(f.venueId)).toMatchObject({ address: "85 Glassford Street", brandColour: "#c9a96a" });
    // A page opened before this existed names nothing, and saves as it did.
    expect((await editVenue(f.venueId, f.admin, { address: "1 George Square" })).statusCode).toBe(200);
  });

  it("lets one of two venue saves made at once over the same words stand, and answers the other with it", async () => {
    const f = await fixture();
    const results = await Promise.all(["One", "Two"].map((name) => editVenue(f.venueId, f.admin, { name, expected: { name: "TEST ONLY rooms" } })));
    expect(results.map((res) => res.statusCode).sort()).toEqual([200, 409]);
    const stands = (await storedVenue(f.venueId))?.name;
    const refused = results.find((res) => res.statusCode === 409);
    expect((JSON.parse(refused?.body ?? "{}") as { details?: { name?: string } }).details?.name).toBe(stands);
  });

  it("refuses a room save made over a colleague's newer height or floor plan, and tells 7 from 7.01 but not from 7.00", async () => {
    const f = await fixture();
    const hall = await roomId(f.venueId, f.admin, "Grand Hall");
    expect((await editRoom(f.venueId, hall, f.admin, { heightM: 6.8, expected: { heightM: 7 } })).statusCode).toBe(200);
    const stale = await editRoom(f.venueId, hall, f.admin, { heightM: 7.5, name: "The Hall", expected: { heightM: 7, name: "Grand Hall" } });
    expect(stale.statusCode).toBe(409);
    expect(JSON.parse(stale.body)).toMatchObject({ code: "SPACE_CHANGED", details: { changed: ["heightM"], name: "Grand Hall", heightM: "6.80", floorPlanOutline: OUTLINE } });
    expect(await storedRoom(hall)).toMatchObject({ name: "Grand Hall", heightM: "6.80" });
    expect((await editRoom(f.venueId, hall, f.admin, { heightM: 7.5, expected: { heightM: 6.81 } })).statusCode).toBe(409);
    expect((await editRoom(f.venueId, hall, f.admin, { heightM: 7.5, expected: { heightM: 6.8 } })).statusCode).toBe(200);

    const theirs = [...OUTLINE.slice(0, 3), { x: 0, y: 12 }];
    expect((await editRoom(f.venueId, hall, f.admin, { floorPlanOutline: theirs, expected: { floorPlanOutline: OUTLINE } })).statusCode).toBe(200);
    const mine = [...OUTLINE.slice(0, 3), { x: 0, y: 14 }];
    const over = await editRoom(f.venueId, hall, f.admin, { floorPlanOutline: mine, expected: { floorPlanOutline: OUTLINE } });
    expect(over.statusCode).toBe(409);
    expect(JSON.parse(over.body)).toMatchObject({ details: { changed: ["floorPlanOutline"], floorPlanOutline: theirs } });
    // Its size on record stays that of the plan which stands.
    expect(await storedRoom(hall)).toMatchObject({ floorPlanOutline: theirs, lengthM: "12.00" });
    // The same save again after a lost answer goes through.
    expect((await editRoom(f.venueId, hall, f.admin, { floorPlanOutline: theirs, expected: { floorPlanOutline: OUTLINE } })).statusCode).toBe(200);
  });

  it("does not save into a room or a venue deleted since the form was opened", async () => {
    const f = await fixture();
    const platform = await platformAdmin();
    const hall = await roomId(f.venueId, f.admin, "Grand Hall");
    expect((await remove(f.venueId, hall, f.admin)).statusCode).toBe(204);
    expect((await editRoom(f.venueId, hall, f.admin, { name: "The Hall", expected: { name: "Grand Hall" } })).statusCode).toBe(404);
    expect((await server.inject({ method: "DELETE", url: `/venues/${f.venueId}`, headers: as(platform) })).statusCode).toBe(204);
    expect((await editVenue(f.venueId, f.admin, { name: "Back" })).statusCode).toBe(404);
    expect((await storedVenue(f.venueId))?.name).toBe("TEST ONLY rooms");
  });

  it("does not save into a venue whose deletion was under way when the save arrived", async () => {
    const f = await fixture();
    const deleting = await pool.connect();
    try {
      await deleting.query("BEGIN");
      const pid = (await deleting.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
      await deleting.query("UPDATE venues SET deleted_at = now() WHERE id = $1", [f.venueId]);
      // The save finds the venue still there, then waits for the deletion.
      const saving = editVenue(f.venueId, f.admin, { name: "Back", expected: { name: "TEST ONLY rooms" } }).then((res) => res.statusCode);
      await vi.waitFor(async () => {
        const held = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))", [pid]);
        expect(held.rows[0]?.n).toBe(1);
      }, { timeout: 5_000, interval: 25 });
      await deleting.query("COMMIT");
      expect(await saving).toBe(404);
    } finally {
      await deleting.query("ROLLBACK");
      deleting.release();
    }
    expect((await storedVenue(f.venueId))?.name).toBe("TEST ONLY rooms");
  });

  it("lists venues made at the same moment once each, page after page", async () => {
    // A moment of this run's own: the database may hold another run's venues.
    const at = new Date(Date.UTC(2001, 0, 1) + randomInt(300 * 24 * 60 * 60 * 1000));
    const ids: readonly string[] = Array.from({ length: 9 }, () => randomUUID());
    await db.insert(schema.venues).values(ids.map((id) => ({ id, name: "TEST ONLY rooms", slug: id, address: "Disposable fixture", createdAt: at })));
    const seen: string[] = [];
    for (let offset = 0, total = 1; offset < total; offset += 2) {
      const res = await server.inject({ method: "GET", url: `/venues?limit=2&offset=${String(offset)}` });
      const page = JSON.parse(res.body) as { data: readonly { id: string }[]; meta: { total: number } };
      total = page.meta.total;
      seen.push(...page.data.map((venue) => venue.id));
      if (ids.every((id) => seen.includes(id))) break;
    }
    expect(seen.filter((id) => ids.includes(id))).toEqual([...ids].sort());
  });
});
