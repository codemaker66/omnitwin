import { appendFileSync, mkdirSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EditorObject } from "../../../stores/editor-store.js";
import { FIRST, Planner, ROUND_TABLE, SECOND, StandInServer, loadPlannerPage, until, type PlannerModules, type SaveFate } from "./stand-in-layout.js";

// Two people on one grid of spots, each placing tables, moving their own on to a free spot and taking their own away,
// while links go down for seconds at a time and saves then fail, sometimes after they were stored. Each acts only on
// tables they placed (or on one that has become the same stored table as theirs, which then is both people's).
//
// At the end a table must stand wherever either person's table was last put: none may be gone, or stand elsewhere,
// by nobody's act. Tables standing where nobody's table was last put are counted too (one that should have moved on
// or gone), and more tables on a spot than people put there. Sessions where someone was asked which version to keep
// are left out: "Keep mine" puts one person's layout over the other's by choice. So are those where both people acted
// on what was one stored table by then: the later save wins there, as between any two people.

const SESSIONS = 1_500;
const ACTIVE_MS = 25_000;
const VARIANT = process.env["LAB_VARIANT"] ?? "unnamed";
const PEOPLE = [{ userId: "planner-a", name: "A" }, { userId: "planner-b", name: "B" }];
const THEIR_OWN = [FIRST, SECOND];
const SPOTS = [10, 12, 14, 16].flatMap((x) => [10, 12].map((z) => ({ x, z })));
let pages: PlannerModules[] = [];

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Placed { readonly by: number; readonly startId: string; spot: string | null }
interface Outcome {
  readonly seed: number;
  readonly asked: boolean;
  readonly contested: boolean;
  readonly storedUnheard: number;
  /** Spots where someone's table was last put and none stands. */
  readonly gone: readonly string[];
  /** Spots where a table stands that nobody's table was last put on. */
  readonly strays: readonly string[];
  /** Spots holding more tables than were last put there. */
  readonly tooMany: readonly string[];
  readonly unsettled: boolean;
}

const spotOf = (object: Pick<EditorObject, "positionX" | "positionZ">): string => `${object.positionX.toFixed(0)},${object.positionZ.toFixed(0)}`;

