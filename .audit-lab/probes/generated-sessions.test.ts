import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { placedObjectToEditor, useEditorStore } from "../../../stores/editor-store.js";
import {
  MINE_ONE, MINE_TWO, SharedLayout, THEIRS, change, heldRevision, note, press, release, type Timing,
} from "./zz-lab-harness.js";

vi.mock("../../../api/configurations.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../api/configurations.js")>();
  return { ...actual, getConfig: vi.fn(), authBatchSave: vi.fn() };
});
vi.mock("../../../api/action-log.js", () => ({ postActionBatch: vi.fn() }));
vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

// Generated sessions: one planner changing, dragging and pressing their two
// tables for twenty seconds beside a colleague saving a third, on links of
// many speeds. What each does, and when, comes from the seed alone, so the
// same sessions run on every version of the live client. After a quiet forty
// seconds with the room up, the planner must hold what the server holds, with
// each person's last word on their own tables.

const SESSIONS = 400;
const ACTIVE_MS = 20_000;
const QUIET_MS = 40_000;
const VARIANT = process.env["LAB_VARIANT"] ?? "unnamed";

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Mode { readonly name: string; readonly drops: boolean; readonly failures: boolean }
interface Step { readonly at: number; readonly run: (api: SharedLayout) => void }
interface Outcome {
  readonly seed: number;
  readonly behind: boolean;
  readonly asked: boolean;
  readonly unsaved: boolean;
  readonly lost: readonly string[];
  readonly lateReads: number;
  readonly reads: number;
  readonly saves: number;
  readonly readMs: number;
  /** For each save of the colleague's, how long until the planner held it (null: never). */
  readonly waits: readonly { readonly at: number; readonly ms: number | null }[];
}

function between(random: () => number, low: number, high: number): number {
  return Math.round(low + random() * (high - low));
}

