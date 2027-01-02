import { randomUUID } from "node:crypto";
import { PlanNewAnswerSchema, type PlanNewRequest } from "@omnitwin/types/plan-save";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { planRoutes } from "../routes/plans.js";
import { documentSaving } from "../services/plan-document-write.js";
import { race, watchedDatabase, type WatchedDatabase } from "./helpers/plan-race.js";
import { PLAN_ASKERS, disposablePlatformDatabase, type PlanAskerName } from "./helpers/plan-readers.js";
import { newPlan, newPlanFor, savingBench, withoutFrozenLayouts, type Answered, type SavingBench } from "./helpers/plan-saving.js";

// ---------------------------------------------------------------------------
// A new plan for an event of the venue's diary: POST /plans with the event
// named, through the whole app on the migrated database.
//
// Somebody at the venue follows an event's link, there is no layout, and they
// press once. What is held for them: the plan is there, goes by the event's
// name and is linked to it, or nothing is; the same request again is that same
// plan; two people who press together have one between them; and nobody who may
// not link a layout to that event by hand gets one made for it this way.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plans for events");

vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const EVENT = "TEST ONLY winter dinner";
const NO_SUCH_EVENT = { error: "There is no such event at this venue. No plan was made.", code: "EVENT_NOT_FOUND" };
const NOT_THEIRS = { error: "Only the venue's own team begins a plan for an event. No plan was made.", code: "EVENT_NOT_YOURS" };
const HAS_ONE = { error: "This event has a layout in this room already. No other was made.", code: "EVENT_HAS_LAYOUT" };
const word = (answer: Answered): string => (answer.statusCode < 300 ? "done" : answer.json<{ code?: string }>().code ?? String(answer.statusCode));