async function session(seed: number): Promise<{ readonly outcome: Outcome; readonly story: readonly string[] }> {
  const random = seeded(seed);
  const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
  const server = new StandInServer({ timing: { commitMs: between(20, 120), answerMs: between(1, 60), announceMs: 0, readMs: between(40, 250) } });
  const down = new Set<string>();
  let settling = false;
  let startMs = Date.now();
  const story: string[] = [];
  const say = (line: string): void => { story.push(`${((Date.now() - startMs) / 1000).toFixed(2)} s ${line}`); };
  server.fate = (person): SaveFate => {
    const roll = random();
    const how: SaveFate = settling ? "answered"
      : down.has(person) ? (roll < 0.6 ? "dropped-before-commit" : "dropped-after-commit")
        : roll < 0.94 ? "answered" : roll < 0.97 ? "unavailable" : "gateway-after-commit";
    say(`${person} saves, the store at ${String(server.revision)}: ${how}`);
    return how;
  };
  server.readFails = (person) => down.has(person);
  vi.stubGlobal("fetch", server.fetch);
  const desks = PEOPLE.map((person, index) => new Planner(pages[index]!, person, server));
  for (const desk of desks) desk.open();
  await vi.advanceTimersByTimeAsync(3_000);
  startMs = Date.now();
  let asked = false;
  let depth = 20;
  const tables: Placed[] = [];
  const actors = new Map<string, Set<number>>();
  const idNow = (by: number, startId: string): string => desks[by]!.page.store.currentPieceId(startId);
  const steps: { readonly at: number; readonly order: number; readonly run: () => void }[] = [];
  const schedule = (at: number, run: () => void): void => { steps.push({ at, order: steps.length, run }); };
  /** The person's act on one of their tables, and on any other person's that is the same stored table by now. */
  const acted = (id: string, by: number, spot: string | null): void => {
    if (!id.startsWith("local-")) actors.set(id, new Set([...(actors.get(id) ?? []), by]));
    for (const table of tables) {
      const same = idNow(table.by, table.startId) === id;
      if (same && (table.by === by || !id.startsWith("local-"))) table.spot = spot;
    }
  };
  desks.forEach((desk, index) => {
    const own = THEIR_OWN[index] ?? FIRST;
    const free = (): { readonly x: number; readonly z: number } | undefined => {
      const taken = new Set(desk.shown().map(spotOf));
      const spots = SPOTS.filter((spot) => !taken.has(`${String(spot.x)},${String(spot.z)}`));
      return random() < 0.6 ? spots[0] : spots[Math.floor(random() * spots.length)];
    };
    const act = (): void => {
      if (desk.state.saveConflict !== null) {
        asked = true;
        void desk.state.keepMine(true);
        return;
      }
      const roll = random();
      const mine = tables.filter((table) => table.by === index && table.spot !== null)
        .map((table) => desk.state.objects.find((object) => object.id === idNow(index, table.startId)))
        .filter((object): object is EditorObject => object !== undefined);
      const chosen = mine[Math.floor(random() * mine.length)];
      if (roll < 0.42 || (chosen === undefined && roll < 0.85)) {
        const spot = free();
        if (spot === undefined) return;
        const id = desk.place(ROUND_TABLE, spot.x, spot.z);
        tables.push({ by: index, startId: id, spot: `${String(spot.x)},${String(spot.z)}` });
        say(`${desk.person.name} places a table at ${String(spot.x)},${String(spot.z)}`);
      } else if (roll < 0.66 && chosen !== undefined) {
        const spot = free();
        if (spot === undefined) return;
        say(`${desk.person.name} moves their table from ${spotOf(chosen)} to ${String(spot.x)},${String(spot.z)}`);
        acted(chosen.id, index, `${String(spot.x)},${String(spot.z)}`);
        desk.state.bumpHistoryEpoch();
        desk.state.updateObject(chosen.id, { positionX: spot.x, positionZ: spot.z });
        desk.page.bridge.scheduleAutoSave(true);
      } else if (roll < 0.85 && chosen !== undefined) {
        say(`${desk.person.name} takes their table at ${spotOf(chosen)} away`);
        acted(chosen.id, index, null);
        desk.takeAway(chosen.id);
      } else {
        depth += 0.25;
        desk.move(own, depth);
      }
    };
    let at = between(0, 2_000);
    while (at < ACTIVE_MS) {
      schedule(at, act);
      at += between(400, 3_500);
    }
    let dropAt = between(1_000, 8_000);
    while (dropAt < ACTIVE_MS) {
      const backAt = dropAt + between(2_000, 9_000);
      schedule(dropAt, () => { say(`${desk.person.name}'s link goes down`); down.add(desk.person.userId); server.dropRoom(desk.person.userId); });
      schedule(backAt, () => { say(`${desk.person.name}'s link is back`); down.delete(desk.person.userId); server.restoreRoom(desk.person.userId); });
      dropAt = backAt + between(3_000, 12_000);
    }
  });
  for (const step of [...steps].sort((a, b) => a.at - b.at || a.order - b.order)) {
    await until(startMs, step.at);
    step.run();
  }
  settling = true;
  down.clear();
  const from = Math.max(ACTIVE_MS, Date.now() - startMs);
  for (const desk of desks) server.dropRoom(desk.person.userId);
  await until(startMs, from + 100);
  for (const desk of desks) server.restoreRoom(desk.person.userId);
  for (let turn = 0; turn < 4; turn += 1) {
    await until(startMs, from + 8_000 + turn * 15_000);
    for (const desk of desks) {
      if (desk.state.saveConflict === null) continue;
      asked = true;
      void desk.state.keepMine(true);
    }
    for (const [index, desk] of desks.entries()) {
      await until(startMs, from + 12_000 + index * 2_000 + turn * 15_000);
      void desk.page.bridge.flushAutoSave();
    }
  }
  await until(startMs, from + 90_000);
  const stored = new Map<string, number>();
  for (const row of server.rows) {
    const spot = spotOf({ positionX: Number(row.positionX), positionZ: Number(row.positionZ) });
    if (SPOTS.some(({ x, z }) => `${String(x)},${String(z)}` === spot)) stored.set(spot, (stored.get(spot) ?? 0) + 1);
  }
  const wanted = new Map<string, number>();
  for (const table of tables) if (table.spot !== null) wanted.set(table.spot, (wanted.get(table.spot) ?? 0) + 1);
  say(`at the end wanted: ${[...wanted].map(([spot, count]) => `${spot} x${String(count)}`).join(" ")}; stored: ${[...stored].map(([spot, count]) => `${spot} x${String(count)}`).join(" ")}`);
  const outcome: Outcome = {
    seed, asked, contested: [...actors.values()].some((people) => people.size > 1),
    storedUnheard: server.commits.filter((commit) => !commit.heard).length,
    gone: [...wanted.keys()].filter((spot) => !stored.has(spot)),
    strays: [...stored.keys()].filter((spot) => !wanted.has(spot)),
    tooMany: [...stored].filter(([spot, count]) => wanted.has(spot) && count > (wanted.get(spot) ?? 0)).map(([spot]) => spot),
    unsettled: desks.some((desk) => desk.state.isDirty || desk.state.saveConflict !== null || desk.state.configRevision !== server.revision),
  };
  for (const desk of desks) desk.close();
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  return { outcome, story };
}

