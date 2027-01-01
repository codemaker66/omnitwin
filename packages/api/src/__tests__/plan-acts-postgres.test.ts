import { randomUUID } from "node:crypto";
import { PlanAroundSchema, type PlanAct, type PlanAround, type PlanAroundEvent } from "@omnitwin/types/plan-around";
import { PlanHistoryAnswerSchema, type PlanHistoryAnswer } from "@omnitwin/types/plan-earlier";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { TABLE_SETTING_TOKENS } from "@omnitwin/types/plan-table-service";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { PLAN_ASKERS, PLAN_CHAIR, disposablePlatformDatabase, type PlanAskerName, type PlantedPlan } from "./helpers/plan-readers.js";
import { composeSave, copyOf, newPlan, nudged, savingBench, withPieces, withoutFrozenLayouts, type Answered, type SavingBench } from "./helpers/plan-saving.js";
import { storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// The layout that each act of an event goes by, as it is told beside a plan
// and in its history: GET /plans/:id/around, GET /plans/:id/history and
// POST /events/:id/phases/:id/layout-snapshots, through the whole app on the
// migrated database (docs/engineering/studio-bridge.md, "What stands around a
// plan").
//
// The crew sets a room up from what is said here. So what is held is that it
// is true: which layout an act goes by, whether the plan has changed since, and
// at which of its versions it was chosen; that nobody chooses a version that
// they have not seen; and that a client is told none of it.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Layouts of acts");

vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const EVENT = "TEST ONLY winter wedding";
/** The day of the event: 14 January, by the venue's clock and by this one. */
const at = (hour: number): Date => new Date(Date.UTC(2027, 0, 14, hour));
const CHANGED = { error: "The saved plan changed while its phase snapshot was being frozen. Try again.", code: "CONFIGURATION_CHANGED_DURING_FREEZE" };

describe.skipIf(target === undefined)("the layouts that the acts of an event go by, on the migrated database", { timeout: 60_000 }, () => {
  let bench: SavingBench;
  /** What a case made. */
  const made: string[] = [];
  /** Nobody can remove a layout that was kept for an act, nor the plan it is of. So they are taken out while the plans are still there, also after a case that failed. */
  const played = (work: () => Promise<void>) => (): Promise<void> => bench.whileOpen(async () => {
    try { await work(); }
    finally { await withoutFrozenLayouts(bench.pool, ...made.splice(0)); }
  });

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_acts");
  }, 180_000);
  beforeEach(() => { bench.nextHour(); });
  afterAll(async () => { await bench?.close(); });

  const as = (asker: PlanAskerName, plan?: PlantedPlan): Record<string, string> => bench.them.headersFor(PLAN_ASKERS[asker], plan);
  const well = (answer: Answered, ...expected: readonly number[]): Answered => {
    expect(expected.length === 0 ? [200, 201] : expected, answer.body.slice(0, 500)).toContain(answer.statusCode);
    return answer;
  };

  /** A new plan of the hall with three chairs in it, at version 2. */
  async function planBy(asker: PlanAskerName = "the venue's staff"): Promise<PlantedPlan> {
    const request = newPlan();
    well(await bench.make(request, as(asker)));
    made.push(request.id);
    const plan = { id: request.id, code: "", secret: "" };
    await change(plan, (document) => withPieces(document, () => [-3, 0, 3].map((positionX) => (
      { id: randomUUID(), assetDefinitionId: PLAN_CHAIR, positionX, positionY: 0, positionZ: 1, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 }))), asker);
    return plan;
  }
  /** Saves the plan changed, and says at which version it stands. */
  async function change(plan: PlantedPlan, to: (document: PlanSentDocumentV1) => PlanSentDocumentV1, asker: PlanAskerName = "the venue's staff"): Promise<number> {
    // The bench's clock stands still, and no two versions of a plan were saved in one moment.
    bench.nextMinute();
    const copy = copyOf(await bench.open(plan.id, as(asker, plan)));
    return well(await bench.send(plan.id, composeSave(copy, to(copy.document)), as(asker, plan))).json<{ data: { revision: number } }>().data.revision;
  }
  async function event(more: Partial<typeof schema.events.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await bench.db.insert(schema.events).values({ id, venueId: bench.them.venueId, name: EVENT, eventType: "wedding", status: "in_planning", startsAt: at(14), endsAt: at(23), ...more });
    return id;
  }
  const link = async (eventId: string, plan: PlantedPlan): Promise<void> => {
    await bench.db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: plan.id, linkType: "source_configuration" });
  };
  async function act(eventId: string, name: string, sortOrder: number, more: Partial<typeof schema.eventPhases.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await bench.db.insert(schema.eventPhases).values({ id, eventId, spaceId: bench.them.hallId, name, sortOrder, startsAt: at(14 + sortOrder), durationMinutes: 60, ...more });
    return id;
  }
  const saloon = async (): Promise<string> => {
    const [room] = await bench.db.select({ id: schema.spaces.id }).from(schema.spaces).where(and(eq(schema.spaces.slug, "saloon"), eq(schema.spaces.venueId, bench.them.venueId))).limit(1);
    if (room === undefined) throw new Error("No saloon");
    return room.id;
  };
  /** As the button does it. */
  const choose = (eventId: string, actId: string, plan: PlantedPlan, revision?: number, asker: PlanAskerName = "the venue's staff"): Promise<Answered> => bench.server.inject({
    method: "POST", url: `/events/${eventId}/phases/${actId}/layout-snapshots`, headers: { "content-type": "application/json", ...as(asker) },
    payload: JSON.stringify({ configurationId: plan.id, ...(revision === undefined ? {} : { revision }) }),
  });
  const aroundOf = async (plan: PlantedPlan, asker: PlanAskerName = "the venue's staff"): Promise<PlanAround> => PlanAroundSchema.parse(
    well(await bench.server.inject({ method: "GET", url: `/plans/${plan.id}/around`, headers: as(asker, plan) }), 200).json<{ data: unknown }>().data);
  const eventsOf = async (plan: PlantedPlan, asker?: PlanAskerName): Promise<readonly PlanAroundEvent[]> => (await aroundOf(plan, asker)).events;
  const actsOf = async (plan: PlantedPlan, asker?: PlanAskerName): Promise<readonly PlanAct[]> => (await eventsOf(plan, asker)).flatMap((one) => one.acts ?? []);
  const layoutOf = async (plan: PlantedPlan, actId: string, asker?: PlanAskerName): Promise<PlanAct["layout"] | undefined> => (await actsOf(plan, asker)).find((one) => one.id === actId)?.layout;
  const historyOf = async (plan: PlantedPlan, asker: PlanAskerName = "the venue's staff"): Promise<PlanHistoryAnswer["data"]> =>
    PlanHistoryAnswerSchema.parse(well(await bench.server.inject({ method: "GET", url: `/plans/${plan.id}/history`, headers: as(asker, plan) }), 200).json()).data;
  const kept = (actId: string) => bench.db.select().from(schema.phaseLayoutSnapshots).where(eq(schema.phaseLayoutSnapshots.eventPhaseId, actId));

  it("the acts of the day that have a room, in their order, and what each goes by", played(async () => {
    const plan = await planBy(), id = await event();
    await link(id, plan);
    const dinner = await act(id, "Dinner", 3), ceremony = await act(id, "Ceremony", 1), drinks = await act(id, "Drinks", 2, { spaceId: await saloon(), startsAt: null });
    await act(id, "Room flip", 4);
    await act(id, "The room is turned round", 5, { templateKey: "room-flip" });
    await act(id, "Somewhere", 6, { spaceId: null });
    const nothing = [
      { id: ceremony, name: "Ceremony", startsAt: at(15).toISOString(), roomName: "Grand Hall", isThisRoom: true, layout: null },
      { id: drinks, name: "Drinks", startsAt: null, roomName: "Saloon", isThisRoom: false, layout: null },
      { id: dinner, name: "Dinner", startsAt: at(17).toISOString(), roomName: "Grand Hall", isThisRoom: true, layout: null },
    ];
    expect(await actsOf(plan)).toEqual(nothing);

    well(await choose(id, dinner, plan, 2), 201);
    const [row] = await kept(dinner);
    const goesBy = { planId: plan.id, name: "Untitled Layout", isThisPlan: true, opensHere: true, chosenAt: row?.frozenAt?.toISOString(), revision: 2, isShown: true, hasChanged: false };
    expect(await actsOf(plan)).toEqual(nothing.map((one) => (one.id === dinner ? { ...one, layout: goesBy } : one)));
  }));

  it("whether the plan has changed since goes by its room: a note or a word about the day changes nothing of it, and a room put back as it was is the same", played(async () => {
    const plan = await planBy(), id = await event(), dinner = await act(id, "Dinner", 1);
    well(await choose(id, dinner, plan, 2), 201);
    const stands = async () => { const layout = await layoutOf(plan, dinner); return [layout?.revision, layout?.hasChanged]; };
    expect((await aroundOf(plan)).revision).toBe(2);
    const noted = await change(plan, (document) => withPieces(document, (pieces) => pieces.map((piece, n) => (n === 0 ? { ...piece, notes: "TEST ONLY wobbles" } : piece))));
    expect([noted, ...await stands()]).toEqual([3, 2, false]);
    let was: PlanSentDocumentV1 | undefined;
    await change(plan, (document) => { was = document; return nudged(document); });
    expect(await stands()).toEqual([2, true]);
    await change(plan, (document) => was ?? document);
    expect(await stands()).toEqual([2, false]);
    await change(plan, (document) => ({ ...document, counts: { plannedGuests: 40 } }));
    expect(await stands()).toEqual([2, true]);
    // Chosen again, it goes by the plan as it is now.
    well(await choose(id, dinner, plan, 6), 201);
    expect(await stands()).toEqual([6, false]);
    // Which version of the plan it was held against, for a page that has gone on since.
    expect((await aroundOf(plan)).revision).toBe(6);
    expect((await aroundOf(plan, "the venue's hallkeeper")).revision).toBe(6);
  }));

  it("of a layout that is used again and again the nearest events are told, and how many more there are; one that is called off is not brought by its acts", played(async () => {
    const plan = await planBy(), begins = (days: number): Date => new Date(Date.now() + days * 24 * 3_600_000);
    const on = async (name: string, days: number | null): Promise<string> => {
      const id = await event({ name, startsAt: days === null ? null : begins(days), endsAt: days === null ? null : begins(days + 0.3) });
      well(await choose(id, await act(id, "Dinner", 1), plan, 2), 201);
      return id;
    };
    await on("long past", -40);
    await on("just past", -3);
    await on("no day yet", null);
    await on("far off", 30);
    await on("next", 2);
    // Still going on: it is not past before it has ended.
    await on("today", -0.2);
    const off = await on("called off", 1), linked = await event({ name: "linked", startsAt: begins(20), endsAt: begins(20.3) });
    await link(linked, plan);
    await bench.db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, off));
    // One that somebody has removed is neither told nor counted, though the link stands.
    const removed = await event({ name: "removed", startsAt: begins(60), endsAt: begins(60.3) });
    await link(removed, plan);
    await bench.db.update(schema.events).set({ deletedAt: new Date() }).where(eq(schema.events.id, removed));
    const told = async () => { const { events, further } = await aroundOf(plan); return [events.map(({ name }) => name), further]; };
    expect(await told()).toEqual([["today", "next", "linked", "far off", "no day yet"], 2]);
    // Once somebody has linked it, it is told that it is off.
    await link(off, plan);
    expect(await told()).toEqual([["today", "called off", "next", "linked", "far off"], 3]);
    expect((await eventsOf(plan))[1]).toMatchObject({ id: off, isCalledOff: true });
    // Its own client is told of what is linked, and not that there is more.
    await bench.db.update(schema.configurations).set({ userId: bench.them.readers.owner.id }).where(eq(schema.configurations.id, plan.id));
    expect(await aroundOf(plan, "the owner")).toMatchObject({ events: [{ id: off }, { id: linked }], further: 0 });
  }));

  it("whether the page of another layout can show the version that the act goes by: not where the earlier planner keeps it", played(async () => {
    const plan = await planBy(), rows = await bench.them.insertPlan({ ownerId: null }), stored = await planBy(), id = await event();
    made.push(rows.id);
    await link(id, plan);
    const dinner = await act(id, "Dinner", 1), dance = await act(id, "Dance", 2);
    well(await choose(id, dinner, rows), 201);
    well(await choose(id, dance, stored, 2), 201);
    expect(await layoutOf(plan, dinner)).toMatchObject({ planId: rows.id, isThisPlan: false, opensHere: true, isShown: false });
    expect(await layoutOf(plan, dance)).toMatchObject({ planId: stored.id, isThisPlan: false, opensHere: true, isShown: true });
    expect(await layoutOf(stored, dance)).toMatchObject({ isThisPlan: true, revision: 2, isShown: true });
    // Nor where the act is in a room that Studio doesn't furnish.
    const room = await saloon(), drinks = await act(id, "Drinks", 3, { spaceId: room }), ofTheSaloon = await bench.them.insertPlan({ ownerId: null, spaceId: room });
    made.push(ofTheSaloon.id);
    well(await choose(id, drinks, ofTheSaloon), 201);
    expect(await layoutOf(plan, drinks)).toMatchObject({ planId: ofTheSaloon.id, isThisPlan: false, opensHere: false, isShown: false });
  }));

  it("nobody chooses a version that they have not seen, and pressing twice keeps one", played(async () => {
    const plan = await planBy(), id = await event(), dinner = await act(id, "Dinner", 1);
    const newest = await change(plan, nudged);
    for (const seen of [newest - 1, newest + 1]) {
      const refused = await choose(id, dinner, plan, seen);
      expect([refused.statusCode, refused.json()], String(seen)).toEqual([409, CHANGED]);
    }
    expect((await choose(id, dinner, plan, 0)).statusCode).toBe(400);
    expect(await kept(dinner)).toEqual([]);
    well(await choose(id, dinner, plan, newest), 201);
    // Again, because the answer never came; and as a page that knows nothing of versions asks it.
    for (const seen of [newest, undefined]) expect(well(await choose(id, dinner, plan, seen), 200).json()).toMatchObject({ data: { outcome: "already_current" } });
    expect((await kept(dinner)).map((row) => row.planRevision)).toEqual([newest]);
    // That page gets what stands.
    const next = await change(plan, nudged);
    well(await choose(id, dinner, plan), 201);
    expect((await layoutOf(plan, dinner))?.revision).toBe(next);
  }));

  it("an event is the plan's where one of its acts goes by it, though nobody linked the two, and no longer once the act goes by another", played(async () => {
    const [plan, other] = [await planBy(), await planBy()], id = await event(), dinner = await act(id, "Dinner", 1);
    expect(await eventsOf(plan)).toEqual([]);
    well(await choose(id, dinner, plan, 2), 201);
    expect((await eventsOf(plan)).map((one) => [one.id, one.name])).toEqual([[id, EVENT]]);
    expect(await eventsOf(other)).toEqual([]);

    bench.nextMinute();
    well(await choose(id, dinner, other, 2), 201);
    expect(await eventsOf(plan)).toEqual([]);
    // Beside the first one, once somebody has linked it: the act goes by another plan, whose own page knows its version.
    await link(id, plan);
    expect(await layoutOf(plan, dinner)).toMatchObject({ planId: other.id, isThisPlan: false, opensHere: true, revision: null, hasChanged: false });
    expect(await layoutOf(other, dinner)).toMatchObject({ planId: other.id, isThisPlan: true, revision: 2 });
    // A plan that is gone is no layout to go by, nor does an earlier choice come back for it.
    await bench.db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, other.id));
    expect(await layoutOf(plan, dinner)).toBeNull();
  }));

  it("an act that was moved to another room goes by none, and an event that is gone or another venue's tells nothing", played(async () => {
    const plan = await planBy(), id = await event(), dinner = await act(id, "Dinner", 1);
    /** The acts that the plan's history names. */
    const named = async () => (await historyOf(plan)).entries.flatMap(({ acts }) => acts.map(({ name }) => name));
    await link(id, plan);
    well(await choose(id, dinner, plan, 2), 201);
    expect(await named()).toEqual(["Dinner"]);
    await bench.db.update(schema.eventPhases).set({ spaceId: await saloon() }).where(eq(schema.eventPhases.id, dinner));
    expect(await actsOf(plan)).toMatchObject([{ id: dinner, isThisRoom: false, layout: null }]);
    expect(await named()).toEqual([]);
    await bench.db.update(schema.eventPhases).set({ spaceId: bench.them.hallId }).where(eq(schema.eventPhases.id, dinner));
    expect((await layoutOf(plan, dinner))?.revision).toBe(2);
    await bench.db.delete(schema.eventConfigurationLinks).where(eq(schema.eventConfigurationLinks.eventId, id));
    await bench.db.update(schema.events).set({ venueId: bench.them.otherVenueId }).where(eq(schema.events.id, id));
    expect(await eventsOf(plan)).toEqual([]);
    await bench.db.update(schema.events).set({ venueId: bench.them.venueId, deletedAt: new Date() }).where(eq(schema.events.id, id));
    expect(await eventsOf(plan)).toEqual([]);
    expect(await named()).toEqual([]);
  }));

  it("the venue's people and the platform's are told of the acts, whoever may write its events may choose, and a client is told of none", played(async () => {
    const plan = await planBy("the owner"), id = await event(), dinner = await act(id, "CANARYACT", 1);
    // Chosen by the venue of a client's plan that was never sent: what the client drew is not told by its versions.
    well(await choose(id, dinner, plan, 2), 201);
    expect(await layoutOf(plan, dinner)).toMatchObject({ isThisPlan: true, revision: null, isShown: false, hasChanged: false });
    expect(await eventsOf(plan, "the owner")).toEqual([]);

    await link(id, plan);
    const mayChoose: Record<string, unknown> = {};
    for (const asker of ["the venue's admin", "the venue's manager", "the venue's staff", "the venue's hallkeeper", "a platform administrator"] as const) {
      const [one] = await eventsOf(plan, asker);
      expect(one?.acts?.map(({ name }) => name), asker).toEqual(["CANARYACT"]);
      mayChoose[asker] = one?.mayChoose;
    }
    expect(mayChoose).toEqual({ "the venue's admin": true, "the venue's manager": true, "the venue's staff": true, "the venue's hallkeeper": false, "a platform administrator": true });
    expect((await choose(id, dinner, plan, 2, "the venue's hallkeeper")).statusCode).toBe(403);

    const answer = well(await bench.server.inject({ method: "GET", url: `/plans/${plan.id}/around`, headers: as("the owner", plan) }), 200);
    expect(answer.json()).toMatchObject({ data: { events: [{ id, acts: null, mayChoose: false }] } });
    expect(answer.body).not.toContain("CANARYACT");
  }));

  it("the history ends a line at the version that an act goes by and names the act, for the venue alone", played(async () => {
    const plan = await planBy(), id = await event(), dinner = await act(id, "Dinner", 2), ceremony = await act(id, "Ceremony", 1);
    const lines = async (asker?: PlanAskerName) => {
      // The database writes down the time of a save itself. All of them are of one moment here, so that no half hour ends between two.
      await bench.pool.query("UPDATE configuration_layout_revisions SET created_at = $2 WHERE configuration_id = $1", [plan.id, at(9)]);
      return (await historyOf(plan, asker)).entries.map(({ revision, first, acts }) => [first, revision, acts.map(({ name }) => name)]);
    };
    await change(plan, nudged);
    expect(await lines()).toEqual([[1, 3, []]]);
    for (const one of [dinner, ceremony]) well(await choose(id, one, plan, 3), 201);
    await change(plan, nudged);
    await change(plan, nudged);
    expect(await lines()).toEqual([[4, 5, []], [1, 3, ["Ceremony", "Dinner"]]]);
    expect(await lines("the venue's hallkeeper")).toEqual(await lines());
    // By its id, for whoever comes from the act.
    const ofIt = { eventId: id, eventName: EVENT };
    expect((await historyOf(plan)).entries[1]?.acts).toEqual([{ id: ceremony, name: "Ceremony", ...ofIt }, { id: dinner, name: "Dinner", ...ofIt }]);
    // An event that nobody has named goes by its occasion and its day, as everywhere.
    await bench.db.update(schema.events).set({ name: "" }).where(eq(schema.events.id, id));
    expect((await historyOf(plan)).entries[1]?.acts[0]).toMatchObject({ id: ceremony, eventName: "Wedding, 14 January 2027" });
    await bench.db.update(schema.events).set({ name: EVENT }).where(eq(schema.events.id, id));
    // Nobody sets up for an event that is called off, and its list is that of a plan that no act goes by.
    await bench.db.update(schema.events).set({ status: "lost" }).where(eq(schema.events.id, id));
    expect(await lines()).toEqual([[1, 5, []]]);
    await bench.db.update(schema.events).set({ status: "in_planning" }).where(eq(schema.events.id, id));

    // The same plan, once it is a client's: their list says nothing of it, and is not divided by it either.
    await bench.db.update(schema.configurations).set({ userId: bench.them.readers.owner.id }).where(eq(schema.configurations.id, plan.id));
    expect(await lines("the owner")).toEqual([[1, 5, []]]);
    await bench.db.update(schema.configurations).set({ userId: bench.them.readers.staff.id }).where(eq(schema.configurations.id, plan.id));

    // Once the acts go by what stands now, the earlier version is a version like the others.
    for (const one of [dinner, ceremony]) well(await choose(id, one, plan, 5), 201);
    expect(await lines()).toEqual([[1, 5, ["Ceremony", "Dinner"]]]);
  }));

  /** Writes down another version for what an act goes by, past the guard that keeps it as it was. */
  async function keptAt(actId: string, revision: number | null): Promise<void> {
    await bench.pool.query("ALTER TABLE phase_layout_snapshots DISABLE TRIGGER phase_layout_snapshots_frozen_immutable");
    try { await bench.pool.query("UPDATE phase_layout_snapshots SET plan_revision = $2 WHERE event_phase_id = $1", [actId, revision]); }
    finally { await bench.pool.query("ALTER TABLE phase_layout_snapshots ENABLE TRIGGER phase_layout_snapshots_frozen_immutable"); }
  }

  it("a version that the plan's history doesn't hold is not offered to look at", played(async () => {
    const plan = await planBy(), id = await event(), dinner = await act(id, "Dinner", 1);
    well(await choose(id, dinner, plan, 2), 201);
    await keptAt(dinner, 40);
    expect(await layoutOf(plan, dinner)).toMatchObject({ isThisPlan: true, revision: null, isShown: false, hasChanged: true });
  }));

  it("a layout that was kept before its version was written down is of the version that stands while nothing has changed, and then of none", played(async () => {
    const plan = await planBy(), id = await event(), dinner = await act(id, "Dinner", 1);
    well(await choose(id, dinner, plan, 2), 201);
    await keptAt(dinner, null);
    expect(await layoutOf(plan, dinner)).toMatchObject({ revision: 2, hasChanged: false });
    expect((await historyOf(plan)).entries[0]?.acts).toMatchObject([{ id: dinner, name: "Dinner" }]);
    // Pressed again it is still that one, and nothing more is written.
    well(await choose(id, dinner, plan, 2), 200);
    await change(plan, nudged);
    expect(await layoutOf(plan, dinner)).toMatchObject({ isThisPlan: true, revision: null, hasChanged: true });
    expect((await historyOf(plan)).entries.flatMap(({ acts }) => acts)).toEqual([]);
  }));

  it.each(["stack-of-ten", "every-service"] as const)("what is kept for an act holds every piece of a stack and every table's setting, and no note: %s", (name) => played(async () => {
    const described = storedPlan(name), { stored } = described, id = await event(), dinner = await act(id, "Dinner", 1);
    const plan = await bench.plant(described);
    made.push(plan.id);
    well(await choose(id, dinner, plan, 1), 201);
    const [row] = await kept(dinner);
    const { objects } = row?.payload as { readonly objects: readonly { readonly objectId: string; readonly metadata: Readonly<Record<string, unknown>> | null }[] };
    const pieces = stored.room.pieces.flatMap((piece) => [piece, ...piece.stacked ?? []]);
    expect(objects.map((one) => one.objectId).sort()).toEqual(pieces.map((piece) => piece.id).sort());
    for (const piece of stored.room.pieces) for (const member of piece.stacked ?? []) {
      expect(objects.find((one) => one.objectId === member.id)?.metadata?.["stackBaseId"]).toBe(piece.id);
    }
    const settings = objects.flatMap(({ metadata }) => (typeof metadata?.["serviceToken"] === "string" ? [metadata["serviceToken"]] : typeof metadata?.["tableSetting"] === "string" ? [metadata["tableSetting"]] : []));
    expect(new Set(settings)).toEqual(new Set(name === "every-service" ? TABLE_SETTING_TOKENS : []));
    expect(JSON.stringify(row?.payload)).not.toContain("CANARYNOTE");
  })());
});
