import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleAutoSave } from "../../../components/editor/EditorBridge.js";
import { placedObjectToEditor, useEditorStore } from "../../../stores/editor-store.js";
import { useLayoutLiveStore } from "../../../stores/layout-live-store.js";
import { composeWithOverlay } from "../live-document.js";
import {
  MINE_ONE, ROUND_TABLE, START_REVISION, SharedLayout, THEIRS, change, heldRevision, note, press, release, type Timing,
} from "./zz-lab-harness.js";

vi.mock("../../../api/configurations.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../api/configurations.js")>();
  return { ...actual, getConfig: vi.fn(), authBatchSave: vi.fn() };
});
vi.mock("../../../api/action-log.js", () => ({ postActionBatch: vi.fn() }));
vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

const QUICK: Timing = { commitMs: 60, answerMs: 5, announceMs: 0, readMs: 120 };
let layout: SharedLayout | null = null;

async function open(timing: Timing): Promise<SharedLayout> {
  layout = new SharedLayout(timing);
  await layout.open();
  expect(heldRevision()).toBe(START_REVISION);
  return layout;
}

/** Where the planner's scene shows a piece: the document with live changes on top. */
function shownAt(id: string): number | undefined {
  return composeWithOverlay(useEditorStore.getState().objects, useLayoutLiveStore.getState().overlay)
    .find((object) => object.id === id)?.positionX;
}

function record(name: string, value: Record<string, unknown>): void {
  note(`named-cases-${process.env["LAB_VARIANT"] ?? "unnamed"}.jsonl`, { name, ...value });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => {
  await layout?.close();
  layout = null;
  vi.useRealTimers();
});

describe("a read that fails", () => {
  it("reads a colleague's save announced while a read that fails was out", async () => {
    const api = await open({ ...QUICK, readMs: 400 });
    let failures = 1;
    api.readFails = () => { failures -= 1; return failures >= 0; };
    api.colleagueMoves(THEIRS, 5);
    await api.until(200);
    api.colleagueMoves(THEIRS, 8);
    await api.until(20_000);
    record("announced-during-a-failed-read", { held: heldRevision(), server: api.revision, requests: api.timeline });
    expect(heldRevision(), api.timeline.join(", ")).toBe(START_REVISION + 2);
  });

  it("goes on showing the colleague's table where they saved it, twenty seconds later", async () => {
    const api = await open({ ...QUICK, readMs: 400 });
    let failures = 1;
    api.readFails = () => { failures -= 1; return failures >= 0; };
    api.colleagueMoves(THEIRS, 5, true);
    await api.until(200);
    api.colleagueMoves(THEIRS, 8, true);
    const saved = placedObjectToEditor({ ...api.objects[2]!, positionX: "8" }).positionX;
    await api.until(10_000);
    const afterTen = shownAt(THEIRS);
    await api.until(20_000);
    record("the-table-on-screen", { saved, afterTen, afterTwenty: shownAt(THEIRS) });
    expect(afterTen).toBeCloseTo(saved);
    expect(shownAt(THEIRS)).toBeCloseTo(saved);
  });

  it("sends one read for one announcement on a dead link, however much the person does", async () => {
    const api = await open(QUICK);
    api.readFails = () => true;
    api.saveFails = () => true;
    api.colleagueMoves(THEIRS, 5);
    for (let index = 0; index < 30; index += 1) {
      await api.until(1_000 + index * 2_000);
      change(MINE_ONE, 10 + index);
    }
    await api.until(65_000);
    record("a-dead-link", { counts: { ...api.counts } });
    expect(api.counts.read).toBe(1);
  });
});

