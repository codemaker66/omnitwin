import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EventMissionBaselineSchema, eventMissionBaselineHash, type Night, type Nights, type ObservationKind } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import type { Env } from "../env.js";
import { nightCloseRoutes } from "../routes/night-close.js";
import { cleanupOrphanedFiles } from "../services/cleanup.js";
import { eraseFromNights } from "../services/night-erasure.js";
import { releaseLapsedNightPhotos } from "../services/night-photos.js";

// ---------------------------------------------------------------------------
// The night's close (T-1065), on the migrated disposable platform database:
//   - the floor writes what was used, damaged or seen, each thing once however
//     often it is sent, and changes its own from the revision it read;
//   - one press closes the night; it can be taken back, and an older press
//     that arrives after that does not close it again;
//   - the office looks through everything at once, from what it read, and what
//     changes afterwards asks for another look;
//   - the office's figures are shown to the office alone, and another venue
//     reads and writes nothing;
//   - a photograph is kept a year, and then goes; a person who is erased
//     leaves the words of every night.
// The clock is the test's own. Never reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Night close tests require the explicit disposable platform database");
  }
}

/** Saturday 5 June 2027, in British Summer Time; the board of these venues turns at five. */
const DAY = "2027-06-05";
const EVENING = "2027-06-05T21:00:00.000Z";
const NIGHT = "2027-06-05T23:45:00.000Z";
const MORNING = "2027-06-06T08:30:00.000Z";
const MONDAY = "2027-06-07T09:00:00.000Z";

type Sent = Record<string, unknown>;

