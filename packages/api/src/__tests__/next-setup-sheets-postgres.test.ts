import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextSetupSheetsSchema, type NextSetupSheets } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { nextSetupSheetRoutes } from "../routes/next-setup-sheets.js";
import { assembleDay, listDayUses, loadDayVenue } from "../services/hallkeeper-day-data.js";
import { resolveTiming } from "../services/hallkeeper-sheet-v2-data.js";
import { NEXT_SHEETS_BOOKING_CEILING, nextSetupSheets } from "../services/next-setup-sheets.js";
import { weddingSheet } from "./fixtures/hallkeeper-sheet-fixtures.js";
import { insertApprovedLayout, insertLayout, linkLayout } from "./helpers/crowded-day-layouts.js";

// ---------------------------------------------------------------------------
// The venue's next approved setup sheets, read from migrated PostgreSQL: which
// bookings are listed on which days, which layouts are a booking's own, and
// who may ask.
//
// Opt-in only, on the disposable platform database; never reads DATABASE_URL
// or .env. Every row has a fresh id, so the suite shares the database.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("The next setup sheets tests require the explicitly owned disposable platform database");
  }
}

const HOUR = 3_600_000;
// Monday 16 November 2026, twenty to ten in the morning, in Glasgow.
const MONDAY = new Date("2026-11-16T09:40:00.000Z");

