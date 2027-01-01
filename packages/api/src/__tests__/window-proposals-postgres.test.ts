import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LAYOUT_STYLES, type CreateBookingInput } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { createBookingCore, transitionBookingCore, updateBookingCore, type MutationActor } from "../services/booking-mutations.js";
import { proposeWindowCore, type ProposalDeny } from "../services/window-proposals.js";

// Goal 19 S6 — the contract a client can only create or move a HOLD: proved
// on real rows, never through a mock. The client's side is admitted by the
// live event link (goal 15's revocation contract holds here too), the office
// by its venue, nobody else; the hold carries the hygiene the Diary demands
// with the office as its owner; a replayed key is the same hold; a decided
// (inked) window is no longer the client's to move; and the client can never
// ink.
//
// Never loads .env and never falls back to DATABASE_URL. The target must be
// the explicitly named disposable cluster for this slice on this machine.
process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_S6_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1"
    || parsed.pathname !== "/venviewer_s6_test" || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Window proposal tests require the explicit disposable database venviewer_s6_test on 127.0.0.1");
  }
}

function isDeny(result: unknown): result is ProposalDeny {
  return typeof result === "object" && result !== null && "ok" in result && (result as { readonly ok: unknown }).ok === false;
}
function granted<T>(result: T | ProposalDeny): Exclude<T, ProposalDeny> {
  if (isDeny(result)) throw new Error(`expected success, got ${result.code}: ${result.error}`);
  return result as Exclude<T, ProposalDeny>;
}
function refused(result: unknown): ProposalDeny {
  if (!isDeny(result)) throw new Error("expected a refusal");
  return result;
}

const DAY = "2030-05-10";
const at = (hhmm: string, day = DAY): string => `${day}T${hhmm}:00.000Z`;