describe.skipIf(target === undefined)("a new plan for an event of the diary, on the migrated database", { timeout: 120_000 }, () => {
  let bench: SavingBench;
  let mine: WatchedDatabase;
  let theirs: WatchedDatabase;
  let making: FastifyInstance;
  let makingToo: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_for_event");
    mine = watchedDatabase(target, `the_making_${randomUUID()}`);
    theirs = watchedDatabase(target, `the_other_${randomUUID()}`);
    const plans = async (on: WatchedDatabase): Promise<FastifyInstance> => {
      const server = Fastify();
      registerErrorNormalizer(server);
      await server.register(planRoutes, { db: on.db, codeLimit: () => Promise.resolve(), saving: documentSaving(on.db), prefix: "/plans" });
      return server;
    };
    making = await plans(mine);
    makingToo = await plans(theirs);
  }, 180_000);
  beforeEach(() => { bench.nextHour(); });
  afterAll(async () => {
    await Promise.all([making?.close(), makingToo?.close()]);
    await mine?.close();
    await theirs?.close();
    await bench?.close();
  });

  const as = (name: PlanAskerName): Record<string, string> => bench.them.headersFor(PLAN_ASKERS[name]);
  async function event(more: Partial<typeof schema.events.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await bench.db.insert(schema.events).values({ id, venueId: bench.them.venueId, name: EVENT, eventType: "dinner", status: "in_planning", ...more });
    return id;
  }
  const refusal = (answer: Answered): unknown => ({ status: answer.statusCode, body: answer.json<unknown>() });
  const planOf = async (id: string) => (await bench.db.select().from(schema.configurations).where(eq(schema.configurations.id, id)))[0];
  const linksOf = (eventId: string) =>
    bench.db.select({ planId: schema.eventConfigurationLinks.configurationId, linkType: schema.eventConfigurationLinks.linkType, variant: schema.eventConfigurationLinks.layoutVariantId })
      .from(schema.eventConfigurationLinks).where(eq(schema.eventConfigurationLinks.eventId, eventId));
  /** Nothing of a refused plan stands, and its event has what it had. */
  async function nothingOf(request: PlanNewRequest, what: string, links: readonly unknown[] = []): Promise<void> {
    expect(await planOf(request.id), what).toBeUndefined();
    if (request.eventId !== undefined) expect(await linksOf(request.eventId), what).toEqual(links);
  }

  it.each(["the venue's staff", "the venue's manager", "the venue's admin", "a platform administrator"] as const)(
    "%s begins one: it is theirs, goes by the event's name, and the event's link leads to it", async (name) => bench.whileOpen(async () => {
      const request = newPlan({ eventId: await event() });
      const answer = await bench.make(request, as(name));
      expect(answer.statusCode, answer.body).toBe(200);
      expect(PlanNewAnswerSchema.parse(answer.json()).data).toMatchObject({ id: request.id, code: null, revision: 1 });
      const owner = PLAN_ASKERS[name].user;
      expect(await planOf(request.id)).toMatchObject({
        name: EVENT, planFormat: 2, revision: 1, userId: bench.them.readers[owner].id, isPublicPreview: false, visibility: "private", venueId: bench.them.venueId, spaceId: bench.them.hallId,
      });
      expect(await linksOf(request.eventId ?? "")).toEqual([{ planId: request.id, linkType: "source_configuration", variant: null }]);
      expect((await bench.open(request.id, as(name))).plan).toMatchObject({ name: EVENT, revision: 1 });
      // As the page that follows an event's link reads it, for whoever at the venue follows it next.
      const graph = await bench.server.inject({ method: "GET", url: `/events/${request.eventId ?? ""}/phase-graph`, headers: as("the venue's staff") });
      expect(graph.json<{ data: { configurationLinks: unknown[] } }>().data.configurationLinks).toEqual([expect.objectContaining({ configurationId: request.id })]);
      expect((await bench.open(request.id, as("the venue's staff"))).access).toMatchObject({ mode: "edit" });
    }));

  it("the same request again is the same plan, with one link, whatever became of the plan's name since", async () => bench.whileOpen(async () => {
    const request = newPlan({ eventId: await event() });
    const first = await bench.make(request, as("the venue's staff"));
    await bench.db.update(schema.configurations).set({ name: "TEST ONLY renamed" }).where(eq(schema.configurations.id, request.id));
    const again = await bench.make(request, as("the venue's staff"));
    expect([first.statusCode, again.statusCode]).toEqual([200, 200]);
    expect(again.json()).toEqual(first.json());
    expect(await linksOf(request.eventId ?? "")).toHaveLength(1);
    expect(await planOf(request.id)).toMatchObject({ name: "TEST ONLY renamed" });

    // Under that id for another event it is not what was asked for: the plan is not linked to a second event.
    const another = await event();
    expect(word(await bench.make({ ...request, eventId: another }, as("the venue's staff")))).toBe("PLAN_ID_TAKEN");
    expect(await linksOf(another)).toEqual([]);
  }));

  it("whoever may not link a layout to the event has none made for it, and is told no more of it than they may know", async () => bench.whileOpen(async () => {
    const eventId = await event();
    const answers: Record<string, unknown> = {};
    for (const name of ["the venue's hallkeeper", "the venue's sales", "the owner", "another venue's staff", "another venue's admin"] as const) {
      const request = newPlan({ eventId });
      answers[name] = refusal(await bench.make(request, as(name)));
      await nothingOf(request, name);
    }
    expect(answers).toEqual({
      "the venue's hallkeeper": { status: 403, body: NOT_THEIRS }, "the venue's sales": { status: 403, body: NOT_THEIRS },
      "the owner": { status: 404, body: NO_SUCH_EVENT }, "another venue's staff": { status: 404, body: NO_SUCH_EVENT }, "another venue's admin": { status: 404, body: NO_SUCH_EVENT },
    });
    // With nobody signed in, the browser's secret makes plans, and none for an event.
    const browser = { "x-plan-claim-secret": `CANARYSECRET-${randomUUID()}` };
    const request = newPlanFor(browser, { eventId });
    expect(refusal(await bench.make(request, browser))).toEqual({ status: 403, body: NOT_THEIRS });
    await nothingOf(request, "a browser");
  }));

  it("an event that is not there, was removed or is another venue's is one answer", async () => bench.whileOpen(async () => {
    const cases = {
      "not there": randomUUID(),
      removed: await event({ deletedAt: new Date() }),
      "another venue's": await event({ venueId: bench.them.otherVenueId }),
    };
    for (const [what, eventId] of Object.entries(cases)) {
      const request = newPlan({ eventId });
      expect(refusal(await bench.make(request, as("the venue's staff"))), what).toEqual({ status: 404, body: NO_SUCH_EVENT });
      expect(refusal(await bench.make({ ...request, id: randomUUID() }, as("a platform administrator"))), what).toEqual({ status: 404, body: NO_SUCH_EVENT });
      await nothingOf(request, what);
    }
  }));

  it("a layout the event has in this room is not doubled; one in another room, removed, or of an archived variant is none", async () => bench.whileOpen(async () => {
    const { them, db } = bench;
    const [saloon] = await db.select({ id: schema.spaces.id }).from(schema.spaces).where(and(eq(schema.spaces.slug, "saloon"), eq(schema.spaces.venueId, them.venueId))).limit(1);
    if (saloon === undefined) throw new Error("No saloon");
    const variant = async (eventId: string, configurationId: string, status: "draft" | "archived"): Promise<string> => {
      const id = randomUUID();
      await db.insert(schema.layoutVariants).values({ id, eventId, configurationId, name: "TEST ONLY variant", status });
      return id;
    };
    const link = (eventId: string, configurationId: string, layoutVariantId: string | null = null) =>
      db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId, linkType: "source_configuration", layoutVariantId });
    const venues = (more: Parameters<typeof them.insertPlan>[0] = {}) => them.insertPlan({ ownerId: null, ...more });
    /** Nobody can remove a layout that was kept for a part of a day, so these are taken out at the end. */
    const kept: string[] = [];
    const part = async (eventId: string): Promise<string> => {
      const id = randomUUID();
      await db.insert(schema.eventPhases).values({ id, eventId, spaceId: them.hallId, name: "Dinner", sortOrder: 0, startsAt: new Date("2027-03-06T18:00:00.000Z"), durationMinutes: 60 });
      return id;
    };
    const keepFor = async (eventId: string, partId: string, configurationId: string): Promise<void> => {
      kept.push(configurationId);
      const answer = await bench.server.inject({ method: "POST", url: `/events/${eventId}/phases/${partId}/layout-snapshots`, headers: { "content-type": "application/json", ...as("the venue's staff") }, payload: JSON.stringify({ configurationId }) });
      expect(answer.statusCode, answer.body.slice(0, 500)).toBe(201);
    };
    const states: Readonly<Record<string, readonly ["EVENT_HAS_LAYOUT" | "done", (eventId: string) => Promise<unknown>]>> = {
      "a layout of the older kind": ["EVENT_HAS_LAYOUT", async (id) => link(id, (await venues()).id)],
      "a plan of this kind": ["EVENT_HAS_LAYOUT", async (id) => bench.make(newPlan({ eventId: id }), as("the venue's manager"))],
      "a variant that is linked": ["EVENT_HAS_LAYOUT", async (id) => { const plan = await venues(); await link(id, plan.id, await variant(id, plan.id, "draft")); }],
      "a variant with no link": ["EVENT_HAS_LAYOUT", async (id) => variant(id, (await venues()).id, "draft")],
      "an archived variant": ["done", async (id) => { const plan = await venues(); await link(id, plan.id, await variant(id, plan.id, "archived")); }],
      "a layout in another room": ["done", async (id) => link(id, (await venues({ spaceId: saloon.id })).id)],
      "a layout that was removed": ["done", async (id) => link(id, (await venues({ deleted: true })).id)],
      "another event's layout": ["done", async () => link(await event(), (await venues()).id)],
      "one that a part of its day goes by, linked nowhere": ["EVENT_HAS_LAYOUT", async (id) => keepFor(id, await part(id), (await venues()).id)],
      "one that a part went by before it went on to another, which was removed since": ["done", async (id) => {
        const partId = await part(id), before = await venues(), after = await venues();
        await keepFor(id, partId, before.id);
        await keepFor(id, partId, after.id);
        await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, after.id));
      }],
      "one that a part went by before it was moved to another room": ["done", async (id) => {
        const partId = await part(id);
        await keepFor(id, partId, (await venues()).id);
        await db.update(schema.eventPhases).set({ spaceId: saloon.id }).where(eq(schema.eventPhases.id, partId));
      }],
    };
    try {
      for (const [what, [expected, before]] of Object.entries(states)) {
        const eventId = await event();
        await before(eventId);
        const had = await linksOf(eventId);
        const request = newPlan({ eventId });
        const answer = await bench.make(request, as("the venue's staff"));
        expect(word(answer), `${what}: ${answer.body}`).toBe(expected);
        if (expected === "done") expect(await linksOf(eventId), what).toHaveLength(had.length + 1);
        else {
          expect(refusal(answer), what).toEqual({ status: 409, body: HAS_ONE });
          await nothingOf(request, what, had);
        }
      }
    } finally {
      // The later of two names the one before it, so it goes first.
      for (const id of kept.reverse()) await withoutFrozenLayouts(bench.pool, id);
    }
  }));

  it("no day is written into the plan's name, and a name that somebody gave goes with it whole", async () => bench.whileOpen(async () => {
    // At half past eleven by the world's clock it is half an hour into the next day in Glasgow.
    const startsAt = new Date("2027-06-12T23:30:00.000Z");
    const long = `${"The Incorporation of Hammermen, annual dinner ".repeat(5).slice(0, 199)}.`;
    const names = [["", "wedding", "Wedding"], ["Wedding, 13 June 2027", "wedding", "Wedding"], ["", null, "Event"], ["guest@example.com \u2014 Wedding", "wedding", "Wedding"],
      ["Reid wedding, 13 June", "wedding", "Reid wedding, 13 June"], [long, "dinner", long]] as const;
    for (const [name, eventType, expected] of names) {
      const request = newPlan({ eventId: await event({ name, eventType, startsAt }) });
      expect(word(await bench.make(request, as("the venue's staff"))), name).toBe("done");
      expect((await planOf(request.id))?.name, name).toBe(expected);
    }
  }));

  it("while making plans is closed nothing is said of the event", async () => {
    const answers = new Set<string>();
    for (const [name, eventId] of [["the venue's staff", await event()], ["the venue's staff", randomUUID()], ["another venue's staff", await event()]] as const) {
      const request = newPlan({ eventId });
      const answer = await bench.make(request, as(name));
      expect(word(answer)).toBe("SAVING_NOT_OPEN");
      answers.add(answer.body);
      await nothingOf(request, name);
    }
    expect(answers.size).toBe(1);
  });

  // --- At the same moment ----------------------------------------------------

  /** Two requests, one stopped before each of its statements in turn while the other runs to its end or into a wait, and the other way round. */
  async function everyPlace(pair: () => Promise<{ readonly eventId: string; readonly first: readonly [PlanNewRequest, PlanAskerName]; readonly second: readonly [PlanNewRequest, PlanAskerName] }>,
    held: (first: Answered, second: Answered, eventId: string, where: string) => Promise<void>): Promise<void> {
    let places = 0;
    let waited = false;
    for (let at = 1; ; at += 1) {
      bench.nextHour();
      const { eventId, first, second } = await pair();
      const fell = await race(bench.pool, mine, theirs, at, () => bench.make(first[0], as(first[1]), { on: making }), () => bench.make(second[0], as(second[1]), { on: makingToo }));
      if (!fell.reached) break;
      places += 1;
      waited ||= fell.waited;
      if (fell.second !== null) await held(fell.first, fell.second, eventId, `stopped at ${String(at)}`);
    }
    expect(places).toBeGreaterThan(8);
    // The second comes to the event while the first holds it.
    expect(waited).toBe(true);
  }

  it("two people press together: one plan is made, and the other is told that there is one", async () => bench.whileOpen(async () => {
    await everyPlace(async () => {
      const eventId = await event();
      return { eventId, first: [newPlan({ eventId }), "the venue's staff"], second: [newPlan({ eventId }), "the venue's manager"] };
    }, async (first, second, eventId, where) => {
      expect([word(first), word(second)].sort(), where).toEqual(["EVENT_HAS_LAYOUT", "done"]);
      expect(await linksOf(eventId), where).toHaveLength(1);
    });
  }));

  it("somebody who links a layout by hand meanwhile is not held up", async () => bench.whileOpen(async () => {
    let places = 0;
    for (let at = 1; ; at += 1) {
      bench.nextHour();
      const eventId = await event();
      const byHand = await bench.them.insertPlan({ ownerId: null });
      const fell = await race(bench.pool, mine, theirs, at, () => bench.make(newPlan({ eventId }), as("the venue's staff"), { on: making }),
        () => theirs.db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: byHand.id, linkType: "source_configuration" }).returning({ id: schema.eventConfigurationLinks.id }));
      if (!fell.reached) break;
      places += 1;
      expect([fell.waited, fell.second?.length], `stopped at ${String(at)}`).toEqual([false, 1]);
      // Where the link stood before the look at the event's layouts, no other is made.
      const links = await linksOf(eventId);
      expect(links, `stopped at ${String(at)}`).toHaveLength(word(fell.first) === "done" ? 2 : 1);
      if (word(fell.first) !== "done") expect(word(fell.first)).toBe("EVENT_HAS_LAYOUT");
    }
    expect(places).toBeGreaterThan(8);
  }));

  it("an event that is removed while the press waits for it is given no plan", async () => bench.whileOpen(async () => {
    const eventId = await event();
    const request = newPlan({ eventId });
    const removal = await bench.pool.connect();
    try {
      await removal.query("BEGIN");
      await removal.query("UPDATE events SET deleted_at = now() WHERE id = $1", [eventId]);
      mine.follow(null);
      const answer = bench.make(request, as("the venue's staff"), { on: making });
      await vi.waitFor(async () => {
        const { rows } = await bench.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND cardinality(pg_blocking_pids(pid)) > 0", [mine.name]);
        expect(rows[0]?.n).toBe(1);
      }, { timeout: 15_000, interval: 20 });
      await removal.query("COMMIT");
      expect(refusal(await answer)).toEqual({ status: 404, body: NO_SUCH_EVENT });
    } finally {
      removal.release();
    }
    await nothingOf(request, "removed meanwhile");
  }));

  it("the same request twice, as after an answer that was lost: one plan, and both are told of it", async () => bench.whileOpen(async () => {
    await everyPlace(async () => {
      const eventId = await event();
      const request = newPlan({ eventId });
      return { eventId, first: [request, "the venue's staff"], second: [request, "the venue's staff"] };
    }, async (first, second, eventId, where) => {
      expect([word(first), word(second)], `${where}: ${first.body} ${second.body}`).toEqual(["done", "done"]);
      expect(second.json(), where).toEqual(first.json());
      expect(await linksOf(eventId), where).toHaveLength(1);
    });
  }));
});
