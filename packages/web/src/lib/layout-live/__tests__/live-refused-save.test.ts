import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authBridge from "../../../api/auth-bridge.js";
import * as configurations from "../../../api/configurations.js";
import * as bridge from "../../../components/editor/EditorBridge.js";
import * as actionLog from "../../../stores/action-log-store.js";
import * as store from "../../../stores/editor-store.js";
import * as liveStore from "../../../stores/layout-live-store.js";
import * as selection from "../../../stores/selection-store.js";
import { deriveEditorSaveStatus, slateSaveState } from "../../editor-save-status.js";
import * as live from "../live-client.js";
import type { LiveSocket } from "../live-client.js";
import * as liveDocument from "../live-document.js";
import {
  FIRST, Planner, ROUND_TABLE, SECOND, StandInServer, THIRD, until, type PlannerModules, type SaveFate,
} from "./stand-in-layout.js";
import { READ_UNAVAILABLE, WatchedLink, joinTheRoom } from "./watched-link.js";

// ---------------------------------------------------------------------------
// Two planners in one layout, in the live room, as they meet each other: one
// planner's save arrives a moment after the other's, and is refused for it.
// The room is there to merge what they do, so the planner is never asked to
// choose a version: the newer copy is taken in, each keeps what they changed,
// and the work is saved again on it. Each case is one way the planner used to
// be asked: the newer copy came while they held a table pressed; the save
// tried again on it was refused too; the read of the newer copy failed; the
// newer copy was their own save, stored while its answer was lost, and a
// colleague's came before what they did since. Then what it costs, how long
// the work waits, what is shown meanwhile, what ends a wait, and where the
// question stays (a planner outside the room).
//
// The real API client over the stand-in API, the real editor store at the
// real autosave pace, the real live client. The stand-in's colleague saves
// through the API as another planner's page would, and listens in the room.
// ---------------------------------------------------------------------------

vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

const PAGE: PlannerModules = { store, bridge, live, liveDocument, liveStore, selection, actionLog, authBridge, configurations };
const ME = { userId: "planner-here", name: "Planner Here" };
const COLLEAGUE = { userId: "planner-there", name: "Planner There" };

let planner: Planner | null = null;
let colleague: LiveSocket | null = null;
let link: WatchedLink | null = null;
let startMs = 0;
/** How many times the planner was asked to choose a version. */
let asked = 0;
let stopCounting: (() => void) | null = null;

interface Opening {
  /** How the planner's saves end, one by one; then answered. */
  readonly fates?: readonly SaveFate[];
  /** The colleague's page is in the room with the planner (the autosave then keeps the room's 400 ms pace). */
  readonly colleague?: boolean;
}

/** Opens the layout in the room. Every wait between tries is three quarters of its longest. */
async function open(server: StandInServer, opening: Opening = {}): Promise<{ readonly here: Planner; readonly link: WatchedLink }> {
  const queue = [...(opening.fates ?? [])];
  server.fate = () => queue.shift() ?? "answered";
  link = new WatchedLink(server);
  vi.stubGlobal("fetch", link.fetch);
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  if (opening.colleague !== false) colleague = joinTheRoom(server, COLLEAGUE);
  planner = new Planner(PAGE, ME, server);
  planner.open();
  asked = 0;
  stopCounting = store.useEditorStore.subscribe((state, previous) => {
    if (state.saveConflict !== null && previous.saveConflict === null) asked += 1;
  });
  await vi.advanceTimersByTimeAsync(3_000);
  link.forget();
  startMs = Date.now();
  return { here: planner, link };
}

/** The stored row's place along the room's depth. */
function storedDepth(server: StandInServer, id: string): number | undefined {
  const row = server.rows.find((one) => one.id === id);
  return row === undefined ? undefined : Number(row.positionZ);
}

