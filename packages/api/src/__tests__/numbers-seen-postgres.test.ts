import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EVENT_STATUSES, NUMBERS_SETTLED_STATUSES, type EventNumbers, type EventNumbersReading, type NumbersSaidOf, type NumbersSeen, type NumbersToldStanding } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { eventPlanLifecycleRoutes } from "../routes/event-plan-lifecycle.js";
import { eventPhaseRoutes, eventRoutes } from "../routes/events.js";
import { eventNumbersSeenRoutes, numbersToldRoutes } from "../routes/numbers-seen.js";
import { readNumbersToPassOn } from "../services/numbers-seen.js";

// ---------------------------------------------------------------------------
// Who knows an event's guest numbers (T-1160), through the real routes on a
// migrated PostgreSQL:
//
//   - a department knows what it was last told, the three numbers together;
//   - what was said by mistake is taken back, and both stay on record;
//   - two who press at once write one row, and a press beside a change of the
//     number is written for the number that stood on the page;
//   - the floor's line is its own acknowledgement of the change, read;
//   - nobody outside the venue's floor reads or writes any of it;
//   - the first screen counts what is ahead and has yet to be passed on.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("The suite of who knows the numbers requires the explicitly owned disposable platform database");
  }
}

type Role = "admin" | "manager" | "staff" | "hallkeeper" | "sales" | "caterer" | "client" | "planner";
interface Person { readonly id: string; readonly email: string; readonly role: Role; readonly platformRole: "none" | "admin"; readonly venueId: string | null }
interface Place {
  readonly venueId: string;
  readonly eventId: string;
  readonly people: Readonly<Record<Role, Person>>;
}

const NAMES: Readonly<Record<Role, string>> = {
  admin: "Fiona Admin", manager: "Moira Manager", staff: "Isla Office", hallkeeper: "Ailsa Hallkeeper",
  sales: "Sam Sales", caterer: "Cat Caterer", client: "Clara Client", planner: "Pip Planner",
};
const ROLES = Object.keys(NAMES) as Role[];
const EXPECTED_120: EventNumbers = { headcountGuaranteed: null, headcountExpected: 120, headcountSetFor: null };
const expected = (count: number | null): EventNumbers => ({ ...EXPECTED_120, headcountExpected: count });