describe("the room drops", () => {
  it("shows the copy already read when the piece held is let go, though the room is still down", async () => {
    const api = await open({ ...QUICK, readMs: 300 });
    const first = press();
    await api.until(100);
    api.colleagueMoves(THEIRS, 5);
    await api.until(900);
    release(first);
    await api.until(1_000);
    const second = press();
    // The read sent at 900 answers at 1200, during the second press.
    await api.until(1_500);
    api.dropRoom();
    await api.until(2_000);
    release(second);
    await api.until(30_000);
    record("the-room-drops-with-a-copy-kept", { held: heldRevision(), server: api.revision, requests: api.timeline });
    expect(heldRevision(), api.timeline.join(", ")).toBe(START_REVISION + 1);
  });

  it("reads a save made while the room was down, when the room came back during a held piece", async () => {
    const api = await open(QUICK);
    const token = press();
    await api.until(100);
    api.dropRoom();
    await api.until(300);
    api.colleagueMoves(THEIRS, 5);
    await api.until(500);
    api.roomUp = true;
    await api.until(5_000);
    expect(heldRevision()).toBe(START_REVISION);
    release(token);
    await api.until(9_000);
    record("missed-while-the-room-was-down", { held: heldRevision(), server: api.revision, requests: api.timeline });
    expect(heldRevision(), api.timeline.join(", ")).toBe(START_REVISION + 1);
  });
});

describe("long drags with short pauses beside a busy colleague", () => {
  for (const [name, readMs] of [["a quick link", 120], ["a slow link", 800]] as const) {
    it(`takes in a colleague's saved change at least once in a minute, on ${name}`, async () => {
      const slow = readMs === 800;
      const api = await open(slow ? { commitMs: 400, answerMs: 400, announceMs: 100, readMs } : { ...QUICK, readMs });
      const steps: { at: number; run: () => void }[] = [];
      let token: symbol | null = null;
      for (let index = 0; index * 3_300 < 60_000; index += 1) {
        steps.push({ at: index * 3_300, run: () => {
          token = press();
          useEditorStore.getState().updateObject(MINE_ONE, { positionX: 10 + index });
        } });
        steps.push({ at: index * 3_300 + 3_000, run: () => { release(token); } });
      }
      for (let index = 0; index < 30; index += 1) {
        steps.push({ at: 1_000 + index * 2_000, run: () => { api.colleagueMoves(THEIRS, 3 + index / 10); } });
      }
      steps.sort((a, b) => a.at - b.at);
      for (const step of steps) { await api.until(step.at); step.run(); }
      await api.until(60_000);
      const taken = api.held.filter((entry) => entry.atMs <= 60_000);
      record(`long-drags-${slow ? "slow" : "quick"}-link`, { taken, counts: { ...api.counts }, server: api.revision });
      expect(taken.length, `reads ${String(api.counts.read)}, saves ${String(api.counts.save)}`).toBeGreaterThan(0);
    });
  }
});

describe("the layout closed", () => {
  it("adopts nothing when a read answers after the layout was closed", async () => {
    const api = await open({ ...QUICK, readMs: 400 });
    api.colleagueMoves(THEIRS, 5);
    await api.until(100);
    api.client?.stop();
    await api.until(5_000);
    expect(api.counts.read).toBe(1);
    expect(heldRevision()).toBe(START_REVISION);
  });
});

// Neither of these two belongs to the change; they are measured to say whether it makes them better or worse.
describe("beside the change", () => {
  it("keeps one table when the save that placed it landed but its answer was lost", async () => {
    const api = await open(QUICK);
    useEditorStore.getState().addObject(ROUND_TABLE, 6, 0, 1);
    api.loseNextAnswer = true;
    scheduleAutoSave(true);
    await api.until(10_000);
    record("a-save-that-landed-unheard", { pieces: api.objects.length, requests: api.timeline });
    expect(api.objects).toHaveLength(4);
  });

  it("asks nothing of a person whose next drag began while their save was meeting a colleague's", async () => {
    const api = await open(QUICK);
    change(MINE_ONE, 5);
    await api.until(430);
    api.colleagueMoves(THEIRS, 5);
    await api.until(500);
    const token = press();
    await api.until(2_000);
    release(token);
    await api.until(8_000);
    const asked = useEditorStore.getState().saveConflict !== null;
    record("a-drag-during-a-conflict", { asked, held: heldRevision(), server: api.revision });
    expect(asked).toBe(false);
  });
});
