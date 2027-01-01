import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { HallkeeperSheetV2Schema } from "@omnitwin/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { hallkeeperSheetRoutes } from "../routes/hallkeeper-sheet.js";
import { publicConfigRoutes } from "../routes/public-configs.js";
import { publicSheetCheckRoutes } from "../routes/public-sheet-check.js";
import { sheetQrTarget } from "../services/hallkeeper-pdf-v2.js";
import { resolveBookingTiming, resolveTiming } from "../services/hallkeeper-sheet-v2-data.js";
import { buildSheetPaperCheck, resolveSheetPaperCheck } from "../services/sheet-paper-check.js";

// ---------------------------------------------------------------------------
// Paper that knows its version, against PostgreSQL: the sheet route hands a
// printout its check link, and the public route answers it from the real
// snapshot and approval rows.
//
//   the stale-paper test  print v1, approve v2, scan v1 → "superseded: v2"
//   the bin test          an unauthenticated scan returns version state only
//   the guessing test     every wrong link gets the same "unknown"
//   the visitor's plan    a draft copy's code opens and changes no plan
//   the moved evening     print the hours, move them in the Diary, scan → changed
//
// Explicitly owned, fully migrated local database only; never loads .env.
// The platform runner (scripts/run-platform-postgres-tests.ts) pins the port.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("Sheet paper check tests require the disposable platform database");
  }
}

interface SheetJson { data: { paperCheck?: { url: string }; approval: { version: number } | null } }