/** Nothing waits to be saved, the screen shows what is stored, and the planner holds the newest revision. */
function expectSettled(seen: Planner, server: StandInServer): void {
  expect(seen.differencesFromStored()).toEqual([]);
  expect(seen.state.configRevision).toBe(server.revision);
  expect({ dirty: seen.state.isDirty, saving: seen.state.isSaving, asked: seen.state.saveConflict !== null })
    .toEqual({ dirty: false, saving: false, asked: false });
}

/** What the planner's save line says now (the slate's words, and the older bars'). */
function shownNow(seen: Planner): { readonly slate: string; readonly bar: string } {
  const s = seen.state;
  const slate = slateSaveState({
    hasLayout: true, guest: false, isSaving: s.isSaving, isDirty: s.isDirty, pendingChanges: s.pendingChanges,
    savingChanges: s.savingChanges, isOnline: s.isOnline, keptOnDevice: s.keptOnDevice, saveError: s.saveError,
    conflict: null, lockReason: null, lastSavedAt: s.lastSavedAt,
  });
  const bar = deriveEditorSaveStatus({
    isDirty: s.isDirty, isSaving: s.isSaving, saveError: s.saveError, lastSavedAt: s.lastSavedAt, configId: s.configId, isOnline: s.isOnline,
  });
  return { slate: slate.status, bar };
}

beforeEach(() => { vi.useFakeTimers(); });

