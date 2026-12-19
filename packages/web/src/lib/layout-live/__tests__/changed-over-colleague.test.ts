import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BANQUET_CHAIR, FIRST, Planner, StandInServer, loadPlannerPage, until, type PlannerModules } from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// Two people handle one table. The colleague's save of it lands while the
// person's own save is still out. The person saw the colleague's move live and
// moves the table on, ending exactly where their last confirmed copy has it
// (the grid snaps to a metre; Undo and Redo are exact). Their change is the
// later one, wherever it ends: the merge that follows their refused save must
// keep it, not take the colleague's place because the table "equals" the
// confirmed copy. Only a change made over a colleague's live change counts so:
// one set back over a change the person never saw does not.
// ---------------------------------------------------------------------------

const HERE = { userId: "planner-here", name: "Planner Here" };
const THERE = { userId: "planner-there", name: "Planner There" };
let pages: PlannerModules[] = [];
let desks: Planner[] = [];
let startMs = 0;

/** The person and the colleague in the room; the person's saves take three seconds longer to reach the store. */
async function together(): Promise<{ readonly server: StandInServer; readonly here: Planner; readonly there: Planner }> {
  const server = new StandInServer();
  server.slowerBy = (person) => (person === HERE.userId ? 3_000 : 0);
  vi.stubGlobal("fetch", server.fetch);
  const here = new Planner(pages[0] as PlannerModules, HERE, server);
  const there = new Planner(pages[1] as PlannerModules, THERE, server);
  desks = [here, there];
  here.open();
  there.open();
  await vi.advanceTimersByTimeAsync(3_000);
  startMs = Date.now();
  // The person's own save is under way, slowly: a chair placed far off.
  here.place(BANQUET_CHAIR, 18, 18);
  await until(startMs, 600);
  return { server, here, there };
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
  it("keeps the table where the person put it back after passing through another place, over the colleague's saved move", async () => {
    vi.useFakeTimers();
    const { server, here, there } = await together();
    there.move(FIRST, 3);
    await until(startMs, 1_500);
    // The colleague's move is stored; the person, who saw it live, moves the table on and back to where their copy has it.
    expect(depthOf(server, FIRST)).toBe(3);
    here.move(FIRST, 5);
    await until(startMs, 2_000);
    here.move(FIRST, 1);
    await until(startMs, 30_000);
    expect(depthOf(server, FIRST)).toBe(1);
    expectSettled(server);
  });

  it("keeps it where the person's Undo put it back", async () => {
    vi.useFakeTimers();
    const { server, here, there } = await together();
    there.move(FIRST, 3);
    await until(startMs, 1_500);
    here.move(FIRST, 5);
    await until(startMs, 2_000);
    here.state.undo();
    await until(startMs, 30_000);
    expect(depthOf(server, FIRST)).toBe(1);
    expectSettled(server);
  });

  it("keeps a dressing the person set back over the colleague's", async () => {
    vi.useFakeTimers();
    const { server, here, there } = await together();
    there.state.bumpHistoryEpoch();
    there.state.setObjectDressing(FIRST, { centerpiece: "Roses" });
    there.page.bridge.scheduleAutoSave(true);
    await until(startMs, 1_500);
    here.state.bumpHistoryEpoch();
    here.state.setObjectDressing(FIRST, { centerpiece: "Candles" });
    here.page.bridge.scheduleAutoSave(true);
    await until(startMs, 2_000);
    here.state.bumpHistoryEpoch();
    here.state.setObjectDressing(FIRST, { centerpiece: null });
    here.page.bridge.scheduleAutoSave(true);
    await until(startMs, 30_000);
    expect(server.rows.find((row) => row.id === FIRST)?.metadata?.centerpiece ?? null).toBeNull();
    expectSettled(server);
  });

  it("gives the table to the colleague who moves it live again afterwards", async () => {
    vi.useFakeTimers();
    const { server, here, there } = await together();
    there.move(FIRST, 3);
    await until(startMs, 1_500);
    here.move(FIRST, 5);
    await until(startMs, 2_000);
    here.move(FIRST, 1);
    await until(startMs, 2_500);
    there.move(FIRST, 7);
    await until(startMs, 30_000);
    expect(depthOf(server, FIRST)).toBe(7);
    expectSettled(server);
  });

  it("leaves the colleague's move when the person set the table back without ever seeing it", async () => {
    vi.useFakeTimers();
    const { server, here, there } = await together();
    // The person's room is down: the colleague's move never shows on their screen.
    server.dropRoom(HERE.userId);
    there.move(FIRST, 3);
    // Their save lands at once, while the person's own is still out, as in the cases above.
    there.page.bridge.scheduleAutoSave(true, 0);
    await until(startMs, 1_500);
    here.move(FIRST, 5);
    await until(startMs, 2_000);
    here.move(FIRST, 1);
    await until(startMs, 8_000);
    server.restoreRoom(HERE.userId);
    await until(startMs, 40_000);
    expect(depthOf(server, FIRST)).toBe(3);
    expectSettled(server);
  });
});
