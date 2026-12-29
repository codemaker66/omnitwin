import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { HallkeeperSheetV2, SheetEventNumbers } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { eventRoutes } from "../routes/events.js";
import { hallkeeperDaySheetRoutes } from "../routes/hallkeeper-day-sheet.js";
import { hallkeeperSheetRoutes } from "../routes/hallkeeper-sheet.js";
import { eventNumbersNow } from "../services/hallkeeper-sheet-v2-data.js";
import { compileOpsHandoffPackFromConfiguration } from "../services/ops-compiler.js";
import { approveSnapshot, createSnapshot } from "../services/sheet-snapshot.js";
import { letInTo } from "./helpers/let-in.js";
import { pdfPages, pdfText, plainSpaces } from "./helpers/pdf-text.js";

// ---------------------------------------------------------------------------
// Every sheet says what the room is set for, on PostgreSQL (T-1091).
//
// The number a setup sheet used to print was the layout's own, frozen when it
// was approved. The event has its own, given and changed long after that, and
// it is the one the room is set to. Here an approved sheet is opened again as
// the event's number is given, changed and taken back, through the routes that
// a hallkeeper's page, its PDF and the day's print come from; and what was
// approved is compared byte for byte before and after.
//
// Opt-in only, on the disposable platform database; never reads DATABASE_URL
// or .env. Every row has a fresh id, so the suite shares the database.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("These tests require the disposable platform database");
  }
}

const BASE = "http://localhost:3000";
// Friday 16 and Saturday 17 October 2099: so far ahead that no clock chooses otherwise.
const FRIDAY = "2099-10-16";
const SATURDAY = "2099-10-17";

