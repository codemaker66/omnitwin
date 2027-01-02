import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { renderMetrics } from "../observability/metrics.js";
import { hallkeeperDaySheetRoutes, type HallkeeperDaySheetOptions } from "../routes/hallkeeper-day-sheet.js";
import { DAY_BOOKING_CEILING, assembleDay, listDayUses, loadDayVenue, type DayListing, type DayVenue } from "../services/hallkeeper-day-data.js";
import { boardOf, cardsOf, sheetsInOrder } from "../services/hallkeeper-day-facts.js";
import { assembleSheetDataV2 } from "../services/hallkeeper-sheet-v2-data.js";
import { printedHoursMark, resolveSheetPaperCheck } from "../services/sheet-paper-check.js";
import { seedCrowdedDay, type SeededCrowdedDay } from "../test-support/crowded-day-seed.js";
import { CROWDED_BREAKFAST_TITLE, CROWDED_DATE, CROWDED_EXHIBITION_TITLE } from "./fixtures/hallkeeper-day-fixtures.js";
import { weddingSheet } from "./fixtures/hallkeeper-sheet-fixtures.js";
import {
  DRAFT_TITLE,
  FROZEN_TITLE,
  NO_LAYOUT_BOOKING_TITLE,
  VARIANT_TITLE,
  insertApprovedLayout,
  insertLayout,
  linkLayout,
  seedCrowdedDayLayouts,
  type CrowdedDayLayouts,
} from "./helpers/crowded-day-layouts.js";
import { pdfPages, pdfText, plainSpaces } from "./helpers/pdf-text.js";
import { queryOf } from "./helpers/sheet-paper-reading.js";

// The real module, its calls recorded: a day too large is refused before any sheet is read.
vi.mock("../services/hallkeeper-sheet-v2-data.js", { spy: true });
// The real module, so that one test can hold the listing while the reader leaves.
vi.mock("../services/hallkeeper-day-data.js", { spy: true });

// ---------------------------------------------------------------------------
// The day's PDF read from migrated PostgreSQL: which bookings a venue's day
// holds, which layouts are each booking's own, and each booking's own times.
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
    throw new Error("The day's PDF tests require the explicitly owned disposable platform database");
  }
}

const BASE = "https://day.example";
const PRINTED = new Date("2026-11-14T07:42:00.000Z");
const HOUR = 3_600_000;

