import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BANQUET_CHAIR, FIRST, Planner, StandInServer, loadPlannerPage, until, type PlannerModules } from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// Two people handle one table. Bo's save of it lands while Ana's own save is
// still out. Ana saw Bo's move live and moves the table on, ending exactly
// where her last confirmed copy has it (the grid snaps to a metre; Undo and
// Redo are exact). Her change is the later one, wherever it ends: the merge
// that follows her refused save must keep it, not take Bo's place because her
// table "equals" her confirmed copy. Only a change made over a colleague's
// live change counts so: one set back over a change she never saw does not.
// ---------------------------------------------------------------------------

const ANA = { userId: "planner-ana", name: "Ana" };
const BO = { userId: "planner-bo", name: "Bo" };
let pages: PlannerModules[] = [];
let desks: Planner[] = [];
let startMs = 0;

/** Ana and Bo in the room; Ana's saves take three seconds longer to reach the store. */
async function together(): Promise<{ readonly server: StandInServer; readonly ana: Planner; readonly bo: Planner }> {
  const server = new StandInServer();
  server.slowerBy = (person) => (person === ANA.userId ? 3_000 : 0);
  vi.stubGlobal("fetch", server.fetch);
  const ana = new Planner(pages[0] as PlannerModules, ANA, server);
  const bo = new Planner(pages[1] as PlannerModules, BO, server);
  desks = [ana, bo];
  ana.open();
  bo.open();
  await vi.advanceTimersByTimeAsync(3_000);
  startMs = Date.now();
  // Ana's own save is under way, slowly: a chair placed far off.
  ana.place(BANQUET_CHAIR, 18, 18);
  await until(startMs, 600);
  return { server, ana, bo };
}

function depthOf(server: StandInServer, id: string): number {
  return Number(server.rows.find((row) => row.id === id)?.positionZ);
}

/** Every screen shows what is stored, nothing waits to be saved, nobody is asked. */
function expectSettled(server: StandInServer): void {
  for (const desk of desks) {
    expect(desk.differencesFromStored()).toEqual([]);
    expect({ dirty: desk.state.isDirty, asked: desk.state.saveConflict !== null }).toEqual({ dirty: false, asked: false });
  }
  expect(desks.every((desk) => desk.state.configRevision === server.revision)).toBe(true);
}

beforeAll(async () => { pages = [await loadPlannerPage(), await loadPlannerPage()]; }, 180_000);

afterEach(async () => {
  for (const desk of desks) desk.close();
  desks = [];
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a change made over a colleague's live change is the later one, wherever it ends", () => {
  it("keeps the table where Ana put it back after passing through another place, over Bo's saved move", async () => {
    vi.useFakeTimers();
    const { server, ana, bo } = await together();
    bo.move(FIRST, 3);
    await until(startMs, 1_500);
    // Bo's move is stored; Ana, who saw it live, moves the table on and back to where her copy has it.
    expect(depthOf(server, FIRST)).toBe(3);
    ana.move(FIRST, 5);
    await until(startMs, 2_000);
    ana.move(FIRST, 1);
    await until(startMs, 30_000);
    expect(depthOf(server, FIRST)).toBe(1);
    expectSettled(server);
  });

  it("keeps it where Ana's Undo put it back", async () => {
    vi.useFakeTimers();
    const { server, ana, bo } = await together();
    bo.move(FIRST, 3);
    await until(startMs, 1_500);
    ana.move(FIRST, 5);
    await until(startMs, 2_000);
    ana.state.undo();
    await until(startMs, 30_000);
    expect(depthOf(server, FIRST)).toBe(1);
    expectSettled(server);
  });

  it("keeps a dressing Ana set back over Bo's", async () => {
    vi.useFakeTimers();
    const { server, ana, bo } = await together();
    bo.state.bumpHistoryEpoch();
    bo.state.setObjectDressing(FIRST, { centerpiece: "Roses" });
    bo.page.bridge.scheduleAutoSave(true);
    await until(startMs, 1_500);
    ana.state.bumpHistoryEpoch();
    ana.state.setObjectDressing(FIRST, { centerpiece: "Candles" });
    ana.page.bridge.scheduleAutoSave(true);
    await until(startMs, 2_000);
    ana.state.bumpHistoryEpoch();
    ana.state.setObjectDressing(FIRST, { centerpiece: null });
    ana.page.bridge.scheduleAutoSave(true);
    await until(startMs, 30_000);
    expect(server.rows.find((row) => row.id === FIRST)?.metadata?.centerpiece ?? null).toBeNull();
    expectSettled(server);
  });

  it("gives the table to Bo when he moves it live again after Ana", async () => {
    vi.useFakeTimers();
    const { server, ana, bo } = await together();
    bo.move(FIRST, 3);
    await until(startMs, 1_500);
    ana.move(FIRST, 5);
    await until(startMs, 2_000);
    ana.move(FIRST, 1);
    await until(startMs, 2_500);
    bo.move(FIRST, 7);
    await until(startMs, 30_000);
    expect(depthOf(server, FIRST)).toBe(7);
    expectSettled(server);
  });

  it("leaves Bo's move when Ana set the table back without ever seeing it", async () => {
    vi.useFakeTimers();
    const { server, ana, bo } = await together();
    // Ana's room is down: Bo's move never shows on her screen.
    server.dropRoom(ANA.userId);
    bo.move(FIRST, 3);
    await until(startMs, 1_500);
    ana.move(FIRST, 5);
    await until(startMs, 2_000);
    ana.move(FIRST, 1);
    await until(startMs, 8_000);
    server.restoreRoom(ANA.userId);
    await until(startMs, 40_000);
    expect(depthOf(server, FIRST)).toBe(3);
    expectSettled(server);
  });
});