beforeAll(async () => { pages = [await loadPlannerPage(), await loadPlannerPage()]; }, 180_000);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe(`two people placing, moving and taking away their own tables on one grid, on ${VARIANT}`, () => {
  it("leaves a table wherever either person last put one", async () => {
    vi.useFakeTimers();
    const outcomes: Outcome[] = [];
    const stories: string[] = [];
    for (let seed = 1; seed <= SESSIONS; seed += 1) {
      const { outcome, story } = await session(seed);
      outcomes.push(outcome);
      if (!outcome.asked && !outcome.contested && (outcome.gone.length + outcome.strays.length + outcome.tooMany.length) > 0 && stories.length < 40) stories.push(`${JSON.stringify(outcome)}\n${story.join("\n")}`);
    }
    const out = process.env["LAB_OUT"];
    if (out !== undefined) {
      mkdirSync(`${out}/notes`, { recursive: true });
      appendFileSync(`${out}/notes/moving-sessions-${VARIANT}.jsonl`, outcomes.map((outcome) => `${JSON.stringify(outcome)}\n`).join(""));
      appendFileSync(`${out}/notes/moving-stories-${VARIANT}.txt`, `${stories.join("\n\n")}\n`);
    }
    const judged = outcomes.filter((outcome) => !outcome.asked && !outcome.contested);
    const which = (found: (outcome: Outcome) => boolean): { count: number; firstSeeds: number[] } => {
      const seeds = judged.filter(found).map((outcome) => outcome.seed);
      return { count: seeds.length, firstSeeds: seeds.slice(0, 10) };
    };
    const summary = {
      variant: VARIANT, sessions: outcomes.length, judged: judged.length, asked: outcomes.filter((one) => one.asked).length, contested: outcomes.filter((one) => !one.asked && one.contested).length, storingUnheard: which((one) => one.storedUnheard > 0).count,
      sessionsWithATableGone: which((one) => one.gone.length > 0),
      sessionsWithAStray: which((one) => one.strays.length > 0),
      sessionsWithTooMany: which((one) => one.tooMany.length > 0),
      unsettled: which((one) => one.unsettled),
    };
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    // Every wrong table counts: one gone, one left behind where nobody last put one, and one too many on a spot.
    expect({ gone: summary.sessionsWithATableGone.count, strays: summary.sessionsWithAStray.count, tooMany: summary.sessionsWithTooMany.count })
      .toEqual({ gone: 0, strays: 0, tooMany: 0 });
  }, 1_500_000);
});