describe.skipIf(target === undefined)("the next setup sheets on disposable PostgreSQL", () => {
  let pool: Pool;
  let db: Database;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, application_name: `next-sheets-${randomUUID()}`, max: 4,
      options: "-c statement_timeout=20000 -c lock_timeout=8000" });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
  });
  afterAll(async () => { await pool?.end(); });

  interface Evening {
    readonly title: string;
    readonly from: string;
    readonly to: string;
    readonly roomId?: string;
    /** Approved unless it says otherwise. */
    readonly layout?: "approved" | "draft" | "none";
    readonly eventId?: string;
    readonly event?: Partial<typeof schema.events.$inferInsert>;
    readonly booking?: Partial<typeof schema.bookings.$inferInsert>;
  }

  /** A venue of its own with three rooms, whose day begins at `boundaryHour`; with none it has no settings. */
  async function house(boundaryHour?: number) {
    const venueId = randomUUID(), saloon = randomUUID(), gallery = randomUUID(), library = randomUUID(), userId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY next sheets", slug: `next-${venueId}`, address: "Disposable fixture" });
    if (boundaryHour !== undefined) await db.insert(schema.venueSettings).values({ venueId, dayBoundaryHour: boundaryHour, requestEscalationSeconds: 120 });
    const floorPlanOutline = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    await db.insert(schema.spaces).values([
      { id: saloon, venueId, name: "Saloon", slug: `saloon-${saloon}`, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline, sortOrder: 0 },
      { id: gallery, venueId, name: "Gallery", slug: `gallery-${gallery}`, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline, sortOrder: 1 },
      { id: library, venueId, name: "Library", slug: `library-${library}`, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline, sortOrder: 2 },
    ]);
    await db.insert(schema.users).values({ id: userId, venueId, name: "TEST ONLY manager", email: `${userId}@next.invalid`, role: "manager" });
    const event = async (values: Partial<typeof schema.events.$inferInsert> = {}): Promise<string> => {
      const id = randomUUID();
      await db.insert(schema.events).values({ id, venueId, createdBy: userId, name: "TEST ONLY event", status: "confirmed", ...values });
      return id;
    };
    const plan = async (eventId: string, name: string, state: "approved" | "draft" = "approved", roomId: string = saloon): Promise<string> => {
      const id = state === "approved"
        ? await insertApprovedLayout(db, { venueId, spaceId: roomId, approvedBy: userId, sheet: weddingSheet(), name })
        : await insertLayout(db, { venueId, spaceId: roomId, name });
      await linkLayout(db, eventId, id);
      return id;
    };
    const book = async (evening: Evening): Promise<{ readonly eventId: string; readonly bookingId: string; readonly configurationId: string | null }> => {
      const roomId = evening.roomId ?? saloon;
      const eventId = evening.eventId ?? await event(evening.event);
      const bookingId = randomUUID();
      await db.insert(schema.bookings).values({ id: bookingId, venueId, spaceId: roomId, eventId, kind: "ink", status: "active", title: evening.title,
        startsAt: new Date(evening.from), endsAt: new Date(evening.to), ...evening.booking });
      const layout = evening.layout ?? "approved";
      return { eventId, bookingId, configurationId: layout === "none" ? null : await plan(eventId, "TEST ONLY layout", layout, roomId) };
    };
    const next = async (now: Date = MONDAY): Promise<NextSetupSheets> => {
      const venue = await loadDayVenue(db, venueId);
      if (venue === null) throw new Error("The venue is there");
      return nextSetupSheets(db, venue, now);
    };
    const titles = async (now?: Date): Promise<string[]> => (await next(now)).sheets.map((sheet) => sheet.title);
    return { venueId, saloon, gallery, library, userId, event, plan, book, next, titles };
  }

  it("names each sheet with its booking, its room and its hours, soonest first", async () => {
    const h = await house(4);
    const lunch = await h.book({ title: "Guild lunch", from: "2026-11-21T13:00:00.000Z", to: "2026-11-21T16:00:00.000Z" });
    const wedding = await h.book({ title: "Sinclair wedding", roomId: h.gallery, from: "2026-11-17T17:00:00.000Z", to: "2026-11-18T00:30:00.000Z" });
    expect(await h.next()).toEqual({
      timeZone: "Europe/London",
      sheets: [
        { configurationId: wedding.configurationId, eventId: wedding.eventId, title: "Sinclair wedding", room: "Gallery", layout: null, startsAt: "2026-11-17T17:00:00.000Z", endsAt: "2026-11-18T00:30:00.000Z" },
        { configurationId: lunch.configurationId, eventId: lunch.eventId, title: "Guild lunch", room: "Saloon", layout: null, startsAt: "2026-11-21T13:00:00.000Z", endsAt: "2026-11-21T16:00:00.000Z" },
      ],
      more: 0,
    });
  });

  it("leaves out whatever is not a room held for an event that goes ahead with an approved sheet", async () => {
    const h = await house(4), other = await house(4);
    // An hour each: two bookings that hold one room are never at one time.
    let taken = 0;
    const slot = () => { taken += 1; return { from: new Date(MONDAY.getTime() + taken * HOUR).toISOString(), to: new Date(MONDAY.getTime() + (taken + 1) * HOUR).toISOString() }; };
    await h.book({ title: "Kept", ...slot() });
    await h.book({ title: "A hold", ...slot(), booking: { kind: "hold", rank: 1 } });
    await h.book({ title: "A prospect", ...slot(), booking: { kind: "prospect" } });
    await h.book({ title: "Cancelled booking", ...slot(), booking: { status: "cancelled" } });
    await h.book({ title: "Deleted booking", ...slot(), booking: { deletedAt: new Date() } });
    await h.book({ title: "Cancelled event", ...slot(), event: { status: "cancelled" } });
    await h.book({ title: "Lost event", ...slot(), event: { status: "lost" } });
    await h.book({ title: "Deleted event", ...slot(), event: { deletedAt: new Date() } });
    await h.book({ title: "Only a draft", ...slot(), layout: "draft" });
    await h.book({ title: "No layout", ...slot(), layout: "none" });
    await other.book({ title: "Another venue's", ...slot() });
    // Approved, but drawn for another room than the one that is booked.
    const elsewhere = await h.book({ title: "Another room's", ...slot(), layout: "none" });
    await h.plan(elsewhere.eventId, "The gallery's", "approved", h.gallery);
    // Taken back since it was approved: its last approved version is still on record.
    const redrawn = await h.book({ title: "Taken back", ...slot() });
    await db.update(schema.configurations).set({ reviewStatus: "draft", approvedAt: null, approvedBy: null }).where(eq(schema.configurations.id, redrawn.configurationId ?? ""));
    // Called approved with no version to show: its page would say that it cannot be shown.
    const empty = await h.book({ title: "No version", ...slot() });
    await db.delete(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.configurationId, empty.configurationId ?? ""));
    // ...nor with one that is only waiting to be approved.
    const waiting = await h.book({ title: "Version waiting", ...slot() });
    await db.delete(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.configurationId, waiting.configurationId ?? ""));
    await db.insert(schema.configurationSheetSnapshots).values({ configurationId: waiting.configurationId ?? "", version: 4, payload: weddingSheet(), sourceHash: "a".repeat(64), createdBy: h.userId });
    expect(await h.titles()).toEqual(["Kept"]);
    expect(await other.titles()).toEqual(["Another venue's"]);
  }, 60_000);

  it("keeps an event until the minute it is over, last night's past midnight too", async () => {
    const h = await house(4);
    await h.book({ title: "Breakfast", from: "2026-11-16T07:00:00.000Z", to: "2026-11-16T08:40:00.000Z" });
    await h.book({ title: "Last night's wedding", from: "2026-11-15T17:00:00.000Z", to: "2026-11-16T01:00:00.000Z" });
    await h.book({ title: "Conference", from: "2026-11-16T09:00:00.000Z", to: "2026-11-16T17:00:00.000Z" });
    // Breakfast ended an hour ago.
    expect(await h.titles()).toEqual(["Conference"]);
    expect(await h.titles(new Date("2026-11-16T00:30:00.000Z"))).toEqual(["Last night's wedding", "Breakfast", "Conference"]);
    expect(await h.titles(new Date("2026-11-16T00:59:59.999Z"))).toContain("Last night's wedding");
    expect(await h.titles(new Date("2026-11-16T01:00:00.000Z"))).not.toContain("Last night's wedding");
  });

  it("looks seven of the venue's days ahead and not into the eighth", async () => {
    const h = await house(4);
    // Begun before the venue's own hour and mostly over by then: the night before's, as the day's print has it.
    await h.book({ title: "Sunday night", from: "2026-11-23T03:30:00.000Z", to: "2026-11-23T04:15:00.000Z" });
    await h.book({ title: "Next Monday", roomId: h.gallery, from: "2026-11-23T04:00:00.000Z", to: "2026-11-23T10:00:00.000Z" });
    // The whole of next Monday, from midnight: begun before the venue's own hour, and that day's all the same.
    await h.book({ title: "Craft fair", roomId: h.library, from: "2026-11-23T00:00:00.000Z", to: "2026-11-23T23:59:00.000Z" });
    expect(await h.titles()).toEqual(["Sunday night"]);
    // At 03:59 on Tuesday it is still the venue's Monday; from 04:00 the eighth day is the seventh.
    expect(await h.titles(new Date("2026-11-17T03:59:00.000Z"))).toEqual(["Sunday night"]);
    expect(await h.titles(new Date("2026-11-17T04:00:00.000Z"))).toEqual(["Craft fair", "Sunday night", "Next Monday"]);
    // A venue that has set no hour of its own begins its day at midnight.
    const unset = await house();
    await unset.book({ title: "Before midnight", from: "2026-11-22T23:59:00.000Z", to: "2026-11-23T01:00:00.000Z" });
    await unset.book({ title: "After midnight", roomId: unset.gallery, from: "2026-11-23T00:00:00.000Z", to: "2026-11-23T01:00:00.000Z" });
    expect(await unset.titles()).toEqual(["Before midnight"]);
  });

  it("counts the days on the venue's clock across the change to summer time", async () => {
    // Glasgow's clocks go forward on Sunday 28 March 2027: 04:00 on Thursday 1 April is 03:00 in UTC.
    const h = await house(4);
    const thursday = new Date("2027-03-25T12:00:00.000Z");
    await h.book({ title: "The seventh night", from: "2027-04-01T02:30:00.000Z", to: "2027-04-01T03:15:00.000Z" });
    await h.book({ title: "The eighth day", roomId: h.gallery, from: "2027-04-01T03:00:00.000Z", to: "2027-04-01T09:00:00.000Z" });
    expect(await h.titles(thursday)).toEqual(["The seventh night"]);
    // They go back on Sunday 25 October 2026: those seven days are an hour longer than seven times twenty-four.
    const longer = await house(4);
    await longer.book({ title: "The last hour", from: "2026-10-29T03:15:00.000Z", to: "2026-10-29T03:50:00.000Z" });
    expect(await longer.titles(new Date("2026-10-22T03:00:00.000Z"))).toEqual(["The last hour"]);
  });

  it("names every approved layout of a booking, as the day's print has every one, and tells them apart", async () => {
    const h = await house(4);
    const { eventId } = await h.book({ title: "Morrison wedding", from: "2026-11-20T12:00:00.000Z", to: "2026-11-20T23:00:00.000Z", layout: "none" });
    const dinner = await h.plan(eventId, "Dinner");
    const ceremony = await h.plan(eventId, "Ceremony");
    await h.plan(eventId, "An idea", "draft");
    const { sheets } = await h.next();
    expect(sheets.map(({ configurationId, layout }) => [configurationId, layout])).toEqual([[ceremony, "Ceremony"], [dinner, "Dinner"]]);
    const venue = await loadDayVenue(db, h.venueId);
    if (venue === null) throw new Error("The venue is there");
    const day = await assembleDay(db, await listDayUses(db, venue, "2026-11-20"), "https://day.example", MONDAY);
    const approved = day.uses.flatMap((use) => use.sheets?.printed ?? []).filter((sheet) => sheet.approval !== null);
    expect(sheets.map((sheet) => sheet.configurationId)).toEqual(approved.map((sheet) => sheet.config.id));
    // A draft beside one approved sheet is no reason to name it.
    await db.update(schema.configurations).set({ reviewStatus: "draft", approvedAt: null, approvedBy: null }).where(eq(schema.configurations.id, dinner));
    expect((await h.next()).sheets.map(({ configurationId, layout }) => [configurationId, layout])).toEqual([[ceremony, null]]);
  }, 60_000);

  it("lists a sheet once, for the booking whose hours its page opens with", async () => {
    const h = await house(4);
    const lunch = await h.book({ title: "Lunch", from: "2026-11-16T12:00:00.000Z", to: "2026-11-16T14:00:00.000Z" });
    await h.book({ title: "Dinner", eventId: lunch.eventId, layout: "none", from: "2026-11-16T18:00:00.000Z", to: "2026-11-16T23:00:00.000Z" });
    for (const [now, title] of [[MONDAY, "Lunch"], [new Date("2026-11-16T14:00:00.000Z"), "Dinner"]] as const) {
      const { sheets } = await h.next(now);
      expect(sheets.map((sheet) => sheet.title)).toEqual([title]);
      const opened = await resolveTiming(db, { id: lunch.configurationId ?? "", spaceId: h.saloon, venueId: h.venueId }, lunch.eventId, now);
      expect(opened?.eventStart).toBe(sheets[0]?.startsAt);
    }
    // One layout for two events is two sheets: each has numbers, checks and changes of its own.
    const second = await h.book({ title: "Its sister event", layout: "none", from: "2026-11-17T12:00:00.000Z", to: "2026-11-17T14:00:00.000Z" });
    await linkLayout(db, second.eventId, lunch.configurationId ?? "");
    expect((await h.next()).sheets.map((sheet) => [sheet.title, sheet.configurationId, sheet.eventId])).toEqual([
      ["Lunch", lunch.configurationId, lunch.eventId], ["Its sister event", lunch.configurationId, second.eventId],
    ]);
  });

  it("names five and counts the rest, with names of a length that fits", async () => {
    const h = await house(4);
    const long = "Ó".repeat(200);
    await h.book({ title: long, from: "2026-11-16T10:00:00.000Z", to: "2026-11-16T11:00:00.000Z" });
    // Stored without a title, it is called what the Day Board calls it.
    await h.book({ title: "  ", event: { name: "The archivists' supper" }, from: "2026-11-16T12:00:00.000Z", to: "2026-11-16T13:00:00.000Z" });
    for (let day = 17; day < 23; day += 1) await h.book({ title: `Day ${String(day)}`, from: `2026-11-${String(day)}T12:00:00.000Z`, to: `2026-11-${String(day)}T14:00:00.000Z` });
    const { sheets, more } = await h.next();
    expect(sheets.map((sheet) => sheet.title)).toEqual([`${"Ó".repeat(119)}…`, "The archivists' supper", "Day 17", "Day 18", "Day 19"]);
    expect(more).toBe(3);
  });

  it("asks as much of the database for a full week as for an empty one, and says when it did not count", async () => {
    const h = await house(4);
    const ask = async (): Promise<{ readonly answer: NextSetupSheets; readonly reads: number }> => {
      const reads = vi.spyOn(pool, "query");
      try { return { answer: await h.next(), reads: reads.mock.calls.length }; } finally { reads.mockRestore(); }
    };
    const { eventId } = await h.book({ title: "The first", from: "2026-11-16T10:00:00.000Z", to: "2026-11-16T11:00:00.000Z" });
    const one = await ask();
    expect(one.answer.more).toBe(0);
    // Five: the venue with its hour, its bookings, and the three ways that a layout is an event's.
    expect(one.reads).toBe(5);
    await db.insert(schema.bookings).values(Array.from({ length: NEXT_SHEETS_BOOKING_CEILING }, (_, index) => ({
      venueId: h.venueId, spaceId: h.gallery, eventId, kind: "ink" as const, status: "active" as const, title: "Another",
      startsAt: new Date(MONDAY.getTime() + (index + 1) * 60_000), endsAt: new Date(MONDAY.getTime() + (index + 2) * 60_000),
    })));
    const full = await ask();
    expect(full.reads).toBe(5);
    expect(full.answer.sheets).toHaveLength(1);
    expect(full.answer.more).toBeNull();
    // What another venue has in its week takes nothing from this one's.
    const quiet = await house(4);
    await quiet.book({ title: "The only one", from: "2026-11-16T10:00:00.000Z", to: "2026-11-16T11:00:00.000Z" });
    expect(await quiet.next()).toMatchObject({ sheets: [{ title: "The only one" }], more: 0 });
  });

  describe("GET /hallkeeper/venues/:venueId/next-sheets", () => {
    let server: FastifyInstance;
    beforeAll(async () => {
      server = Fastify();
      await server.register(nextSetupSheetRoutes, { db, prefix: "/hallkeeper" });
      await server.ready();
    });
    afterAll(async () => { await server.close(); });

    const as = (role: string, venueId: string | null, platformRole = "none") => {
      const id = randomUUID();
      return { authorization: `Bearer ${JSON.stringify({ id, email: `${id}@next.invalid`, name: "TEST ONLY", role, venueId, platformRole })}` };
    };
    const ask = (venueId: string, headers: Record<string, string>) => server.inject({ method: "GET", url: `/hallkeeper/venues/${venueId}/next-sheets`, headers });

    it("answers whoever may open the venue's sheets, and nobody else", async () => {
      const h = await house(4), other = await house(4);
      const soon = Date.now() + HOUR;
      const { configurationId } = await h.book({ title: "Tonight", from: new Date(soon).toISOString(), to: new Date(soon + HOUR).toISOString() });
      for (const role of ["admin", "manager", "staff", "hallkeeper"]) {
        const response = await ask(h.venueId, as(role, h.venueId));
        expect(response.statusCode, role).toBe(200);
        expect(response.headers["cache-control"]).toBe("private, no-store");
        expect(NextSetupSheetsSchema.parse(response.json<{ data: unknown }>().data).sheets.map((sheet) => sheet.configurationId), role).toEqual([configurationId]);
      }
      expect((await ask(h.venueId, as("client", null, "admin"))).statusCode).toBe(200);
      const outside: readonly (readonly [string, Record<string, string>])[] = [
        ["sales", as("sales", h.venueId)], ["a planner", as("planner", h.venueId)], ["a client", as("client", h.venueId)],
        ...["admin", "manager", "staff", "hallkeeper"].map((role) => [`another venue's ${role}`, as(role, other.venueId)] as const),
        ["a manager of no venue", as("manager", null)],
      ];
      const refusals = new Set<string>();
      for (const [who, headers] of outside) for (const venueId of [h.venueId, randomUUID()]) {
        const response = await ask(venueId, headers);
        expect(response.statusCode, who).toBe(403);
        refusals.add(response.body);
      }
      // The same words whether or not there is such a venue.
      expect(refusals.size).toBe(1);
      expect((await ask(h.venueId, {})).statusCode).toBe(401);
    });

    it("says that a venue is not there, or is not one, to those who may ask of any", async () => {
      const platform = as("client", null, "admin");
      expect((await ask(randomUUID(), platform)).json()).toMatchObject({ code: "VENUE_NOT_FOUND" });
      expect((await ask("not-a-venue", platform)).statusCode).toBe(400);
    });
  });
});