afterEach(async () => {
  stopCounting?.();
  stopCounting = null;
  planner?.close();
  planner = null;
  colleague?.close();
  colleague = null;
  link = null;
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a save refused in the live room is never a question", () => {
  it("keeps the press's work and the colleague's when their save came while a table was held pressed", async () => {
    const server = new StandInServer();
    const { here } = await open(server);
    here.move(FIRST, 4);
    // The autosave goes at 400 ms and reaches the store at 460: the colleague's save is stored just before it.
    await until(startMs, 430);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 7);
    // Refused at 465; the newer copy is read until 585. The planner presses a table meanwhile and drags it.
    await until(startMs, 500);
    const press = here.state.beginHistoryGesture();
    await until(startMs, 530);
    here.state.updateObject(FIRST, { positionZ: 5 });
    await until(startMs, 1_000);
    expect(asked).toBe(0);
    await until(startMs, 1_500);
    if (press !== null) here.state.endHistoryGesture(press);
    await until(startMs, 10_000);
    expect(asked).toBe(0);
    expect(storedDepth(server, FIRST)).toBe(5);
    expect(storedDepth(server, THIRD)).toBe(7);
    expectSettled(here, server);
  });

  it("saves again on the newest copy when the colleague saved again while the planner's second try was on its way", async () => {
    const server = new StandInServer();
    const { here, link: seen } = await open(server);
    here.move(FIRST, 4);
    // Refused at 465 for the first; read until 585; sent again at once, it reaches the store at 645.
    await until(startMs, 430);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 7);
    await until(startMs, 600);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 8);
    await until(startMs, 10_000);
    expect(asked).toBe(0);
    expect(seen.saves.map((save) => save.status)).toEqual([409, 409, 200]);
    expect(storedDepth(server, FIRST)).toBe(4);
    expect(storedDepth(server, THIRD)).toBe(8);
    expectSettled(here, server);
  });

  it("waits after three refusals in a row, shows the work as not yet saved, sends nothing meanwhile, then saves it", async () => {
    const server = new StandInServer();
    const { here, link: seen } = await open(server);
    here.move(FIRST, 4);
    // Each of the planner's three saves reaches the store just after one of the colleague's.
    await until(startMs, 430);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 7);
    await until(startMs, 600);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 8);
    await until(startMs, 780);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 9);
    // The third is refused at 835 and its newer copy read by 955: then a wait of 750 ms.
    await until(startMs, 1_200);
    expect(seen.saves.map((save) => save.status)).toEqual([409, 409, 409]);
    expect(asked).toBe(0);
    expect({ dirty: here.state.isDirty, saving: here.state.isSaving, error: here.state.saveError, savedAt: here.state.lastSavedAt })
      .toEqual({ dirty: true, saving: false, error: null, savedAt: null });
    expect(shownNow(here)).toEqual({ slate: "Saving", bar: "unsaved" });
    // A change made while it waits: its autosave tick sends nothing; the wait's end sends it with the rest.
    here.move(SECOND, 6);
    await until(startMs, 1_650);
    expect(seen.saves).toHaveLength(3);
    await until(startMs, 10_000);
    expect(asked).toBe(0);
    expect(seen.saves.map((save) => save.status)).toEqual([409, 409, 409, 200]);
    expect(storedDepth(server, FIRST)).toBe(4);
    expect(storedDepth(server, SECOND)).toBe(6);
    expect(storedDepth(server, THIRD)).toBe(9);
    expectSettled(here, server);
  });

  it("leaves the work unsaved and tries again later when the read after a refusal fails", async () => {
    const server = new StandInServer();
    const { here, link: seen } = await open(server);
    seen.readFails = () => {
      const at = Date.now() - startMs;
      return at >= 440 && at < 1_000 ? READ_UNAVAILABLE : null;
    };
    here.move(FIRST, 4);
    await until(startMs, 430);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 7);
    // Refused at 465; the read of the newer copy fails at 585.
    await until(startMs, 1_000);
    expect(asked).toBe(0);
    expect({ dirty: here.state.isDirty, saving: here.state.isSaving, error: here.state.saveError })
      .toEqual({ dirty: true, saving: false, error: null });
    expect(shownNow(here).bar).not.toBe("saved");
    await until(startMs, 10_000);
    expect(asked).toBe(0);
    expect(storedDepth(server, FIRST)).toBe(4);
    expect(storedDepth(server, THIRD)).toBe(7);
    expectSettled(here, server);
  });

  it("saves what the planner did after a save stored while its answer was lost on a colleague's newer version", async () => {
    const server = new StandInServer();
    const { here } = await open(server, { fates: ["dropped-after-commit"], colleague: false });
    const table = here.place(ROUND_TABLE, 6);
    // The autosave goes at 3 s and is stored at 3.06 s; its answer is lost, and no news of it reaches the page.
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.move(table, 4);
    // That move's save goes at 6.5 s and is refused for the planner's own stored save; its read, sent at
    // 6.565 s, shows that save and nothing else. The move is then sent again, and the colleague's save is
    // stored just before it arrives.
    await until(startMs, 6_600);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 7);
    await until(startMs, 12_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    expect(asked).toBe(0);
    expect(server.storedAt(6).map((row) => Number(row.positionZ))).toEqual([4]);
    expect(storedDepth(server, THIRD)).toBe(7);
    expectSettled(here, server);
  });
});

