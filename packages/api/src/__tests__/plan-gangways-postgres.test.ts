import { randomUUID } from "node:crypto";
import { emptyEventInstructions, type GangwayReview } from "@omnitwin/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { askedAbout, forgetWhoAsked } from "./helpers/plan-people.js";
import { HALL_OUTLINE, PLAN_ASKERS, disposablePlatformDatabase, type PlanAsker, type PlantedPlan } from "./helpers/plan-readers.js";
import { composeSave, copyOf, savingBench, withPieces, type Answered, type DeviceCopy, type PlantOptions, type SavingBench } from "./helpers/plan-saving.js";
import { composeSend, sendPlan, sentAnswer, versionsOf, whileSending, type StoredVersion } from "./helpers/plan-sending.js";
import { storedPlan, type StoredPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// The narrow gangways of a plan kept as one document, which the platform works
// out as the plan is sent (services/plan-gangways.ts;
// docs/engineering/studio-bridge.md, 6.10), through the whole app on the
// migrated database.
//
// Whoever sends the plan has measured nothing, and nobody has to have opened a
// page. So what is held here is that the venue finds the list where it finds
// one of the older planner's: with the version that was sent, and on the crew's
// sheet of it. What is measured, and how, is held to the older planner by
// packages/web/src/lib/__tests__/gangway-measure.equals-planner.test.ts. The
// visitor's enquiry has its case in plan-enquiry-postgres.test.ts.
//
// Two cases need a list that no plan of theirs gives: as it was before lists were
// made, and of a room too crowded to measure. They say what the measure answers.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan gangway tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

/** What the measure answers in place of its own answer, while a case needs it. */
const measured = vi.hoisted((): { instead: GangwayReview | null } => ({ instead: null }));
vi.mock("@omnitwin/types/gangway-measure", async (importOriginal) => {
  const real = await importOriginal<typeof import("@omnitwin/types/gangway-measure")>();
  return { ...real, grandHallGangways: (rows: Parameters<typeof real.grandHallGangways>[0]): GangwayReview => measured.instead ?? real.grandHallGangways(rows) };
});

const { "the owner": OWNER, "the venue's manager": MANAGER, "the venue's admin": ADMIN, "the venue's hallkeeper": HALLKEEPER } = PLAN_ASKERS;

/** The wall with the doors, from the middle of the hall, and half of the round table that every plan here has. */
const TO_THE_DOOR_WALL_M = 5.295;
const HALF_A_TABLE_M = 0.915;

/** A table in one group with its two chairs either side of it, `gapM` from the door wall. The chairs stand further from it. */
function withATableNearTheDoors(gapM: number, label = "Top Table"): StoredPlan {
  const plan = storedPlan("rigid-groups");
  const pieces = plan.stored.room.pieces.map((piece, n) => ({
    ...piece, positionZ: TO_THE_DOOR_WALL_M - HALF_A_TABLE_M - gapM, ...(n === 0 ? { label } : {}),
  }));
  return { ...plan, stored: { ...plan.stored, room: { ...plan.stored.room, pieces } } };
}

describe.skipIf(target === undefined)("the narrow gangways of a plan that is sent, on the migrated database", { timeout: 60_000 }, () => {
  let bench: SavingBench;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_gangways");
  }, 180_000);
  beforeEach(() => { bench.nextMinute(); });
  afterAll(async () => {
    if (bench === undefined) return;
    await forgetWhoAsked(bench);
    await bench.close();
  });

  const as = (asker: PlanAsker, plan?: PlantedPlan): Record<string, string> => bench.them.headersFor(asker, plan);
  const ofTheOwner = (plan: StoredPlan, options: PlantOptions = {}): Promise<PlantedPlan> => bench.plant(plan, { ownerId: bench.them.readers.owner.id, ...options });
  const seenBy = async (plan: PlantedPlan): Promise<DeviceCopy> => copyOf(await bench.open(plan.id, as(OWNER, plan)));
  const sent = async (plan: PlantedPlan) => sentAnswer(await sendPlan(bench.server, plan.id, composeSend(await seenBy(plan)), as(OWNER, plan)));
  const well = (answer: Answered): Answered => {
    expect(answer.statusCode, answer.body.slice(0, 500)).toBe(200);
    return answer;
  };
  const review = async (plan: PlantedPlan, asker: PlanAsker, to: string, note?: string): Promise<void> => {
    bench.nextMinute();
    well(await bench.server.inject({ method: "POST", url: `/configurations/${plan.id}/review/${to}`, headers: as(asker), payload: note === undefined ? {} : { note } }));
  };
  const saved = async (plan: PlantedPlan, change: Parameters<typeof withPieces>[1]): Promise<void> => {
    const copy = await seenBy(plan);
    well(await bench.send(plan.id, composeSave(copy, withPieces(copy.document, change)), as(OWNER, plan)));
  };
  const movedTo = (plan: PlantedPlan, gapM: number): Promise<void> => saved(plan, (pieces) => pieces.map((piece) => ({ ...piece, positionZ: TO_THE_DOOR_WALL_M - HALF_A_TABLE_M - gapM })));
  /** The plan's own row, with what stands in its metadata as text, where nothing at all is null. */
  const row = async (plan: PlantedPlan) => {
    const { rows: [found] } = await bench.pool.query<{ metadata: Record<string, unknown> | null; revision: number }>("SELECT metadata, revision FROM configurations WHERE id = $1", [plan.id]);
    if (found === undefined) throw new Error("The plan is gone");
    return found;
  };
  const listOf = (from: Readonly<Record<string, unknown>> | null | undefined): GangwayReview["items"] | null => (from?.["gangwayReview"] as GangwayReview | null | undefined)?.items ?? null;
  const lastVersion = async (plan: PlantedPlan): Promise<StoredVersion | undefined> => (await versionsOf(bench.pool, plan.id)).at(-1);
  /** Puts what the venue decided on the plan's one gangway where the older planner's staff leave it. */
  const decided = (plan: PlantedPlan, decision: object): Promise<unknown> => bench.pool.query(
    "UPDATE configurations SET metadata = jsonb_set(metadata, '{gangwayReview,items,0}', (metadata #> '{gangwayReview,items,0}') || $2::jsonb) WHERE id = $1", [plan.id, JSON.stringify(decision)]);

  it("goes with the version that was sent, and stands on the crew's sheet of it, before the venue has answered and after", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(withATableNearTheDoors(0.8));
    expect((await row(plan)).metadata).toBeNull();
    const [table] = (await seenBy(plan)).document.room.pieces;
    const { snapshot } = await sent(plan);
    expect(snapshot).toMatchObject({ version: 1, revision: 1, created: true });

    const list = [{
      id: "gangway:zMax:grp-1+wall:zMax", widthM: expect.closeTo(0.8, 3) as number, gangway: "the door wall", sides: ["the door wall", "Top Table"], pieceIds: [table?.id], status: "open",
      guidance: { thresholdM: 1.1, source: "Scottish Government, Practical fire safety guidance for existing non-residential premises, chapter 7, paragraphs 244 and 250" },
      location: { kind: "polygon", points: [[-0.915, 4.195], [0.915, 4.195], [0.915, 5.295], [-0.915, 5.295]].map(([x, z]) => ({ x: expect.closeTo(x ?? 0, 3) as number, z: expect.closeTo(z ?? 0, 3) as number })) },
    }];
    const stored = await row(plan);
    // The list and nothing else, and the plan is the version that its planner sent.
    expect(stored).toEqual({ metadata: { gangwayReview: { items: list } }, revision: 1 });
    expect(listOf((await lastVersion(plan))?.payload)).toEqual(list);

    const sheet = async (): Promise<GangwayReview["items"] | null> => {
      const { data } = well(await bench.server.inject({ method: "GET", url: `/hallkeeper/${plan.id}/v2`, headers: as(HALLKEEPER) })).json<{ data: Record<string, unknown> }>();
      return listOf(data);
    };
    expect(await sheet()).toEqual(list);
    await review(plan, MANAGER, "start-review");
    await review(plan, MANAGER, "approve");
    expect(await sheet()).toEqual(list);
  }));

  it("nothing is written with a plan that narrows none, whatever stands beside it", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(withATableNearTheDoors(1.1));
    await sent(plan);
    expect((await row(plan)).metadata).toBeNull();
    expect((await lastVersion(plan))?.payload["gangwayReview"]).toBeNull();

    const instructions = { ...emptyEventInstructions(), specialInstructions: "TEST ONLY the cake comes at four" };
    const other = await ofTheOwner(withATableNearTheDoors(1.1));
    await bench.pool.query("UPDATE configurations SET metadata = $2::jsonb WHERE id = $1", [other.id, JSON.stringify({ instructions, eventKind: "wedding" })]);
    await sent(other);
    expect((await row(other)).metadata).toEqual({ instructions, eventKind: "wedding" });
  }));

  it("what else the plan's planner wrote with it stays as it is", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(withATableNearTheDoors(0.5));
    const instructions = { ...emptyEventInstructions(), specialInstructions: "TEST ONLY the cake comes at four" };
    await bench.pool.query("UPDATE configurations SET metadata = $2::jsonb WHERE id = $1", [plan.id, JSON.stringify({ instructions, eventKind: "wedding" })]);
    await sent(plan);
    const { metadata } = await row(plan);
    expect(metadata).toMatchObject({ instructions, eventKind: "wedding" });
    expect(listOf(metadata)).toHaveLength(1);
    // A value that is no object is nobody's, and does not stop the send.
    const odd = await ofTheOwner(withATableNearTheDoors(0.5));
    await bench.pool.query("UPDATE configurations SET metadata = '[1]'::jsonb WHERE id = $1", [odd.id]);
    await sent(odd);
    expect(Object.keys((await row(odd)).metadata ?? {})).toEqual(["gangwayReview"]);
  }));

  it("what the venue decided on a gangway stays with it while no piece has moved, and goes once one has", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(withATableNearTheDoors(0.8));
    await sent(plan);
    const decision = { status: "approved", reviewer: "TEST ONLY Morag", decisionNote: "TEST ONLY the doors stay shut", decidedAt: "2026-12-24T12:00:00.000Z" };
    await decided(plan, decision);
    await review(plan, MANAGER, "start-review");
    await review(plan, MANAGER, "request-changes", "TEST ONLY one more chair, please");
    // Sent again as it was: the same gangway, with what was said of it.
    bench.nextMinute();
    await sent(plan);
    expect(listOf((await lastVersion(plan))?.payload)).toEqual([expect.objectContaining({ id: "gangway:zMax:grp-1+wall:zMax", ...decision })]);

    // A chair moved at the other end of the table, and the gangway as they saw it: the save takes their word off with the list.
    await review(plan, OWNER, "withdraw");
    await saved(plan, (pieces) => pieces.map((piece, n) => (n === 2 ? { ...piece, positionZ: piece.positionZ - 0.1 } : piece)));
    expect(listOf((await row(plan)).metadata)).toBeNull();
    bench.nextMinute();
    await sent(plan);
    expect(listOf((await lastVersion(plan))?.payload)).toEqual([expect.objectContaining({ id: "gangway:zMax:grp-1+wall:zMax", status: "open" })]);

    // Narrower than they saw it: theirs to decide again.
    await review(plan, OWNER, "withdraw");
    await movedTo(plan, 0.6);
    expect(listOf((await row(plan)).metadata)).toBeNull();
    bench.nextMinute();
    await sent(plan);
    const [again, ...others] = listOf((await lastVersion(plan))?.payload) ?? [];
    expect(others).toEqual([]);
    expect(again).toMatchObject({ status: "open", widthM: expect.closeTo(0.6, 3) as number });
    expect(again).not.toHaveProperty("reviewer");

    // Wide enough now, so there is nothing for them to decide.
    await review(plan, OWNER, "withdraw");
    await movedTo(plan, 1.2);
    bench.nextMinute();
    await sent(plan);
    expect([listOf((await row(plan)).metadata), (await lastVersion(plan))?.payload["gangwayReview"]]).toEqual([null, null]);
  }));

  it("a table that goes by another name since is listed by it, with what the venue decided, before the plan is sent again", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(withATableNearTheDoors(0.8, "Table for Eilidh"));
    await sent(plan);
    const decision = { status: "approved", reviewer: "TEST ONLY Morag", decidedAt: "2026-12-24T12:00:00.000Z" };
    await decided(plan, decision);
    await review(plan, OWNER, "withdraw");
    await saved(plan, (pieces) => pieces.map((piece, n) => (n === 0 ? { ...piece, label: "Head table" } : piece)));
    expect(listOf((await row(plan)).metadata)).toEqual([expect.objectContaining({ sides: ["the door wall", "Head table"], ...decision })]);
    // What was sent is as it was sent.
    expect(listOf((await lastVersion(plan))?.payload)?.[0]?.sides).toEqual(["the door wall", "Table for Eilidh"]);

    // A plan that has no list gets none by a new name: it is the send that makes one.
    const never = await ofTheOwner(withATableNearTheDoors(0.8));
    await saved(never, (pieces) => pieces.map((piece, n) => (n === 0 ? { ...piece, label: "Head table" } : piece)));
    expect((await row(never)).metadata).toBeNull();
  }));

  it("a plan that went before its gangways were worked out becomes a version of its own when it goes again as it was", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(withATableNearTheDoors(0.8));
    try {
      // Nothing was worked out then, and nothing written. The room and the plan stay as they are, so the list alone makes the version.
      measured.instead = { items: [] };
      expect((await sent(plan)).snapshot).toMatchObject({ version: 1, created: true });
      expect((await row(plan)).metadata).toBeNull();
      expect((await lastVersion(plan))?.payload["gangwayReview"]).toBeNull();
    } finally {
      measured.instead = null;
    }
    await review(plan, OWNER, "withdraw");
    bench.nextMinute();
    expect((await sent(plan)).snapshot).toMatchObject({ version: 2, created: true });
    expect(listOf((await lastVersion(plan))?.payload)).toHaveLength(1);
  }));

  it("a list that this version makes untrue is emptied, though no save has taken it off", async () => whileSending(bench, async () => {
    const [narrow, wide] = [await ofTheOwner(withATableNearTheDoors(0.8)), await ofTheOwner(withATableNearTheDoors(1.3))];
    await sent(narrow);
    await bench.pool.query("UPDATE configurations SET metadata = (SELECT metadata FROM configurations WHERE id = $2) WHERE id = $1", [wide.id, narrow.id]);
    await sent(wide);
    expect((await row(wide)).metadata).toEqual({ gangwayReview: { items: [] } });
    expect((await lastVersion(wide))?.payload["gangwayReview"]).toBeNull();
  }));

  it("a room too crowded to say that its gangways are clear says that, though no place is listed", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(withATableNearTheDoors(1.3));
    try {
      measured.instead = { items: [], hasMore: true };
      await sent(plan);
    } finally {
      measured.instead = null;
    }
    expect((await row(plan)).metadata).toEqual({ gangwayReview: { items: [], hasMore: true } });
    expect((await lastVersion(plan))?.payload["gangwayReview"]).toEqual({ items: [], hasMore: true });
  }));

  it("a plan sent again with nothing changed is the version that there is", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(withATableNearTheDoors(0.8));
    await sent(plan);
    await review(plan, OWNER, "withdraw");
    bench.nextMinute();
    expect((await sent(plan)).snapshot).toMatchObject({ version: 1, created: false });
  }));

  it("only the hall as it was surveyed is measured: in another room, or in a hall with other walls, nobody knows its gangways", async () => whileSending(bench, async () => {
    const otherRoom = randomUUID();
    await bench.db.insert(schema.spaces).values({
      id: otherRoom, venueId: bench.them.venueId, name: "TEST ONLY other room", slug: `test-only-${otherRoom}`, widthM: "21.14", lengthM: "10.59", heightM: "6.70", floorPlanOutline: HALL_OUTLINE,
    });
    const elsewhere = await ofTheOwner(withATableNearTheDoors(0.8), { spaceId: otherRoom });
    await sent(elsewhere);
    expect((await row(elsewhere)).metadata).toBeNull();

    const wider = HALL_OUTLINE.map(({ x, y }) => ({ x: x * 1.01, y }));
    const outline = (to: unknown) => bench.pool.query("UPDATE spaces SET floor_plan_outline = $2::jsonb WHERE id = $1", [bench.them.hallId, JSON.stringify(to)]);
    try {
      await outline(wider);
      const rebuilt = await ofTheOwner(withATableNearTheDoors(0.8));
      await sent(rebuilt);
      expect((await row(rebuilt)).metadata).toBeNull();
    } finally {
      await outline(HALL_OUTLINE);
    }
  }));

  it("an erasure takes somebody's name out of the list too, in the plan and in the version", async () => whileSending(bench, async () => {
    const name = "Eilidh Strathcarron";
    const plan = await ofTheOwner(withATableNearTheDoors(0.8, `Table for ${name}`));
    const { personId } = await askedAbout(bench, plan.id, name);
    await sent(plan);
    expect(listOf((await row(plan)).metadata)?.[0]?.sides).toEqual(["the door wall", `Table for ${name}`]);
    well(await bench.server.inject({ method: "POST", url: `/people/${personId ?? ""}/erase`, headers: as(ADMIN), payload: {} }));
    for (const holds of [(await row(plan)).metadata, (await lastVersion(plan))?.payload]) {
      expect(listOf(holds)?.[0]?.sides).toEqual(["the door wall", "Table for Erased"]);
      expect(JSON.stringify(holds)).not.toContain("Strathcarron");
    }
  }));
});