async function session(seed: number, mode: Mode): Promise<Outcome> {
  const random = seeded(seed);
  const timing: Timing = {
    commitMs: between(random, 20, 300), answerMs: between(random, 1, 300),
    announceMs: random() < 0.5 ? 0 : between(random, 1, 120), readMs: between(random, 40, 900),
  };
  const api = new SharedLayout(timing);
  await api.open();
  const last = new Map<string, number>([[MINE_ONE, 1], [MINE_TWO, 2], [THEIRS, 3]]);
  const steps: Step[] = [];
  let value = 4;
  const next = (): number => { value = Math.round((value + 0.1) * 10) / 10; return value; };

  let at = between(random, 0, 800);
  while (at < ACTIVE_MS) {
    const id = random() < 0.5 ? MINE_ONE : MINE_TWO;
    const kind = random();
    if (kind < 0.4) {
      const x = next();
      steps.push({ at, run: () => { last.set(id, x); change(id, x); } });
      at += between(random, 150, 2_500);
      continue;
    }
    const heldMs = kind < 0.8 ? between(random, 100, 3_000) : between(random, 40, 600);
    let token: symbol | null = null;
    steps.push({ at, run: () => { token = press(); } });
    if (kind < 0.8) {
      const x = next();
      steps.push({ at: at + 30, run: () => { last.set(id, x); useEditorStore.getState().updateObject(id, { positionX: x }); } });
    }
    steps.push({ at: at + heldMs, run: () => { release(token); } });
    at += heldMs + between(random, 40, 1_500);
  }

  const colleague: number[] = [];
  let saveAt = between(random, 100, 2_000);
  while (saveAt < ACTIVE_MS) {
    const x = next();
    colleague.push(saveAt);
    steps.push({ at: saveAt, run: () => { last.set(THEIRS, x); api.colleagueMoves(THEIRS, x); } });
    saveAt += between(random, 250, 4_000);
  }

  if (mode.drops) {
    const dropAt = between(random, 2_000, 15_000);
    steps.push({ at: dropAt, run: () => { api.dropRoom(); } });
    steps.push({ at: dropAt + between(random, 300, 6_000), run: () => { api.roomUp = true; } });
  }
  if (mode.failures) {
    const windows = Array.from({ length: between(random, 1, 4) }, () => {
      const from = between(random, 0, ACTIVE_MS);
      return [from, from + between(random, 200, 1_500)] as const;
    });
    api.readFails = () => windows.some(([from, to]) => api.now() >= from && api.now() <= to);
  }

  const ordered = steps.map((step, index) => ({ step, index })).sort((a, b) => a.step.at - b.step.at || a.index - b.index);
  for (const { step } of ordered) {
    await api.until(step.at);
    step.run(api);
  }
  await api.until(ACTIVE_MS + QUIET_MS);
  const readsBefore = api.counts.read;
  await api.until(ACTIVE_MS + QUIET_MS + 10_000);

  const state = useEditorStore.getState();
  const server = new Map(api.objects.map(placedObjectToEditor).map((object) => [object.id, object.positionX]));
  const start = placedObjectToEditor({ ...api.objects[0]!, positionX: "1" }).positionX;
  const lost = [...last].filter(([id, x]) => {
    // The person's values are the store's own units; the colleague's are the server's.
    const wanted = id === THEIRS ? x * start : x === 1 || x === 2 ? x * start : x;
    return Math.abs((server.get(id) ?? Number.NaN) - wanted) > 0.001 || !server.has(id);
  }).map(([id]) => id);
  const outcome: Outcome = {
    seed,
    behind: heldRevision() !== api.revision,
    asked: state.saveConflict !== null,
    unsaved: state.isDirty,
    lost,
    lateReads: api.counts.read - readsBefore,
    reads: api.counts.read,
    saves: api.counts.save,
    readMs: timing.readMs,
    waits: api.commits.filter((commit) => commit.by === "there").map((commit, index) => {
      const taken = api.held.find((entry) => entry.revision >= commit.revision);
      return { at: colleague[index] ?? commit.atMs, ms: taken === undefined ? null : taken.atMs - commit.atMs };
    }),
  };
  await api.close();
  return outcome;
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const MODES: readonly Mode[] = [
  { name: "steady", drops: false, failures: false },
  { name: "room-drops", drops: true, failures: false },
  { name: "reads-fail-for-a-moment", drops: false, failures: true },
];

describe(`generated sessions on ${VARIANT}`, () => {
  for (const mode of MODES) {
    it(`ends every session holding what the server holds: ${mode.name}`, async () => {
      const outcomes: Outcome[] = [];
      for (let seed = 1; seed <= SESSIONS; seed += 1) outcomes.push(await session(seed, mode));
      for (const outcome of outcomes) note(`sessions-${VARIANT}-${mode.name}.jsonl`, outcome);
      const settled = outcomes.filter((outcome) => !outcome.asked);
      const waits = outcomes.flatMap((outcome) => outcome.waits.map((wait) => wait.ms ?? Number.POSITIVE_INFINITY)).sort((a, b) => a - b);
      const at = (share: number): number | null => waits[Math.min(waits.length - 1, Math.floor(waits.length * share))] ?? null;
      const summary = {
        variant: VARIANT, mode: mode.name, sessions: outcomes.length,
        asked: outcomes.length - settled.length,
        behind: settled.filter((outcome) => outcome.behind).map((outcome) => outcome.seed),
        unsaved: settled.filter((outcome) => outcome.unsaved).map((outcome) => outcome.seed),
        lost: settled.filter((outcome) => outcome.lost.length > 0).map((outcome) => outcome.seed),
        lateReads: outcomes.reduce((sum, outcome) => sum + outcome.lateReads, 0),
        reads: outcomes.reduce((sum, outcome) => sum + outcome.reads, 0),
        saves: outcomes.reduce((sum, outcome) => sum + outcome.saves, 0),
        waitMs: { half: at(0.5), ninety: at(0.9), ninetyNine: at(0.99), longest: waits.at(-1) === Number.POSITIVE_INFINITY ? "never" : waits.at(-1) ?? null },
      };
      note("sessions-summary.jsonl", summary);
      process.stdout.write(`${JSON.stringify(summary)}\n`);
      expect({ behind: summary.behind, unsaved: summary.unsaved, lost: summary.lost, lateReads: summary.lateReads })
        .toEqual({ behind: [], unsaved: [], lost: [], lateReads: 0 });
    }, 900_000);
  }
});
