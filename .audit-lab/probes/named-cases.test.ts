import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleAutoSave } from "../../../components/editor/EditorBridge.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import {
  ROUND_TABLE, START_REVISION, SharedLayout, THEIRS, UNAVAILABLE, heldRevision, note, type Timing,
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

async function open(timing: Timing, before?: (api: SharedLayout) => void): Promise<SharedLayout> {
  layout = new SharedLayout(timing);
  before?.(layout);
  await layout.open();
  expect(heldRevision()).toBe(START_REVISION);
  return layout;
}

function record(name: string, api: SharedLayout, more: Record<string, unknown> = {}): void {
  note(`named-cases-${process.env["LAB_VARIANT"] ?? "unnamed"}.jsonl`, {
    name, held: heldRevision(), server: api.revision, taken: api.held, requests: api.timeline, ...more,
  });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => {
  await layout?.close();
  layout = null;
  vi.useRealTimers();
});

describe("news that comes while a read is out", () => {
  it("reads a colleague's save announced while a read that is refused was out", async () => {
    const api = await open({ ...QUICK, readMs: 400 });
    let refusals = 1;
    api.readFails = () => (refusals-- > 0 ? { status: 401, code: "UNAUTHORIZED" } : null);
    api.colleagueMoves(THEIRS, 5);
    await api.until(200);
    api.colleagueMoves(THEIRS, 8);
    await api.until(60_000);
    record("announced-during-a-refused-read", api);
    expect(heldRevision(), api.timeline.join(", ")).toBe(START_REVISION + 2);
  });

  it("reads after the room is joined again while a read that is refused was out", async () => {
    const api = await open(QUICK);
    let first = true;
    api.readTakes = () => (first ? 3_000 : 120);
    api.readFails = () => { const refused = first; first = false; return refused ? { status: 401, code: "UNAUTHORIZED" } : null; };
    api.colleagueMoves(THEIRS, 5);
    await api.until(500);
    api.dropRoom();
    await api.until(600);
    // The read sent before the drop is still out.
    expect(api.readsOut).toBe(1);
    api.roomUp = true;
    await api.until(60_000);
    record("joined-during-a-refused-read", api, { mostReadsOut: api.mostReadsOut });
    expect(heldRevision(), api.timeline.join(", ")).toBe(START_REVISION + 1);
  });

  it("reads at once for a room joined again, when a read sent before the drop fails after it", async () => {
    const api = await open(QUICK);
    let first = true;
    api.readTakes = () => (first ? 5_000 : 120);
    api.readFails = () => { const failed = first; first = false; return failed ? UNAVAILABLE : null; };
    api.colleagueMoves(THEIRS, 5);
    await api.until(500);
    api.dropRoom();
    await api.until(600);
    // The read sent before the drop is still out.
    expect(api.readsOut).toBe(1);
    api.roomUp = true;
    await api.until(6_000);
    record("joined-during-a-read-that-fails", api, { mostReadsOut: api.mostReadsOut });
    expect(heldRevision(), api.timeline.join(", ")).toBe(START_REVISION + 1);
  });
});

describe("a room that keeps dropping over a slow link", () => {
  it("never has more than two reads of the layout out at once", async () => {
    const api = await open(QUICK);
    api.readTakes = () => (api.now() < 60_000 ? 20_000 : 120);
    api.colleagueMoves(THEIRS, 5);
    // The room drops a second after each return; the client is back about a second later.
    for (let index = 0; index < 29; index += 1) {
      await api.until(500 + index * 2_050);
      api.dropRoom();
      api.roomUp = true;
    }
    await api.until(60_000);
    const reads = api.counts.read;
    const mostReadsOut = api.mostReadsOut;
    await api.until(90_000);
    record("a-room-that-keeps-dropping", api, { readsInAMinute: reads, mostReadsOut });
    expect(heldRevision()).toBe(START_REVISION + 1);
    expect(mostReadsOut, `${String(reads)} reads in a minute`).toBeLessThanOrEqual(2);
  });
});