describe.skipIf(target === undefined)("paper that knows its version, on PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  // Each test scans from a phone of its own: the check allows one caller 30 a minute.
  let phone = 0;
  beforeEach(() => { phone += 1; });

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, max: 3 });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(rateLimit, { max: 1000, timeWindow: "1 minute" });
    await server.register(hallkeeperSheetRoutes, { db, prefix: "/hallkeeper" });
    await server.register(publicSheetCheckRoutes, { check: (query) => resolveSheetPaperCheck(db, query), prefix: "/public" });
    await server.register(publicConfigRoutes, { db, prefix: "/public" });
    await server.ready();
  }, 120000);
  afterAll(async () => { await server?.close(); await pool?.end(); });

  async function fixture(reviewStatus: string) {
    const venueId = randomUUID(), roomId = randomUUID(), userId = randomUUID(), configId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "Synthetic paper venue", slug: venueId, address: "Test only" });
    await db.insert(schema.users).values({ id: userId, venueId, name: "Synthetic duty manager", email: `${userId}@paper.test`, role: "admin" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Synthetic room", slug: roomId,
      widthM: "10", lengthM: "10", heightM: "3",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId: roomId, userId,
      name: "Synthetic private plan", slug: configId, layoutStyle: "custom", visibility: "private", reviewStatus });
    const headers = { authorization: `Bearer ${JSON.stringify({ id: userId, email: `${userId}@paper.test`, role: "admin", venueId })}` };
    return { venueId, roomId, userId, configId, headers };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;

  type Booking = typeof schema.bookings.$inferInsert;
  /** A booking for an event, in the layout's own room and confirmed unless it says otherwise. */
  async function book(f: Fixture, eventId: string, from: string, to: string, other: Partial<Booking> = {}): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.bookings).values({ id, venueId: f.venueId, spaceId: f.roomId, eventId, kind: "ink", status: "active",
      title: "Synthetic booking", startsAt: new Date(from), endsAt: new Date(to), ...other });
    return id;
  }

  /** An event of the venue, linked to the layout unless it says otherwise. */
  async function eventOf(f: Fixture, layoutId: string | null = f.configId): Promise<string> {
    const eventId = randomUUID();
    await db.insert(schema.events).values({ id: eventId, venueId: f.venueId, createdBy: f.userId, name: "Synthetic event" });
    if (layoutId !== null) await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: layoutId, linkType: "source_configuration" });
    return eventId;
  }

  // Friday 16 and Saturday 17 October 2099: so far ahead that no clock chooses otherwise.
  const FRIDAY = "2099-10-16", SATURDAY = "2099-10-17";
  const at = (day: string, time: string): string => `${day}T${time}:00.000Z`;
  const EVENING = [at(FRIDAY, "18:00"), at(FRIDAY, "23:00")] as const;

  /** An approved layout with its event's Friday evening in the room, an hour's changeover before it. */
  async function approvedEvening() {
    const f = await fixture("under_review");
    const snapshotId = await approve(f, 1, new Date("2026-10-16T13:02:00.000Z"));
    const ruleId = randomUUID();
    await db.insert(schema.turnaroundRules).values({ id: ruleId, venueId: f.venueId, name: "Synthetic changeover", minutes: 60 });
    const eventId = await eventOf(f);
    const bookingId = await book(f, eventId, ...EVENING);
    return { f, snapshotId, ruleId, eventId, bookingId };
  }

  // Nobody changes a line in these cases: sheet-line-changes-postgres.test.ts has what a changed one says.
  const STANDS = { state: "current", version: 1, lines: "as_printed", hours: "as_printed" };
  const CHANGED = { state: "current", version: 1, lines: "as_printed", hours: "changed" };

  /** A minimal frozen sheet: nothing here is read by the check except its row. */
  function frozen(configId: string, name: string) {
    return {
      config: { id: configId, name, guestCount: 140, layoutStyle: "custom" },
      venue: { name: "Synthetic paper venue", address: "Test only", timezone: "Europe/London" },
      space: { name: "Synthetic room", widthM: 10, lengthM: 10, heightM: 3 },
      timing: null, instructions: null, phases: [],
      totals: { entries: [], totalRows: 0, totalItems: 0 },
      diagramUrl: null, floorPlan: null, webViewUrl: "http://frozen.invalid", generatedAt: "2026-10-16T13:00:00.000Z",
      approval: null,
    };
  }

  /** Approve a new version the way the approval route leaves the rows. */
  async function approve(f: { readonly configId: string; readonly userId: string }, version: number, approvedAt: Date): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.configurationSheetSnapshots).values({ id, configurationId: f.configId, version,
      payload: frozen(f.configId, `Synthetic plan v${String(version)}`), coordinateSpace: "real_m_v1",
      sourceHash: String(version).repeat(64).slice(0, 64), createdBy: f.userId, approvedAt, approvedBy: f.userId });
    await db.update(schema.configurations).set({ reviewStatus: "approved", approvedAt, approvedBy: f.userId })
      .where(eq(schema.configurations.id, f.configId));
    return id;
  }

  /** The link of a sheet opened now: for one event when it is named, else as the page opens by itself. */
  async function printedLink(f: Fixture, eventId?: string): Promise<string> {
    const response = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/v2${eventId === undefined ? "" : `?eventId=${eventId}`}`, headers: f.headers });
    expect(response.statusCode).toBe(200);
    const url = response.json<SheetJson>().data.paperCheck?.url;
    if (url === undefined) throw new Error("The served sheet carries no paper check");
    return url;
  }

  async function scan(link: string) {
    const url = new URL(link);
    // No Authorization header: whoever holds the paper.
    const response = await server.inject({ method: "GET", url: `/public/sheet-check${url.search}&p=2026-10-17T06:02`, remoteAddress: `10.0.0.${String(phone)}` });
    expect(response.statusCode).toBe(200);
    return response.json<{ data: Record<string, unknown> }>().data;
  }

  it("says a printed v1 is current, then superseded once v2 is approved", async () => {
    const f = await fixture("under_review");
    const v1 = await approve(f, 1, new Date("2026-10-16T13:02:00.000Z"));
    const v1Link = await printedLink(f);
    expect(v1Link).toContain(`s=${v1}&v=1&h=1111111111111111`);
    expect(await scan(v1Link)).toEqual({ state: "current", version: 1, lines: "as_printed" });

    await approve(f, 2, new Date("2026-10-17T09:30:00.000Z"));
    expect(await scan(v1Link)).toEqual({ state: "superseded", currentVersion: 2 });
    const v2Link = await printedLink(f);
    expect(v2Link).not.toBe(v1Link);
    expect(await scan(v2Link)).toEqual({ state: "current", version: 2, lines: "as_printed" });
  });

  it("returns version state only to an unauthenticated scan, and stores nothing in the frozen sheet", async () => {
    const f = await fixture("under_review");
    await approve(f, 1, new Date("2026-10-16T13:02:00.000Z"));
    const link = await printedLink(f);
    const response = await server.inject({ method: "GET", url: `/public/sheet-check${new URL(link).search}` });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(response.json<{ data: object }>().data).sort()).toEqual(["lines", "state", "version"]);
    for (const secret of ["Synthetic", "140", "paper.test", "Test only", f.configId, f.venueId]) {
      expect(response.body).not.toContain(secret);
    }
    const [row] = await db.select({ payload: schema.configurationSheetSnapshots.payload })
      .from(schema.configurationSheetSnapshots)
      .where(eq(schema.configurationSheetSnapshots.configurationId, f.configId));
    expect(JSON.stringify(row?.payload)).not.toContain("paperCheck");
  });

  it("gives every wrong or guessed link the same 'unknown'", async () => {
    const f = await fixture("under_review");
    const v1 = await approve(f, 1, new Date("2026-10-16T13:02:00.000Z"));
    const deleted = await fixture("approved");
    await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, deleted.configId));
    // A draft copy printed for a layout that has since been deleted.
    const binned = await fixture("draft");
    const binnedLink = new URL(await printedLink(binned)).search;
    await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, binned.configId));
    const links = [
      `?s=${randomUUID()}&v=1&h=1111111111111111`,
      `?s=${v1}&v=1&h=2222222222222222`,
      `?s=${v1}&v=2&h=1111111111111111`,
      `?c=${randomUUID()}`,
      `?c=${deleted.configId}`,
      // A handle in shape that is no layout's, and the deleted layout's own.
      "?c=0f1e2d3c-4b5a-8697-a8b9-cadbecfd0e1f",
      binnedLink,
    ];
    const bodies = new Set<string>();
    for (const link of links) {
      const response = await server.inject({ method: "GET", url: `/public/sheet-check${link}` });
      expect(response.statusCode, link).toBe(200);
      bodies.add(response.body);
    }
    expect([...bodies]).toEqual([JSON.stringify({ data: { state: "unknown" } })]);
  });

  it("tells a draft printout it is not approved, then which version replaced it", async () => {
    const f = await fixture("draft");
    const draftLink = await printedLink(f);
    // The layout is named by a handle, never by its id.
    expect(draftLink).toMatch(/\/sheet-check\?c=[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(draftLink).not.toContain(f.configId);
    expect(await scan(draftLink)).toEqual({ state: "not_approved" });
    await approve(f, 1, new Date("2026-10-16T13:02:00.000Z"));
    expect(await scan(draftLink)).toEqual({ state: "superseded", currentVersion: 1 });
  });

  // Draft copies printed before the handle carry the layout's own id. They
  // are still on clipboards, and are answered as they always were.
  it("still answers a draft copy printed with the layout's own id", async () => {
    const f = await fixture("draft");
    const earlierPaper = `http://paper.invalid/sheet-check?c=${f.configId}`;
    expect(await scan(earlierPaper)).toEqual({ state: "not_approved" });
    await approve(f, 1, new Date("2026-10-16T13:02:00.000Z"));
    expect(await scan(earlierPaper)).toEqual({ state: "superseded", currentVersion: 1 });
  });

  // A visitor's plan is open to whoever holds its id: the public planner
  // reads it and saves over it by id alone. Staff print its working copy, and
  // the paper leaves the building.
  it("prints nothing on a visitor's plan's draft copy that opens or changes the plan, and still checks it", async () => {
    const f = await fixture("draft");
    const created = await server.inject({ method: "POST", url: "/public/configurations", payload: { spaceId: f.roomId } });
    expect(created.statusCode, created.body).toBe(201);
    const plan = created.json<{ data: { id: string; revision: number } }>().data;
    // Why the id must stay off the paper: with it alone, anyone reads the plan.
    expect((await server.inject({ method: "GET", url: `/public/configurations/${plan.id}` })).statusCode).toBe(200);

    // Venue staff open the visitor's sheet and print it.
    const served = await server.inject({ method: "GET", url: `/hallkeeper/${plan.id}/v2`, headers: f.headers });
    expect(served.statusCode, served.body).toBe(200);
    const sheet = HallkeeperSheetV2Schema.parse(served.json<{ data: unknown }>().data);
    const link = sheet.paperCheck?.url ?? "";
    const onPaper = new URL(link).searchParams.get("c") ?? "";
    expect(onPaper).toMatch(/^[0-9a-f-]{36}$/u);
    expect(link).not.toContain(plan.id);
    // The PDF's code is this link with the minute it was printed, and nothing more.
    expect(sheetQrTarget(sheet)?.url.startsWith(link)).toBe(true);
    expect(sheetQrTarget(sheet)?.url).not.toContain(plan.id);

    // What the paper carries opens no plan and saves over none, and is no sheet's address.
    expect((await server.inject({ method: "GET", url: `/public/configurations/${onPaper}` })).statusCode).toBe(404);
    const save = await server.inject({ method: "POST", url: `/public/configurations/${onPaper}/objects/batch`,
      payload: { expectedRevision: plan.revision, objects: [] } });
    expect(save.statusCode, save.body).toBe(404);
    expect((await server.inject({ method: "GET", url: `/hallkeeper/${onPaper}/v2`, headers: f.headers })).statusCode).toBe(404);
    const [stored] = await db.select({ revision: schema.configurations.revision }).from(schema.configurations)
      .where(eq(schema.configurations.id, plan.id));
    expect(stored?.revision).toBe(plan.revision);

    // And the code still does its one job: is this copy current?
    expect(await scan(link)).toEqual({ state: "not_approved" });
    await approve({ configId: plan.id, userId: f.userId }, 1, new Date("2026-10-16T13:02:00.000Z"));
    expect(await scan(link)).toEqual({ state: "superseded", currentVersion: 1 });
  });

  it("retires the final copy once the layout is archived after the event", async () => {
    const f = await fixture("under_review");
    await approve(f, 1, new Date("2026-10-16T13:02:00.000Z"));
    const link = await printedLink(f);
    await db.update(schema.configurations).set({ reviewStatus: "archived" }).where(eq(schema.configurations.id, f.configId));
    expect(await scan(link)).toEqual({ state: "retired" });
  });

  describe("and the hours on it", () => {
    const setBooking = async (id: string, values: Partial<Booking>): Promise<void> => {
      await db.update(schema.bookings).set(values).where(eq(schema.bookings.id, id));
    };

    it("says the hours changed once the booking is retimed, and that they stand once it is put back", async () => {
      const { f, bookingId } = await approvedEvening();
      const link = await printedLink(f);
      expect(await scan(link)).toEqual(STANDS);
      await setBooking(bookingId, { startsAt: new Date(at(FRIDAY, "17:00")) });
      expect(await scan(link)).toEqual(CHANGED);
      // A new print is right, and the old one is still wrong.
      expect(await scan(await printedLink(f))).toEqual(STANDS);
      expect(await scan(link)).toEqual(CHANGED);
      await setBooking(bookingId, { startsAt: new Date(at(FRIDAY, "18:00")) });
      expect(await scan(link)).toEqual(STANDS);
    });

    it("says the hours changed when only the set-up moves", async () => {
      const { f, ruleId, eventId } = await approvedEvening();
      const link = await printedLink(f);
      const setRule = async (minutes: number): Promise<void> => {
        await db.update(schema.turnaroundRules).set({ minutes }).where(eq(schema.turnaroundRules.id, ruleId));
      };
      await setRule(90);
      expect(await scan(link)).toEqual(CHANGED);
      await setRule(60);
      expect(await scan(link)).toEqual(STANDS);
      // Doors inside the hire: the guests come later, and set-up opens with the hire.
      await db.insert(schema.eventPhases).values({ eventId, spaceId: f.roomId, templateKey: "arrival", name: "Arrival", sortOrder: 0,
        startsAt: new Date(at(FRIDAY, "19:00")), durationMinutes: 30 });
      expect(await scan(link)).toEqual(CHANGED);
    });

    it("says the hours changed when the booking is cancelled, and when its event is", async () => {
      const { f, eventId, bookingId } = await approvedEvening();
      const link = await printedLink(f);
      await setBooking(bookingId, { status: "cancelled" });
      expect(await scan(link)).toEqual(CHANGED);
      await setBooking(bookingId, { status: "active" });
      expect(await scan(link)).toEqual(STANDS);
      // The event alone: its booking still holds the room.
      await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, eventId));
      // The copy is of an event the layout no longer serves, so nothing is said of its lines.
      expect(await scan(link)).toEqual({ state: "current", version: 1, hours: "changed" });
    });

    it("keeps each day's print right about its own day", async () => {
      const { f, snapshotId, eventId, bookingId: friday } = await approvedEvening();
      const saturday = await book(f, eventId, at(SATURDAY, "18:00"), at(SATURDAY, "23:00"));
      // As the day's print makes them: each booking's own hours, whichever the clock would choose.
      const copyOf = async (id: string): Promise<string> => {
        const timing = await resolveBookingTiming(db, { id, eventId, spaceId: f.roomId, venueId: f.venueId });
        const check = await buildSheetPaperCheck("https://paper.example", f.configId, { snapshotId, version: 1, sourceHash: "1".repeat(64) }, timing);
        return check?.url ?? "";
      };
      const [fridays, saturdays] = [await copyOf(friday), await copyOf(saturday)];
      expect(fridays).not.toBe(saturdays);
      expect([await scan(fridays), await scan(saturdays)]).toEqual([STANDS, STANDS]);
      await setBooking(friday, { startsAt: new Date(at(FRIDAY, "17:00")) });
      expect([await scan(fridays), await scan(saturdays)]).toEqual([CHANGED, STANDS]);
    });

    it("keeps a print right however the sheet was opened", async () => {
      const { f, snapshotId, eventId: evening } = await approvedEvening();
      // Saturday's lunch shares the layout, and has the room for its deliveries on Friday, before the evening.
      const lunch = await eventOf(f);
      await book(f, lunch, at(SATURDAY, "12:00"), at(SATURDAY, "16:00"));
      await db.insert(schema.eventPhases).values({ eventId: lunch, spaceId: f.roomId, name: "Deliveries", sortOrder: 0,
        startsAt: new Date(at(FRIDAY, "14:00")), durationMinutes: 60 });
      // And as it opens by itself on Saturday morning, once the evening is over: lunch, with no set-up before Friday's guests had gone.
      const morning = await resolveTiming(db, { id: f.configId, spaceId: f.roomId, venueId: f.venueId }, null, new Date(at(SATURDAY, "08:00")));
      expect(morning).toMatchObject({ eventStart: at(SATURDAY, "12:00"), setupBy: at(SATURDAY, "11:00") });
      const saturdays = await buildSheetPaperCheck("https://paper.example", f.configId, { snapshotId, version: 1, sourceHash: "1".repeat(64) }, morning);
      const links = [await printedLink(f, evening), await printedLink(f, lunch), await printedLink(f), saturdays?.url ?? ""];
      // Four sets of hours: the evening's own, lunch's own, and each of the two read with every phase the layout's events have in the room.
      expect(new Set(links.map((link) => new URL(link).searchParams.get("t"))).size).toBe(4);
      for (const link of links) expect(await scan(link), link).toEqual(STANDS);
    });

    // The same hours, held by something this sheet is not printed for.
    it.each<[string, (f: Fixture, eventId: string) => Promise<void>]>([
      ["the same event in another room", async (f, eventId) => {
        const spaceId = randomUUID();
        await db.insert(schema.spaces).values({ id: spaceId, venueId: f.venueId, name: "Synthetic other room", slug: spaceId,
          widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
        await book(f, eventId, ...EVENING, { spaceId });
      }],
      ["an event the layout does not serve", async (f) => { await book(f, await eventOf(f, null), ...EVENING, { kind: "hold", rank: 1 }); }],
      ["a prospect", async (f, eventId) => { await book(f, eventId, ...EVENING, { kind: "prospect" }); }],
      ["another venue", async (f) => {
        const other = await fixture("draft");
        await book(other, await eventOf(other, f.configId), ...EVENING);
      }],
    ])("borrows no hours from elsewhere: %s", async (_where, holdElsewhere) => {
      const { f, eventId, bookingId } = await approvedEvening();
      await holdElsewhere(f, eventId);
      const link = await printedLink(f);
      expect(await scan(link)).toEqual(STANDS);
      await setBooking(bookingId, { status: "cancelled" });
      expect(await scan(link)).toEqual(CHANGED);
    });

    it("never speaks of hours for a copy that is not in force", async () => {
      const { f } = await approvedEvening();
      const link = await printedLink(f);
      const withParam = (name: string, value: string): string => {
        const url = new URL(link);
        url.searchParams.set(name, value);
        return url.href;
      };
      // Its own mark, and one that is no hours of this sheet.
      const copies = [link, withParam("t", "0123456789abcdef")];
      const answers = async (): Promise<unknown[]> => [await scan(copies[0] ?? ""), await scan(copies[1] ?? "")];

      const forged = withParam("h", "2222222222222222");
      expect(await scan(forged)).toEqual({ state: "unknown" });
      const setLayout = async (values: Partial<typeof schema.configurations.$inferInsert>): Promise<void> => {
        await db.update(schema.configurations).set(values).where(eq(schema.configurations.id, f.configId));
      };
      await setLayout({ reviewStatus: "draft" });
      expect(await answers()).toEqual([{ state: "not_approved" }, { state: "not_approved" }]);
      await setLayout({ reviewStatus: "archived" });
      expect(await answers()).toEqual([{ state: "retired" }, { state: "retired" }]);
      await approve(f, 2, new Date("2026-10-17T09:30:00.000Z"));
      expect(await answers()).toEqual([{ state: "superseded", currentVersion: 2 }, { state: "superseded", currentVersion: 2 }]);
    });

    it("answers an older print as before, and one whose mark is damaged like it", async () => {
      const { f, bookingId } = await approvedEvening();
      const url = new URL(await printedLink(f));
      const marks = [[], ["FEDCBA9876543210"], ["0123456789abcdef", "0123456789abcdef"]];
      for (const moved of [false, true]) {
        if (moved) await setBooking(bookingId, { startsAt: new Date(at(FRIDAY, "17:00")) });
        for (const written of marks) {
          url.searchParams.delete("t");
          for (const mark of written) url.searchParams.append("t", mark);
          const answer = await scan(url.href);
          expect(answer, url.search).toEqual({ state: "current", version: 1, lines: "as_printed" });
          expect(Object.keys(answer).sort(), url.search).toEqual(["lines", "state", "version"]);
        }
      }
    });
  });

  it("confirms nothing while the approval record is damaged", async () => {
    const f = await fixture("under_review");
    await approve(f, 1, new Date("2026-10-16T13:02:00.000Z"));
    const link = await printedLink(f);
    await db.update(schema.configurations).set({ approvedAt: new Date("2026-10-18T00:00:00.000Z") })
      .where(eq(schema.configurations.id, f.configId));
    expect(await scan(link)).toEqual({ state: "unknown" });
  });
});