describe.skipIf(target === undefined)("what the room is set for, on every sheet, on PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, max: 3, application_name: `sheet-set-for-${randomUUID()}` });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(hallkeeperSheetRoutes, { db, prefix: "/hallkeeper" });
    await server.register(hallkeeperDaySheetRoutes, { db, prefix: "/hallkeeper" });
    await server.register(eventRoutes, { db, prefix: "/events" });
    await server.ready();
  }, 120_000);
  afterAll(async () => { await server?.close(); await pool?.end(); });

  async function house() {
    const venueId = randomUUID(), roomId = randomUUID(), otherRoomId = randomUUID(), userId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "Synthetic set-for venue", slug: venueId, address: "Test only" });
    await db.insert(schema.users).values({ id: userId, venueId, name: "Synthetic duty manager", email: `${userId}@venue.test`, role: "admin" });
    const room = { venueId, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] };
    await db.insert(schema.spaces).values([
      { ...room, id: roomId, name: "Saloon", slug: `saloon-${roomId}`, sortOrder: 0 },
      { ...room, id: otherRoomId, name: "Gallery", slug: `gallery-${otherRoomId}`, sortOrder: 1 },
    ]);
    const headers = { authorization: `Bearer ${JSON.stringify({ id: userId, email: `${userId}@venue.test`, name: "Synthetic duty manager", role: "admin", venueId, platformRole: "none" })}` };
    return { venueId, roomId, otherRoomId, userId, headers };
  }
  type House = Awaited<ReturnType<typeof house>>;

  async function event(h: House, values: Partial<typeof schema.events.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.events).values({ id, venueId: h.venueId, createdBy: h.userId, name: "Synthetic dinner", status: "confirmed", ...values });
    return id;
  }

  /** A confirmed evening in the room, 18:00 to 23:00. */
  async function book(h: House, eventId: string, day = FRIDAY, values: Partial<typeof schema.bookings.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.bookings).values({ id, venueId: h.venueId, spaceId: h.roomId, eventId, kind: "ink", status: "active", title: "Synthetic dinner",
      startsAt: new Date(`${day}T18:00:00.000Z`), endsAt: new Date(`${day}T23:00:00.000Z`), ...values });
    return id;
  }

  /** A layout drawn for `guestCount`, linked to the events, with nothing placed in it. */
  async function layout(h: House, guestCount: number, eventIds: readonly string[], values: Partial<typeof schema.configurations.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.configurations).values({ id, venueId: h.venueId, spaceId: h.roomId, userId: h.userId, name: "Synthetic layout", slug: id,
      layoutStyle: "dinner-rounds", guestCount, ...values });
    for (const eventId of eventIds) await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: id, linkType: "source_configuration" });
    return id;
  }

  /** Approved as the office approves it: a version is made of the layout as it stands, and that version is approved. */
  async function approve(h: House, configId: string): Promise<string> {
    const { snapshot } = await createSnapshot(db, { configId, createdBy: h.userId, baseUrl: BASE });
    await approveSnapshot(db, snapshot.id, h.userId);
    return snapshot.id;
  }

  /** What stands in the approved version, as PostgreSQL holds it. */
  async function stored(snapshotId: string): Promise<unknown> {
    const { rows } = await pool.query("SELECT payload::text AS payload, source_hash, version, approved_at FROM configuration_sheet_snapshots WHERE id = $1", [snapshotId]);
    return rows;
  }

  /** The event's numbers given, changed or taken back where the office does it. */
  async function setNumbers(h: House, eventId: string, payload: { readonly headcountSetFor?: number | null; readonly headcountExpected?: number | null }): Promise<void> {
    const response = await server.inject({ method: "PATCH", url: `/events/${eventId}`, headers: h.headers, payload });
    expect(response.statusCode, response.body).toBe(200);
  }

  async function open(h: House, configId: string, eventId?: string): Promise<HallkeeperSheetV2> {
    const response = await server.inject({ method: "GET", url: `/hallkeeper/${configId}/v2${eventId === undefined ? "" : `?eventId=${eventId}`}`, headers: h.headers });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ data: HallkeeperSheetV2 }>().data;
  }
  const numbersOn = async (h: House, configId: string, eventId?: string): Promise<SheetEventNumbers | null | undefined> => (await open(h, configId, eventId)).eventNumbers;

  async function printed(h: House, configId: string, eventId?: string): Promise<string> {
    const response = await server.inject({ method: "GET", url: `/hallkeeper/${configId}/sheet${eventId === undefined ? "" : `?eventId=${eventId}`}`, headers: h.headers });
    expect(response.statusCode).toBe(200);
    return pdfText(response.rawPayload);
  }

  /** The day's print, a text to a page. */
  async function printedDay(h: House, date = FRIDAY): Promise<string[]> {
    const response = await server.inject({ method: "GET", url: `/hallkeeper/venues/${h.venueId}/days/${date}/sheet`, headers: h.headers });
    expect(response.statusCode).toBe(200);
    return pdfPages(response.rawPayload).map((lines) => plainSpaces(lines.map((line) => line.text).join(" ")).replace(/\s+/gu, " "));
  }

  it("follows the event's number as it is given after approval, changed and taken back, on the page and on paper, and never touches what was approved", async () => {
    const h = await house();
    const eventId = await event(h);
    await book(h, eventId);
    const configId = await layout(h, 120, [eventId]);
    const snapshotId = await approve(h, configId);
    const before = await stored(snapshotId);
    expect(JSON.stringify(before)).not.toContain("eventNumbers");
    const address = (await open(h, configId)).paperCheck?.url;

    // Approved, and nobody has given the event a number: the layout's own, said as the layout's.
    expect(await numbersOn(h, configId)).toEqual({ setFor: null, expected: null });
    expect(await printed(h, configId)).toContain("LAYOUT FOR 120 Dinner rounds");

    await setNumbers(h, eventId, { headcountExpected: 126 });
    expect(await numbersOn(h, configId)).toEqual({ setFor: null, expected: 126 });
    await setNumbers(h, eventId, { headcountSetFor: 130 });
    expect(await numbersOn(h, configId)).toEqual({ setFor: 130, expected: 126 });
    const paper = await printed(h, configId);
    expect(paper).toContain("SET FOR 130 126 expected");
    expect(paper).toContain("This layout was approved with 120. Set what is drawn, and ask the duty manager.");

    // Changed to the number the layout was approved with: nothing is left to say about it.
    await setNumbers(h, eventId, { headcountSetFor: 120 });
    expect(await numbersOn(h, configId, eventId)).toEqual({ setFor: 120, expected: 126 });
    expect(await printed(h, configId, eventId)).not.toContain("This layout was approved with");

    await setNumbers(h, eventId, { headcountSetFor: null });
    expect(await numbersOn(h, configId)).toEqual({ setFor: null, expected: 126 });

    // Its bytes, its hash and its version, and what a printed copy is checked by.
    expect(await stored(snapshotId)).toEqual(before);
    expect((await open(h, configId)).paperCheck?.url).toBe(address);
  }, 60_000);

  it("writes nothing of the event's numbers into a version made while the event has them, and makes no new version for a new number", async () => {
    const h = await house();
    const eventId = await event(h, { guestCount: 126, headcountExpected: 126, headcountSetFor: 130 });
    await book(h, eventId);
    const configId = await layout(h, 120, [eventId]);
    const first = await createSnapshot(db, { configId, createdBy: h.userId, baseUrl: BASE });
    expect(JSON.stringify(await stored(first.snapshot.id))).not.toMatch(/eventNumbers|setFor/u);
    await setNumbers(h, eventId, { headcountSetFor: 140 });
    const again = await createSnapshot(db, { configId, createdBy: h.userId, baseUrl: BASE });
    expect({ created: again.created, id: again.snapshot.id }).toEqual({ created: false, id: first.snapshot.id });
    // Not approved yet: the live sheet carries the numbers too.
    expect(await numbersOn(h, configId)).toEqual({ setFor: 140, expected: 126 });
  }, 60_000);

  it("says that nobody has given a number for a layout and an event without one, and never 0 guests", async () => {
    const h = await house();
    const eventId = await event(h);
    await book(h, eventId);
    const configId = await layout(h, 0, [eventId]);
    await approve(h, configId);
    const paper = await printed(h, configId);
    expect(paper).toContain("GUESTS — not set");
    expect(paper).not.toMatch(/\b0 guests\b|GUESTS 0/u);
    expect((await printedDay(h))[0]).toContain("1 event · 1 room · guests not set");
  }, 60_000);

  it("reads the event of the booking that gives the sheet its times, once for its two bookings in one room", async () => {
    const h = await house();
    const eventId = await event(h, { guestCount: 126, headcountSetFor: 130 });
    await book(h, eventId, FRIDAY);
    await book(h, eventId, SATURDAY);
    const configId = await layout(h, 130, [eventId]);
    await approve(h, configId);
    expect(await open(h, configId)).toMatchObject({ timing: { eventStart: `${FRIDAY}T18:00:00.000Z` }, eventNumbers: { setFor: 130, expected: 126 } });
    const [friday] = await printedDay(h, FRIDAY);
    const [saturday] = await printedDay(h, SATURDAY);
    for (const cover of [friday, saturday]) expect(cover).toContain("1 event · 1 room · 130 guests");
  }, 60_000);

  it("never adds up two events that share a layout: each has its own, and the clock's booking answers when none is named", async () => {
    const h = await house();
    const first = await event(h, { guestCount: 80, headcountSetFor: 84 });
    const second = await event(h, { guestCount: 150, headcountSetFor: null });
    await book(h, first, FRIDAY);
    await book(h, second, SATURDAY);
    const configId = await layout(h, 100, [second, first]);
    await approve(h, configId);
    expect(await numbersOn(h, configId, first)).toEqual({ setFor: 84, expected: 80 });
    expect(await numbersOn(h, configId, second)).toEqual({ setFor: null, expected: 150 });
    expect(await open(h, configId)).toMatchObject({ timing: { eventStart: `${FRIDAY}T18:00:00.000Z` }, eventNumbers: { setFor: 84, expected: 80 } });
    // The day's print goes by each booking's own event, on its cover and on its sheet.
    const saturday = await printedDay(h, SATURDAY);
    expect(saturday[0]).toContain("150 expected");
    expect(saturday.slice(1).join(" ")).toContain("GUESTS 150 expected");
    expect(saturday.join(" ")).not.toMatch(/Set for|234|\b84\b/iu);
  }, 60_000);

  // A planner from outside the venue opens the sheet of a layout they own. How many the venue sets for is
  // its own working number: let in to the event they have its hours, and either way the layout's own number.
  it("gives an outside planner the layout's number and never the venue's, let in to the event or not", async () => {
    const h = await house();
    const eventId = await event(h, { guestCount: 126, headcountSetFor: 137 });
    await book(h, eventId);
    const plannerId = randomUUID();
    await db.insert(schema.users).values({ id: plannerId, venueId: null, name: "Synthetic planner", email: `${plannerId}@planner.test`, role: "planner" });
    const configId = await layout(h, 120, [eventId], { userId: plannerId });
    await approve(h, configId);
    const planner = { ...h, headers: { authorization: `Bearer ${JSON.stringify({ id: plannerId, email: `${plannerId}@planner.test`, name: "Synthetic planner", role: "planner", venueId: null, platformRole: "none" })}` } };

    for (const letIn of [false, true]) {
      if (letIn) await letInTo(db, eventId, plannerId);
      const sheet = await open(planner, configId, eventId);
      expect(sheet).toMatchObject({ config: { guestCount: 120 }, eventNumbers: null });
      expect(sheet.timing?.eventStart ?? null).toBe(letIn ? `${FRIDAY}T18:00:00.000Z` : null);
      const paper = await printed(planner, configId, eventId);
      expect(paper).toContain("LAYOUT FOR 120");
      expect(`${JSON.stringify(sheet)}${paper}`).not.toMatch(/\b(?:137|126)\b/u);
    }
    expect(await numbersOn(h, configId, eventId)).toEqual({ setFor: 137, expected: 126 });
  }, 60_000);

  it("takes no number from an event of another venue, a deleted one, a cancelled one, or one with no booking in the room", async () => {
    const h = await house();
    const other = await house();
    const theirs = await event(other, { guestCount: 500, headcountSetFor: 510 });
    await book(other, theirs);
    const lent = await layout(h, 120, [theirs]);
    await approve(h, lent);
    expect(await open(h, lent, theirs)).toMatchObject({ timing: null, eventNumbers: null });
    // Asked by its id alone, as a handoff pack asks, it is told to nobody but its own venue.
    expect(await eventNumbersNow(db, theirs, other.venueId)).toEqual({ setFor: 510, expected: 500 });
    expect(await eventNumbersNow(db, theirs, h.venueId)).toBeNull();

    for (const change of [{ status: "cancelled" }, { status: "lost" }, { deletedAt: new Date() }]) {
      const eventId = await event(h, { guestCount: 126, headcountSetFor: 130 });
      const bookingId = await book(h, eventId);
      const configId = await layout(h, 120, [eventId]);
      await approve(h, configId);
      expect(await numbersOn(h, configId, eventId)).toEqual({ setFor: 130, expected: 126 });
      expect(await eventNumbersNow(db, eventId, h.venueId)).toEqual({ setFor: 130, expected: 126 });
      await db.update(schema.events).set(change).where(eq(schema.events.id, eventId));
      expect(await eventNumbersNow(db, eventId, h.venueId), JSON.stringify(change)).toBeNull();
      expect(await open(h, configId, eventId), JSON.stringify(change)).toMatchObject({ timing: null, eventNumbers: null });
      // The room is still held, so the day's cover has it, with no number of an evening that is not happening.
      expect((await printedDay(h)).join(" "), JSON.stringify(change)).not.toMatch(/130|126/u);
      await db.delete(schema.bookings).where(eq(schema.bookings.id, bookingId));
    }

    const unbooked = await event(h, { guestCount: 126, headcountSetFor: 130 });
    const waiting = await layout(h, 120, [unbooked]);
    await approve(h, waiting);
    expect(await open(h, waiting, unbooked)).toMatchObject({ timing: null, eventNumbers: null });
    expect(await printed(h, waiting, unbooked)).toContain("LAYOUT FOR 120 Dinner rounds");
  }, 60_000);

  it("takes the hours and the number from one booking, the first still to come, a hold's as much as a confirmed one's, and ignores an event that is not the layout's", async () => {
    const h = await house();
    const [held, confirmed, stranger] = [await event(h, { guestCount: 80, headcountSetFor: 85 }), await event(h, { guestCount: 126, headcountSetFor: 130 }), await event(h, { guestCount: 40, headcountSetFor: 45 })];
    await book(h, held, FRIDAY, { kind: "hold", rank: 1, startsAt: new Date(`${FRIDAY}T09:00:00.000Z`), endsAt: new Date(`${FRIDAY}T12:00:00.000Z`) });
    await book(h, stranger, FRIDAY, { startsAt: new Date(`${FRIDAY}T13:00:00.000Z`), endsAt: new Date(`${FRIDAY}T16:00:00.000Z`) });
    await book(h, confirmed);
    const configId = await layout(h, 120, [held, confirmed]);
    const ofTheHold = { timing: { eventStart: `${FRIDAY}T09:00:00.000Z` }, eventNumbers: { setFor: 85, expected: 80 } };
    const ofTheConfirmed = { timing: { eventStart: `${FRIDAY}T18:00:00.000Z` }, eventNumbers: { setFor: 130, expected: 126 } };
    // The stranger's event stands in the same room between the two, and this layout is not for it.
    for (const [asked, answer] of [[undefined, ofTheHold], [held, ofTheHold], [confirmed, ofTheConfirmed], [stranger, ofTheHold]] as const) {
      expect(await open(h, configId, asked)).toMatchObject(answer);
    }
    // An enquiry's booking holds no room, so it gives neither.
    await db.update(schema.bookings).set({ kind: "prospect", rank: null }).where(eq(schema.bookings.eventId, held));
    expect(await open(h, configId)).toMatchObject(ofTheConfirmed);
  }, 60_000);

  it("counts an event in two rooms once on the day's cover, says a number for one with no layout, and leaves out who gave none", async () => {
    const h = await house();
    const wedding = await event(h, { guestCount: 1200, headcountSetFor: 1250 });
    await book(h, wedding);
    await book(h, wedding, FRIDAY, { spaceId: h.otherRoomId });
    const lunch = await event(h);
    await book(h, lunch, FRIDAY, { title: "Synthetic lunch", startsAt: new Date(`${FRIDAY}T11:00:00.000Z`), endsAt: new Date(`${FRIDAY}T13:00:00.000Z`) });
    await approve(h, await layout(h, 1100, [wedding]));
    const [cover] = await printedDay(h);
    expect(cover).toContain("2 events · 2 rooms · 1,250 guests · guests not set for 1 event");
    expect(cover).toContain("1,200 expected");
    expect(cover).toContain("This layout was approved with 1,100.");
  }, 60_000);

  describe("the handoff pack", () => {
    const compile = (h: House, configId: string, eventId: string | null) =>
      compileOpsHandoffPackFromConfiguration(db, { configId, eventId, actorUserId: h.userId, clientNotes: null });
    const bodyOf = async (packId: string): Promise<string | undefined> =>
      (await db.select({ body: schema.beoDocuments.body }).from(schema.beoDocuments).where(eq(schema.beoDocuments.handoffPackId, packId)))[0]?.body;

    it("is written with the numbers of the moment it is made, comes out the same with no change, and is left as it is when they change", async () => {
      const h = await house();
      const eventId = await event(h, { guestCount: 126, headcountSetFor: 130 });
      await book(h, eventId);
      const configId = await layout(h, 120, [eventId]);
      await approve(h, configId);

      const first = await compile(h, configId, eventId);
      const body = first.bundle.beoDocument.body;
      expect(body).toContain("Guests when this pack was made: Set for 130 · 126 expected. This layout was approved with 120.");
      expect(await compile(h, configId, eventId)).toMatchObject({ created: false, bundle: { pack: { id: first.bundle.pack.id } } });

      await setNumbers(h, eventId, { headcountSetFor: 140 });
      const second = await compile(h, configId, eventId);
      expect(second.created).toBe(true);
      expect(second.bundle.beoDocument.body).toContain("Guests when this pack was made: Set for 140 · 126 expected.");
      expect(await bodyOf(first.bundle.pack.id)).toBe(body);
      const digest = (text: string): string | undefined => /Compiler digest: ([0-9a-f]{64})\./u.exec(text)?.[1];
      expect(digest(body)).toBeDefined();
      expect(digest(second.bundle.beoDocument.body)).not.toBe(digest(body));
    });

    it("says the layout's own number as the layout's when it is made for no event, and that nobody gave one where nobody did", async () => {
      const h = await house();
      const drawn = await layout(h, 120, []);
      await approve(h, drawn);
      expect((await compile(h, drawn, null)).bundle.beoDocument.body).toContain("Guests when this pack was made: Layout for 120.");
      const eventId = await event(h);
      const blank = await layout(h, 0, [eventId]);
      await approve(h, blank);
      expect((await compile(h, blank, eventId)).bundle.beoDocument.body).toContain("Guests when this pack was made: Guests not set.");
    });
  }, 60_000);
});