describe("the waits after reads that fail", () => {
  it("reads at once when the room is joined again after two failures in a row", async () => {
    const api = await open(QUICK);
    api.readFails = () => (api.now() < 4_000 ? UNAVAILABLE : null);
    api.colleagueMoves(THEIRS, 5);
    await api.until(4_000);
    api.dropRoom();
    api.roomUp = true;
    await api.until(5_500);
    record("two-failures-then-a-rejoin", api);
    expect(heldRevision(), api.timeline.join(", ")).toBe(START_REVISION + 1);
  });

  it("takes in a save within three seconds when the first read after a rejoin failed too", async () => {
    const api = await open(QUICK);
    api.readFails = () => (api.now() < 5_500 ? UNAVAILABLE : null);
    api.colleagueMoves(THEIRS, 5);
    await api.until(4_000);
    api.dropRoom();
    api.roomUp = true;
    await api.until(6_000);
    api.colleagueMoves(THEIRS, 8);
    await api.until(9_000);
    const inThree = heldRevision();
    await api.until(40_000);
    record("two-failures-a-rejoin-and-a-third", api);
    expect(inThree, api.timeline.join(", ")).toBe(START_REVISION + 2);
  });

  it("takes in a colleague's saves within five seconds of reads answering again, with the room up throughout", async () => {
    const api = await open(QUICK);
    api.readFails = () => (api.now() < 35_000 ? UNAVAILABLE : null);
    for (let index = 0; index < 35; index += 1) {
      await api.until(index * 2_000);
      api.colleagueMoves(THEIRS, 3 + index / 10);
    }
    await api.until(75_000);
    const firstTaken = api.held[0]?.atMs ?? null;
    record("reads-fail-for-thirty-five-seconds", api, { firstTaken });
    expect(firstTaken).not.toBeNull();
    expect(firstTaken ?? 0, api.timeline.join(", ")).toBeLessThanOrEqual(40_000);
  });

  it("reads again although the device's clock was set back ten minutes during a wait", async () => {
    const api = await open(QUICK);
    let failures = 1;
    api.readFails = () => (failures-- > 0 ? UNAVAILABLE : null);
    api.colleagueMoves(THEIRS, 5);
    await api.until(500);
    api.clockMovedMs = -600_000;
    await api.until(5_000);
    api.colleagueMoves(THEIRS, 8);
    await api.until(60_000);
    record("the-clock-set-back", api);
    expect(heldRevision(), api.timeline.join(", ")).toBe(START_REVISION + 2);
  });

  it("reads within a second or so of waking, when an hour passed during a wait", async () => {
    const api = await open(QUICK);
    let failures = 3;
    api.readFails = () => (failures-- > 0 ? UNAVAILABLE : null);
    api.colleagueMoves(THEIRS, 5);
    await api.until(9_000);
    expect(api.counts.read).toBeLessThanOrEqual(3);
    api.clockMovedMs = 3_600_000;
    await api.until(10_200);
    record("asleep-for-an-hour", api);
    expect(heldRevision(), api.timeline.join(", ")).toBe(START_REVISION + 1);
  });

  it("does not go on asking for a layout whose answer this page cannot read", async () => {
    const api = await open(QUICK);
    api.readFails = () => ({ status: 0, code: "RESPONSE_VALIDATION_ERROR" });
    api.colleagueMoves(THEIRS, 5);
    await api.until(300_000);
    record("an-answer-this-page-cannot-read", api);
    expect(api.counts.read).toBe(1);
  });
});

// On the default branch too, and not part of the change: how wide it is for someone working alone.
describe("a table placed by someone alone, whose save landed and whose answer was lost", () => {
  const alone = (api: SharedLayout): void => { api.colleague = false; };

  function place(api: SharedLayout, x: number): void {
    useEditorStore.getState().addObject(ROUND_TABLE, x, 0, 1);
    scheduleAutoSave(true);
    void api;
  }

  it("stands once when the room stayed up", async () => {
    const api = await open(QUICK, alone);
    api.loseNextAnswer = true;
    place(api, 6);
    await api.until(20_000);
    record("alone-room-up", api, { pieces: api.objects.length });
    expect(api.objects).toHaveLength(4);
  });

  it("stands once when the connection dropped with the answer and came back", async () => {
    const api = await open({ ...QUICK, answerMs: 300, announceMs: 100 }, alone);
    api.loseNextAnswer = true;
    place(api, 6);
    await api.until(3_100);
    api.dropRoom();
    await api.until(3_600);
    api.roomUp = true;
    await api.until(20_000);
    record("alone-connection-dropped", api, { pieces: api.objects.length });
    expect(api.objects).toHaveLength(4);
  });

  it("stands once when the person was never in the live room and placed a second table after it", async () => {
    const api = await open(QUICK, (opened) => { alone(opened); opened.admits = false; });
    api.loseNextAnswer = true;
    place(api, 6);
    await api.until(6_000);
    place(api, 8);
    await api.until(20_000);
    record("alone-never-admitted-second-table", api, { pieces: api.objects.length });
    expect(api.objects).toHaveLength(5);
  });

  it("stands once when the same work is simply sent again", async () => {
    const api = await open(QUICK, (opened) => { alone(opened); opened.admits = false; });
    api.loseNextAnswer = true;
    place(api, 6);
    await api.until(6_000);
    void useEditorStore.getState().saveToServer(true);
    await api.until(20_000);
    record("alone-sent-again-unchanged", api, { pieces: api.objects.length, unsaved: useEditorStore.getState().isDirty });
    expect(api.objects).toHaveLength(4);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });
});