describe.skipIf(target === undefined)("the night's close, on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  let clock = new Date(EVENING);

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `night_close_${randomUUID()}`, max: 6,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(nightCloseRoutes, {
      db, env: {} as Env, prefix: "/venues", now: () => clock,
      readPhoto: (fileKey) => Promise.resolve(`https://pictures.example.test/${fileKey}`),
    });
    await server.ready();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  beforeEach(() => { clock = new Date(EVENING); });

  async function fixture() {
    const venueId = randomUUID(), otherVenueId = randomUUID(), spaceId = randomUUID(), otherSpaceId = randomUUID(), bookingId = randomUUID();
    const people = { admin: randomUUID(), staff: randomUUID(), hallkeeper: randomUUID(), porter: randomUUID(), sales: randomUUID(), other: randomUUID(), platform: randomUUID() };
    await db.insert(schema.venues).values([
      { id: venueId, name: "TEST ONLY night", slug: venueId, address: "Disposable fixture", timezone: "Europe/London" },
      { id: otherVenueId, name: "TEST ONLY another venue", slug: otherVenueId, address: "Disposable fixture", timezone: "Europe/London" },
    ]);
    await db.insert(schema.venueSettings).values([venueId, otherVenueId].map((id) => ({ venueId: id, requestEscalationSeconds: 120, dayBoundaryHour: 5 })));
    await db.insert(schema.users).values([
      { id: people.admin, venueId, name: "Elaine", email: `${people.admin}@night.invalid`, role: "admin" },
      { id: people.staff, venueId, name: "Fiona", email: `${people.staff}@night.invalid`, role: "staff" },
      { id: people.hallkeeper, venueId, name: "Jamie", email: `${people.hallkeeper}@night.invalid`, role: "hallkeeper" },
      { id: people.porter, venueId, name: "Ngozi", email: `${people.porter}@night.invalid`, role: "hallkeeper" },
      { id: people.sales, venueId, name: "Rory", email: `${people.sales}@night.invalid`, role: "sales" },
      { id: people.other, venueId: otherVenueId, name: "Elsewhere", email: `${people.other}@night.invalid`, role: "admin" },
      { id: people.platform, venueId: null, name: "Venviewer", email: `${people.platform}@night.invalid`, role: "admin", platformRole: "admin" },
    ]);
    const space = { widthM: "10", lengthM: "20", heightM: "7", floorPlanOutline: [] };
    await db.insert(schema.spaces).values([
      { id: spaceId, venueId, name: "Grand Hall", slug: spaceId, ...space },
      { id: otherSpaceId, venueId: otherVenueId, name: "Elsewhere Room", slug: otherSpaceId, ...space },
    ]);
    await db.insert(schema.bookings).values({
      id: bookingId, venueId, spaceId, kind: "prospect", title: "Reid wedding", createdBy: people.staff,
      startsAt: new Date("2027-06-05T14:00:00Z"), endsAt: new Date("2027-06-05T23:30:00Z"),
    });
    return { venueId, otherVenueId, spaceId, otherSpaceId, bookingId, people };
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  type Who = keyof Fixture["people"];

  function as(f: Fixture, who: Who): { authorization: string } {
    const id = f.people[who];
    const role = { admin: "admin", staff: "staff", hallkeeper: "hallkeeper", porter: "hallkeeper", sales: "sales", other: "admin", platform: "admin" }[who];
    const name = { admin: "Elaine", staff: "Fiona", hallkeeper: "Jamie", porter: "Ngozi", sales: "Rory", other: "Elsewhere", platform: "Venviewer" }[who];
    const venueId = { admin: f.venueId, staff: f.venueId, hallkeeper: f.venueId, porter: f.venueId, sales: f.venueId, other: f.otherVenueId, platform: null }[who];
    const platformRole = who === "platform" ? "admin" : "none";
    return { authorization: `Bearer ${JSON.stringify({ id, email: `${id}@night.invalid`, name, role, platformRole, venueId })}` };
  }

  async function call(f: Fixture, who: Who, method: "GET" | "PUT" | "POST", path: string, payload?: Sent) {
    const response = await server.inject({
      method, url: `/venues/${f.venueId}/nights${path}`, headers: as(f, who), ...(payload === undefined ? {} : { payload }),
    });
    const body = response.json<{ data?: unknown; code?: string; error?: string }>();
    return { status: response.statusCode, data: body.data, code: body.code, error: body.error };
  }

  async function read(f: Fixture, who: Who = "hallkeeper", day = DAY): Promise<Night> {
    const answer = await call(f, who, "GET", `/${day}`);
    expect(answer.status).toBe(200);
    return answer.data as Night;
  }

  const thing = (over: Sent = {}): Sent => ({
    kind: "used", words: "House red", quantity: 6, bookingId: null, spaceId: null, photoIds: [], writtenAt: clock.toISOString(), revision: null, ...over,
  });

  /** Written by the floor, and expected to go in. */
  async function write(f: Fixture, over: Sent = {}, who: Who = "hallkeeper", id: string = randomUUID()): Promise<string> {
    const answer = await call(f, who, "PUT", `/${DAY}/items/${id}`, thing(over));
    expect([answer.status, answer.code]).toEqual([200, undefined]);
    return id;
  }

  async function close(f: Fixture, who: Who = "hallkeeper", closedAt = clock.toISOString(), key: string = randomUUID()): Promise<string> {
    const answer = await call(f, who, "POST", `/${DAY}/close`, { key, closedAt });
    expect([answer.status, answer.code]).toEqual([200, undefined]);
    return (answer.data as Night).close?.id ?? "";
  }

  async function photo(f: Fixture, over: Partial<typeof schema.files.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.files).values({
      id, fileKey: `private/venues/${f.venueId}/night-close/${id}.jpg`, filename: "chair.jpg", contentType: "image/jpeg",
      context: "night_close", contextId: f.venueId, uploadedBy: f.people.hallkeeper, ...over,
    });
    return id;
  }

  /** The office decides on everything as it now reads it. */
  async function review(f: Fixture, charges: Readonly<Record<string, number>> = {}, note: string | null = null, who: Who = "admin") {
    const night = await read(f, who);
    return call(f, who, "POST", `/${DAY}/review`, {
      closeId: night.close?.id, was: night.review?.at ?? null, note,
      items: night.items.map((item) => ({ id: item.id, revision: item.revision, chargeMinor: charges[item.id] ?? null, note: null })),
    });
  }

  it("reads a night nobody has written on, and keeps no record of having been read", async () => {
    const f = await fixture();
    expect(await read(f)).toEqual({
      day: DAY, standing: "open", rooms: [], lockup: { ticked: 0, of: 0 }, suppliersStillIn: 0, lastGuest: null, items: [], close: null,
      review: null, figuresShown: false, currency: "GBP",
    });
    expect(await db.select().from(schema.venueNights).where(eq(schema.venueNights.venueId, f.venueId))).toEqual([]);
    expect((await call(f, "admin", "GET", "")).data).toEqual({ nights: [], more: false, toLookThrough: 0 });
  });

  /** An event of the day with its room in ink, and what the floor tapped of it. */
  async function party(f: Fixture, title: string, facts: readonly (readonly [kind: ObservationKind, at: string])[], over: Partial<typeof schema.bookings.$inferInsert> = {}) {
    const eventId = randomUUID(), bookingId = randomUUID();
    await db.insert(schema.events).values({ id: eventId, venueId: f.venueId, createdBy: f.people.staff, name: title });
    await db.insert(schema.bookings).values({
      id: bookingId, venueId: f.venueId, spaceId: f.spaceId, eventId, kind: "ink", title, createdBy: f.people.staff,
      startsAt: new Date("2027-06-05T09:00:00Z"), endsAt: new Date("2027-06-05T12:00:00Z"), ...over,
    });
    if (facts.length > 0) {
      await db.insert(schema.bookingObservations).values(facts.map(([kind, at]) => ({
        venueId: f.venueId, bookingId, spaceId: f.spaceId, kind, observedAt: new Date(at), actorUserId: f.people.hallkeeper,
        actorName: "Jamie", actorRole: "hallkeeper", idempotencyKey: randomUUID(),
      })));
    }
    return { eventId, bookingId };
  }

  /** The event's own record of the day, with one part for each end given. */
  async function mission(f: Fixture, eventId: string, ends: readonly (string | null)[], completedAt: string | null): Promise<void> {
    const configId = randomUUID(), snapshotId = randomUUID(), packId = randomUUID(), missionId = randomUUID();
    const hash = "a".repeat(64);
    await db.insert(schema.configurations).values({
      id: configId, venueId: f.venueId, spaceId: f.spaceId, userId: f.people.staff, name: "TEST ONLY plan", slug: configId, layoutStyle: "custom",
      visibility: "private", reviewStatus: "archived",
    });
    await db.insert(schema.configurationSheetSnapshots).values({ id: snapshotId, configurationId: configId, version: 1, payload: {}, sourceHash: hash, createdBy: f.people.staff });
    await db.insert(schema.handoffPacks).values({
      id: packId, eventId, configId, snapshotId, snapshotHash: hash, sourceLabel: "TEST ONLY", summary: "TEST ONLY", createdBy: f.people.staff,
    });
    const startedAt = new Date("2027-06-05T08:00:00Z");
    const baseline = EventMissionBaselineSchema.parse({
      schemaVersion: "venviewer.event-mission.v0", missionId, eventId, venueId: f.venueId, handoffPackId: packId, sourceSnapshotHash: hash,
      missionStatus: "live", startedAt: startedAt.toISOString(), phases: [], tasks: [],
    });
    await db.insert(schema.eventMissions).values({
      id: missionId, eventId, venueId: f.venueId, handoffPackId: packId, sourceSnapshotHash: hash, status: completedAt === null ? "live" : "completed",
      baseline, baselineHash: eventMissionBaselineHash(baseline), createdBy: f.people.staff, startedAt,
      completedAt: completedAt === null ? null : new Date(completedAt),
    });
    for (const [sortOrder, end] of ends.entries()) {
      const phaseId = randomUUID();
      await db.insert(schema.eventPhases).values({ id: phaseId, eventId, name: `Part ${String(sortOrder + 1)}`, sortOrder });
      await db.insert(schema.eventMissionPhases).values({
        missionId, eventId, phaseId, name: `Part ${String(sortOrder + 1)}`, sortOrder, status: end === null ? "active" : "completed",
        actualStartedAt: startedAt, actualEndedAt: end === null ? null : new Date(end),
      });
    }
  }

  it("already knows each room that was used: done, cleaned, and when its event ended", async () => {
    const f = await fixture();
    const lunch = await party(f, "Lunch", [["live", "2027-06-05T09:05:00Z"], ["done", "2027-06-05T12:10:00Z"], ["cleaned", "2027-06-05T12:40:00Z"]]);
    await mission(f, lunch.eventId, ["2027-06-05T10:30:00Z", "2027-06-05T12:05:00Z"], "2027-06-05T15:00:00Z");
    // Marked done, and then somebody came back in: it is not done now.
    const talk = await party(f, "Talk", [["done", "2027-06-05T15:00:00Z"], ["live", "2027-06-05T15:20:00Z"]],
      { startsAt: new Date("2027-06-05T13:00:00Z"), endsAt: new Date("2027-06-05T15:00:00Z") });
    await mission(f, talk.eventId, ["2027-06-05T14:00:00Z", null], null);
    // Past midnight, and still this night's; completed as a whole, with no parts of its own.
    const dance = await party(f, "Dance", [["done", "2027-06-06T00:20:00Z"]], { startsAt: new Date("2027-06-05T18:00:00Z"), endsAt: new Date("2027-06-06T00:00:00Z") });
    await mission(f, dance.eventId, [], "2027-06-06T00:15:00Z");
    // None of these used a room that night.
    await party(f, "Another day", [], { startsAt: new Date("2027-06-06T09:00:00Z"), endsAt: new Date("2027-06-06T12:00:00Z") });
    await party(f, "Fell through", [], { status: "cancelled", startsAt: new Date("2027-06-05T16:00:00Z"), endsAt: new Date("2027-06-05T17:00:00Z") });
    await db.insert(schema.bookings).values({
      venueId: f.venueId, spaceId: f.spaceId, kind: "viewing", title: "Show-round", createdBy: f.people.staff,
      startsAt: new Date("2027-06-05T16:00:00Z"), endsAt: new Date("2027-06-05T16:30:00Z"),
    });
    await db.insert(schema.bookingSupplierArrivals).values([
      { arrivesAt: "2027-06-05T16:00:00Z", arrivedAt: "2027-06-05T16:10:00Z", leftAt: null },
      { arrivesAt: "2027-06-05T15:00:00Z", arrivedAt: "2027-06-05T15:10:00Z", leftAt: "2027-06-05T22:00:00Z" },
      { arrivesAt: "2027-06-05T17:00:00Z", arrivedAt: null, leftAt: null },
      { arrivesAt: "2027-06-04T17:00:00Z", arrivedAt: "2027-06-04T17:00:00Z", leftAt: null },
    ].map((row) => ({
      venueId: f.venueId, bookingId: dance.bookingId, supplierName: "TEST ONLY band", arrivesAt: new Date(row.arrivesAt),
      arrivedAt: row.arrivedAt === null ? null : new Date(row.arrivedAt), arrivedByName: row.arrivedAt === null ? null : "Jamie",
      leftAt: row.leftAt === null ? null : new Date(row.leftAt), leftByName: row.leftAt === null ? null : "Jamie",
    })));
    const [doors, alarm] = [randomUUID(), randomUUID()];
    await db.insert(schema.venueBuildingChecks).values([doors, alarm].map((id, sortOrder) => ({
      id, venueId: f.venueId, kind: "lockup" as const, label: `Check ${String(sortOrder)}`, sortOrder, createdAt: new Date("2027-01-01T00:00:00Z"),
    })));
    await db.insert(schema.venueBuildingCheckMarks).values({ venueId: f.venueId, checkId: doors, boardDay: DAY, doneAt: new Date(NIGHT), doneByUserId: f.people.hallkeeper, doneByName: "Jamie" });

    const night = await read(f);
    expect(night.rooms.map((room) => [room.title, room.spaceName, room.doneAt, room.cleanedAt, room.eventEndedAt])).toEqual([
      ["Lunch", "Grand Hall", "2027-06-05T12:10:00.000Z", "2027-06-05T12:40:00.000Z", "2027-06-05T12:05:00.000Z"],
      ["Talk", "Grand Hall", null, null, null],
      ["Dance", "Grand Hall", "2027-06-06T00:20:00.000Z", null, "2027-06-06T00:15:00.000Z"],
    ]);
    expect([night.lockup, night.suppliersStillIn]).toEqual([{ ticked: 1, of: 2 }, 1]);
  });

  it("writes a thing once however often it is sent, and says who wrote it and when", async () => {
    const f = await fixture();
    const id = randomUUID();
    const sent = thing({ words: " House red ", bookingId: f.bookingId, spaceId: f.spaceId });
    const answers = await Promise.all([1, 2, 3].map(() => call(f, "hallkeeper", "PUT", `/${DAY}/items/${id}`, sent)));
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
    const night = await read(f);
    expect(night.items).toEqual([{
      id, kind: "used", words: "House red", quantity: 6, bookingId: f.bookingId, spaceId: f.spaceId, photos: [], photosGone: false,
      writtenAt: EVENING, writtenByUserId: f.people.hallkeeper, writtenByName: "Jamie", revision: 1, afterClose: false,
      decided: false, chargeMinor: null, chargeNote: null,
    }]);
    // Sent again days later, when the floor may no longer write on the night: it stands, so it is done and not refused.
    clock = new Date("2027-06-20T09:00:00Z");
    expect((await call(f, "hallkeeper", "PUT", `/${DAY}/items/${id}`, sent)).status).toBe(200);
  });

  it("changes a thing only from what was read, and only by whoever wrote it or the office", async () => {
    const f = await fixture();
    const id = await write(f);
    const change = (over: Sent, who: Who = "hallkeeper") => call(f, who, "PUT", `/${DAY}/items/${id}`, thing(over));
    const eight = await change({ quantity: 8, revision: 1 });
    expect((eight.data as Night).items.map((item) => [item.quantity, item.revision, item.writtenByName])).toEqual([[8, 2, "Jamie"]]);
    // The same change sent again after its answer was lost.
    expect((await change({ quantity: 8, revision: 1 })).status).toBe(200);
    // Another from the first reading would undo it unseen.
    const stale = await change({ quantity: 7, revision: 1 });
    expect([stale.status, stale.code]).toEqual([409, "NIGHT_ITEM_CHANGED"]);
    const colleague = await change({ quantity: 9, revision: 2 }, "porter");
    expect([colleague.status, colleague.code]).toEqual([403, "NIGHT_ITEM_NOT_YOURS"]);
    expect(colleague.error).toContain("Jamie wrote this.");
    expect((await change({ quantity: 9, revision: 2 }, "staff")).status).toBe(200);
    expect((await read(f)).items.map((item) => [item.quantity, item.revision])).toEqual([[9, 3]]);
  });

  it("takes a thing away and keeps on record who did, and does not bring it back unseen", async () => {
    const f = await fixture();
    const id = await write(f);
    const body = { revision: 1, removedAt: EVENING };
    const answers = [await call(f, "hallkeeper", "POST", `/${DAY}/items/${id}/remove`, body), await call(f, "hallkeeper", "POST", `/${DAY}/items/${id}/remove`, body)];
    expect(answers.map((answer) => [answer.status, (answer.data as Night).items])).toEqual([[200, []], [200, []]]);
    const [row] = await db.select().from(schema.venueNightItems).where(eq(schema.venueNightItems.id, id));
    expect([row?.words, row?.removedByName, row?.removedAt?.toISOString()]).toEqual(["House red", "Jamie", EVENING]);
    const again = await call(f, "hallkeeper", "PUT", `/${DAY}/items/${id}`, thing({ revision: 1, quantity: 2 }));
    expect([again.status, again.code]).toEqual([409, "NIGHT_ITEM_REMOVED"]);
  });

  it("refuses what is not on that night, not this venue's, or not one of its things, and leaves no night behind", async () => {
    const f = await fixture();
    const elsewhere = randomUUID();
    await db.insert(schema.bookings).values({
      id: elsewhere, venueId: f.venueId, spaceId: f.spaceId, kind: "prospect", title: "Another week", createdBy: f.people.staff,
      startsAt: new Date("2027-06-12T14:00:00Z"), endsAt: new Date("2027-06-12T22:00:00Z"),
    });
    // The other venue's own, on this very night.
    const theirs = randomUUID();
    await db.insert(schema.bookings).values({
      id: theirs, venueId: f.otherVenueId, spaceId: f.otherSpaceId, kind: "prospect", title: "Not ours", createdBy: f.people.other,
      startsAt: new Date("2027-06-05T14:00:00Z"), endsAt: new Date("2027-06-05T23:30:00Z"),
    });
    const refused = async (over: Sent) => {
      const answer = await call(f, "hallkeeper", "PUT", `/${DAY}/items/${randomUUID()}`, thing(over));
      return [answer.status, answer.code];
    };
    expect(await refused({ bookingId: elsewhere })).toEqual([409, "NIGHT_BOOKING_NOT_THERE"]);
    expect(await refused({ bookingId: theirs })).toEqual([409, "NIGHT_BOOKING_NOT_THERE"]);
    expect(await refused({ spaceId: f.otherSpaceId })).toEqual([409, "NIGHT_ROOM_NOT_THERE"]);
    expect(await refused({ revision: 1 })).toEqual([404, "NIGHT_ITEM_NOT_FOUND"]);
    expect(await refused({ kind: "damage", photoIds: [randomUUID()] })).toEqual([409, "NIGHT_PHOTO_GONE"]);
    expect(await refused({ words: " " })).toEqual([400, "VALIDATION_ERROR"]);
    expect(await refused({ writtenAt: "2027-06-05T21:30:00Z" })).toEqual([400, "NIGHT_CLOCK_AHEAD"]);
    expect(await db.select().from(schema.venueNights).where(eq(schema.venueNights.venueId, f.venueId))).toEqual([]);
  });

  it("goes by when a thing was written: last night's from a tablet is taken, and today's is not last night's", async () => {
    const f = await fixture();
    clock = new Date("2027-06-08T10:00:00Z");
    await write(f, { writtenAt: NIGHT });
    const late = await call(f, "hallkeeper", "PUT", `/${DAY}/items/${randomUUID()}`, thing());
    expect([late.status, late.code]).toEqual([409, "NIGHT_OVER"]);
    // No page has a press for the office to add to that night with, so the floor is not told that they can.
    expect(late.error).toBe("That night can no longer be written on from the floor.");
    // The venue takes it from the office all the same, for a month.
    await write(f, {}, "staff");
    clock = new Date("2027-07-20T10:00:00Z");
    expect((await call(f, "staff", "PUT", `/${DAY}/items/${randomUUID()}`, thing())).code).toBe("NIGHT_OVER");
  });

  it("closes the night once, however many press and however often", async () => {
    const f = await fixture();
    const key = randomUUID();
    clock = new Date(NIGHT);
    const answers = await Promise.all([
      call(f, "hallkeeper", "POST", `/${DAY}/close`, { key, closedAt: NIGHT }),
      call(f, "hallkeeper", "POST", `/${DAY}/close`, { key, closedAt: NIGHT }),
      call(f, "porter", "POST", `/${DAY}/close`, { key: randomUUID(), closedAt: NIGHT }),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
    const night = await read(f);
    expect(night.standing).toBe("closed");
    expect(["Jamie", "Ngozi"]).toContain(night.close?.closedByName);
    expect(await db.select().from(schema.venueNightCloses).where(eq(schema.venueNightCloses.venueId, f.venueId))).toHaveLength(1);
    // The key belongs to that press alone.
    const [kept] = await db.select().from(schema.venueNightCloses).where(eq(schema.venueNightCloses.venueId, f.venueId));
    const other = await call(f, "hallkeeper", "POST", `/2027-06-06/close`, { key: kept?.pressKey, closedAt: NIGHT });
    expect([other.status, other.code]).toEqual([409, "IDEMPOTENCY_KEY_REUSED"]);
  });

  it("opens a night again, and an older close that arrives afterwards does not shut it", async () => {
    const f = await fixture();
    clock = new Date(NIGHT);
    const closeId = await close(f);
    const colleague = await call(f, "porter", "POST", `/${DAY}/reopen`, { closeId, reopenedAt: NIGHT });
    expect([colleague.status, colleague.code]).toEqual([403, "NIGHT_CLOSE_NOT_YOURS"]);
    clock = new Date("2027-06-05T23:55:00Z");
    const opened = await call(f, "hallkeeper", "POST", `/${DAY}/reopen`, { closeId, reopenedAt: clock.toISOString() });
    expect([opened.status, (opened.data as Night).standing, (opened.data as Night).close]).toEqual([200, "open", null]);
    // Ngozi pressed close at a quarter to, on a tablet that had no signal until now.
    clock = new Date(MORNING);
    const older = await call(f, "porter", "POST", `/${DAY}/close`, { key: randomUUID(), closedAt: "2027-06-05T23:46:00Z" });
    expect([older.status, older.code]).toEqual([409, "NIGHT_REOPENED_SINCE"]);
    expect(older.error).toContain("Jamie opened this night again");
    const newer = await close(f, "porter");
    // Taking back the first close again, from a page that still shows it, leaves the second.
    expect((await call(f, "hallkeeper", "POST", `/${DAY}/reopen`, { closeId, reopenedAt: MORNING })).status).toBe(200);
    expect((await read(f)).close?.id).toBe(newer);
  });

  it("keeps a close and a reopening from a fast device no later than now, so that a right clock can close the night a minute later", async () => {
    const f = await fixture();
    clock = new Date(NIGHT);
    const fast = "2027-06-05T23:49:00.000Z";
    const closed = await call(f, "hallkeeper", "POST", `/${DAY}/close`, { key: randomUUID(), closedAt: fast });
    expect([closed.status, (closed.data as Night).close?.closedAt]).toEqual([200, clock.toISOString()]);
    const opened = await call(f, "hallkeeper", "POST", `/${DAY}/reopen`, { closeId: (closed.data as Night).close?.id, reopenedAt: fast });
    expect([opened.status, (opened.data as Night).standing]).toEqual([200, "open"]);
    const [taken] = await db.select().from(schema.venueNightCloses).where(eq(schema.venueNightCloses.venueId, f.venueId));
    expect(taken?.undoneAt?.toISOString()).toBe(clock.toISOString());
    // Ngozi's own clock is right.
    clock = new Date("2027-06-05T23:46:00.000Z");
    const right = await call(f, "porter", "POST", `/${DAY}/close`, { key: randomUUID(), closedAt: clock.toISOString() });
    expect([right.status, right.code]).toEqual([200, undefined]);
    expect((await read(f)).close).toMatchObject({ closedAt: clock.toISOString(), closedByName: "Ngozi" });
  });

  it("does not call a thing written on a fast device added after the close that followed it", async () => {
    const f = await fixture();
    clock = new Date(NIGHT);
    await write(f, { writtenAt: "2027-06-05T23:48:00.000Z" });
    clock = new Date("2027-06-05T23:46:00.000Z");
    await close(f, "hallkeeper", "2027-06-05T23:49:00.000Z");
    const night = await read(f);
    expect(night.items.map((item) => [item.writtenAt, item.afterClose])).toEqual([[NIGHT, false]]);
    // One that does come later says so.
    clock = new Date(MORNING);
    await write(f, { words: "Two side plates" });
    expect((await read(f)).items.map((item) => [item.words, item.afterClose])).toEqual([["House red", false], ["Two side plates", true]]);
  });

  it("keeps when the last guest left, from what the page showed", async () => {
    const f = await fixture();
    clock = new Date(MORNING);
    const say = (leftAt: string | null, was: string | null, who: Who = "hallkeeper") => call(f, who, "PUT", `/${DAY}/last-guest`, { leftAt, was, writtenAt: MORNING });
    const first = await say("2027-06-06T00:40:00.000Z", null);
    expect((first.data as Night).lastGuest).toEqual({ leftAt: "2027-06-06T00:40:00.000Z", saidByName: "Jamie" });
    expect((await say("2027-06-06T00:40:00.000Z", null)).status).toBe(200);
    const unseen = await say("2027-06-06T00:10:00.000Z", null, "porter");
    expect([unseen.status, unseen.code]).toEqual([409, "NIGHT_CHANGED"]);
    expect(((await say("2027-06-06T00:50:00.000Z", "2027-06-06T00:40:00.000Z", "porter")).data as Night).lastGuest?.saidByName).toBe("Ngozi");
    const another = await say("2027-06-04T22:00:00.000Z", "2027-06-06T00:50:00.000Z");
    expect([another.status, another.code]).toEqual([400, "NIGHT_LAST_GUEST_NOT_THAT_NIGHT"]);
    expect(((await say(null, "2027-06-06T00:50:00.000Z")).data as Night).lastGuest).toBeNull();
  });

  it("lets the office look through a closed night, and shows its figures to the office alone", async () => {
    const f = await fixture();
    const wine = await write(f, { bookingId: f.bookingId });
    const chair = await write(f, { kind: "damage", words: "Gilt chair, back leg split", quantity: 1 });
    const boiler = await write(f, { kind: "building", words: "Boiler knocking", quantity: null });
    expect([(await review(f)).status, (await review(f)).code]).toEqual([400, "VALIDATION_ERROR"]);
    clock = new Date(NIGHT);
    await close(f);
    clock = new Date(MONDAY);
    const night = await read(f, "admin");
    const decisions = (over: Readonly<Record<string, number | null>>) => ({
      closeId: night.close?.id, was: night.review?.at ?? null, note: "Sent to the family on Monday",
      items: night.items.map((item) => ({ id: item.id, revision: item.revision, chargeMinor: over[item.id] ?? null, note: item.id === chair ? "Repair, not a new one" : null })),
    });
    const post = (who: Who, body: Sent) => call(f, who, "POST", `/${DAY}/review`, body);
    expect((await post("hallkeeper", decisions({}))).status).toBe(403);
    expect((await post("admin", decisions({ [boiler]: 5000 }))).code).toBe("NIGHT_ITEM_NOT_CHARGEABLE");
    const partial = { ...decisions({}), items: decisions({}).items.slice(1) };
    expect((await post("admin", partial)).code).toBe("NIGHT_CHANGED");
    const done = await post("admin", decisions({ [wine]: 13_200, [chair]: 4500 }));
    expect([done.status, (done.data as Night).standing]).toEqual([200, "reviewed"]);

    const office = await read(f, "staff");
    expect(office.figuresShown).toBe(true);
    expect(office.review).toEqual({ at: MONDAY, byName: "Elaine", note: "Sent to the family on Monday", decisionTakenOff: false });
    expect(new Map(office.items.map((item) => [item.id, [item.decided, item.chargeMinor, item.chargeNote]]))).toEqual(new Map([
      [wine, [true, 13_200, null]], [chair, [true, 4500, "Repair, not a new one"]], [boiler, [true, null, null]],
    ]));
    const floor = await read(f);
    expect([floor.figuresShown, floor.standing, floor.review?.note]).toEqual([false, "reviewed", null]);
    expect(floor.items.map((item) => [item.decided, item.chargeMinor, item.chargeNote])).toEqual([[true, null, null], [true, null, null], [true, null, null]]);

    const list = (await call(f, "staff", "GET", "")).data as Nights;
    expect(list).toEqual({ more: false, toLookThrough: 0, nights: [{
      day: DAY, standing: "reviewed", closedAt: NIGHT, closedByName: "Jamie", reviewedByName: "Elaine", used: 1, damage: 1, building: 1, chargeMinor: 17_700,
    }] });
    expect((await call(f, "hallkeeper", "GET", "")).status).toBe(403);
    expect(((await call(f, "staff", "GET", `?before=${DAY}`)).data as Nights).nights).toEqual([]);

    // Sent again after a lost answer, it is one look and one line in the log, which holds nobody's words.
    expect((await post("admin", decisions({ [wine]: 13_200, [chair]: 4500 }))).status).toBe(200);
    const log = await db.select().from(schema.generalAuditLog).where(eq(schema.generalAuditLog.actorUserId, f.people.admin));
    expect(log.map((line) => [line.action, line.targetType])).toEqual([["venue_night.reviewed", "venue_night"]]);
    expect(JSON.stringify(log)).not.toMatch(/chair|family|Repair/u);

    // A colleague whose page was open since before that look is told of it, and replaces nothing unread.
    const unread = await post("staff", decisions({ [wine]: 9900 }));
    expect([unread.status, unread.code]).toEqual([409, "NIGHT_CHANGED"]);
    expect(unread.error).toBe("This night, last looked through by Elaine, has changed since you opened it. Read it again before you change it.");
    expect((await read(f, "admin")).items.find((item) => item.id === chair)?.chargeMinor).toBe(4500);
    // Having read it, they may decide otherwise.
    expect((await post("staff", { ...decisions({ [wine]: 9900 }), was: MONDAY })).status).toBe(200);
    expect(new Map((await read(f, "admin")).items.map((item) => [item.id, item.chargeMinor]))).toEqual(new Map([[wine, 9900], [chair, null], [boiler, null]]));
  });

  it("does not let the office look through a night that has been opened again since they read it", async () => {
    const f = await fixture();
    const wine = await write(f);
    clock = new Date(NIGHT);
    const closeId = await close(f);
    clock = new Date(MORNING);
    const seen = await read(f, "admin");
    expect((await call(f, "hallkeeper", "POST", `/${DAY}/reopen`, { closeId, reopenedAt: MORNING })).status).toBe(200);
    const late = await call(f, "admin", "POST", `/${DAY}/review`, {
      closeId, was: null, note: null, items: seen.items.map((item) => ({ id: item.id, revision: item.revision, chargeMinor: 9900, note: null })),
    });
    expect([late.status, late.code]).toEqual([409, "NIGHT_NOT_CLOSED"]);
    const [kept] = await db.select().from(schema.venueNightItems).where(eq(schema.venueNightItems.id, wine));
    expect([kept?.decidedAt, kept?.chargeMinor]).toEqual([null, null]);
  });

  it("asks for another look when anything comes in or changes afterwards", async () => {
    const f = await fixture();
    const wine = await write(f);
    clock = new Date(NIGHT);
    const closeId = await close(f);
    clock = new Date(MORNING);
    expect((await review(f, { [wine]: 9900 })).status).toBe(200);
    // The floor no longer changes what was decided, nor opens the night.
    const changed = await call(f, "hallkeeper", "PUT", `/${DAY}/items/${wine}`, thing({ quantity: 1, revision: 1 }));
    expect([changed.status, changed.code]).toEqual([409, "NIGHT_ITEM_DECIDED"]);
    const reopened = await call(f, "hallkeeper", "POST", `/${DAY}/reopen`, { closeId, reopenedAt: MORNING });
    expect([reopened.status, reopened.code]).toEqual([409, "NIGHT_REVIEWED"]);
    // The office's own change takes its decision off.
    expect((await call(f, "staff", "PUT", `/${DAY}/items/${wine}`, thing({ quantity: 5, revision: 1 }))).status).toBe(200);
    const after = await read(f, "admin");
    expect([after.standing, after.items[0]?.decided, after.items[0]?.chargeMinor]).toEqual(["closed", false, null]);
    expect((await review(f, { [wine]: 8250 })).status).toBe(200);
    // Something a porter found in the morning is said to be later than the close, and has to be looked at.
    await write(f, { kind: "damage", words: "Stain by the bar", quantity: null }, "porter");
    const late = await read(f, "admin");
    expect([late.standing, late.items.map((item) => [item.words, item.afterClose, item.decided])]).toEqual([
      "closed", [["House red", false, true], ["Stain by the bar", true, false]],
    ]);
    // Even so the floor cannot open it again: that would take the office's look with it.
    const stillShut = await call(f, "hallkeeper", "POST", `/${DAY}/reopen`, { closeId, reopenedAt: MORNING });
    expect([stillShut.status, stillShut.code]).toEqual([409, "NIGHT_REVIEWED"]);
    expect((await read(f, "admin")).review).not.toBeNull();
  });

  it("counts every closed night still to look through, also one that is not on the page that is read", async () => {
    const f = await fixture();
    clock = new Date(MONDAY);
    const closeDay = async (day: string): Promise<Night> => (await call(f, "staff", "POST", `/${day}/close`, { key: randomUUID(), closedAt: MONDAY })).data as Night;
    const friday = await closeDay("2027-06-04");
    await closeDay(DAY);
    // Written in and never closed: it is nobody's to look through yet.
    expect((await call(f, "staff", "PUT", `/2027-06-03/items/${randomUUID()}`, thing())).status).toBe(200);
    const list = async (before = ""): Promise<Nights> => (await call(f, "admin", "GET", before)).data as Nights;
    expect([(await list()).nights.map((night) => night.standing), (await list()).toLookThrough]).toEqual([["closed", "closed", "open"], 2]);
    expect([(await list("?before=2027-06-04")).nights.map((night) => night.day), (await list("?before=2027-06-04")).toLookThrough]).toEqual([["2027-06-03"], 2]);
    expect((await call(f, "admin", "POST", "/2027-06-04/review", { closeId: friday.close?.id, was: null, note: null, items: [] })).status).toBe(200);
    expect((await list()).toLookThrough).toBe(1);
  });

  it("says how many nights are to look through where nothing is listed, too", async () => {
    const f = await fixture();
    clock = new Date(MONDAY);
    expect((await call(f, "staff", "POST", `/${DAY}/close`, { key: randomUUID(), closedAt: MONDAY })).status).toBe(200);
    // Nothing older than this one: what "Earlier nights" answers once the night that stood there has gone.
    expect((await call(f, "admin", "GET", `?before=${DAY}`)).data).toEqual({ nights: [], more: false, toLookThrough: 1 });
  });

  it("asks for another look when the office takes away a thing it had decided on, whether or not it was changed first", async () => {
    const f = await fixture();
    const chair = await write(f, { kind: "damage", words: "Gilt chair, back leg split", quantity: 1 });
    const wine = await write(f);
    clock = new Date(NIGHT);
    await close(f);
    clock = new Date(MORNING);
    expect((await review(f, { [chair]: 4500, [wine]: 9900 })).status).toBe(200);
    /** How the night stands in itself, and in the office's list, and how many that list says are to look through. */
    const standing = async () => {
      const list = (await call(f, "staff", "GET", "")).data as Nights;
      return [(await read(f, "admin")).standing, ...list.nights.map((night) => night.standing), list.toLookThrough];
    };
    const takeAway = (id: string, revision: number) => call(f, "staff", "POST", `/${DAY}/items/${id}/remove`, { revision, removedAt: clock.toISOString() });

    clock = new Date(MONDAY);
    expect((await takeAway(chair, 1)).status).toBe(200);
    expect(await standing()).toEqual(["closed", "closed", 1]);
    // Nobody stands named as having looked it through while there is something to look through.
    expect(((await call(f, "staff", "GET", "")).data as Nights).nights.map((night) => night.reviewedByName)).toEqual([null]);
    // Everything left on it is decided on, so the answer itself says why it is to be looked through again.
    const taken = await read(f, "admin");
    expect([taken.items.map((item) => item.decided), taken.review?.decisionTakenOff]).toEqual([[true], true]);
    // What is left is decided on as it was, and the look is a new one all the same.
    expect((await review(f, { [wine]: 9900 })).status).toBe(200);
    expect(await standing()).toEqual(["reviewed", "reviewed", 0]);
    expect((await read(f, "admin")).review).toEqual({ at: MONDAY, byName: "Elaine", note: null, decisionTakenOff: false });

    // Changed first, which takes the decision off, and only then taken away: nothing at all is left to decide on.
    clock = new Date("2027-06-07T10:00:00.000Z");
    expect((await call(f, "staff", "PUT", `/${DAY}/items/${wine}`, thing({ quantity: 5, revision: 1 }))).status).toBe(200);
    expect((await takeAway(wine, 2)).status).toBe(200);
    expect((await read(f, "admin")).items).toEqual([]);
    expect(await standing()).toEqual(["closed", "closed", 1]);
    expect((await review(f)).status).toBe(200);
    expect(await standing()).toEqual(["reviewed", "reviewed", 0]);

    // One the office never decided on takes nothing of the office's with it.
    const note = await write(f, { kind: "building", words: "Boiler knocking", quantity: null }, "staff");
    expect(await standing()).toEqual(["closed", "closed", 1]);
    expect((await takeAway(note, 1)).status).toBe(200);
    expect(await standing()).toEqual(["reviewed", "reviewed", 0]);
  });

  it("keeps a photograph with one thing, and refuses another venue's, another kind's and one already kept", async () => {
    const f = await fixture();
    const [first, second] = [await photo(f), await photo(f)];
    const chair = await write(f, { kind: "damage", words: "Gilt chair", photoIds: [second, first] });
    expect((await read(f)).items[0]?.photos).toEqual([second, first].map((id) => ({
      id, readUrl: `https://pictures.example.test/private/venues/${f.venueId}/night-close/${id}.jpg`,
    })));
    const strangers = [
      first,
      await photo(f, { contextId: f.otherVenueId }),
      await photo(f, { context: "loadout" }),
      await photo(f, { contentType: "application/pdf" }),
    ];
    for (const id of strangers) {
      const answer = await call(f, "hallkeeper", "PUT", `/${DAY}/items/${randomUUID()}`, thing({ kind: "damage", photoIds: [id] }));
      expect([answer.status, answer.code]).toEqual([409, "NIGHT_PHOTO_GONE"]);
    }
    // One taken off, the order of the rest kept.
    expect((await call(f, "hallkeeper", "PUT", `/${DAY}/items/${chair}`, thing({ kind: "damage", words: "Gilt chair", photoIds: [first], revision: 1 }))).status).toBe(200);
    expect((await read(f)).items[0]?.photos.map((picture) => picture.id)).toEqual([first]);
    // Taken away, and written anew with the photograph it had: nobody was erased, so it may be.
    expect((await call(f, "hallkeeper", "POST", `/${DAY}/items/${chair}/remove`, { revision: 2, removedAt: EVENING })).status).toBe(200);
    await write(f, { kind: "damage", words: "Gilt chair", photoIds: [first] });
    expect((await read(f)).items[0]?.photos.map((picture) => picture.id)).toEqual([first]);
  });

  it("lets a photograph go a year after its night, and the picture with it, and no sooner", async () => {
    const f = await fixture();
    const old = new Date("2027-06-05T21:00:00Z");
    const [kept, taken] = [await photo(f, { uploadedAt: old }), await photo(f, { uploadedAt: old })];
    const chair = await write(f, { kind: "damage", words: "Gilt chair", photoIds: [kept, taken] });
    expect((await call(f, "hallkeeper", "PUT", `/${DAY}/items/${chair}`, thing({ kind: "damage", words: "Gilt chair", photoIds: [kept], revision: 1 }))).status).toBe(200);
    const removed: string[] = [];
    const store = { remove: (key: string) => { removed.push(key); return Promise.resolve(true); } };
    const mine = () => removed.filter((key) => key.includes(f.venueId));
    const key = (id: string) => `private/venues/${f.venueId}/night-close/${id}.jpg`;
    // The one taken off its chair goes once it is a day old; the one still with it stays.
    await cleanupOrphanedFiles(db, store, new Date("2027-06-07T02:00:00Z"));
    expect(mine()).toEqual([key(taken)]);
    await cleanupOrphanedFiles(db, store, new Date("2028-06-05T02:00:00Z"));
    expect(mine()).toEqual([key(taken)]);
    await cleanupOrphanedFiles(db, store, new Date("2028-06-06T02:00:00Z"));
    expect(mine()).toEqual([key(taken), key(kept)]);
    expect(await db.select().from(schema.files).where(eq(schema.files.id, kept))).toEqual([]);
    expect((await read(f)).items.map((item) => [item.words, item.photos, item.photosGone])).toEqual([["Gilt chair", [], true]]);
    expect(await releaseLapsedNightPhotos(db, new Date("2028-06-07T02:00:00Z"))).toBe(0);
  });

  it("takes an erased person out of every night of the venue, and their own bookings' photographs, and nothing else", async () => {
    const f = await fixture();
    const [theirs, anothers] = [await photo(f), await photo(f)];
    const chair = await write(f, { kind: "damage", words: "Chair broken by Morna Reid's uncle", photoIds: [theirs], bookingId: f.bookingId });
    const stain = await write(f, { kind: "damage", words: "Stain by the bar, a Reid cousin", photoIds: [anothers] });
    const bill = await write(f, { words: "Bar tab for MORNA@example.test", quantity: null });
    clock = new Date(NIGHT);
    await close(f);
    clock = new Date(MONDAY);
    expect((await review(f, { [chair]: 4500 }, "Morna Reid has been told")).status).toBe(200);
    const erase = (venueId: string) => db.transaction((tx) => eraseFromNights(tx, { venueId, names: ["Morna Reid", "morna@example.test"], bookingIds: [f.bookingId] }));
    expect(await erase(f.otherVenueId)).toEqual([]);
    expect((await read(f, "admin")).items.find((item) => item.id === chair)?.photos).toHaveLength(1);
    expect(new Set((await erase(f.venueId)).map((entry) => entry.split(":")[0]))).toEqual(new Set(["venue_nights", "venue_night_items"]));
    const night = await read(f, "admin");
    expect(night.review?.note).toBe("Erased has been told");
    expect([night.standing, new Map(night.items.map((item) => [item.id, [item.words, item.photos.length, item.photosGone, item.revision, item.chargeMinor]]))]).toEqual([
      "reviewed", new Map([
        [chair, ["Chair broken by Erased's uncle", 0, true, 3, 4500]],
        [stain, ["Stain by the bar, a Reid cousin", 1, false, 1, null]],
        [bill, ["Bar tab for Erased", 0, false, 2, null]],
      ]),
    ]);
    expect(await erase(f.venueId)).toEqual([]);
  });

  it("does not let a review read before an erasure put the name back in the office's note", async () => {
    const f = await fixture();
    const chair = await write(f, { kind: "damage", words: "Gilt chair, back leg split", quantity: 1 });
    clock = new Date(NIGHT);
    await close(f);
    clock = new Date(MORNING);
    expect((await review(f, { [chair]: 4500 }, "Morna Reid has been told")).status).toBe(200);
    const seen = await read(f, "admin");
    await db.transaction((tx) => eraseFromNights(tx, { venueId: f.venueId, names: ["Morna Reid"], bookingIds: [] }));
    // The name was in the note alone, so the thing itself stands as that page read it.
    clock = new Date(MONDAY);
    const back = await call(f, "admin", "POST", `/${DAY}/review`, {
      closeId: seen.close?.id, was: seen.review?.at, note: seen.review?.note,
      items: seen.items.map((item) => ({ id: item.id, revision: item.revision, chargeMinor: 3000, note: item.chargeNote })),
    });
    expect([back.status, back.code]).toEqual([409, "NIGHT_CHANGED"]);
    const night = await read(f, "admin");
    expect([night.standing, night.review?.byName, night.review?.note]).toEqual(["reviewed", "Elaine", "Erased has been told"]);
    expect(night.items.map((item) => [item.revision, item.chargeMinor])).toEqual([[1, 4500]]);
    // Read again, it can be changed as before.
    expect((await review(f, { [chair]: 3000 }, "Erased has been told")).status).toBe(200);
  });

  it("does not let a page opened before an erasure put its photograph back, on that thing or on a new one", async () => {
    const f = await fixture();
    const picture = await photo(f, { uploadedAt: new Date(EVENING) });
    const body = { kind: "damage", words: "Gilt chair", photoIds: [picture], bookingId: f.bookingId } as const;
    const chair = await write(f, body);
    await db.transaction((tx) => eraseFromNights(tx, { venueId: f.venueId, names: ["Morna Reid"], bookingIds: [f.bookingId] }));
    // The words held no name, so only the photograph went; its file waits for the nightly pass.
    expect(await db.select().from(schema.files).where(eq(schema.files.id, picture))).toHaveLength(1);
    const back = await call(f, "hallkeeper", "PUT", `/${DAY}/items/${chair}`, thing({ ...body, revision: 1 }));
    expect([back.status, back.code]).toEqual([409, "NIGHT_ITEM_CHANGED"]);
    // Nor as something new, which need not name the booking, so that a second erasure would not find it.
    const anew = await call(f, "hallkeeper", "PUT", `/${DAY}/items/${randomUUID()}`, thing({ ...body, bookingId: null }));
    expect([anew.status, anew.code]).toEqual([409, "NIGHT_PHOTO_GONE"]);
    expect((await read(f)).items.map((item) => [item.words, item.photos, item.photosGone, item.revision])).toEqual([["Gilt chair", [], true, 2]]);
    // The nightly pass still finds it, and the picture goes with its row.
    const removed: string[] = [];
    await cleanupOrphanedFiles(db, { remove: (key) => { removed.push(key); return Promise.resolve(true); } }, new Date("2027-06-07T02:00:00Z"));
    expect(removed).toContain(`private/venues/${f.venueId}/night-close/${picture}.jpg`);
    expect(await db.select().from(schema.files).where(eq(schema.files.id, picture))).toEqual([]);
  });

  it("waits for an erasure that holds the booking it names, without holding the night the erasure needs next", async () => {
    const f = await fixture();
    await write(f, { words: "Morna Reid's flowers", quantity: null });
    const eraser = await pool.connect();
    let writing: ReturnType<typeof call> | undefined;
    try {
      await eraser.query("BEGIN");
      await eraser.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [f.bookingId]);
      writing = call(f, "hallkeeper", "PUT", `/${DAY}/items/${randomUUID()}`, thing({ bookingId: f.bookingId }));
      const waiting = async () => (await db.execute<{ waiting: number }>(sql`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE application_name = (SELECT application_name FROM pg_stat_activity WHERE pid = pg_backend_pid()) AND wait_event_type = 'Lock'`)).rows[0]?.waiting;
      await expect.poll(waiting, { timeout: 5000 }).toBe(1);
      // Were the night held by the press that waits, this would wait for it in turn.
      const nights = await eraser.query("SELECT id FROM venue_nights WHERE venue_id = $1 FOR UPDATE NOWAIT", [f.venueId]);
      expect(nights.rowCount).toBe(1);
      await eraser.query("COMMIT");
    } finally {
      await eraser.query("ROLLBACK");
      eraser.release();
    }
    expect((await writing).status).toBe(200);
  });

  it("lets a Venviewer platform administrator, who belongs to no venue, read the words, the photographs and the amounts, and write, close and review", async () => {
    const f = await fixture();
    const picture = await photo(f);
    const chair = await write(f, { kind: "damage", words: "Gilt chair", photoIds: [picture] });
    clock = new Date("2027-06-05T21:05:00.000Z");
    await write(f, { kind: "damage", words: "Lamp knocked over" }, "platform");
    clock = new Date(NIGHT);
    await close(f, "platform");
    clock = new Date(MORNING);
    expect((await review(f, { [chair]: 4500 }, "Told on Sunday", "platform")).status).toBe(200);
    const night = await read(f, "platform");
    expect([night.figuresShown, night.standing, night.close?.closedByName, night.review?.byName, night.review?.note])
      .toEqual([true, "reviewed", "Venviewer", "Venviewer", "Told on Sunday"]);
    expect(night.items.map((item) => [item.words, item.writtenByName, item.photos.map((shown) => shown.id), item.chargeMinor])).toEqual([
      ["Gilt chair", "Jamie", [picture], 4500],
      ["Lamp knocked over", "Venviewer", [], null],
    ]);
    expect(((await call(f, "platform", "GET", "")).data as Nights).nights.map((summary) => summary.chargeMinor)).toEqual([4500]);
  });

  it("refuses sales, another venue's office and somebody signed out, whatever they ask for or press", async () => {
    const f = await fixture();
    const id = await write(f);
    const presses: readonly (readonly ["PUT" | "POST", string, Sent])[] = [
      ["PUT", `/${DAY}/items/${randomUUID()}`, thing()],
      ["POST", `/${DAY}/items/${id}/remove`, { revision: 1, removedAt: EVENING }],
      ["PUT", `/${DAY}/last-guest`, { leftAt: EVENING, was: null, writtenAt: EVENING }],
      ["POST", `/${DAY}/close`, { key: randomUUID(), closedAt: EVENING }],
      ["POST", `/${DAY}/reopen`, { closeId: randomUUID(), reopenedAt: EVENING }],
      ["POST", `/${DAY}/review`, { closeId: randomUUID(), was: null, items: [], note: null }],
    ];
    for (const who of ["other", "sales"] as const) {
      expect((await call(f, who, "GET", "")).status).toBe(403);
      expect((await call(f, who, "GET", `/${DAY}`)).status).toBe(403);
      for (const [method, path, body] of presses) expect([who, path, (await call(f, who, method, path, body)).status]).toEqual([who, path, 403]);
    }
    for (const [method, path, payload] of [["GET", "", undefined], ["GET", `/${DAY}`, undefined], ...presses] as const) {
      const unsigned = await server.inject({ method, url: `/venues/${f.venueId}/nights${path}`, ...(payload === undefined ? {} : { payload }) });
      expect([path, unsigned.statusCode]).toEqual([path, 401]);
    }
    // An id of this venue's, sent to the other venue's own night, says no more than that it is taken.
    const theirs = await server.inject({ method: "PUT", url: `/venues/${f.otherVenueId}/nights/${DAY}/items/${id}`, headers: as(f, "other"), payload: thing() });
    expect([theirs.statusCode, theirs.json<{ code: string }>().code, theirs.body.includes("House red")]).toEqual([409, "NIGHT_ITEM_ID_USED", false]);
    expect((await read(f)).items).toHaveLength(1);
  });
});