describe.skipIf(target === undefined)("who knows an event's guest numbers, through the routes on migrated PostgreSQL", () => {
  let pool: Pool;
  let observer: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  const connectionName = `numbers-seen-${randomUUID()}`;

  beforeAll(async () => {
    pool = new Pool({ connectionString: target, application_name: connectionName, max: 5 });
    observer = new Pool({ connectionString: target, application_name: `${connectionName}-observer`, max: 1 });
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(eventRoutes, { db, prefix: "/events" });
    await server.register(eventPhaseRoutes, { db, prefix: "/event-phases" });
    await server.register(eventPlanLifecycleRoutes, { db, prefix: "/events" });
    await server.register(eventNumbersSeenRoutes, { db, prefix: "/events" });
    await server.register(numbersToldRoutes, { db, prefix: "/venues/:venueId/numbers-told" });
    await server.ready();
  });
  afterAll(async () => { await server?.close(); await pool?.end(); await observer?.end(); });

  /** `.then` sends it now, and not when it is awaited. */
  const call = (who: Person, method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: Record<string, unknown>): Promise<LightMyRequestResponse> =>
    server.inject({ method, url, headers: { authorization: `Bearer ${JSON.stringify(who)}` }, ...(payload === undefined ? {} : { payload }) }).then((answer) => answer);
  const data = async <T>(answer: Promise<LightMyRequestResponse>): Promise<T> => {
    const got = await answer;
    expect(got.statusCode, got.body).toBeLessThan(300);
    return got.json<{ data: T }>().data;
  };

  async function venue(): Promise<Pick<Place, "venueId" | "people">> {
    const venueId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "Test venue", slug: venueId, address: "Test only", timezone: "Europe/London" });
    const people = Object.fromEntries(ROLES.map((role) => {
      const id = randomUUID();
      return [role, { id, email: `${role}-${id}@test.invalid`, role, platformRole: "none", venueId: role === "client" || role === "planner" ? null : venueId }];
    })) as Record<Role, Person>;
    await db.insert(schema.users).values(ROLES.map((role) => ({ ...people[role], platformRole: "none", name: NAMES[role] })));
    return { venueId, people };
  }
  async function event(of: Pick<Place, "venueId" | "people">, over: Partial<typeof schema.events.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.events).values({
      id, venueId: of.venueId, createdBy: of.people.staff.id, name: "Test dinner", status: "confirmed", guestCount: 120, headcountExpected: 120,
      startsAt: new Date("2031-11-01T18:00:00Z"), endsAt: new Date("2031-11-01T23:00:00Z"), ...over,
    });
    return id;
  }
  /** A venue that tells the kitchen and the bar, unless told otherwise, and an event for 120. */
  async function place(departments: readonly string[] = ["Kitchen", "Bar"], over: Partial<typeof schema.events.$inferInsert> = {}): Promise<Place> {
    const of = await venue();
    if (departments.length > 0) await data(name(of, departments));
    return { ...of, eventId: await event(of, over) };
  }

  const name = (p: Pick<Place, "venueId" | "people">, departments: readonly string[] | null, seen = 0, who = p.people.admin) =>
    call(who, "PUT", `/venues/${p.venueId}/numbers-told`, { rule: departments === null ? null : { departments }, seen });
  const list = (p: Pick<Place, "venueId" | "people">, who = p.people.staff) => call(who, "GET", `/venues/${p.venueId}/numbers-told`);
  const seen = (p: Place, who = p.people.staff): Promise<NumbersSeen> => data(call(who, "GET", `/events/${p.eventId}/numbers-seen`));
  /** `over`: the department's last word on the page that the press is made on. */
  const say = (p: Place, department: string, numbers: EventNumbers = EXPECTED_120, who = p.people.staff, over: string | null = null) =>
    call(who, "POST", `/events/${p.eventId}/numbers-seen`, { department, numbers: { ...numbers }, over });
  const takeBack = (p: Place, saidId: string, who = p.people.staff) => call(who, "POST", `/events/${p.eventId}/numbers-seen/${saidId}/taking-back`);
  const change = (p: Place, patch: Record<string, unknown>) => call(p.people.staff, "PATCH", `/events/${p.eventId}`, patch);
  const kept = (p: Place) => db.select().from(schema.eventNumbersTold).where(eq(schema.eventNumbersTold.eventId, p.eventId)).orderBy(schema.eventNumbersTold.recordedAt);
  const of = (standing: NumbersSeen, department: string) => {
    const found = standing.departments.find((one) => one.name === department);
    if (found === undefined) throw new Error(`${department} is not asked`);
    return found;
  };
  const same = (one: EventNumbers | undefined, other: EventNumbers): boolean => one !== undefined && JSON.stringify(Object.entries(one).sort()) === JSON.stringify(Object.entries(other).sort());

  /** Sends each request while the event's row is held, one behind the other in the order given, and lets go once all of them wait. */
  async function oneBehindTheOther(p: Place, requests: readonly (() => Promise<LightMyRequestResponse>)[]): Promise<LightMyRequestResponse[]> {
    const holder = await observer.connect();
    const sent: Promise<LightMyRequestResponse>[] = [];
    let held = false;
    try {
      await holder.query("BEGIN");
      held = true;
      await holder.query("SELECT id FROM events WHERE id = $1 FOR UPDATE", [p.eventId]);
      for (const request of requests) {
        sent.push(request());
        await expect.poll(async () => {
          await holder.query("SELECT pg_stat_clear_snapshot()");
          const { rows } = await holder.query<{ waiting: number }>(
            "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [connectionName]);
          return rows[0]?.waiting;
        }, { timeout: 5_000 }).toBe(sent.length);
      }
      await holder.query("COMMIT");
      held = false;
    } finally {
      if (held) await holder.query("ROLLBACK");
      holder.release();
    }
    return Promise.all(sent);
  }

  describe("the departments a venue tells", () => {
    it("are none until the venue names them, and the event then asks the floor alone", async () => {
      const p = await place([]);
      expect(await data<NumbersToldStanding>(list(p))).toEqual({ rule: null, revision: 0, changedBy: null, changedAt: null });
      expect(await seen(p)).toEqual({ numbers: EXPECTED_120, floor: { state: "not_asked" }, departments: [], over: false, mayName: false });
      expect((await data<EventNumbersReading>(call(p.people.staff, "GET", `/events/${p.eventId}/numbers`))).departments).toEqual([]);
    });

    it("are named by its administrators and managers, and read by whoever reads the Diary", async () => {
      const p = await place([]);
      const named = await data<NumbersToldStanding>(name(p, ["  Kitchen ", "Front  of house"], 0, p.people.manager));
      expect(named).toMatchObject({ rule: { departments: ["Kitchen", "Front of house"] }, revision: 1, changedBy: "Moira Manager" });
      for (const who of [p.people.staff, p.people.hallkeeper, p.people.sales, p.people.admin]) expect(await data(list(p, who))).toEqual(named);
      for (const who of [p.people.staff, p.people.hallkeeper, p.people.sales, p.people.caterer, p.people.client, p.people.planner]) {
        expect((await name(p, ["Bar"], 1, who)).statusCode).toBe(403);
      }
      for (const who of [p.people.caterer, p.people.client, p.people.planner]) expect((await list(p, who)).statusCode).toBe(403);
      expect(await data(list(p))).toEqual(named);
      expect({ admin: (await seen(p, p.people.admin)).mayName, manager: (await seen(p, p.people.manager)).mayName, hallkeeper: (await seen(p, p.people.hallkeeper)).mayName })
        .toEqual({ admin: true, manager: true, hallkeeper: false });
    });

    it("belong to one venue", async () => {
      const [p, other] = [await place(["Kitchen"]), await place(["Cellar"])];
      expect((await name(p, ["Cellar"], 1, other.people.admin)).statusCode).toBe(403);
      expect((await list(p, other.people.admin)).statusCode).toBe(403);
      expect((await seen(p)).departments.map((one) => one.name)).toEqual(["Kitchen"]);
      expect((await seen(other)).departments.map((one) => one.name)).toEqual(["Cellar"]);
    });

    it.each<[what: string, departments: readonly string[]]>([
      ["a name twice, in another case and spacing", ["Front of house", "FRONT  OF HOUSE "]],
      ["a blank one", ["Kitchen", "   "]],
      ["one longer than a name", ["K".repeat(41)]],
      ["more than twelve", Array.from({ length: 13 }, (_, at) => `Department ${String(at)}`)],
      ["none, which is taking them off", []],
    ])("are not taken with %s", async (_what, departments) => {
      const p = await place(["Kitchen"]);
      expect((await name(p, departments, 1)).statusCode).toBe(400);
      expect(await data(list(p))).toMatchObject({ rule: { departments: ["Kitchen"] }, revision: 1 });
    });

    it("are saved over the list the page showed: one changed since is shown, and two pressed at once keep one", async () => {
      const p = await place(["Kitchen"]);
      const late = await name(p, ["Cellar"], 0, p.people.manager);
      expect(late.statusCode).toBe(409);
      expect(late.json()).toMatchObject({ code: "NUMBERS_TOLD_CHANGED", details: { rule: { departments: ["Kitchen"] }, revision: 1, changedBy: "Fiona Admin" } });
      const both = await Promise.all([name(p, ["Bar"], 1), name(p, ["Cellar"], 1, p.people.manager)]);
      expect(both.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
      const stands = await data<NumbersToldStanding>(list(p));
      expect(stands.revision).toBe(2);
      for (const answer of both) expect(answer.statusCode === 200 ? answer.json<{ data: unknown }>().data : answer.json<{ details: unknown }>().details).toEqual(stands);
    });

    it("are taken off all at once, and the list before cannot come back unasked", async () => {
      const p = await place(["Kitchen"]);
      expect(await data(name(p, null, 1))).toMatchObject({ rule: null, revision: 2, changedBy: "Fiona Admin" });
      expect((await name(p, ["Kitchen"], 1)).statusCode).toBe(409);
      expect((await seen(p)).departments).toEqual([]);
    });
  });

  // One thing after another, as a venue's week has them.
  type Step = { readonly numbers: Partial<EventNumbers> } | { readonly edit: Record<string, unknown> } | "told" | "taken back";
  const to = (count: number | null): Step => ({ numbers: { headcountExpected: count } });
  it.each<[what: string, steps: readonly Step[], knows: boolean, last: EventNumbers | null]>([
    ["never told", [], false, null],
    ["told", ["told"], true, EXPECTED_120],
    ["told, and then another number", ["told", to(130)], false, EXPECTED_120],
    ["told, and a number that went and came back before anybody told it", ["told", to(130), to(120)], true, EXPECTED_120],
    ["told both, and then the first number again: the last it heard was the other", ["told", to(130), "told", to(120)], false, expected(130)],
    ["told both, and the second taken back", ["told", to(130), "told", "taken back"], false, EXPECTED_120],
    ["told both, the second taken back, and the first number again", ["told", to(130), "told", "taken back", to(120)], true, EXPECTED_120],
    ["told, and taken back", ["told", "taken back"], false, null],
    ["told, taken back, and told", ["told", "taken back", "told"], true, EXPECTED_120],
    ["told, and another number guaranteed", ["told", { numbers: { headcountGuaranteed: 100 } }], false, EXPECTED_120],
    ["told, and the room set for more", ["told", { numbers: { headcountSetFor: 130 } }], false, EXPECTED_120],
    ["told, and other hours", ["told", { edit: { startsAt: "2031-11-01T17:00:00.000Z" } }], true, EXPECTED_120],
    ["told, and another name and note", ["told", { edit: { name: "Test supper", notes: "No lilies" } }], true, EXPECTED_120],
    ["told, and the number taken away", ["told", to(null)], false, EXPECTED_120],
    ["told, taken away, and given again", ["told", to(null), to(120)], true, EXPECTED_120],
    ["told, taken away, and told that", ["told", to(null), "told"], true, expected(null)],
    ["told, taken away, told that, and given again", ["told", to(null), "told", to(120)], false, expected(null)],
    ["told, taken away, told that, and that taken back", ["told", to(null), "told", "taken back"], false, EXPECTED_120],
  ])("what a department knows: %s", async (_what, steps, knows, last) => {
    const p = await place();
    for (const step of steps) {
      const { numbers, departments } = await seen(p);
      if (step === "told") expect((await say(p, "Kitchen", numbers)).statusCode).toBe(201);
      else if (step === "taken back") await data(takeBack(p, departments[0]?.last?.id ?? ""));
      else await data(change(p, "edit" in step ? step.edit : step.numbers));
    }
    const stands = await seen(p);
    const kitchen = of(stands, "Kitchen");
    expect({ knows: same(kitchen.last?.numbers, stands.numbers), last: kitchen.last?.numbers ?? null }).toEqual({ knows, last });
    // The bar was told nothing, and nothing said of the kitchen is said of it.
    expect(of(stands, "Bar").last).toBeNull();
    // The form that gives a new number reads the same.
    const reading = await data<EventNumbersReading>(call(p.people.staff, "GET", `/events/${p.eventId}/numbers`));
    expect(reading.departments).toEqual(stands.departments.map((one) => ({ name: one.name, last: one.last?.numbers ?? null })));
  });

  describe("a press", () => {
    it("writes who said it of which department, for which numbers and when, once", async () => {
      const p = await place();
      const before = Date.now();
      const first = await say(p, "kitchen");
      expect(first.statusCode).toBe(201);
      const written = first.json<{ data: NumbersSaidOf }>().data;
      expect(written).toMatchObject({ department: "Kitchen", numbers: EXPECTED_120, first: true });
      const [row, ...more] = await kept(p);
      expect(more).toEqual([]);
      expect(row).toMatchObject({
        venueId: p.venueId, department: "Kitchen", kind: "told", ...EXPECTED_120, takesBackId: null, saidByKind: "staff", saidBy: p.people.staff.id,
      });
      expect(Math.abs((row?.recordedAt.getTime() ?? 0) - before)).toBeLessThan(60_000);
      expect(of(written.seen, "Kitchen").last).toEqual({ id: row?.id, numbers: EXPECTED_120, saidBy: "Isla Office", at: row?.recordedAt.toISOString() });
      // Pressed again, by a colleague: it stands as it was said first.
      const again = await say(p, "Kitchen", EXPECTED_120, p.people.hallkeeper);
      expect(again.statusCode).toBe(200);
      expect(again.json<{ data: NumbersSaidOf }>().data).toEqual({ ...written, first: false });
      expect(await kept(p)).toHaveLength(1);
    });

    it("made by two at one moment for one department is one row, and both read the same", async () => {
      const p = await place();
      const [one, other] = await oneBehindTheOther(p, [() => say(p, "Kitchen"), () => say(p, "Kitchen", EXPECTED_120, p.people.manager)]);
      expect([one?.statusCode, other?.statusCode]).toEqual([201, 200]);
      expect(other?.json<{ data: NumbersSaidOf }>().data.seen.departments).toEqual(one?.json<{ data: NumbersSaidOf }>().data.seen.departments);
      expect((await kept(p)).map((row) => row.saidBy)).toEqual([p.people.staff.id]);
    });

    it("behind a change of the number is written for the number that stood on the page, and says that it is another now", async () => {
      const p = await place();
      const [changed, said] = await oneBehindTheOther(p, [() => change(p, { headcountExpected: 130 }), () => say(p, "Kitchen")]);
      expect([changed?.statusCode, said?.statusCode]).toEqual([200, 201]);
      const answer = said?.json<{ data: NumbersSaidOf }>().data;
      expect(answer).toMatchObject({ numbers: EXPECTED_120, seen: { numbers: expected(130) } });
      expect(of(await seen(p), "Kitchen").last?.numbers).toEqual(EXPECTED_120);
    });

    it("for a number that stands no more writes nothing over a colleague's word that they know the one that does", async () => {
      const p = await place();
      await data(change(p, { headcountExpected: 130 }));
      await data(say(p, "Kitchen", expected(130), p.people.manager));
      // The page still has 120 on it.
      const late = await say(p, "Kitchen");
      expect(late.statusCode).toBe(200);
      const answer = late.json<{ data: NumbersSaidOf }>().data;
      expect(answer).toMatchObject({ numbers: EXPECTED_120, first: false, seen: { numbers: expected(130) } });
      expect(of(answer.seen, "Kitchen").last).toMatchObject({ numbers: expected(130), saidBy: NAMES.manager });
      expect(await kept(p)).toHaveLength(1);
      // Nobody has told the bar the number that stands: what it was told is written.
      expect((await say(p, "Bar")).statusCode).toBe(201);
      expect(of(await seen(p), "Bar").last?.numbers).toEqual(EXPECTED_120);
    });

    it("for a number that came and went is written over the word that stood on the page, and the department is asked about the one that is back", async () => {
      const p = await place(["Kitchen"]);
      await data(say(p, "Kitchen", EXPECTED_120, p.people.manager));
      await data(change(p, { headcountExpected: 152 }));
      // Whoever rings the kitchen has 152 before them. It is put right while they talk.
      const page = await seen(p);
      await data(change(p, { headcountExpected: 120 }));
      const pressed = await say(p, "Kitchen", page.numbers, p.people.staff, of(page, "Kitchen").last?.id ?? null);
      expect(pressed.statusCode).toBe(201);
      expect(pressed.json<{ data: NumbersSaidOf }>().data).toMatchObject({ numbers: expected(152), first: true, seen: { numbers: EXPECTED_120 } });
      expect((await kept(p)).map((row) => row.headcountExpected)).toEqual([120, 152]);
      expect(of(await seen(p), "Kitchen").last).toMatchObject({ numbers: expected(152), saidBy: NAMES.staff });
      expect(await readNumbersToPassOn(db, p.venueId, Date.parse("2031-10-30T09:00:00Z"))).toEqual({ events: 1, soonest: p.eventId });
    });

    it("is newer than an older word that stands again because the one on the page was taken back", async () => {
      const p = await place(["Kitchen"]);
      await data(say(p, "Kitchen"));
      await data(change(p, { headcountExpected: 152 }));
      const shown = (await data<NumbersSaidOf>(say(p, "Kitchen", expected(152), p.people.manager))).seen.departments[0]?.last?.id ?? "";
      await data(change(p, { headcountExpected: 160 }));
      await data(takeBack(p, shown, p.people.manager));
      await data(change(p, { headcountExpected: 120 }));
      expect((await say(p, "Kitchen", expected(160), p.people.staff, shown)).statusCode).toBe(201);
      expect(of(await seen(p), "Kitchen").last?.numbers).toEqual(expected(160));
    });

    it("is older than whatever was said after the word on its page, and than any it names that is none of this event's", async () => {
      const p = await place(["Kitchen"]), other = await place(["Kitchen"]);
      const shown = (await data<NumbersSaidOf>(say(p, "Kitchen"))).seen.departments[0]?.last?.id ?? "";
      await data(change(p, { headcountExpected: 130 }));
      await data(say(p, "Kitchen", expected(130), p.people.manager));
      const elsewhere = (await data<NumbersSaidOf>(say(other, "Kitchen"))).seen.departments[0]?.last?.id ?? "";
      for (const over of [shown, elsewhere]) {
        const late = await say(p, "Kitchen", expected(125), p.people.staff, over);
        expect([late.statusCode, late.json<{ data: NumbersSaidOf }>().data.first]).toEqual([200, false]);
      }
      expect((await kept(p)).map((row) => row.headcountExpected)).toEqual([120, 130]);
    });

    it("before a change of the number is written for the same number, and the department is asked about the new one", async () => {
      const p = await place();
      const [said, changed] = await oneBehindTheOther(p, [() => say(p, "Kitchen"), () => change(p, { headcountExpected: 130 })]);
      expect([said?.statusCode, changed?.statusCode]).toEqual([201, 200]);
      expect(said?.json<{ data: NumbersSaidOf }>().data.seen.numbers).toEqual(EXPECTED_120);
      expect(await seen(p)).toMatchObject({ numbers: expected(130), departments: [{ name: "Kitchen", last: { numbers: EXPECTED_120 } }, { name: "Bar", last: null }] });
    });

    it("for a department that was taken off the list writes nothing, and what it knew comes back with its name", async () => {
      const p = await place();
      await data(say(p, "Kitchen"));
      await data(name(p, ["Bar"], 1));
      const refused = await say(p, "Kitchen", expected(130));
      expect({ status: refused.statusCode, body: refused.json<unknown>() }).toEqual({
        status: 409, body: { code: "DEPARTMENT_NOT_NAMED", error: "Kitchen is no longer on the venue’s list, so nothing was written down." },
      });
      expect((await seen(p)).departments).toEqual([{ name: "Bar", last: null }]);
      expect(await kept(p)).toHaveLength(1);
      await data(name(p, ["KITCHEN", "Bar"], 2));
      expect(of(await seen(p), "KITCHEN").last?.numbers).toEqual(EXPECTED_120);
    });

    const HOUR_MS = 3_600_000;
    it.each<[what: string, now: () => Partial<typeof schema.events.$inferInsert>]>([
      ...NUMBERS_SETTLED_STATUSES.map((status): [string, () => { readonly status: string }] => [status, () => ({ status })]),
      ["over since a minute, and still confirmed", () => ({ startsAt: new Date(Date.now() - 6 * HOUR_MS), endsAt: new Date(Date.now() - 60_000) })],
    ])("for an event that is %s writes nothing and takes nothing back, what was said is still read, and nobody is named to be told", async (_what, now) => {
      const p = await place();
      const { seen: { departments } } = await data<NumbersSaidOf>(say(p, "Kitchen"));
      await db.update(schema.events).set(now()).where(eq(schema.events.id, p.eventId));
      for (const answer of [await say(p, "Bar"), await takeBack(p, departments[0]?.last?.id ?? "")]) {
        expect(answer.statusCode).toBe(409);
        expect(answer.json()).toMatchObject({ code: "NUMBERS_NOT_ASKED" });
      }
      expect(await kept(p)).toHaveLength(1);
      expect(await seen(p)).toMatchObject({ over: true, departments });
      expect((await data<EventNumbersReading>(call(p.people.staff, "GET", `/events/${p.eventId}/numbers`))).departments).toEqual([]);
    });

    it("for an event that is going on past midnight, or has begun and has no end, is written as before", async () => {
      const began = new Date(Date.now() - 6 * HOUR_MS);
      for (const endsAt of [new Date(Date.now() + HOUR_MS), null]) {
        const p = await place(["Kitchen"], { startsAt: began, endsAt });
        expect((await seen(p)).over).toBe(false);
        expect((await say(p, "Kitchen")).statusCode).toBe(201);
      }
    });

    it.each<[what: string, payload: Record<string, unknown>]>([
      ["one of the three left out", { department: "Kitchen", numbers: { headcountExpected: 120 }, over: null }],
      ["a number of none", { department: "Kitchen", numbers: { ...EXPECTED_120, headcountExpected: 0 }, over: null }],
      ["no department", { department: " ", numbers: EXPECTED_120, over: null }],
      ["somebody else's name for it", { department: "Kitchen", numbers: EXPECTED_120, over: null, saidBy: "The chef" }],
      ["nothing of what its page showed", { department: "Kitchen", numbers: EXPECTED_120 }],
      ["no word's number there", { department: "Kitchen", numbers: EXPECTED_120, over: "the last one" }],
    ])("with %s is not taken", async (_what, payload) => {
      const p = await place();
      expect((await call(p.people.staff, "POST", `/events/${p.eventId}/numbers-seen`, payload)).statusCode).toBe(400);
      expect(await kept(p)).toEqual([]);
    });
  });

  describe("taking back what was said", () => {
    it("is a row of its own, by whoever did it, and one however often it is pressed", async () => {
      const p = await place();
      const id = (await data<NumbersSaidOf>(say(p, "Kitchen"))).seen.departments[0]?.last?.id ?? "";
      const [one, other] = await oneBehindTheOther(p, [() => takeBack(p, id, p.people.hallkeeper), () => takeBack(p, id)]);
      expect([one?.statusCode, other?.statusCode]).toEqual([200, 200]);
      expect(one?.json<{ data: NumbersSeen }>().data.departments).toEqual([{ name: "Kitchen", last: null }, { name: "Bar", last: null }]);
      expect((await kept(p)).map(({ kind, department, takesBackId, saidBy }) => ({ kind, department, takesBackId, saidBy }))).toEqual([
        { kind: "told", department: "Kitchen", takesBackId: null, saidBy: p.people.staff.id },
        { kind: "taken_back", department: "Kitchen", takesBackId: id, saidBy: p.people.hallkeeper.id },
      ]);
    });

    it("finds only what was said of this event", async () => {
      const p = await place();
      const other: Place = { ...p, eventId: await event(p) };
      const id = (await data<NumbersSaidOf>(say(p, "Kitchen"))).seen.departments[0]?.last?.id ?? "";
      expect((await takeBack(other, id)).statusCode).toBe(404);
      expect((await takeBack(p, randomUUID())).statusCode).toBe(404);
      // What takes something back is not itself taken back.
      await data(takeBack(p, id));
      const taking = (await kept(p)).find((row) => row.kind === "taken_back");
      expect((await takeBack(p, taking?.id ?? "")).statusCode).toBe(404);
      expect(await kept(p)).toHaveLength(2);
    });
  });

  describe("the floor", () => {
    const acknowledge = async (p: Place, who: Person): Promise<void> => {
      const [newest] = await data<readonly { readonly id: string }[]>(call(who, "GET", `/events/${p.eventId}/change-feed`));
      await data(call(who, "POST", `/events/${p.eventId}/change-acknowledgements`, { changeId: newest?.id ?? "" }));
    };

    it("is asked by the change, and has it in hand once the first of it acknowledges", async () => {
      const p = await place([]);
      await data(change(p, { headcountExpected: 130 }));
      const asked = (await seen(p)).floor;
      expect(asked.state).toBe("asked");
      await acknowledge(p, p.people.hallkeeper);
      const inHand = (await seen(p)).floor;
      expect(inHand).toMatchObject({ state: "acknowledged", by: "Ailsa Hallkeeper" });
      await acknowledge(p, p.people.manager);
      expect((await seen(p)).floor).toEqual(inHand);
      // Another number asks it again; nothing that departments were told is written for it.
      await data(change(p, { headcountSetFor: 140 }));
      expect((await seen(p)).floor.state).toBe("asked");
      expect(await kept(p)).toEqual([]);
    });

    it("is not asked about these numbers by other hours, nor by a part of the day with a number of its own", async () => {
      const p = await place([]);
      await data(change(p, { startsAt: "2031-11-01T17:00:00.000Z" }));
      const drinks = await data<{ id: string }>(call(p.people.staff, "POST", `/events/${p.eventId}/phases`, { name: "Drinks", durationMinutes: 30, guestCount: 60 }));
      await data(call(p.people.staff, "PATCH", `/event-phases/${drinks.id}`, { guestCount: 80 }));
      // The floor is asked about the drinks, by a change of the drinks' own.
      expect(await db.select({ of: schema.eventPlanChanges.sourceId, surfaces: schema.eventPlanChanges.affectedSurfaces, asks: schema.eventPlanChanges.requiresHallkeeperAcknowledgement })
        .from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.sourceId, drinks.id))).toEqual([{ of: drinks.id, surfaces: ["guest_count"], asks: true }]);
      expect((await seen(p)).floor).toEqual({ state: "not_asked" });
    });
  });

  describe("who reads and presses", () => {
    it("is everybody who works the venue's floor, and a Venviewer administrator", async () => {
      const p = await place(["Kitchen", "Bar", "Cellar", "Cleaning", "Security"]);
      const { rows: [platform] } = await pool.query<{ id: string }>(
        "INSERT INTO users (id, email, name, role, platform_role) VALUES (gen_random_uuid(), $1, 'Vera Venviewer', 'client', 'admin') RETURNING id", [`${randomUUID()}@test.invalid`]);
      const vera: Person = { id: platform?.id ?? "", email: "vera@test.invalid", role: "client", platformRole: "admin", venueId: null };
      const { admin, manager, staff, hallkeeper } = p.people;
      const each = [["Kitchen", admin], ["Bar", manager], ["Cellar", staff], ["Cleaning", hallkeeper], ["Security", vera]] as const;
      for (const [department, who] of each) expect((await say(p, department, EXPECTED_120, who)).statusCode).toBe(201);
      expect((await seen(p, vera)).departments.map((one) => one.last?.saidBy)).toEqual(["Fiona Admin", "Moira Manager", "Isla Office", "Ailsa Hallkeeper", "Vera Venviewer"]);
      // Told which departments there are, and not to name them for the venue.
      expect((await seen(p, vera)).mayName).toBe(false);
      expect((await name(p, ["Bar"], 1, vera)).statusCode).toBe(403);
    });

    it("reads names of colleagues that no store on the way keeps", async () => {
      const p = await place();
      const said = (await data<NumbersSaidOf>(say(p, "Kitchen"))).seen.departments[0]?.last?.id ?? "";
      const answers = [
        await call(p.people.staff, "GET", `/events/${p.eventId}/numbers-seen`), await list(p), await call(p.people.staff, "GET", "/events/numbers-to-pass-on"),
        await say(p, "Bar"), await takeBack(p, said), await name(p, ["Kitchen"], 1),
      ];
      expect(answers.map(({ statusCode, headers }) => [statusCode, headers["cache-control"], headers["vary"]]))
        .toEqual([200, 200, 200, 201, 200, 200].map((status) => [status, "private, no-store", "Authorization"]));
    });

    it("is nobody else: a seller, a caterer, a client and a planner, for an event that is there and for one that is not, and another venue's people", async () => {
      const [p, other] = [await place(), await place()];
      const id = (await data<NumbersSaidOf>(say(p, "Kitchen"))).seen.departments[0]?.last?.id ?? "";
      const nowhere: Place = { ...p, eventId: randomUUID() };
      const doors = (at: Place, who: Person): Promise<LightMyRequestResponse[]> => Promise.all([
        call(who, "GET", `/events/${at.eventId}/numbers-seen`), say(at, "Bar", EXPECTED_120, who), takeBack(at, id, who),
      ]);
      const outside = [p.people.sales, p.people.caterer, p.people.client, p.people.planner];
      for (const who of outside) {
        const answers = [...await doors(p, who), ...await doors(nowhere, who), await call(who, "GET", "/events/numbers-to-pass-on")];
        expect(new Set(answers.map((answer) => `${String(answer.statusCode)} ${answer.body}`))).toEqual(new Set(['403 {"error":"Insufficient permissions","code":"FORBIDDEN"}']));
      }
      for (const role of ["admin", "manager", "staff", "hallkeeper"] as const) {
        expect((await doors(p, other.people[role])).map((answer) => answer.statusCode)).toEqual([403, 403, 403]);
      }
      expect((await doors(nowhere, p.people.staff)).map((answer) => answer.statusCode)).toEqual([404, 404, 404]);
      expect(await kept(p)).toHaveLength(1);
    });

    it("reads nothing of an event that was deleted", async () => {
      const p = await place();
      await db.update(schema.events).set({ deletedAt: new Date() }).where(eq(schema.events.id, p.eventId));
      expect((await call(p.people.staff, "GET", `/events/${p.eventId}/numbers-seen`)).statusCode).toBe(404);
      expect((await say(p, "Kitchen")).statusCode).toBe(404);
    });

    it("reads a colleague by the name they go by, and one whose account is gone as a former colleague", async () => {
      const p = await place();
      await data(say(p, "Kitchen"));
      await db.update(schema.users).set({ displayName: "Isla from the office" }).where(eq(schema.users.id, p.people.staff.id));
      expect(of(await seen(p), "Kitchen").last?.saidBy).toBe("Isla from the office");
      await db.insert(schema.eventNumbersTold).values({
        venueId: p.venueId, eventId: p.eventId, department: "Bar", kind: "told", ...EXPECTED_120, saidByKind: "staff", saidBy: randomUUID(),
      });
      expect(of(await seen(p), "Bar").last?.saidBy).toBe("a former colleague");
    });
  });

  it("a Save's answer names the departments as they stand with it, and none where no number was sent or the event is over", async () => {
    const p = await place();
    await data(say(p, "Kitchen"));
    const saved = async (payload: Record<string, unknown>): Promise<unknown> => {
      const answer = await change(p, payload);
      expect(answer.statusCode).toBe(200);
      return answer.json<{ numbers?: { departments?: unknown } }>().numbers?.departments;
    };
    const stand = [{ name: "Kitchen", last: EXPECTED_120 }, { name: "Bar", last: null }];
    expect(await saved({ headcountExpected: 130 })).toEqual(stand);
    // Named since the form was opened.
    await data(name(p, ["Kitchen", "Bar", "Cleaning"], 1));
    expect(await saved({ headcountExpected: 130 })).toEqual([...stand, { name: "Cleaning", last: null }]);
    expect(await saved({ name: "Test supper" })).toBeUndefined();
    await db.update(schema.events).set({ startsAt: new Date(Date.now() - 7_200_000), endsAt: new Date(Date.now() - 60_000) }).where(eq(schema.events.id, p.eventId));
    expect(await saved({ headcountExpected: 120 })).toEqual([]);
  });

  describe("the first screen", () => {
    // Friday 28 March 2031, 09:00 in Glasgow. The clocks go forward on Sunday 30 March.
    const NOW = Date.parse("2031-03-28T09:00:00Z");
    const at = (iso: string) => new Date(iso);

    it("counts the events ahead whose numbers a department has yet to be told, the soonest first", async () => {
      const p = await venue();
      await data(name(p, ["Kitchen", "Bar"]));
      const ahead = (startsAt: string, endsAt: string | null, over: Partial<typeof schema.events.$inferInsert> = {}) =>
        event(p, { startsAt: at(startsAt), endsAt: endsAt === null ? null : at(endsAt), ...over });
      // The last there is: a minute before midnight in Glasgow on the seventh day, an hour ahead of universal time by then.
      await ahead("2031-04-04T22:59:00Z", "2031-04-05T02:00:00Z");
      const under = await ahead("2031-03-28T07:00:00Z", "2031-03-28T11:00:00Z", { status: "ready_for_ops" });
      await ahead("2031-03-30T18:00:00Z", null, { status: "in_planning" });
      // None of these: the eighth day; over since eight; one that is not going ahead yet, or no more, or is done with; no number; deleted; and one everybody knows.
      await ahead("2031-04-04T23:00:00Z", null);
      await ahead("2031-03-28T07:00:00Z", "2031-03-28T08:00:00Z");
      const others = EVENT_STATUSES.filter((status) => !["confirmed", "in_planning", "ready_for_ops"].includes(status));
      expect(others).toEqual(["draft", "proposed", "executed", "closed", "cancelled", "lost"]);
      for (const status of others) await ahead("2031-03-29T18:00:00Z", null, { status });
      await ahead("2031-03-29T18:00:00Z", null, { guestCount: 0, headcountExpected: null });
      await ahead("2031-03-29T18:00:00Z", null, { deletedAt: at("2031-03-27T09:00:00Z") });
      const known: Place = { ...p, eventId: await ahead("2031-03-28T18:00:00Z", null) };
      await data(say(known, "Kitchen"));
      expect(await readNumbersToPassOn(db, p.venueId, NOW)).toEqual({ events: 4, soonest: under });
      await data(say(known, "Bar"));
      expect(await readNumbersToPassOn(db, p.venueId, NOW)).toEqual({ events: 3, soonest: under });
      // Another number, and it is to be passed on again.
      await data(change(known, { headcountExpected: 125 }));
      expect((await readNumbersToPassOn(db, p.venueId, NOW)).events).toBe(4);
      // A later day, and what is over is over.
      expect((await readNumbersToPassOn(db, p.venueId, Date.parse("2031-04-02T09:00:00Z"))).events).toBe(2);
    });

    it("counts an event without an end until it begins, and one with an end until that has passed", async () => {
      const p = await venue();
      await data(name(p, ["Kitchen"]));
      const count = async (now: string) => (await readNumbersToPassOn(db, p.venueId, Date.parse(now))).events;
      await event(p, { startsAt: at("2031-03-28T18:00:00Z"), endsAt: null });
      expect([await count("2031-03-28T17:59:59Z"), await count("2031-03-28T18:00:00Z")]).toEqual([1, 0]);
      await event(p, { startsAt: at("2031-03-28T18:00:00Z"), endsAt: at("2031-03-29T01:00:00Z") });
      expect([await count("2031-03-29T00:59:59Z"), await count("2031-03-29T01:00:00Z")]).toEqual([1, 0]);
    });

    it("counts an event whose last number was taken away until whoever was told one has heard that", async () => {
      const p = await venue();
      await data(name(p, ["Kitchen", "Bar"]));
      const gone: Place = { ...p, eventId: await event(p, { startsAt: at("2031-03-28T18:00:00Z"), endsAt: null }) };
      await data(say(gone, "Kitchen"));
      await data(change(gone, { headcountExpected: null }));
      expect(await seen(gone)).toMatchObject({ numbers: expected(null), departments: [{ name: "Kitchen", last: { numbers: EXPECTED_120 } }, { name: "Bar", last: null }] });
      expect(await readNumbersToPassOn(db, p.venueId, NOW)).toEqual({ events: 1, soonest: gone.eventId });
      // The bar was never told one, and has nothing to hear.
      await data(say(gone, "Kitchen", expected(null)));
      expect(await readNumbersToPassOn(db, p.venueId, NOW)).toEqual({ events: 0, soonest: null });
    });

    it("says nothing for a venue that has named nobody, and tells each venue of its own", async () => {
      const soon = { startsAt: new Date(Date.now() + 86_400_000), endsAt: null };
      const [unnamed, p, other] = [await place([], soon), await place(["Kitchen"], soon), await place(["Kitchen"])];
      const ask = (who: Person) => data(call(who, "GET", "/events/numbers-to-pass-on"));
      expect(await ask(unnamed.people.staff)).toEqual({ events: 0, soonest: null });
      expect(await ask(p.people.staff)).toEqual({ events: 1, soonest: p.eventId });
      expect(await ask(other.people.staff)).toEqual({ events: 0, soonest: null });
      expect(await ask({ ...p.people.staff, platformRole: "admin", role: "client", venueId: null })).toEqual({ events: 0, soonest: null });
    });
  });
});
