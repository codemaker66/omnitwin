import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, asc, eq, isNull, like } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { CreateBookingInput } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { subscribe } from "../observability/event-bus.js";
import { bookingRoutes } from "../routes/bookings.js";
import {
  createBookingCore,
  transitionBookingCore,
  updateBookingCore,
  type BookingRow,
  type MutationActor,
} from "../services/booking-mutations.js";

// ---------------------------------------------------------------------------
// A hold that moves leaves one ladder and joins another, on Goal 12's migrated
// disposable cluster:
//   - the holds behind it move up as they do when a hold is released, and the
//     new 1st option's owner is told;
//   - a hold that stood ahead of it or beside it is left as it is;
//   - where it goes, an option another hold has is refused, and two holds swap
//     places in one save;
//   - a hold moved straight back, which is the Diary's Undo, has its option
//     again, and those it had moved up go down and are told; two that share a
//     place then have a mark on one of them, and one alone has none;
//   - a joint mark goes when the partner does, and shares a place only where it
//     was given;
//   - an administrator's cancel, and a hold put back to interest only, close
//     the ladder like any other ending;
//   - the owner of a hold under a confirmed booking is told when it goes;
//   - moves that cross, and a move beside a release, wait and never deadlock.
//
// Never loads .env or falls back to DATABASE_URL.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Hold ladder tests require the explicit disposable platform database");
  }
}

const SATURDAY = { startsAt: "2030-06-15T16:00:00.000Z", endsAt: "2030-06-15T22:00:00.000Z" };
const AN_HOUR_ON = { startsAt: "2030-06-15T17:00:00.000Z", endsAt: "2030-06-15T23:00:00.000Z" };
const SUNDAY = { startsAt: "2030-06-16T16:00:00.000Z", endsAt: "2030-06-16T22:00:00.000Z" };
const MONDAY = { startsAt: "2030-06-17T16:00:00.000Z", endsAt: "2030-06-17T22:00:00.000Z" };
const HYGIENE = { decisionAt: "2030-05-30T16:00:00.000Z", nextAction: "Call the client", nextActionDueAt: "2030-05-20T09:00:00.000Z" };
const DRAFTED = "A drafted email to your client is ready for you to read, change and send from your own email. Nothing has been sent.";
const OFFICE_ANSWERS = "When the client answers, Moira Stewart in the office will confirm or release the hold.";