describe("what refused saves cost, and how long the work waits", () => {
  it("stays within 54 saves and 54 reads in any minute beside a colleague who saves without pause, and saves once they stop", async () => {
    const server = new StandInServer();
    // The planner's room is down throughout (the page keeps trying to join), so every request is the save's own.
    server.dropRoom(ME.userId);
    const { here, link: seen } = await open(server, { colleague: false });
    let depth = 4;
    for (let at = 0; at < 70_000; at += 50) {
      await until(startMs, at);
      server.colleagueMoves(COLLEAGUE.userId, THIRD, 5 + (at % 1_000) / 1_000);
      if (at % 3_500 === 0 && at <= 59_500) {
        depth = 4 + at / 10_000;
        here.move(FIRST, depth);
      }
    }
    await until(startMs, 90_000);
    expect(asked).toBe(0);
    expect({ saves: WatchedLink.mostInAMinute(seen.saves) <= 54, reads: WatchedLink.mostInAMinute(seen.reads) <= 54 })
      .toEqual({ saves: true, reads: true });
    expect(storedDepth(server, FIRST)).toBeCloseTo(depth, 3);
    expect({ dirty: here.state.isDirty, saving: here.state.isSaving, asked: here.state.saveConflict !== null })
      .toEqual({ dirty: false, saving: false, asked: false });
  }, 120_000);

  it("gets the work of a planner on a slow link saved beside a colleague who saves every two seconds, without asking", async () => {
    const server = new StandInServer({ timing: { commitMs: 300, answerMs: 300, announceMs: 60, readMs: 900 } });
    const { here } = await open(server);
    for (let at = 0; at < 30_000; at += 2_000) {
      await until(startMs, at);
      server.colleagueMoves(COLLEAGUE.userId, THIRD, 5 + at / 10_000);
      if (at % 6_000 === 0) here.move(FIRST, 4 + at / 10_000);
    }
    await until(startMs, 45_000);
    expect(asked).toBe(0);
    expect(storedDepth(server, FIRST)).toBeCloseTo(4 + 2.4, 3);
    expect(storedDepth(server, THIRD)).toBeCloseTo(5 + 2.8, 3);
    expectSettled(here, server);
  }, 60_000);
});

describe("what ends a wait, and where the question stays", () => {
  it("stops trying when the layout is sent for review during a wait, and says so", async () => {
    const server = new StandInServer();
    const { here, link: seen } = await open(server);
    here.move(FIRST, 4);
    await until(startMs, 430);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 7);
    await until(startMs, 600);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 8);
    await until(startMs, 780);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 9);
    await until(startMs, 1_200);
    seen.locked = true;
    await until(startMs, 2_000);
    expect(seen.saves.map((save) => save.status)).toEqual([409, 409, 409, 409]);
    expect({ code: here.state.saveErrorCode, refused: here.state.reviewLockRefused, dirty: here.state.isDirty, saving: here.state.isSaving })
      .toEqual({ code: "CONFIG_LOCKED", refused: true, dirty: true, saving: false });
    await until(startMs, 30_000);
    expect(seen.saves).toHaveLength(4);
    expect(asked).toBe(0);
  });

  it("holds nothing back once the layout is opened again during a wait, and the wait sends nothing", async () => {
    const server = new StandInServer();
    const { here, link: seen } = await open(server);
    here.move(FIRST, 4);
    await until(startMs, 430);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 7);
    await until(startMs, 600);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 8);
    await until(startMs, 780);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 9);
    // Waiting from 955 to 1705. The page opens the layout again (its work there is the device's to restore).
    await until(startMs, 1_200);
    here.close();
    here.open();
    await until(startMs, 1_300);
    here.move(SECOND, 6);
    await until(startMs, 2_000);
    expect(storedDepth(server, SECOND)).toBe(6);
    expect(seen.saves).toHaveLength(4);
    await until(startMs, 10_000);
    expect(seen.saves).toHaveLength(4);
    expect(asked).toBe(0);
    expectSettled(here, server);
  });

  it("still asks a planner outside the live room, and takes in nothing of the newer version", async () => {
    const server = new StandInServer();
    const { here, link: seen } = await open(server);
    here.client?.stop();
    here.client = null;
    here.move(FIRST, 4);
    // Alone outside the room, the autosave waits 3 s; the colleague's save is stored just before it arrives.
    await until(startMs, 3_030);
    server.colleagueMoves(COLLEAGUE.userId, THIRD, 7);
    await until(startMs, 6_000);
    expect(asked).toBe(1);
    expect(seen.saves).toHaveLength(1);
    expect(here.state.saveConflict?.currentRevision).toBe(3);
    expect(here.state.objects.find((object) => object.id === FIRST)?.positionZ).toBe(4);
    expect(here.state.objects.find((object) => object.id === THIRD)?.positionZ).toBe(1);
    expect({ revision: here.state.configRevision, dirty: here.state.isDirty }).toEqual({ revision: 2, dirty: true });
  });
});