describe.skipIf(target === undefined)("the day's PDF on disposable PostgreSQL", () => {
  let pool: Pool;
  let db: Database;
  let seeded: SeededCrowdedDay;
  let layouts: CrowdedDayLayouts;
  let crowdedVenue: DayVenue;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, application_name: `hallkeeper-day-${randomUUID()}`, max: 3,
      options: "-c statement_timeout=20000 -c lock_timeout=8000" });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    seeded = await seedCrowdedDay(db, CROWDED_DATE);
    layouts = await seedCrowdedDayLayouts(db, seeded);
    crowdedVenue = await venueOf(seeded.venueId);
  }, 60_000);
  afterAll(async () => { await pool?.end(); });

  async function venueOf(venueId: string): Promise<DayVenue> {
    const venue = await loadDayVenue(db, venueId);
    if (venue === null) throw new Error("The venue is there");
    return venue;
  }

  const titles = (listing: DayListing): string[] => listing.uses.map((use) => use.booking.title);
  const useNamed = (listing: DayListing, title: string) => {
    const use = listing.uses.find((candidate) => candidate.booking.title === title);
    if (use === undefined) throw new Error(`${title} is not on the day`);
    return use;
  };

  interface BookingInput {
    readonly title: string;
    readonly from: string;
    readonly to: string;
    readonly spaceId?: string;
    readonly kind?: (typeof schema.bookings.$inferInsert)["kind"];
    readonly status?: (typeof schema.bookings.$inferInsert)["status"];
    readonly deletedAt?: Date;
    /** An event of its own when not given; null for none. */
    readonly eventId?: string | null;
  }

  /** A venue of its own with one room; its day begins at `boundaryHour`, or it has no settings row. */
  async function smallVenue(options: { readonly boundaryHour?: number; readonly timezone?: string } = {}) {
    const venueId = randomUUID(); const roomId = randomUUID(); const otherRoomId = randomUUID(); const userId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY day venue", slug: `day-${venueId}`, address: "Disposable fixture", ...(options.timezone === undefined ? {} : { timezone: options.timezone }) });
    if (options.boundaryHour !== undefined) await db.insert(schema.venueSettings).values({ venueId, dayBoundaryHour: options.boundaryHour, requestEscalationSeconds: 120 });
    const outline = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    await db.insert(schema.spaces).values([
      { id: roomId, venueId, name: "Saloon", slug: `saloon-${roomId}`, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: outline, sortOrder: 0 },
      { id: otherRoomId, venueId, name: "Gallery", slug: `gallery-${otherRoomId}`, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: outline, sortOrder: 1 },
    ]);
    await db.insert(schema.users).values({ id: userId, venueId, name: "TEST ONLY hallkeeper", email: `${userId}@day.invalid`, role: "hallkeeper" });
    const event = async (values: Partial<typeof schema.events.$inferInsert> = {}): Promise<string> => {
      const id = randomUUID();
      await db.insert(schema.events).values({ id, venueId, createdBy: userId, name: "TEST ONLY event", ...values });
      return id;
    };
    const book = async (input: BookingInput): Promise<{ readonly bookingId: string; readonly eventId: string | null }> => {
      const bookingId = randomUUID();
      const eventId = input.eventId === undefined ? await event() : input.eventId;
      await db.insert(schema.bookings).values({
        id: bookingId, venueId, spaceId: input.spaceId ?? roomId, eventId, kind: input.kind ?? "ink", status: input.status ?? "active",
        title: input.title, startsAt: new Date(input.from), endsAt: new Date(input.to), deletedAt: input.deletedAt ?? null,
        ...(input.kind === "hold" ? { rank: 1 } : {}),
      });
      return { bookingId, eventId };
    };
    return { venue: await venueOf(venueId), venueId, roomId, otherRoomId, userId, event, book };
  }

  it("lists the crowded day as the Diary holds it: today's bookings, and what began earlier", async () => {
    const listing = await listDayUses(db, crowdedVenue, CROWDED_DATE);
    const today = seeded.day.calendar.entries.flatMap((entry) => (entry.entryType === "booking" && entry.title !== CROWDED_EXHIBITION_TITLE ? [entry.title] : []));
    expect(today).toHaveLength(20);
    expect(listing.uses.filter((use) => !use.continues).map((use) => use.booking.title).sort()).toEqual([...today].sort());
    expect(listing.uses.filter((use) => use.continues).map((use) => use.booking.title)).toEqual([CROWDED_EXHIBITION_TITLE]);
    expect(useNamed(listing, CROWDED_EXHIBITION_TITLE).layouts).toBeNull();
    expect(listing.overCeiling).toBe(false);
  });

  it("leaves out what the Day Board leaves out, and every other venue's bookings", async () => {
    const own = await smallVenue({ boundaryHour: 4 });
    const other = await smallVenue({ boundaryHour: 4 });
    const at = { from: "2026-11-14T12:00:00Z", to: "2026-11-14T14:00:00Z" };
    await own.book({ title: "Kept", ...at });
    await own.book({ title: "Prospect", kind: "prospect", ...at });
    await own.book({ title: "Released", kind: "hold", status: "released", ...at });
    await own.book({ title: "Cancelled", status: "cancelled", ...at });
    await own.book({ title: "Deleted", deletedAt: new Date(), ...at });
    await other.book({ title: "Another venue's", ...at });
    expect(titles(await listDayUses(db, own.venue, CROWDED_DATE))).toEqual(["Kept"]);
  });

  it("begins the day at the venue's own hour, across a clock change, and at midnight for a venue with no settings", async () => {
    // Sunday 25 October 2026: the clocks go back at 02:00 BST, so 04:00 is GMT.
    const four = await smallVenue({ boundaryHour: 4 });
    await four.book({ title: "03:59", from: "2026-10-25T03:59:00Z", to: "2026-10-25T04:00:00Z" });
    await four.book({ title: "04:00", from: "2026-10-25T04:00:00Z", to: "2026-10-25T06:00:00Z" });
    const saturday = await listDayUses(db, four.venue, "2026-10-24");
    expect(titles(saturday)).toEqual(["03:59"]);
    expect(saturday.window.endMs - saturday.window.startMs).toBe(25 * HOUR);
    expect(titles(await listDayUses(db, four.venue, "2026-10-25"))).toEqual(["04:00"]);

    const early = { from: "2026-11-14T05:30:00Z", to: "2026-11-14T05:59:00Z" };
    const six = await smallVenue({ boundaryHour: 6 });
    await six.book({ title: "Before six", ...early });
    expect(titles(await listDayUses(db, six.venue, "2026-11-13"))).toEqual(["Before six"]);
    expect(titles(await listDayUses(db, six.venue, "2026-11-14"))).toEqual([]);
    const unset = await smallVenue();
    await unset.book({ title: "Half past midnight", from: "2026-11-14T00:30:00Z", to: "2026-11-14T01:30:00Z" });
    expect(titles(await listDayUses(db, unset.venue, "2026-11-14"))).toEqual(["Half past midnight"]);
    expect(titles(await listDayUses(db, unset.venue, "2026-11-13"))).toEqual([]);
  });

  it("gives a hire of the whole day, from midnight, to its own date with its layout, and to no other", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    const eventId = await small.event();
    await linkLayout(db, eventId, await insertLayout(db, { venueId: small.venueId, spaceId: small.roomId, name: "Stands" }));
    await small.book({ title: "Craft fair", eventId, from: "2026-11-14T00:00:00Z", to: "2026-11-14T23:59:00Z" });
    const own = await listDayUses(db, small.venue, CROWDED_DATE);
    expect(own.uses.map((use) => [use.booking.title, use.continues, use.layouts?.length])).toEqual([["Craft fair", false, 1]]);
    for (const date of ["2026-11-13", "2026-11-15"]) expect(titles(await listDayUses(db, small.venue, date)), date).toEqual([]);
  });

  it("lists what an event needs a room for with no booking there that day, as the Day Board's cards do", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    const other = await smallVenue({ boundaryHour: 4 });
    const phase = async (eventId: string, name: string, hour: string, spaceId = small.roomId): Promise<void> => {
      await db.insert(schema.eventPhases).values({ eventId, spaceId, name, sortOrder: 0, startsAt: new Date(`2026-11-14T${hour}:00:00Z`), durationMinutes: 120 });
    };
    const tomorrow = { from: "2026-11-15T12:00:00Z", to: "2026-11-15T23:00:00Z" };
    const wedding = await small.event({ name: "Campbell–Rao wedding" });
    await small.book({ title: "Wedding", eventId: wedding, ...tomorrow });
    await phase(wedding, "Setup ", "18");
    const held = await small.event({ name: "Autumn supper" });
    await small.book({ title: "Supper", eventId: held, kind: "hold", ...tomorrow });
    await phase(held, "Deliveries", "20");
    // Booked today in the Saloon, with drinks in the Gallery: its own set-up goes with the booking.
    const today = await small.event({ name: "Guild lunch" });
    await small.book({ title: "Guild lunch", eventId: today, from: "2026-11-14T12:00:00Z", to: "2026-11-14T15:00:00Z" });
    await phase(today, "Setup", "10");
    await phase(today, "Drinks", "11", small.otherRoomId);
    // None of these needs a room: a prospect, an option let go, a cancelled event, another venue's.
    await phase(await small.event(), "Prospect's", "09");
    const released = await small.event();
    await small.book({ title: "Let go", eventId: released, kind: "hold", status: "released", ...tomorrow });
    await phase(released, "Let go's", "09");
    const cancelled = await small.event({ status: "cancelled" });
    await small.book({ title: "Cancelled", eventId: cancelled, from: "2026-11-16T12:00:00Z", to: "2026-11-16T23:00:00Z" });
    await phase(cancelled, "Cancelled's", "09");
    const elsewhere = await other.event();
    await other.book({ title: "Elsewhere", eventId: elsewhere, ...tomorrow });
    await phase(elsewhere, "Elsewhere's", "09", other.roomId);

    const listing = await listDayUses(db, small.venue, CROWDED_DATE);
    expect(listing.uses.filter((use) => use.booking.kind === "work").map((use) => [use.booking.room.name, use.booking.title, use.work, use.layouts])).toEqual([
      ["Gallery", "Guild lunch", { name: "Drinks", provisional: false }, null],
      ["Saloon", "Campbell–Rao wedding", { name: "Setup", provisional: false }, null],
      ["Saloon", "Autumn supper", { name: "Deliveries", provisional: true }, null],
    ]);
    expect(listing.uses).toHaveLength(4);
    const day = await assembleDay(db, listing, BASE, PRINTED);
    expect(cardsOf(day).map((card) => card.title)).toEqual(["Guild lunch"]);
    expect(boardOf(day).rows.flatMap((row) => row.lanes.flat()).map((block) => block.label))
      .toEqual(["Guild lunch", "Setup · Campbell–Rao wedding", "Provisional · Deliveries · Autumn supper", "Drinks · Guild lunch"]);
  });

  it("prints no layout whose variant was archived, though the event is still linked to it", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    const { eventId } = await small.book({ title: "Dinner", from: "2026-11-14T18:00:00Z", to: "2026-11-14T23:00:00Z" });
    if (eventId === null) throw new Error("The dinner has its event");
    for (const status of ["archived", "candidate"] as const) {
      const configurationId = await insertLayout(db, { venueId: small.venueId, spaceId: small.roomId, name: status });
      const layoutVariantId = randomUUID();
      await db.insert(schema.layoutVariants).values({ id: layoutVariantId, eventId, configurationId, name: status, status });
      await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId, layoutVariantId, linkType: "source_configuration" });
    }
    expect((await listDayUses(db, small.venue, CROWDED_DATE)).uses[0]?.layouts?.map((layout) => layout.name)).toEqual(["candidate"]);
  });

  it("finds each booking's layouts in its own room only: linked, a live variant, or the plan last frozen onto its phase", async () => {
    const listing = await listDayUses(db, crowdedVenue, CROWDED_DATE);
    const idsOf = (title: string) => useNamed(listing, title).layouts?.map((layout) => layout.id);
    for (const title of [CROWDED_BREAKFAST_TITLE, DRAFT_TITLE, VARIANT_TITLE, FROZEN_TITLE]) expect(idsOf(title), title).toEqual([layouts.layoutOf(title)]);
    expect(idsOf(NO_LAYOUT_BOOKING_TITLE)).toEqual([]);
    // One wedding in three rooms: each room's own layout, never the event's three.
    const wedding = listing.uses.filter((use) => use.booking.title.startsWith("Morrison"));
    expect(wedding.map((use) => use.layouts?.length)).toEqual([1, 1, 1]);
    const listed = listing.uses.flatMap((use) => use.layouts ?? []).map((layout) => layout.id);
    expect(new Set(listed).size).toBe(listed.length);
    for (const [why, id] of Object.entries(layouts.never)) expect(listed, why).not.toContain(id);
  });

  it("counts the sheets before assembling any, and prints as many, each with the day's minute, clock and own paper check", async () => {
    const listing = await listDayUses(db, crowdedVenue, CROWDED_DATE);
    expect(listing.sheetCount).toBe(16);
    const day = await assembleDay(db, listing, BASE, PRINTED);
    const printed = day.uses.flatMap((use) => use.sheets?.printed ?? []);
    expect(printed).toHaveLength(16);
    expect(new Set(printed.map((sheet) => sheet.generatedAt))).toEqual(new Set([PRINTED.toISOString()]));
    expect(new Set(printed.map((sheet) => sheet.paperCheck?.url)).size).toBe(16);
    for (const sheet of printed) expect(sheet.paperCheck?.url).toMatch(/^https:\/\/day\.example\//u);
    const portraits = day.uses.find((use) => use.booking.title === FROZEN_TITLE);
    expect(portraits?.sheets?.printed[0]?.timing?.eventStart).toBe(portraits?.booking.startsAt);
    // In time order, each with the times its booking gives it.
    const starts = day.uses.map((use) => Date.parse(use.booking.startsAt));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it("gives an event's two bookings in one room their own times, where a sheet opened by itself goes by the clock", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    const eventId = await small.event();
    const layoutId = await insertLayout(db, { venueId: small.venueId, spaceId: small.roomId, name: "Lunch and dinner" });
    await linkLayout(db, eventId, layoutId);
    // Far ahead, so that the clock's choice for the sheet by itself is the first of the two.
    const date = "2099-11-21";
    const at = (time: string) => `${date}T${time}:00.000Z`;
    await small.book({ title: "Lunch", eventId, from: at("12:00"), to: at("14:00") });
    await small.book({ title: "Dinner", eventId, from: at("18:00"), to: at("23:00") });
    await db.insert(schema.eventPhases).values(["11:00", "17:00"].map((time, index) => (
      { eventId, spaceId: small.roomId, name: "Setup", sortOrder: index, startsAt: new Date(at(time)), durationMinutes: 60 }
    )));
    const day = await assembleDay(db, await listDayUses(db, small.venue, date), BASE, PRINTED);
    const timings = day.uses.map((use) => use.sheets?.printed[0]?.timing);
    expect(timings.map((timing) => timing?.eventStart)).toEqual([at("12:00"), at("18:00")]);
    expect(timings.map((timing) => timing?.setupBy)).toEqual([at("11:00"), at("17:00")]);
    const alone = (await assembleSheetDataV2(db, layoutId, BASE, eventId))?.payload.timing;
    expect([alone?.eventStart, alone?.setupBy]).toEqual([at("12:00"), at("11:00")]);
  });

  it("gives an event's two bookings in one room copies that are each right about their own hours", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    const eventId = await small.event();
    const layoutId = await insertApprovedLayout(db, { venueId: small.venueId, spaceId: small.roomId, approvedBy: small.userId, sheet: weddingSheet(), name: "Lunch and dinner" });
    await linkLayout(db, eventId, layoutId);
    // Far ahead, so that no clock chooses between the two.
    const date = "2099-11-21";
    const at = (time: string) => `${date}T${time}:00.000Z`;
    const { bookingId: lunchId } = await small.book({ title: "Lunch", eventId, from: at("12:00"), to: at("14:00") });
    await small.book({ title: "Dinner", eventId, from: at("18:00"), to: at("23:00") });
    const day = await assembleDay(db, await listDayUses(db, small.venue, date), BASE, PRINTED);
    const [lunch, dinner] = day.uses.map((use) => use.sheets?.printed[0]);
    if (lunch?.paperCheck === undefined || dinner?.paperCheck === undefined || lunch.timing === null || dinner.timing === null) throw new Error("Each booking prints its sheet, with its hours and its code");
    // One layout, one approved version, two copies: each code speaks for the hours on its own page.
    expect([lunch.timing.eventStart, dinner.timing.eventStart]).toEqual([at("12:00"), at("18:00")]);
    expect(new URL(lunch.paperCheck.url).searchParams.get("t")).toBe(printedHoursMark(layoutId, lunch.timing));
    expect(new URL(dinner.paperCheck.url).searchParams.get("t")).toBe(printedHoursMark(layoutId, dinner.timing));
    expect(lunch.paperCheck.url).not.toBe(dinner.paperCheck.url);
    const checks = () => Promise.all([lunch, dinner].map((sheet) => resolveSheetPaperCheck(db, queryOf(sheet.paperCheck?.url ?? ""))));
    expect(await checks()).toEqual([{ state: "current", version: 3, hours: "as_printed" }, { state: "current", version: 3, hours: "as_printed" }]);
    // Lunch moves half an hour: its own copy says so, and dinner's stands.
    await db.update(schema.bookings).set({ startsAt: new Date(at("12:30")) }).where(eq(schema.bookings.id, lunchId));
    expect(await checks()).toEqual([{ state: "current", version: 3, hours: "changed" }, { state: "current", version: 3, hours: "as_printed" }]);
  });

  it("reads the doors of a hire that starts with its set-up, with a layout and without one", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    const at = (time: string) => `2026-11-14T${time}:00.000Z`;
    const planned = await small.event();
    await linkLayout(db, planned, await insertLayout(db, { venueId: small.venueId, spaceId: small.roomId, name: "Dinner" }));
    await small.book({ title: "With a layout", eventId: planned, from: at("13:00"), to: at("18:00") });
    const bare = await small.event();
    await small.book({ title: "Without one", eventId: bare, spaceId: small.otherRoomId, from: at("13:00"), to: at("18:00") });
    await db.insert(schema.eventPhases).values([
      { eventId: planned, spaceId: small.roomId, templateKey: "arrival" as const, name: "Arrival", sortOrder: 0, startsAt: new Date(at("15:30")), durationMinutes: 30 },
      { eventId: bare, spaceId: small.otherRoomId, templateKey: "arrival" as const, name: "Arrival", sortOrder: 0, startsAt: new Date(at("15:30")), durationMinutes: 30 },
    ]);
    const day = await assembleDay(db, await listDayUses(db, small.venue, CROWDED_DATE), BASE, PRINTED);
    for (const card of cardsOf(day)) {
      expect([card.guestsIn.value, card.setupFrom?.text], card.title).toEqual(["15:30", "Setup from 13:00 · 2 h 30 min to set the room"]);
    }
  });

  it("names a damaged approved sheet instead of failing the day or printing its live edits", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    const eventId = await small.event();
    const damaged = await insertApprovedLayout(db, { venueId: small.venueId, spaceId: small.roomId, approvedBy: small.userId, sheet: weddingSheet(), name: "Round tables" });
    const sound = await insertApprovedLayout(db, { venueId: small.venueId, spaceId: small.roomId, approvedBy: small.userId, sheet: weddingSheet(), name: "Top table" });
    await linkLayout(db, eventId, damaged);
    await linkLayout(db, eventId, sound);
    await db.update(schema.configurations).set({ approvedAt: new Date("2026-11-12T09:00:00Z") }).where(eq(schema.configurations.id, damaged));
    await small.book({ title: "Dinner", eventId, from: "2026-11-14T18:00:00Z", to: "2026-11-14T23:00:00Z" });
    const day = await assembleDay(db, await listDayUses(db, small.venue, CROWDED_DATE), BASE, PRINTED);
    expect(day.uses[0]?.sheets?.unavailable).toEqual(["Round tables"]);
    expect(day.uses[0]?.sheets?.printed.map((sheet) => sheet.config.id)).toEqual([sound]);
  });

  it("leaves out a layout deleted between the list and the reading", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    const eventId = await small.event();
    const layoutId = await insertLayout(db, { venueId: small.venueId, spaceId: small.roomId, name: "Gone" });
    await linkLayout(db, eventId, layoutId);
    await small.book({ title: "Dinner", eventId, from: "2026-11-14T18:00:00Z", to: "2026-11-14T23:00:00Z" });
    const listing = await listDayUses(db, small.venue, CROWDED_DATE);
    expect(listing.sheetCount).toBe(1);
    await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, layoutId));
    expect((await assembleDay(db, listing, BASE, PRINTED)).uses[0]?.sheets).toEqual({ printed: [], unavailable: [] });
  });

  it("keeps a booking whose event was cancelled, lost or deleted on the board, with no sheet to print and no number of guests, and says which is not going ahead", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    for (const [title, values, hour] of [["Cancelled event", { status: "cancelled" }, "09"], ["Lost event", { status: "lost" }, "10"], ["Deleted event", { deletedAt: new Date() }, "12"]] as const) {
      const eventId = await small.event({ ...values, guestCount: 90, headcountSetFor: 96 });
      const layoutId = await insertLayout(db, { venueId: small.venueId, spaceId: small.roomId, name: title });
      await linkLayout(db, eventId, layoutId);
      await small.book({ title, eventId, from: `2026-11-14T${hour}:00:00Z`, to: `2026-11-14T${hour}:59:00Z` });
    }
    const listing = await listDayUses(db, small.venue, CROWDED_DATE);
    expect(listing.uses.map((use) => [use.booking.title, use.booking.eventId, use.layouts, use.booking.eventNotGoingAhead]))
      .toEqual([["Cancelled event", null, null, true], ["Lost event", null, null, true], ["Deleted event", null, null, false]]);
    expect(listing.uses.map((use) => use.numbers)).toEqual([null, null, null]);
    expect(listing.sheetCount).toBe(0);
    const day = await assembleDay(db, listing, BASE, PRINTED);
    expect(cardsOf(day)).toEqual([]);
    expect(boardOf(day).rows.flatMap((row) => row.lanes.flat()).map((block) => [block.label, block.notes.map((note) => note.text)]))
      .toEqual([["Cancelled event", ["No longer going ahead"]], ["Lost event", ["No longer going ahead"]], ["Deleted event", []]]);
  });

  it("names a booking stored without a title by its event, and says when nothing names it", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    await small.book({ title: "  ", eventId: await small.event({ name: "Fraser anniversary" }), from: "2026-11-14T09:00:00Z", to: "2026-11-14T10:00:00Z" });
    await small.book({ title: "", kind: "internal_block", eventId: null, from: "2026-11-14T12:00:00Z", to: "2026-11-14T13:00:00Z" });
    expect(titles(await listDayUses(db, small.venue, CROWDED_DATE))).toEqual(["Fraser anniversary", "No title entered"]);
  });

  it("reads the whole day of a venue with a blank clock on London's, its sheets included", async () => {
    const small = await smallVenue({ boundaryHour: 4, timezone: "" });
    expect(small.venue.timeZone).toBe("Europe/London");
    const eventId = await small.event();
    await linkLayout(db, eventId, await insertLayout(db, { venueId: small.venueId, spaceId: small.roomId, name: "Summer dinner" }));
    await small.book({ title: "Summer dinner", eventId, from: "2026-07-11T17:00:00Z", to: "2026-07-11T22:00:00Z" });
    const day = await assembleDay(db, await listDayUses(db, small.venue, "2026-07-11"), BASE, PRINTED);
    expect(day.uses[0]?.sheets?.printed[0]?.venue.timezone).toBe("Europe/London");
    expect(cardsOf(day)[0]?.guestsIn.value).toBe("18:00");
  });

  it("says when a day has more bookings than it is read for, and never lists part of one as the whole", async () => {
    const small = await smallVenue({ boundaryHour: 4 });
    await db.insert(schema.bookings).values(Array.from({ length: DAY_BOOKING_CEILING + 1 }, (_, index) => ({
      venueId: small.venueId, spaceId: small.roomId, kind: "internal_block" as const, status: "active" as const, title: `Block ${String(index)}`,
      startsAt: new Date(Date.parse("2026-11-14T08:00:00Z") + index * 60_000), endsAt: new Date(Date.parse("2026-11-14T08:01:00Z") + index * 60_000),
    })));
    expect((await listDayUses(db, small.venue, CROWDED_DATE)).overCeiling).toBe(true);
  });

  it("finds no day at a venue that is gone or never was", async () => {
    const small = await smallVenue();
    await db.update(schema.venues).set({ deletedAt: new Date() }).where(eq(schema.venues.id, small.venueId));
    expect(await loadDayVenue(db, small.venueId)).toBeNull();
    expect(await loadDayVenue(db, randomUUID())).toBeNull();
  });

  it("stops between reads once it is told to", async () => {
    const listing = await listDayUses(db, crowdedVenue, CROWDED_DATE);
    await expect(assembleDay(db, listing, BASE, PRINTED, AbortSignal.abort(new Error("closed")))).rejects.toThrow("closed");
  });

  describe("GET /hallkeeper/venues/:venueId/days/:date/sheet", () => {
    const servers: FastifyInstance[] = [];
    afterAll(async () => { await Promise.all(servers.map((server) => server.close())); });

    async function serverWith(options: Omit<HallkeeperDaySheetOptions, "db"> = {}): Promise<FastifyInstance> {
      const server = Fastify();
      await server.register(hallkeeperDaySheetRoutes, { db, prefix: "/hallkeeper", ...options });
      await server.ready();
      servers.push(server);
      return server;
    }
    const bearer = (role: string, venueId: string | null, platformRole?: string) => (
      { authorization: `Bearer ${JSON.stringify({ id: randomUUID(), email: "reader@day.invalid", role, venueId, ...(platformRole === undefined ? {} : { platformRole }) })}` }
    );
    const dayUrl = (venueId: string, date = CROWDED_DATE) => `/hallkeeper/venues/${venueId}/days/${date}/sheet`;

    it("serves the crowded day to the venue's hallkeeper as a private PDF: the cover, then each sheet in the day's order", async () => {
      const server = await serverWith();
      const headers = bearer("hallkeeper", seeded.venueId);
      const shown = await server.inject({ method: "GET", url: dayUrl(seeded.venueId), headers });
      expect(shown.statusCode).toBe(200);
      expect(shown.headers["content-type"]).toBe("application/pdf");
      expect(shown.headers["cache-control"]).toBe("private, no-store");
      expect(shown.headers["content-disposition"]).toBe("inline");
      expect(shown.headers["content-length"]).toBe(String(shown.rawPayload.length));
      const pages = pdfPages(shown.rawPayload).map((lines) => plainSpaces(lines.map((line) => line.text).join(" ")));
      expect(pages[0]).toContain("Saturday 14 November");
      // Each sheet's own layout is named on its first page, in the order the day has them.
      const day = await assembleDay(db, await listDayUses(db, crowdedVenue, CROWDED_DATE), BASE, PRINTED);
      const names = sheetsInOrder(day).map(({ sheet }) => plainSpaces(sheet.config.name));
      const covers = pages.filter((page) => page.includes("Cover 1 of ") || /Cover \d+ of \d+/u.test(page)).length;
      const firsts = names.map((name) => pages.findIndex((page, index) => index >= covers && page.includes(name.slice(0, 34))));
      expect(firsts).toHaveLength(16);
      expect(Math.min(...firsts)).toBe(covers);
      expect(firsts).toEqual([...firsts].sort((a, b) => a - b));
    }, 60_000);

    it("names a download after the venue and its day", async () => {
      const small = await smallVenue({ boundaryHour: 4 });
      const response = await (await serverWith()).inject({ method: "GET", url: `${dayUrl(small.venueId)}?download=true`, headers: bearer("hallkeeper", small.venueId) });
      expect(response.headers["content-disposition"]).toBe('attachment; filename="the-day-TEST-ONLY-day-venue-2026-11-14.pdf"');
    });

    it("prints a day with nothing booked as one page that says so", async () => {
      const small = await smallVenue({ boundaryHour: 4 });
      const response = await (await serverWith()).inject({ method: "GET", url: dayUrl(small.venueId), headers: bearer("staff", small.venueId) });
      expect(response.statusCode).toBe(200);
      expect(pdfPages(response.rawPayload)).toHaveLength(1);
      expect(plainSpaces(pdfText(response.rawPayload))).toMatch(/nothing (is )?booked/iu);
    });

    it("serves a platform admin, and refuses another venue's hallkeeper without a word of the day", async () => {
      const small = await smallVenue({ boundaryHour: 4 });
      const server = await serverWith();
      expect((await server.inject({ method: "GET", url: dayUrl(small.venueId), headers: bearer("admin", null, "admin") })).statusCode).toBe(200);
      const refused = await server.inject({ method: "GET", url: dayUrl(seeded.venueId), headers: bearer("hallkeeper", small.venueId) });
      expect([refused.statusCode, refused.json()]).toEqual([403, { error: "Insufficient permissions", code: "FORBIDDEN" }]);
    });

    it("refuses a day past the most it prints before reading any sheet, and counts them", async () => {
      const server = await serverWith({ maxSheets: 3 });
      vi.mocked(assembleSheetDataV2).mockClear();
      const response = await server.inject({ method: "GET", url: dayUrl(seeded.venueId), headers: bearer("manager", seeded.venueId) });
      expect(response.statusCode).toBe(422);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.json()).toEqual({
        error: "This day has 16 event sheets; the day’s PDF prints up to 3. Print each event’s sheet from the Day Board.",
        code: "DAY_TOO_LARGE", sheets: 16, cap: 3,
      });
      expect(vi.mocked(assembleSheetDataV2)).not.toHaveBeenCalled();
    });

    it("says when the day took too long, and sends no part of a PDF", async () => {
      const response = await (await serverWith({ renderDeadlineMs: 1 })).inject({ method: "GET", url: dayUrl(seeded.venueId), headers: bearer("hallkeeper", seeded.venueId) });
      expect(response.statusCode).toBe(503);
      expect(response.headers["content-type"]).toContain("application/json");
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.json()).toEqual({ error: "This day’s PDF took too long to prepare. Print each event’s sheet from the Day Board.", code: "DAY_RENDER_TIMEOUT" });
    });

    it("reads nothing for a reader who left while the sign-in was being checked", async () => {
      const server = Fastify();
      servers.push(server);
      const gone = new Promise<void>((resolve) => {
        server.addHook("onRequest", async () => {
          request.destroy();
          await vi.waitFor(async () => {
            const open = await new Promise<number>((count, fail) => { server.server.getConnections((error, connections) => { if (error === null) count(connections); else fail(error); }); });
            expect(open).toBe(0);
          });
          resolve();
        });
      });
      await server.register(hallkeeperDaySheetRoutes, { db, prefix: "/hallkeeper" });
      await server.listen({ port: 0, host: "127.0.0.1" });
      const { port } = server.server.address() as AddressInfo;
      vi.mocked(loadDayVenue).mockClear();
      const request = httpRequest({ port, host: "127.0.0.1", path: dayUrl(seeded.venueId), headers: bearer("hallkeeper", seeded.venueId) });
      request.on("error", () => undefined);
      request.end();
      await gone;
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      expect(vi.mocked(loadDayVenue)).not.toHaveBeenCalled();
    }, 30_000);

    it("reads no sheet for a reader who left while the day was being listed", async () => {
      const server = await serverWith();
      await server.listen({ port: 0, host: "127.0.0.1" });
      const { port } = server.server.address() as AddressInfo;
      const real = await vi.importActual<typeof import("../services/hallkeeper-day-data.js")>("../services/hallkeeper-day-data.js");
      vi.mocked(assembleSheetDataV2).mockClear();
      const listed = new Promise<void>((resolve) => {
        const request = httpRequest({ port, host: "127.0.0.1", path: dayUrl(seeded.venueId), headers: bearer("hallkeeper", seeded.venueId) });
        request.on("error", () => undefined);
        vi.mocked(listDayUses).mockImplementationOnce(async (...args) => {
          const listing = await real.listDayUses(...args);
          request.destroy();
          await vi.waitFor(async () => {
            const open = await new Promise<number>((count, fail) => { server.server.getConnections((error, connections) => { if (error === null) count(connections); else fail(error); }); });
            expect(open).toBe(0);
          });
          resolve();
          return listing;
        });
        request.end();
      });
      await listed;
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      expect(vi.mocked(assembleSheetDataV2)).not.toHaveBeenCalled();
    }, 30_000);

    it("draws nothing more once the reader has gone", async () => {
      const server = await serverWith();
      await server.listen({ port: 0, host: "127.0.0.1" });
      const { port } = server.server.address() as AddressInfo;
      const count = (status: string): number => Number(new RegExp(`hallkeeper_day_pdf_render_total\\{status="${status}"\\} (\\d+)`, "u").exec(renderMetrics())?.[1] ?? 0);
      const before = { ok: count("ok"), aborted: count("aborted") };
      vi.mocked(assembleSheetDataV2).mockClear();
      await new Promise<void>((resolve) => {
        const request = httpRequest({ port, host: "127.0.0.1", path: dayUrl(seeded.venueId), headers: bearer("hallkeeper", seeded.venueId) });
        request.on("error", () => { resolve(); });
        request.end();
        // Leaves once the sheets are being read.
        const watch = setInterval(() => {
          if (vi.mocked(assembleSheetDataV2).mock.calls.length === 0) return;
          clearInterval(watch);
          request.destroy();
        }, 2);
      });
      await vi.waitFor(() => { expect(server.server.listening).toBe(true); });
      await new Promise((resolve) => { setTimeout(resolve, 1_500); });
      // Stopped among the reads or in the drawing, but never drawn to the end.
      expect(count("ok")).toBe(before.ok);
      expect(vi.mocked(assembleSheetDataV2).mock.calls.length < 16 || count("aborted") === before.aborted + 1).toBe(true);
      // The server goes on answering.
      const small = await smallVenue({ boundaryHour: 4 });
      expect((await server.inject({ method: "GET", url: dayUrl(small.venueId), headers: bearer("hallkeeper", small.venueId) })).statusCode).toBe(200);
    }, 30_000);
  });
});