describe.skipIf(target === undefined)("the ladder a hold leaves and the one it joins, on migrated PostgreSQL", () => {
  const applicationName = `hold_ladders_${randomUUID()}`;
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 8,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
  });
  afterEach(() => { vi.restoreAllMocks(); });
  afterAll(async () => { await pool?.end(); });

  async function venue() {
    const venueId = randomUUID(), spaceId = randomUUID(), saloonId = randomUUID();
    const moira = randomUUID(), isla = randomUUID(), sam = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "Trades Hall", slug: venueId, address: "Disposable fixture" });
    const outline = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 21 }, { x: 0, y: 21 }];
    await db.insert(schema.spaces).values([
      { id: spaceId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "10", lengthM: "21", heightM: "8", floorPlanOutline: outline },
      { id: saloonId, venueId, name: "Saloon", slug: "saloon", widthM: "10", lengthM: "21", heightM: "8", floorPlanOutline: outline },
    ]);
    await db.insert(schema.users).values([
      { id: moira, venueId, name: "Moira Stewart", email: `${moira}@example.test`, role: "staff" },
      { id: isla, venueId, name: "Isla Bain", email: `${isla}@example.test`, role: "admin" },
      { id: sam, venueId, name: "Sam Morrison", email: `${sam}@example.test`, role: "sales" },
    ]);
    const actor: MutationActor = { id: moira, venueId, role: "staff", platformRole: "none" };
    const admin: MutationActor = { id: isla, venueId, role: "admin", platformRole: "none" };
    /** Sam owns every hold, so a notice is always to somebody other than the mover. */
    const make = async (title: string, over: Partial<CreateBookingInput> = {}): Promise<BookingRow> => {
      const made = await createBookingCore(db, actor, { venueId, spaceId, kind: "hold", title, ownerUserId: sam, rank: 1, ...SATURDAY, ...HYGIENE, ...over });
      if (!made.ok) throw new Error(`${title} was refused: ${made.error}`);
      return made.booking;
    };
    const confirmed = async (title: string, over: Partial<CreateBookingInput> = {}): Promise<BookingRow> => {
      const made = await createBookingCore(db, actor, { venueId, spaceId, kind: "ink", title, ...SATURDAY, ...over });
      if (!made.ok) throw new Error(`${title} was refused: ${made.error}`);
      return made.booking;
    };
    return { venueId, spaceId, saloonId, moira, isla, sam, actor, admin, make, confirmed };
  }

  /** The venue's live holds, by option: "1 Fraser wedding", "2 joint Guild dinner". */
  async function ladder(venueId: string): Promise<string[]> {
    const rows = await db.select({ title: schema.bookings.title, rank: schema.bookings.rank, jointFlag: schema.bookings.jointFlag }).from(schema.bookings)
      .where(and(eq(schema.bookings.venueId, venueId), eq(schema.bookings.kind, "hold"), eq(schema.bookings.status, "active")))
      .orderBy(asc(schema.bookings.rank), asc(schema.bookings.title));
    return rows.map((row) => `${String(row.rank)} ${row.jointFlag ? "joint " : ""}${row.title}`);
  }

  /** What a hold's owner is told. The departments are told of a move as well, by the change it makes to its event's plan. */
  async function notices(venueId: string) {
    return db.select({ title: schema.eventPlanNotifications.title, body: schema.eventPlanNotifications.body, to: schema.eventPlanNotifications.recipientUserId })
      .from(schema.eventPlanNotifications).where(and(eq(schema.eventPlanNotifications.venueId, venueId), isNull(schema.eventPlanNotifications.changeId)))
      .orderBy(asc(schema.eventPlanNotifications.body));
  }

  async function stored(id: string): Promise<BookingRow> {
    const [row] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, id));
    if (row === undefined) throw new Error("missing booking");
    return row;
  }

  const waiting = async (): Promise<number> => Number((await pool.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
    [applicationName],
  )).rows[0]?.count);

  const lockOptionsOf = (spaceId: string): [string, string[]] =>
    ["SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`hold-options:${spaceId}`]];

  // --- leaving ---------------------------------------------------------------

  it.each([
    ["another evening", (_v: { saloonId: string }) => ({ ...SUNDAY }), "moved to another time"],
    ["another room", (v: { saloonId: string }) => ({ spaceId: v.saloonId }), "moved to another room"],
  ] as const)("moves the holds behind up, and tells the new 1st option's owner, when the 1st is moved to %s", async (_where, to, words) => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    await v.make("Guild dinner", { rank: 3 });

    const moved = await updateBookingCore(db, v.actor, fraser.id, to(v));
    expect(moved).toMatchObject({ ok: true, booking: { rank: 1 } });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 MacLeod wedding", "2 Guild dinner"]);
    expect(await notices(v.venueId)).toEqual([{
      to: v.sam, title: "Now 1st option: Saturday 15 June 2030, Grand Hall",
      body: `MacLeod wedding has moved up. The hold ahead of it was ${words} by Moira Stewart. ${DRAFTED} ${OFFICE_ANSWERS}`,
    }]);
    // What the transport announces once this has committed.
    expect(moved.ok ? moved.promotionNotices : undefined).toMatchObject([{ recipientUserIds: [v.sam], venueId: v.venueId }]);
  });

  it("tells the new 1st option's owner while their page is open, when the hold ahead is moved in the drawer", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    const heard: { readonly title: string; readonly to: readonly string[] }[] = [];
    const stop = subscribe("notification.created", { name: "test", handle: (notice) => { heard.push({ title: notice.title, to: notice.recipientUserIds }); } });
    const server = Fastify();
    try {
      await server.register(bookingRoutes, { db, prefix: "/bookings" });
      const reply = await server.inject({ method: "PATCH", url: `/bookings/${fraser.id}`,
        headers: { authorization: `Bearer ${JSON.stringify({ ...v.actor, email: "fixture" })}` }, payload: { ...SUNDAY } });
      expect(reply.statusCode).toBe(200);
      await expect.poll(() => heard).toEqual([{ title: "Now 1st option: Saturday 15 June 2030, Grand Hall", to: [v.sam] }]);
    } finally {
      stop();
      await server.close();
    }
  });

  it("changes no other hold's option when a hold moves within its own evening and still crosses them", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...AN_HOUR_ON })).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "2 MacLeod wedding"]);
    expect(await notices(v.venueId)).toEqual([]);
  });

  // The whole day's hold ties the morning and the evening into one ladder.
  it.each([
    ["moved away", (v: Awaited<ReturnType<typeof venue>>, id: string) => updateBookingCore(db, v.actor, id, { ...SUNDAY }), ["3 Guild dinner"]],
    ["released", (v: Awaited<ReturnType<typeof venue>>, id: string) => transitionBookingCore(db, v.actor, id, { toState: "released" }), []],
  ] as const)("leaves a morning's and an evening's 1st option both 1st, tied by a hold for the whole day, when a hold behind them is %s", async (_how, go, elsewhere) => {
    const v = await venue();
    const morning = { startsAt: "2030-06-15T08:00:00.000Z", endsAt: "2030-06-15T12:00:00.000Z" };
    await v.make("Morning fair", morning);
    await v.make("Fraser wedding");
    await v.make("Festival", { rank: 2, startsAt: morning.startsAt, endsAt: SATURDAY.endsAt });
    const last = await v.make("Guild dinner", { rank: 3 });
    expect(await go(v, last.id)).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 Morning fair", "2 Festival", ...elsewhere]);
  });

  // --- behind the others -----------------------------------------------------
  // The pair as the Diary makes it: only the one made beside another is marked.

  it("leaves a joint pair as it is when the 3rd option behind them is moved to another evening", async () => {
    const v = await venue();
    await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { jointFlag: true });
    const guild = await v.make("Guild dinner", { rank: 3 });
    expect(await updateBookingCore(db, v.actor, guild.id, { ...SUNDAY })).toMatchObject({ ok: true, resequence: { changes: [] } });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 joint MacLeod wedding", "3 Guild dinner"]);
    expect(await notices(v.venueId)).toEqual([]);
  });

  it("moves the 2nd option behind a joint pair by an hour", async () => {
    const v = await venue();
    await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { jointFlag: true });
    const guild = await v.make("Guild dinner", { rank: 2 });
    expect(await updateBookingCore(db, v.actor, guild.id, { ...AN_HOUR_ON })).toMatchObject({ ok: true, booking: { rank: 2 } });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 joint MacLeod wedding", "2 Guild dinner"]);
  });

  it.each([
    ["moved by an hour", { ...AN_HOUR_ON }, "3 Guild dinner"],
    ["marked joint", { jointFlag: true }, "3 joint Guild dinner"],
  ] as const)("leaves the 2nd option 2nd, and tells its owner nothing, when the 1st is confirmed and the 3rd is %s", async (_how, change, guildAfter) => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    const guild = await v.make("Guild dinner", { rank: 3 });
    expect(await transitionBookingCore(db, v.actor, fraser.id, { toState: "ink" })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, v.actor, guild.id, change)).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["2 MacLeod wedding", guildAfter]);
    expect(await notices(v.venueId)).toEqual([]);
  });

  it("gives a hold a free option between two others", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    await v.make("Guild dinner", { rank: 4 });
    expect(await updateBookingCore(db, v.actor, fraser.id, { rank: 3 })).toMatchObject({ ok: true, booking: { rank: 3 } });
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding", "3 Fraser wedding", "4 Guild dinner"]);
  });

  it("moves a hold up with the one it is said to share with, and tells that one", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    expect(await updateBookingCore(db, v.actor, fraser.id, { rank: 2, jointFlag: true })).toMatchObject({ ok: true, booking: { rank: 1, jointFlag: true } });
    expect(await ladder(v.venueId)).toEqual(["1 joint Fraser wedding", "1 MacLeod wedding"]);
    expect(await notices(v.venueId)).toMatchObject([{ to: v.sam, title: "Now joint 1st option: Saturday 15 June 2030, Grand Hall" }]);
  });

  // --- arriving --------------------------------------------------------------

  it("refuses an option another hold has where it is moved to, names the next free one, and saves nothing", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    await v.make("Sunday ceilidh", { ...SUNDAY });
    await v.make("Sunday dinner", { ...SUNDAY, rank: 2 });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY })).toEqual({
      ok: false, status: 409, code: "OPTION_TAKEN", details: { next: 3 },
      error: "Sunday ceilidh already has 1st option for some or all of that time. The next free one is 3rd. Nothing was saved.",
    });
    expect(await stored(fraser.id)).toEqual(fraser);
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 Sunday ceilidh", "2 MacLeod wedding", "2 Sunday dinner"]);
    expect(await notices(v.venueId)).toEqual([]);
    // With the free option named in the same save it goes.
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY, rank: 3 })).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding", "1 Sunday ceilidh", "2 Sunday dinner", "3 Fraser wedding"]);
  });

  it("refuses a hold raised to an option another has", async () => {
    const v = await venue();
    await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { rank: 2 });
    expect(await updateBookingCore(db, v.actor, macleod.id, { rank: 1 })).toMatchObject({
      ok: false, status: 409, code: "OPTION_TAKEN", details: { next: 2 },
    });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "2 MacLeod wedding"]);
  });

  it("swaps two holds in one save, and tells the one that is now 1st", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    await v.make("Guild dinner", { rank: 3 });
    expect(await updateBookingCore(db, v.actor, fraser.id, { rank: 2 })).toMatchObject({ ok: true, booking: { rank: 2 } });
    // The 3rd option is behind both, as it was.
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding", "2 Fraser wedding", "3 Guild dinner"]);
    expect((await notices(v.venueId)).map((notice) => notice.body)).toEqual([
      `MacLeod wedding has moved up. The hold ahead of it was given a later option by Moira Stewart. ${DRAFTED} ${OFFICE_ANSWERS}`,
    ]);
  });

  it("keeps a later option somebody gives a hold that stands alone", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    expect(await updateBookingCore(db, v.actor, fraser.id, { rank: 2 })).toMatchObject({ ok: true, booking: { rank: 2 } });
    expect(await ladder(v.venueId)).toEqual(["2 Fraser wedding"]);
  });

  it("keeps the later option a hold is given when it is further back than the holds behind it need, and moves those up", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    await v.make("Guild dinner", { rank: 3 });
    expect(await updateBookingCore(db, v.actor, fraser.id, { rank: 5 })).toMatchObject({ ok: true, booking: { rank: 5 } });
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding", "2 Guild dinner", "5 Fraser wedding"]);
  });

  it("lets a hold that already stood level with another be moved within that time", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { rank: 2 });
    // As two holds were stored before the place was judged.
    await db.update(schema.bookings).set({ rank: 1 }).where(eq(schema.bookings.id, macleod.id));
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...AN_HOUR_ON })).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 MacLeod wedding"]);
  });

  // --- moved straight back ---------------------------------------------------

  /** Undo as the Diary sends it: the place before, seen where the move left it. */
  const undo = (actor: MutationActor, before: BookingRow, after: BookingRow) => updateBookingCore(db, actor, before.id, {
    spaceId: before.spaceId, startsAt: before.startsAt.toISOString(), endsAt: before.endsAt.toISOString(),
    seen: { spaceId: after.spaceId, startsAt: after.startsAt.toISOString(), endsAt: after.endsAt.toISOString() },
  });
  const NO_LONGER = "If you have told your client that they are 1st option, let them know that this has changed.";

  it.each([
    ["another evening", (_v: { saloonId: string }) => ({ ...SUNDAY }), "moved to another time"],
    ["another room", (v: { saloonId: string }) => ({ spaceId: v.saloonId }), "moved to another room"],
  ] as const)("gives the 1st option its place back when a slip to %s is undone, and tells the one that had moved up", async (_where, to, words) => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { rank: 2 });
    const guild = await v.make("Guild dinner", { rank: 3 });
    expect(await updateBookingCore(db, v.actor, fraser.id, to(v))).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 MacLeod wedding", "2 Guild dinner"]);

    const undone = await undo(v.actor, fraser, await stored(fraser.id));
    expect(undone).toMatchObject({ ok: true, booking: { rank: 1, spaceId: v.spaceId }, resequence: {
      changes: expect.arrayContaining([{ id: macleod.id, fromRank: 1, toRank: 2 }, { id: guild.id, fromRank: 2, toRank: 3 }]), promotedToFirst: [],
    } });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "2 MacLeod wedding", "3 Guild dinner"]);
    // The Guild's owner was never told it had moved up, so is told nothing now.
    expect(await notices(v.venueId)).toEqual([
      { to: v.sam, title: "No longer 1st option: Saturday 15 June 2030, Grand Hall",
        body: `Fraser wedding was moved back by Moira Stewart, so MacLeod wedding is 2nd option again. ${NO_LONGER}` },
      { to: v.sam, title: "Now 1st option: Saturday 15 June 2030, Grand Hall",
        body: `MacLeod wedding has moved up. The hold ahead of it was ${words} by Moira Stewart. ${DRAFTED} ${OFFICE_ANSWERS}` },
    ]);
    // Its link opens the day, and offers no email to send.
    const [last] = await db.select({ actionPath: schema.eventPlanNotifications.actionPath }).from(schema.eventPlanNotifications)
      .where(and(eq(schema.eventPlanNotifications.venueId, v.venueId), like(schema.eventPlanNotifications.title, "No longer%")));
    expect(last?.actionPath).toBe("/diary?goto=2030-06-15");
    expect(undone.ok ? undone.promotionNotices : undefined).toMatchObject([{ bookingId: macleod.id, recipientUserIds: [v.sam] }]);
  });

  it.each([
    ["the one marked joint", "MacLeod wedding"],
    ["the one it was made beside", "Fraser wedding"],
  ] as const)("puts a joint pair together again when a slip of %s is undone", async (_which, slipped) => {
    const v = await venue();
    const pair = [await v.make("Fraser wedding"), await v.make("MacLeod wedding", { jointFlag: true })];
    const before = pair.find((hold) => hold.title === slipped);
    if (before === undefined) throw new Error("no such hold");
    expect(await updateBookingCore(db, v.actor, before.id, { ...SUNDAY })).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 MacLeod wedding"]);
    expect(await undo(v.actor, before, await stored(before.id))).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 joint MacLeod wedding"]);
    expect(await notices(v.venueId)).toEqual([]);
  });

  // Only the marked one of a pair says that they share, so whether the other still stands there is asked of its row.
  it.each([
    ["released", (v: Awaited<ReturnType<typeof venue>>, id: string) => transitionBookingCore(db, v.actor, id, { toState: "released" })],
    ["confirmed", (v: Awaited<ReturnType<typeof venue>>, id: string) => transitionBookingCore(db, v.actor, id, { toState: "ink" })],
    ["moved to a third evening", (v: Awaited<ReturnType<typeof venue>>, id: string) => updateBookingCore(db, v.actor, id, { ...MONDAY })],
    ["given a later option", (v: Awaited<ReturnType<typeof venue>>, id: string) => updateBookingCore(db, v.actor, id, { rank: 2 })],
  ] as const)("gives the marked one of a joint pair its option back, and not the mark, when the other has been %s meanwhile", async (_how, go) => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { jointFlag: true });
    expect(await updateBookingCore(db, v.actor, macleod.id, { ...SUNDAY })).toMatchObject({ ok: true });
    expect(await go(v, fraser.id)).toMatchObject({ ok: true });
    expect(await undo(v.actor, macleod, await stored(macleod.id))).toMatchObject({ ok: true, booking: { rank: 1, jointFlag: false } });
    expect(await stored(macleod.id)).toMatchObject({ startsAt: macleod.startsAt, rank: 1, jointFlag: false });
    expect(await notices(v.venueId)).toEqual([]);
  });

  // The first of those that share is the unmarked one. With the marks of the others gone, nothing else would say it.
  it.each([
    ["released", (v: Awaited<ReturnType<typeof venue>>, id: string) => transitionBookingCore(db, v.actor, id, { toState: "released" })],
    ["confirmed", (v: Awaited<ReturnType<typeof venue>>, id: string) => transitionBookingCore(db, v.actor, id, { toState: "ink" })],
    ["moved to a third evening", (v: Awaited<ReturnType<typeof venue>>, id: string) => updateBookingCore(db, v.actor, id, { ...MONDAY })],
    ["given a later option", (v: Awaited<ReturnType<typeof venue>>, id: string) => updateBookingCore(db, v.actor, id, { rank: 2 })],
  ] as const)("marks the unmarked one of three that share when it comes back and the third has been %s meanwhile", async (_how, go) => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { jointFlag: true });
    const guild = await v.make("Guild dinner", { jointFlag: true });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY })).toMatchObject({ ok: true });
    expect(await go(v, guild.id)).toMatchObject({ ok: true });
    expect(await stored(macleod.id)).toMatchObject({ rank: 1, jointFlag: false });
    expect(await undo(v.actor, fraser, await stored(fraser.id))).toMatchObject({ ok: true, booking: { rank: 1, jointFlag: true } });
    expect(await stored(macleod.id)).toMatchObject({ rank: 1, jointFlag: false });
    expect(await notices(v.venueId)).toEqual([]);
  });

  it("marks the unmarked one of a pair that comes back within the evening to a partner whose mark has ended", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { jointFlag: true });
    // An hour on the two still share. Earlier in the day the other one stands alone.
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...AN_HOUR_ON })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, v.actor, macleod.id, { startsAt: "2030-06-15T12:00:00.000Z", endsAt: "2030-06-15T17:00:00.000Z" }))
      .toMatchObject({ ok: true, booking: { rank: 1, jointFlag: false } });
    expect(await undo(v.actor, fraser, await stored(fraser.id))).toMatchObject({ ok: true, booking: { rank: 1, jointFlag: true } });
  });

  it("keeps the mark of a hold that waits for its partner to be written when a slip of it is undone", async () => {
    const v = await venue();
    const guild = await v.make("Guild dinner", { jointFlag: true });
    expect(await updateBookingCore(db, v.actor, guild.id, { ...SUNDAY })).toMatchObject({ ok: true });
    expect(await undo(v.actor, guild, await stored(guild.id))).toMatchObject({ ok: true, booking: { rank: 1, jointFlag: true } });
  });

  it("undoes two moves one after the other", async () => {
    const v = await venue();
    const first = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    expect(await updateBookingCore(db, v.actor, first.id, { ...SUNDAY })).toMatchObject({ ok: true });
    const second = await stored(first.id);
    expect(await updateBookingCore(db, v.actor, first.id, { ...MONDAY })).toMatchObject({ ok: true });
    expect(await undo(v.actor, second, await stored(first.id))).toMatchObject({ ok: true });
    expect(await undo(v.actor, first, await stored(first.id))).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "2 MacLeod wedding"]);
  });

  it("gives it back to a colleague who moves it, beside a hold that was made behind the others meanwhile", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY })).toMatchObject({ ok: true });
    await v.make("Rotary lunch", { rank: 3 });
    expect(await undo(v.admin, fraser, await stored(fraser.id))).toMatchObject({ ok: true, booking: { rank: 1 } });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "2 MacLeod wedding", "3 Rotary lunch"]);
    expect((await notices(v.venueId))[0]?.body).toBe(`Fraser wedding was moved back by Isla Bain, so MacLeod wedding is 2nd option again. ${NO_LONGER}`);
  });

  it("tells the owner of a hold with no option number, made 1st by a slip, that it has none again", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { rank: undefined });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY })).toMatchObject({ ok: true });
    expect(await stored(macleod.id)).toMatchObject({ rank: 1 });
    expect(await undo(v.actor, fraser, await stored(fraser.id))).toMatchObject({ ok: true, booking: { rank: 1 } });
    expect(await stored(macleod.id)).toMatchObject({ rank: null });
    expect((await notices(v.venueId))[0]?.body).toBe(`Fraser wedding was moved back by Moira Stewart, so MacLeod wedding has no option number again. ${NO_LONGER}`);
  });

  it("moves a hold back with the option somebody gave it where it was put", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, v.admin, fraser.id, { rank: 2 })).toMatchObject({ ok: true });
    expect(await undo(v.actor, fraser, await stored(fraser.id))).toMatchObject({ ok: true, booking: { rank: 2 } });
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding", "2 Fraser wedding"]);
  });

  it("leaves the evening a hold was dropped on by mistake as it was before, and tells nobody there anything", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const ceilidh = await v.make("Sunday ceilidh", { ...SUNDAY });
    await v.make("Sunday dinner", { ...SUNDAY, rank: 2 });
    // Its 1st option is confirmed, and the 2nd stays 2nd.
    expect(await transitionBookingCore(db, v.actor, ceilidh.id, { toState: "ink" })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY })).toMatchObject({ ok: true });
    expect(await undo(v.actor, fraser, await stored(fraser.id))).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "2 Sunday dinner"]);
    expect(await notices(v.venueId)).toEqual([]);
  });

  it("closes that evening up behind it when somebody was put behind it there meanwhile", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY })).toMatchObject({ ok: true });
    await v.make("Sunday dinner", { ...SUNDAY, rank: 2 });
    expect(await undo(v.actor, fraser, await stored(fraser.id))).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 Sunday dinner"]);
    expect((await notices(v.venueId)).map((notice) => notice.title)).toEqual(["Now 1st option: Sunday 16 June 2030, Grand Hall"]);
  });

  it.each([
    ["somebody has taken a place it would give back", async (v: Awaited<ReturnType<typeof venue>>, _macleod: BookingRow) => {
      await v.make("Rotary lunch", { rank: 2 });
    }, 3],
    ["the hold it moved up has been moved since", async (v: Awaited<ReturnType<typeof venue>>, macleod: BookingRow) => {
      expect(await updateBookingCore(db, v.actor, macleod.id, { ...AN_HOUR_ON })).toMatchObject({ ok: true });
    }, 2],
    ["two minutes have passed", (_v: Awaited<ReturnType<typeof venue>>, _macleod: BookingRow) => {
      const later = Date.now() + 2 * 60_000 + 1000;
      vi.spyOn(Date, "now").mockReturnValue(later);
      return Promise.resolve();
    }, 2],
  ] as const)("judges a move back like any other when %s", async (_when, meanwhile, next) => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { rank: 2 });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY })).toMatchObject({ ok: true });
    await meanwhile(v, macleod);
    const stands = await ladder(v.venueId);
    expect(await undo(v.actor, fraser, await stored(fraser.id))).toMatchObject({ ok: false, code: "OPTION_TAKEN", details: { next } });
    expect(await ladder(v.venueId)).toEqual(stands);
  });

  it("keeps the option somebody gives it on the way back", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SATURDAY, rank: 2 })).toMatchObject({ ok: true, booking: { rank: 2 } });
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding", "2 Fraser wedding"]);
  });

  // --- the joint mark --------------------------------------------------------

  it("ends the joint mark of the hold that is left alone, and keeps it for two that still share", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding", { jointFlag: true });
    const macleod = await v.make("MacLeod wedding", { jointFlag: true });
    await v.make("Guild dinner", { jointFlag: true });
    expect(await transitionBookingCore(db, v.actor, fraser.id, { toState: "released" })).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 joint Guild dinner", "1 joint MacLeod wedding"]);
    expect(await updateBookingCore(db, v.actor, macleod.id, { ...SUNDAY })).toMatchObject({ ok: true, booking: { rank: 1, jointFlag: false } });
    expect(await ladder(v.venueId)).toEqual(["1 Guild dinner", "1 MacLeod wedding"]);
    // Neither moved up: nobody is told anything.
    expect(await notices(v.venueId)).toEqual([]);
  });

  it("keeps the mark of a hold on another evening that waits for its partner to be written", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("Guild dinner", { ...SUNDAY, jointFlag: true });
    expect(await transitionBookingCore(db, v.actor, fraser.id, { toState: "released" })).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 joint Guild dinner"]);
  });

  it("judges a joint hold that leaves its partner as one hold where it goes", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding", { jointFlag: true });
    await v.make("MacLeod wedding", { jointFlag: true });
    await v.make("Sunday ceilidh", { ...SUNDAY });
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY })).toMatchObject({ ok: false, code: "OPTION_TAKEN", details: { next: 2 } });
    expect(await ladder(v.venueId)).toEqual(["1 joint Fraser wedding", "1 joint MacLeod wedding", "1 Sunday ceilidh"]);
    // Moved within their evening the two still share.
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...AN_HOUR_ON })).toMatchObject({ ok: true, booking: { jointFlag: true } });
    // Said to share where it goes, it does.
    expect(await updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY, jointFlag: true })).toMatchObject({ ok: true, booking: { jointFlag: true } });
    expect(await ladder(v.venueId)).toEqual(["1 joint Fraser wedding", "1 MacLeod wedding", "1 Sunday ceilidh"]);
  });

  it("judges the marked one of a joint pair like any other hold where it goes", async () => {
    const v = await venue();
    // As the Diary makes a pair: the second is marked, the first is not.
    await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { jointFlag: true });
    await v.make("Sunday ceilidh", { ...SUNDAY });
    expect(await updateBookingCore(db, v.actor, macleod.id, { ...SUNDAY })).toMatchObject({ ok: false, code: "OPTION_TAKEN", details: { next: 2 } });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 joint MacLeod wedding", "1 Sunday ceilidh"]);
    // Moved within their evening the two still share.
    expect(await updateBookingCore(db, v.actor, macleod.id, { ...AN_HOUR_ON })).toMatchObject({ ok: true, booking: { rank: 1, jointFlag: true } });
    // Where nobody stands it takes its option along, and not the mark.
    expect(await updateBookingCore(db, v.actor, macleod.id, { ...MONDAY })).toMatchObject({ ok: true, booking: { rank: 1, jointFlag: false } });
  });

  it("judges a hold whose mark nobody shares, unless the mark is given with the move", async () => {
    const v = await venue();
    await v.make("Fraser wedding");
    const guild = await v.make("Guild dinner", { ...SUNDAY, jointFlag: true });
    expect(await updateBookingCore(db, v.actor, guild.id, { ...SATURDAY })).toMatchObject({ ok: false, code: "OPTION_TAKEN", details: { next: 2 } });
    expect(await updateBookingCore(db, v.actor, guild.id, { ...SATURDAY, jointFlag: true })).toMatchObject({ ok: true, booking: { rank: 1, jointFlag: true } });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 joint Guild dinner"]);
  });

  it.each([
    ["put back to interest only", null],
    ["put back to interest only before its mark went with it", true],
  ] as const)("judges the option given to a joint hold that was %s", async (_how, leftOver) => {
    const v = await venue();
    await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { jointFlag: true });
    expect(await transitionBookingCore(db, v.admin, macleod.id, { toState: "prospect" })).toMatchObject({ ok: true, booking: { jointFlag: false } });
    if (leftOver !== null) await db.update(schema.bookings).set({ jointFlag: leftOver }).where(eq(schema.bookings.id, macleod.id));
    // The drawer sends the option, and the mark only when somebody gives it.
    expect(await transitionBookingCore(db, v.actor, macleod.id, { toState: "hold", hold: { rank: 1 } }))
      .toMatchObject({ ok: false, code: "OPTION_TAKEN", details: { next: 2 } });
    expect(await transitionBookingCore(db, v.actor, macleod.id, { toState: "hold", hold: { rank: 2 } }))
      .toMatchObject({ ok: true, booking: { rank: 2, jointFlag: false } });
  });

  it("refuses to end one hold's joint mark while another still has its option", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding", { jointFlag: true });
    await v.make("MacLeod wedding", { jointFlag: true });
    expect(await updateBookingCore(db, v.actor, fraser.id, { jointFlag: false })).toMatchObject({ ok: false, code: "OPTION_TAKEN", details: { next: 2 } });
    expect(await updateBookingCore(db, v.actor, fraser.id, { jointFlag: false, rank: 2 })).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding", "2 Fraser wedding"]);
  });

  // The pair as the Diary makes it: the first unmarked, the second marked.
  it.each([
    ["released", (v: Awaited<ReturnType<typeof venue>>, id: string) => transitionBookingCore(db, v.actor, id, { toState: "released" })],
    ["moved to another evening", (v: Awaited<ReturnType<typeof venue>>, id: string) => updateBookingCore(db, v.actor, id, { ...SUNDAY })],
    ["confirmed", (v: Awaited<ReturnType<typeof venue>>, id: string) => transitionBookingCore(db, v.actor, id, { toState: "ink" })],
  ] as const)("calls the one that is left no longer joint when the hold it shared with is %s", async (_how, go) => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { jointFlag: true });
    expect(await go(v, fraser.id)).toMatchObject({ ok: true });
    expect(await stored(macleod.id)).toMatchObject({ rank: 1, jointFlag: false });
    expect(await notices(v.venueId)).toEqual([]);
  });

  it("keeps the mark of two that still share when a third is confirmed, and moves nobody up", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { jointFlag: true });
    await v.make("Guild dinner", { jointFlag: true });
    await v.make("Rotary lunch", { rank: 2 });
    expect(await transitionBookingCore(db, v.actor, fraser.id, { toState: "ink" })).toMatchObject({ ok: true, booking: { rank: null, jointFlag: false }, resequence: null });
    expect(await ladder(v.venueId)).toEqual(["1 joint Guild dinner", "1 joint MacLeod wedding", "2 Rotary lunch"]);
    expect(await notices(v.venueId)).toEqual([]);
  });

  it("puts a joint hold back without its mark when nobody has its option any more", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { jointFlag: true });
    expect(await transitionBookingCore(db, v.admin, macleod.id, { toState: "cancelled" })).toMatchObject({ ok: true });
    expect(await transitionBookingCore(db, v.actor, fraser.id, { toState: "released" })).toMatchObject({ ok: true });
    expect(await transitionBookingCore(db, v.admin, macleod.id, { toState: "hold" })).toMatchObject({ ok: true, booking: { rank: 1, jointFlag: false } });
  });

  it("confirms one hold and moves the one it shares with at the same moment", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { jointFlag: true });
    // Both wait for the room's options first, whichever booking each is about.
    const blocker = await pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query(...lockOptionsOf(v.spaceId));
      const confirming = transitionBookingCore(db, v.actor, fraser.id, { toState: "ink" });
      await expect.poll(waiting, { timeout: 5000 }).toBe(1);
      const moving = updateBookingCore(db, v.actor, macleod.id, { ...SUNDAY });
      await expect.poll(waiting, { timeout: 5000 }).toBe(2);
      await blocker.query("COMMIT");
      expect(await Promise.all([confirming, moving])).toMatchObject([{ ok: true }, { ok: true }]);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    expect(await stored(macleod.id)).toMatchObject({ rank: 1, jointFlag: false });
  });

  // --- the administrator's steps ---------------------------------------------

  it.each([
    ["cancelled", "cancelled"],
    ["prospect", "put back to interest only"],
    ["internal_block", "made a house block"],
  ] as const)("closes the ladder when an administrator makes the 1st option %s", async (toState, words) => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    const done = await transitionBookingCore(db, v.admin, fraser.id, { toState });
    expect(done).toMatchObject({ ok: true, resequence: { promotedToFirst: [{ title: "MacLeod wedding" }] } });
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding"]);
    expect((await notices(v.venueId)).map((notice) => notice.body)).toEqual([
      `MacLeod wedding has moved up. The hold ahead of it was ${words} by Isla Bain. ${DRAFTED} When the client answers, Isla Bain in the office will confirm or release the hold.`,
    ]);
  });

  it("takes the option off a hold put back to interest only", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    expect(await transitionBookingCore(db, v.admin, fraser.id, { toState: "prospect" })).toMatchObject({ ok: true });
    expect(await stored(fraser.id)).toMatchObject({ kind: "prospect", status: "active", rank: null });
  });

  it("puts a cancelled hold back at its own option when that is free, and at the next free one when it is not", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    expect(await transitionBookingCore(db, v.admin, fraser.id, { toState: "cancelled" })).toMatchObject({ ok: true });
    expect(await transitionBookingCore(db, v.admin, fraser.id, { toState: "hold" })).toMatchObject({ ok: true, booking: { rank: 1 } });

    await v.make("MacLeod wedding", { rank: 2 });
    expect(await transitionBookingCore(db, v.admin, fraser.id, { toState: "cancelled" })).toMatchObject({ ok: true });
    expect(await transitionBookingCore(db, v.admin, fraser.id, { toState: "hold" })).toMatchObject({ ok: true, booking: { rank: 2 } });
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding", "2 Fraser wedding"]);
  });

  // --- a confirmed booking that goes -----------------------------------------

  it.each([
    ["is cancelled", "was cancelled by Moira Stewart", (v: Awaited<ReturnType<typeof venue>>, id: string) =>
      transitionBookingCore(db, v.actor, id, { toState: "cancelled" })],
    ["is moved to another evening", "was moved to another time by Moira Stewart", (v: Awaited<ReturnType<typeof venue>>, id: string) =>
      updateBookingCore(db, v.actor, id, { ...MONDAY })],
    ["is moved to another room", "was moved to another room by Moira Stewart", (v: Awaited<ReturnType<typeof venue>>, id: string) =>
      updateBookingCore(db, v.actor, id, { spaceId: v.saloonId })],
  ] as const)("tells the 1st option's owner that the date is free when the confirmed booking over it %s", async (_how, words, go) => {
    const v = await venue();
    const first = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    await v.make("Sunday ceilidh", { ...SUNDAY });
    const dinner = await v.confirmed("Chamber dinner", { startsAt: "2030-06-15T21:00:00.000Z", endsAt: "2030-06-15T23:00:00.000Z" });
    expect(await transitionBookingCore(db, v.actor, first.id, { toState: "released" })).toMatchObject({ ok: true });
    expect((await notices(v.venueId))[0]?.body).toContain("There is nothing to offer the client yet.");

    const gone = await go(v, dinner.id);
    expect(gone).toMatchObject({ ok: true });
    const told = (await notices(v.venueId)).filter((notice) => !notice.body.includes("There is nothing to offer"));
    expect(told).toEqual([{
      to: v.sam, title: "Free to offer: Saturday 15 June 2030, Grand Hall",
      body: `Chamber dinner ${words}, so nothing is confirmed over MacLeod wedding any more. It is 1st option. ${DRAFTED} ${OFFICE_ANSWERS}`,
    }]);
    expect(gone.ok ? gone.promotionNotices : undefined).toMatchObject([{ recipientUserIds: [v.sam] }]);
  });

  it("tells the 1st option's owner, and not its own, when a confirmed booking is put back to provisional", async () => {
    const v = await venue();
    await v.make("MacLeod wedding");
    const dinner = await v.confirmed("Chamber dinner", { startsAt: "2030-06-15T21:00:00.000Z", endsAt: "2030-06-15T23:30:00.000Z" });
    const hold = { ...HYGIENE, ownerUserId: v.sam };
    expect(await transitionBookingCore(db, v.admin, dinner.id, { toState: "hold", hold: { ...hold, rank: 1 } }))
      .toMatchObject({ ok: false, code: "OPTION_TAKEN", details: { next: 2 } });
    expect(await notices(v.venueId)).toEqual([]);
    expect(await transitionBookingCore(db, v.admin, dinner.id, { toState: "hold", hold: { ...hold, rank: 1, jointFlag: true } })).toMatchObject({ ok: true });
    expect((await notices(v.venueId)).map((notice) => notice.title)).toEqual(["Free to offer: Saturday 15 June 2030, Grand Hall"]);
    expect((await notices(v.venueId))[0]?.body).toContain("Chamber dinner was put back to provisional by Isla Bain, so nothing is confirmed over MacLeod wedding any more. It is joint 1st option.");
  });

  it("tells nobody the date is free while another confirmed booking stands over the hold, or the first still does", async () => {
    const v = await venue();
    await v.make("MacLeod wedding");
    const dinner = await v.confirmed("Chamber dinner", { startsAt: "2030-06-15T21:00:00.000Z", endsAt: "2030-06-15T23:00:00.000Z" });
    const talk = await v.confirmed("Lunch talk", { startsAt: "2030-06-15T15:00:00.000Z", endsAt: "2030-06-15T17:00:00.000Z" });
    expect(await updateBookingCore(db, v.actor, dinner.id, { startsAt: "2030-06-15T21:30:00.000Z" })).toMatchObject({ ok: true });
    expect(await transitionBookingCore(db, v.actor, talk.id, { toState: "cancelled" })).toMatchObject({ ok: true });
    expect(await notices(v.venueId)).toEqual([]);
  });

  // --- at the same moment ----------------------------------------------------

  it("lets two holds change rooms with one another at the same moment", async () => {
    const v = await venue();
    const [firstRoom, secondRoom] = [v.spaceId, v.saloonId].sort();
    if (firstRoom === undefined || secondRoom === undefined) throw new Error("two rooms expected");
    const there = await v.make("Fraser wedding", { spaceId: firstRoom });
    const back = await v.make("Sunday ceilidh", { ...SUNDAY, spaceId: secondRoom });
    // Both are made to wait at the first room's options, the one that leaves
    // it asked first: taken in any other order the two would each hold a room
    // the other waits for.
    const blocker = await pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query(...lockOptionsOf(firstRoom));
      const leaving = updateBookingCore(db, v.actor, there.id, { spaceId: secondRoom });
      await expect.poll(waiting, { timeout: 5000 }).toBe(1);
      const arriving = updateBookingCore(db, v.actor, back.id, { spaceId: firstRoom });
      await expect.poll(waiting, { timeout: 5000 }).toBe(2);
      await blocker.query("COMMIT");
      expect(await Promise.all([leaving, arriving])).toMatchObject([{ ok: true }, { ok: true }]);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    expect([(await stored(there.id)).spaceId, (await stored(back.id)).spaceId]).toEqual([secondRoom, firstRoom]);
  });

  it("gives one place to one of two holds moved to the same evening at the same moment", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const ceilidh = await v.make("Sunday ceilidh", { ...SUNDAY });
    const second = await db.transaction(async (tx) => {
      expect(await updateBookingCore(tx, v.actor, fraser.id, { ...MONDAY })).toMatchObject({ ok: true });
      const asked = updateBookingCore(db, v.actor, ceilidh.id, { ...MONDAY });
      await expect.poll(waiting, { timeout: 5000 }).toBe(1);
      return { asked };
    });
    expect(await second.asked).toMatchObject({ ok: false, code: "OPTION_TAKEN", details: { next: 2 } });
    expect((await stored(ceilidh.id)).startsAt.toISOString()).toBe(SUNDAY.startsAt);
  });

  it("closes the ladder a hold stands in now, when a colleague moved it to another room while this move waited", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("Saloon dinner", { spaceId: v.saloonId, rank: 2 });
    const second = await db.transaction(async (tx) => {
      expect(await updateBookingCore(tx, v.actor, fraser.id, { spaceId: v.saloonId })).toMatchObject({ ok: true });
      const asked = updateBookingCore(db, v.actor, fraser.id, { ...SUNDAY });
      await expect.poll(waiting, { timeout: 5000 }).toBe(1);
      return { asked };
    });
    expect(await second.asked).toMatchObject({ ok: true, booking: { spaceId: v.saloonId } });
    expect(await ladder(v.venueId)).toEqual(["1 Fraser wedding", "1 Saloon dinner"]);
  });

  it("makes a new hold wait for a release in that room, and gives it the place that was freed", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    await v.make("MacLeod wedding", { rank: 2 });
    const second = await db.transaction(async (tx) => {
      expect(await transitionBookingCore(tx, v.actor, fraser.id, { toState: "released" })).toMatchObject({ ok: true });
      const asked = createBookingCore(db, v.actor, {
        venueId: v.venueId, spaceId: v.spaceId, kind: "hold", title: "Guild dinner", ownerUserId: v.sam, rank: 2, ...SATURDAY, ...HYGIENE,
      });
      await expect.poll(waiting, { timeout: 5000 }).toBe(1);
      return { asked };
    });
    expect(await second.asked).toMatchObject({ ok: true });
    expect(await ladder(v.venueId)).toEqual(["1 MacLeod wedding", "2 Guild dinner"]);
  });

  it("lets a release and a move cross in one room", async () => {
    const v = await venue();
    const fraser = await v.make("Fraser wedding");
    const macleod = await v.make("MacLeod wedding", { rank: 2 });
    const guild = await v.make("Guild dinner", { rank: 3 });
    for (let round = 0; round < 5; round += 1) {
      const to = round % 2 === 0 ? { ...SUNDAY } : { ...SATURDAY, rank: 3 };
      const outcomes = await Promise.all([
        updateBookingCore(db, v.actor, guild.id, to),
        updateBookingCore(db, v.actor, macleod.id, { title: `MacLeod wedding ${String(round)}` }),
      ]);
      expect(outcomes).toMatchObject([{ ok: true }, { ok: true }]);
    }
    const outcomes = await Promise.all([
      transitionBookingCore(db, v.actor, fraser.id, { toState: "released" }),
      updateBookingCore(db, v.actor, macleod.id, { ...MONDAY }),
    ]);
    expect(outcomes).toMatchObject([{ ok: true }, { ok: true }]);
    // Whichever came first, the hold that moved went with the option it had then.
    expect([["1 MacLeod wedding 4", "3 Guild dinner"], ["2 MacLeod wedding 4", "3 Guild dinner"]]).toContainEqual(await ladder(v.venueId));
  });
});