describe.skipIf(target === undefined)("window proposals on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `s6_proposals_${randomUUID()}`, max: 8,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    const name = (await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name;
    expect(name).toBe("venviewer_s6_test");
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });
  }, 180_000);

  afterAll(async () => { await pool.end(); });

  interface Fixture {
    readonly venueId: string;
    readonly roomId: string;
    readonly otherRoomId: string;
    readonly eventId: string;
    readonly configurationId: string;
    readonly admin: MutationActor & { readonly name: string };
    readonly staff: MutationActor & { readonly name: string };
    readonly manager: MutationActor & { readonly name: string };
    readonly sales: MutationActor & { readonly name: string };
    readonly hallkeeper: MutationActor & { readonly name: string };
    readonly client: MutationActor & { readonly name: string };
    readonly planner: MutationActor & { readonly name: string };
    readonly stranger: MutationActor & { readonly name: string };
  }

  async function fixture(): Promise<Fixture> {
    const venueId = randomUUID(), otherVenueId = randomUUID(), roomId = randomUUID(), otherRoomId = randomUUID();
    const eventId = randomUUID(), configurationId = randomUUID();
    const outline = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    for (const id of [venueId, otherVenueId]) {
      await db.insert(schema.venues).values({ id, name: "TEST ONLY s6 proposals", slug: id, address: "Disposable fixture" });
    }
    await db.insert(schema.spaces).values([
      { id: roomId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: outline },
      { id: otherRoomId, venueId: otherVenueId, name: "Elsewhere", slug: "elsewhere", widthM: "9", lengthM: "9", heightM: "3", floorPlanOutline: outline },
    ]);
    const person = (role: string, name: string, venue: string | null = venueId) => ({ id: randomUUID(), role, venueId: venue, name, platformRole: "none" as const });
    const people = {
      admin: person("admin", "Isla Office"), staff: person("staff", "Fiona Desk"), manager: person("manager", "Morven Manager"),
      sales: person("sales", "Rab Sales"), hallkeeper: person("hallkeeper", "Callum Hallkeeper"),
      client: person("client", "Morag Client", null), planner: person("planner", "Pat Planner", null), stranger: person("client", "Somebody Else", null),
    };
    for (const p of Object.values(people)) {
      await db.insert(schema.users).values({ id: p.id, venueId: p.venueId, name: p.name, email: `${p.id}@s6.invalid`, role: p.role });
    }
    await db.insert(schema.events).values({ id: eventId, venueId, name: "Fixture dinner", eventType: "dinner", createdBy: people.admin.id, guestCount: 120 });
    // The client's plan, linked to the event: the one path that admits a client.
    await db.insert(schema.configurations).values({
      id: configurationId, spaceId: roomId, venueId, userId: people.client.id, name: "The client plan", layoutStyle: LAYOUT_STYLES[0],
    });
    await db.insert(schema.eventConfigurationLinks).values({ id: randomUUID(), eventId, configurationId, linkType: "source_configuration" });
    // The planner's own plan on the same event.
    const plannerPlan = randomUUID();
    await db.insert(schema.configurations).values({
      id: plannerPlan, spaceId: roomId, venueId, userId: people.planner.id, name: "The planner plan", layoutStyle: LAYOUT_STYLES[0],
    });
    await db.insert(schema.eventConfigurationLinks).values({ id: randomUUID(), eventId, configurationId: plannerPlan, linkType: "source_configuration" });
    return { venueId, roomId, otherRoomId, eventId, configurationId, ...people };
  }

  const propose = (f: Fixture, actor: MutationActor & { readonly name: string }, from: string, to: string, key = randomUUID(), spaceId?: string, day = DAY) =>
    proposeWindowCore(db, actor, f.eventId, { spaceId: spaceId ?? f.roomId, startsAt: at(from, day), endsAt: at(to, day), idempotencyKey: key });

  async function stored(bookingId: string) {
    const [row] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, bookingId));
    if (row === undefined) throw new Error("missing booking");
    return row;
  }

  it("lets the client propose a window as a hold the office owns, with the Diary's hygiene, and answers the client's narrow slot", async () => {
    const f = await fixture();
    const made = granted(await propose(f, f.client, "18:00", "23:00"));
    expect(made.replay).toBe(false);
    expect(made.slot).toMatchObject({ kind: "hold", title: "Fixture dinner", space: { id: f.roomId, name: "Grand Hall" }, startsAt: at("18:00"), endsAt: at("23:00") });
    expect(Object.keys(made.slot).sort()).toEqual(["bookingId", "endsAt", "kind", "space", "startsAt", "title"]);
    const row = await stored(made.slot.bookingId);
    expect(row).toMatchObject({ kind: "hold", status: "active", eventId: f.eventId, spaceId: f.roomId, createdBy: f.client.id, rank: 1, ownerUserId: f.admin.id });
    expect(row.decisionAt).not.toBeNull();
    expect(row.nextActionDueAt).not.toBeNull();
    expect(row.nextAction).toContain("Morag Client");
    expect(row.decisionAt?.getTime()).toBeLessThan(Date.parse(at("18:00")));
  });

  // A proposal's hold keeps its title wherever it moves, so it carries no day
  // (#407, the release lead's second ruling, item 1): an event nobody named is
  // titled by its occasion alone (eventTitleFor).
  it("titles a proposal on an event stored without a name by its occasion alone", async () => {
    // An event made before eventNameFor named every new one can hold "".
    const f = await fixture();
    await db.update(schema.events).set({ name: "", startsAt: new Date("2030-05-10T03:30:00.000Z"), endsAt: new Date("2030-05-10T08:00:00.000Z") })
      .where(eq(schema.events.id, f.eventId));
    const made = granted(await propose(f, f.client, "18:00", "23:00"));
    expect(made.slot.title).toBe("Dinner");
    const row = await stored(made.slot.bookingId);
    expect(row.title).toBe("Dinner");
    expect(row.nextAction).toBe("Decide Morag Client's proposed time for Dinner");
  });

  it("titles a proposal on an event the API named by its occasion alone, knowing that name by the venue's own day", async () => {
    // 03:30 UTC on 10 May is 23:30 on 9 May in New York, so the API named the
    // event for the 9th there. On a London clock these words would name
    // another day than the event's, and be read as a name a person gave.
    const f = await fixture();
    await db.update(schema.venues).set({ timezone: "America/New_York" }).where(eq(schema.venues.id, f.venueId));
    await db.update(schema.events).set({ name: "Dinner, 9 May 2030", startsAt: new Date("2030-05-10T03:30:00.000Z"), endsAt: new Date("2030-05-10T08:00:00.000Z") })
      .where(eq(schema.events.id, f.eventId));
    const made = granted(await propose(f, f.client, "18:00", "23:00"));
    expect(made.slot.title).toBe("Dinner");
    const row = await stored(made.slot.bookingId);
    expect(row.title).toBe("Dinner");
    expect(row.nextAction).toBe("Decide Morag Client's proposed time for Dinner");
  });

  it("replays the same key as the same hold, and moves the hold on a new key instead of making a second", async () => {
    const f = await fixture();
    const key = randomUUID();
    const first = granted(await propose(f, f.client, "18:00", "23:00", key));
    const again = granted(await propose(f, f.client, "18:00", "23:00", key));
    expect(again.replay).toBe(true);
    expect(again.slot.bookingId).toBe(first.slot.bookingId);
    const moved = granted(await propose(f, f.client, "19:00", "23:30"));
    expect(moved.replay).toBe(false);
    expect(moved.slot.bookingId).toBe(first.slot.bookingId);
    expect(await stored(first.slot.bookingId)).toMatchObject({ startsAt: new Date(at("19:00")), endsAt: new Date(at("23:30")), kind: "hold" });
    const holds = await db.select({ id: schema.bookings.id }).from(schema.bookings)
      .where(and(eq(schema.bookings.eventId, f.eventId), eq(schema.bookings.createdBy, f.client.id)));
    expect(holds).toHaveLength(1);
  });

  it("answers a replayed key on the event it was used on, and on no other", async () => {
    // One client, with a plan on an event at each of two venues.
    const f = await fixture();
    const g = await fixture();
    const theirPlan = randomUUID();
    await db.insert(schema.configurations).values({
      id: theirPlan, spaceId: g.roomId, venueId: g.venueId, userId: f.client.id, name: "A plan at the other venue", layoutStyle: LAYOUT_STYLES[0],
    });
    await db.insert(schema.eventConfigurationLinks).values({ id: randomUUID(), eventId: g.eventId, configurationId: theirPlan, linkType: "source_configuration" });
    const key = randomUUID();
    granted(await propose(f, f.client, "18:00", "23:00", key));
    // Their part in the first event ends; the key is sent to the second.
    await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, f.configurationId));
    const reused = refused(await propose(g, f.client, "18:00", "23:00", key));
    expect(reused).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await db.select({ id: schema.bookings.id }).from(schema.bookings)
      .where(and(eq(schema.bookings.eventId, g.eventId), eq(schema.bookings.createdBy, f.client.id)))).toEqual([]);
  });

  it("refuses a replayed key on another event at the same venue too", async () => {
    const f = await fixture();
    const secondEvent = randomUUID(), secondPlan = randomUUID();
    await db.insert(schema.events).values({ id: secondEvent, venueId: f.venueId, name: "Second dinner", eventType: "dinner", createdBy: f.admin.id, guestCount: 80 });
    await db.insert(schema.configurations).values({
      id: secondPlan, spaceId: f.roomId, venueId: f.venueId, userId: f.client.id, name: "The second plan", layoutStyle: LAYOUT_STYLES[0],
    });
    await db.insert(schema.eventConfigurationLinks).values({ id: randomUUID(), eventId: secondEvent, configurationId: secondPlan, linkType: "source_configuration" });
    const key = randomUUID();
    granted(await propose(f, f.client, "18:00", "23:00", key));
    const reused = refused(await proposeWindowCore(db, f.client, secondEvent,
      { spaceId: f.roomId, startsAt: at("18:00"), endsAt: at("23:00"), idempotencyKey: key }));
    expect(reused).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("admits a planner by their own link and the office at its venue; refuses manager, sales and hallkeeper", async () => {
    const f = await fixture();
    granted(await propose(f, f.planner, "12:00", "16:00"));
    const byStaff = granted(await propose(f, f.staff, "09:00", "11:00"));
    expect((await stored(byStaff.slot.bookingId)).ownerUserId).toBe(f.staff.id);
    for (const actor of [f.manager, f.sales, f.hallkeeper]) {
      expect(refused(await propose(f, actor, "12:00", "16:00")).status, actor.role).toBe(403);
    }
  });

  it("refuses a client with no link, and closes the door the instant the plan is deleted", async () => {
    const f = await fixture();
    expect(refused(await propose(f, f.stranger, "18:00", "23:00")).status).toBe(403);
    granted(await propose(f, f.client, "18:00", "23:00"));
    await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, f.configurationId));
    expect(refused(await propose(f, f.client, "19:00", "23:00")).status).toBe(403);
  });

  it("keeps the hold a hold: the client can never ink, and a window the office inked is no longer theirs to move", async () => {
    const f = await fixture();
    const made = granted(await propose(f, f.client, "18:00", "23:00"));
    expect(await transitionBookingCore(db, f.client, made.slot.bookingId, { toState: "ink" })).toMatchObject({ ok: false, status: 403 });
    expect(await transitionBookingCore(db, f.staff, made.slot.bookingId, { toState: "ink" })).toMatchObject({ ok: true });
    const decided = refused(await propose(f, f.client, "19:00", "23:30"));
    expect(decided.status).toBe(409);
    expect(decided.code).toBe("WINDOW_DECIDED");
    expect(await stored(made.slot.bookingId)).toMatchObject({ kind: "ink", startsAt: new Date(at("18:00")) });
  });

  /** Until `count` of this suite's connections wait on a lock: the racing writer has reached it.
   *  Polled for half the test's ten seconds, so a writer that never waits fails
   *  here, saying so, before the test times out and its finally blocks are cut short. */
  async function waitingOnLocks(count = 1): Promise<void> {
    await expect.poll(async () => Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = current_setting('application_name') AND wait_event_type = 'Lock'",
    )).rows[0]?.count), { timeout: 5_000 }).toBeGreaterThanOrEqual(count);
  }
  it("refuses a proposal whose hold the office moved to another event while it was being made, and moves nothing", async () => {
    const f = await fixture();
    const made = granted(await propose(f, f.client, "18:00", "23:00"));
    const merged = randomUUID();
    await db.insert(schema.events).values({ id: merged, venueId: f.venueId, name: "Merged enquiry", eventType: "dinner", createdBy: f.admin.id, guestCount: 80 });
    // The office binds the client's hold to the merged event; before that
    // commits, the client proposes a new time on the event it was on.
    let entered: () => void = () => undefined;
    let release: () => void = () => undefined;
    const inside = new Promise<void>((resolve) => { entered = resolve; });
    const open = new Promise<void>((resolve) => { release = resolve; });
    const rebinding = db.transaction(async (tx) => {
      const rebound = await updateBookingCore(tx, f.admin, made.slot.bookingId, { eventId: merged });
      entered();
      await open;
      return rebound;
    });
    await inside;
    const proposing = propose(f, f.client, "19:00", "23:30");
    try {
      await waitingOnLocks();
    } finally {
      // A poll that fails still lets the held transaction go.
      release();
    }
    const [rebound, proposal] = await Promise.all([rebinding, proposing]);
    expect(rebound).toMatchObject({ ok: true });
    expect(refused(proposal)).toMatchObject({ status: 409, code: "WINDOW_DECIDED" });
    // The hold stands on the merged event where the office left it, and no
    // event's floor is told it moved.
    expect(await stored(made.slot.bookingId)).toMatchObject({ eventId: merged, startsAt: new Date(at("18:00")), endsAt: new Date(at("23:00")) });
    expect(await db.select({ id: schema.eventPlanChanges.id }).from(schema.eventPlanChanges)
      .where(eq(schema.eventPlanChanges.sourceId, made.slot.bookingId))).toEqual([]);
  });

  it("refuses a window that has already ended, a room of another venue, and an event that does not exist", async () => {
    const f = await fixture();
    expect(refused(await propose(f, f.client, "18:00", "23:00", randomUUID(), f.otherRoomId)).code).toBe("SPACE_VENUE_MISMATCH");
    const past = refused(await proposeWindowCore(db, f.client, f.eventId, {
      spaceId: f.roomId, startsAt: "2020-01-01T18:00:00.000Z", endsAt: "2020-01-01T23:00:00.000Z", idempotencyKey: randomUUID(),
    }));
    expect(past.code).toBe("WINDOW_PAST");
    expect(refused(await proposeWindowCore(db, f.client, randomUUID(), {
      spaceId: f.roomId, startsAt: at("18:00"), endsAt: at("23:00"), idempotencyKey: randomUUID(),
    })).status).toBe(404);
  });

  it("keeps the decision date on a move while it still comes before the window, and sets a new one when it would not (supplier-requests-6)", async () => {
    const f = await fixture();
    const first = granted(await propose(f, f.client, "18:00", "23:00"));
    const proposed = await stored(first.slot.bookingId);
    if (proposed.decisionAt === null) throw new Error("expected a decision date");

    // Later: the date already chosen still comes first, and stays.
    granted(await propose(f, f.client, "19:00", "23:30", randomUUID()));
    const later = await stored(first.slot.bookingId);
    expect(later.decisionAt).toEqual(proposed.decisionAt);
    expect(later.nextActionDueAt).toEqual(proposed.nextActionDueAt);

    // Sooner than that date: a new date before the window, a day before doors.
    const soonDay = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    granted(await propose(f, f.client, "18:00", "23:00", randomUUID(), undefined, soonDay));
    const sooner = await stored(first.slot.bookingId);
    const soonStart = Date.parse(at("18:00", soonDay));
    expect(proposed.decisionAt.getTime()).toBeGreaterThan(soonStart);
    expect(sooner.decisionAt?.getTime()).toBe(soonStart - 86_400_000);
    expect(sooner.nextActionDueAt).toEqual(sooner.decisionAt);
  });

  it("moves the event's phases with a proposal moved whole, and none with a change of its length but its Setup's start", async () => {
    const f = await fixture();
    granted(await propose(f, f.client, "18:00", "23:00"));
    // The event's Setup from the hire's start until 20:00, and its speeches at 21:00.
    const [setup, speeches] = await db.insert(schema.eventPhases).values([
      { eventId: f.eventId, spaceId: f.roomId, templateKey: null, name: "Setup", sortOrder: 0, startsAt: new Date(at("18:00")), durationMinutes: 120 },
      { eventId: f.eventId, spaceId: f.roomId, templateKey: null, name: "Speeches", sortOrder: 1, startsAt: new Date(at("21:00")), durationMinutes: 30 },
    ]).returning({ id: schema.eventPhases.id });
    if (setup === undefined || speeches === undefined) throw new Error("expected the phases");
    const where = async (): Promise<[string | undefined, number | undefined][]> => {
      const rows = await db.select({ id: schema.eventPhases.id, startsAt: schema.eventPhases.startsAt, durationMinutes: schema.eventPhases.durationMinutes })
        .from(schema.eventPhases).where(eq(schema.eventPhases.eventId, f.eventId));
      return [setup.id, speeches.id].map((id) => {
        const row = rows.find((candidate) => candidate.id === id);
        return [row?.startsAt?.toISOString(), row?.durationMinutes];
      });
    };
    // An hour earlier start, same end: the Setup opens at 17:00 and still ends at 20:00; the speeches stay.
    granted(await propose(f, f.client, "17:00", "23:00"));
    expect(await where()).toEqual([[at("17:00"), 180], [at("21:00"), 30]]);
    // Back as it was.
    granted(await propose(f, f.client, "18:00", "23:00"));
    expect(await where()).toEqual([[at("18:00"), 120], [at("21:00"), 30]]);
    // Moved whole an hour earlier: everything goes with it.
    granted(await propose(f, f.client, "17:00", "22:00"));
    expect(await where()).toEqual([[at("17:00"), 120], [at("20:00"), 30]]);
  });

  /** The room's live holds, by option. */
  async function ladderOf(roomId: string): Promise<string[]> {
    const rows = await db.select({ title: schema.bookings.title, rank: schema.bookings.rank, startsAt: schema.bookings.startsAt }).from(schema.bookings)
      .where(and(eq(schema.bookings.spaceId, roomId), eq(schema.bookings.kind, "hold"), eq(schema.bookings.status, "active")))
      .orderBy(asc(schema.bookings.rank), asc(schema.bookings.title));
    return rows.map((row) => `${String(row.rank)} ${row.title}`);
  }

  const held = (f: Fixture, title: string, rank: number, over: Partial<CreateBookingInput> = {}): CreateBookingInput => ({
    venueId: f.venueId, spaceId: f.roomId, kind: "hold", title, ownerUserId: f.sales.id, rank, startsAt: at("18:00"), endsAt: at("23:00"),
    decisionAt: "2030-04-01T09:00:00.000Z", nextAction: "Call the client", nextActionDueAt: "2030-04-01T09:00:00.000Z", ...over,
  });

  it("waits for a hold being written in that room, and takes the option after it", async () => {
    const f = await fixture();
    let proposing: ReturnType<typeof propose> | undefined;
    await db.transaction(async (tx) => {
      expect(await createBookingCore(tx, f.staff, held(f, "Fraser wedding", 1))).toMatchObject({ ok: true });
      // Not committed, so nobody else can read it: the proposal has to wait.
      proposing = propose(f, f.client, "18:00", "23:00");
      await waitingOnLocks();
    });
    if (proposing === undefined) throw new Error("nothing was proposed");
    expect(await proposing).toMatchObject({ ok: true, status: 201 });
    expect(await ladderOf(f.roomId)).toEqual(["1 Fraser wedding", "2 Fixture dinner"]);
  });

  it("closes the ladder a moved proposal leaves, tells the hold that is now 1st, and goes behind the holds where it lands", async () => {
    const f = await fixture();
    granted(await propose(f, f.client, "18:00", "23:00"));
    expect(await createBookingCore(db, f.staff, held(f, "Fraser wedding", 2))).toMatchObject({ ok: true });
    const next = { startsAt: at("18:00", "2030-05-11"), endsAt: at("23:00", "2030-05-11") };
    expect(await createBookingCore(db, f.staff, held(f, "Guild dinner", 1, next))).toMatchObject({ ok: true });

    const moved = granted(await propose(f, f.client, "18:00", "23:00", randomUUID(), undefined, "2030-05-11"));
    expect(await ladderOf(f.roomId)).toEqual(["1 Fraser wedding", "1 Guild dinner", "2 Fixture dinner"]);
    const told = await db.select({ to: schema.eventPlanNotifications.recipientUserId, body: schema.eventPlanNotifications.body })
      .from(schema.eventPlanNotifications).where(and(eq(schema.eventPlanNotifications.venueId, f.venueId), eq(schema.eventPlanNotifications.recipientUserId, f.sales.id)));
    expect(told.map((notice) => notice.body)).toEqual([
      expect.stringMatching(/^Fraser wedding has moved up\. The hold ahead of it was moved to another time by Morag Client\./u),
    ]);
    expect(moved.promotionNotices).toMatchObject([{ recipientUserIds: [f.sales.id] }]);
  });

  it.each([
    ["the same room", (_f: Fixture) => Promise.resolve<string | undefined>(undefined)],
    ["two rooms", async (f: Fixture) => {
      const saloon = randomUUID();
      const outline = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
      await db.insert(schema.spaces).values({ id: saloon, venueId: f.venueId, name: "Saloon", slug: "saloon", widthM: "9", lengthM: "9", heightM: "3", floorPlanOutline: outline });
      return saloon as string | undefined;
    }],
  ] as const)("keeps one hold of a client who proposes twice at the same moment, for %s", async (_where, prepare) => {
    const f = await fixture();
    const second = await prepare(f);
    // Both have read that nothing is proposed yet before either is let go on.
    const blocker = await pool.connect();
    let both: readonly Promise<Awaited<ReturnType<typeof propose>>>[] = [];
    try {
      await blocker.query("BEGIN");
      for (const roomId of new Set([f.roomId, second ?? f.roomId])) {
        await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`hold-options:${roomId}`]);
      }
      both = [propose(f, f.client, "18:00", "23:00"), propose(f, f.client, "18:00", "23:00", randomUUID(), second)];
      await waitingOnLocks(2);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    expect(await Promise.all(both)).toMatchObject([{ ok: true }, { ok: true }]);
    const live = await db.select({ rank: schema.bookings.rank }).from(schema.bookings)
      .where(and(eq(schema.bookings.eventId, f.eventId), eq(schema.bookings.createdBy, f.client.id), eq(schema.bookings.status, "active")));
    expect(live).toEqual([{ rank: 1 }]);
  });

  it("answers one press sent twice at the same moment as one proposal", async () => {
    const f = await fixture();
    const key = randomUUID();
    const both = (await Promise.all([propose(f, f.client, "18:00", "23:00", key), propose(f, f.client, "18:00", "23:00", key)])).map(granted);
    expect(both.map((result) => result.replay).sort()).toEqual([false, true]);
    expect(new Set(both.map((result) => result.slot.bookingId)).size).toBe(1);
    expect(await ladderOf(f.roomId)).toEqual(["1 Fixture dinner"]);
  });

  it("refuses a key used at the same moment for something else in words, and keeps nothing of the refused proposal", async () => {
    const f = await fixture();
    const key = randomUUID();
    let proposing: ReturnType<typeof propose> | undefined;
    await db.transaction(async (tx) => {
      await tx.insert(schema.diaryCommands).values({
        commandId: key, venueId: f.venueId, userId: f.staff.id, kind: "booking.update", bookingId: null, outcome: "denied", statusCode: 409, errorCode: "X",
      });
      proposing = propose(f, f.client, "18:00", "23:00", key);
      await waitingOnLocks();
    });
    if (proposing === undefined) throw new Error("nothing was proposed");
    expect(refused(await proposing)).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await ladderOf(f.roomId)).toEqual([]);
  });
});
