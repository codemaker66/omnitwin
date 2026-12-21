import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FIRST, Planner, SECOND, START_REVISION, StandInServer, loadPlannerPage, type PlannerModules } from "../stand-in-layout.js";
import { FetchRouter, ReadGate, SaveGate, flushMicrotasks, type GateFate, type HeldSave } from "./gated-server.js";

// ---------------------------------------------------------------------------
// The seams of the stand-in, with a real planner page. A save is held at the
// store, released with each of the four fates, and what the server then stores is
// what the fate says; a save held while a colleague stores a change is refused
// for it; and the live client's read is held and served as it was issued or as
// the server is by then. With no gate set the stand-in is as it always was: that
// is shown by the existing sessions giving the same outcomes with the seams as
// without them (the lane's step), not here.
// ---------------------------------------------------------------------------

const ME = { userId: "planner-a", name: "A" };
let page: PlannerModules;
let planner: Planner | null = null;

beforeAll(async () => { page = await loadPlannerPage(); }, 180_000);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  // A save that fails says so on the console: nothing here is about that.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(async () => {
  planner?.close();
  planner = null;
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Opens the layout as the person, in the room, with every request of the page going to this stand-in. */
async function open(server: StandInServer, readGate?: ReadGate): Promise<Planner> {
  const router = new FetchRouter();
  router.route(ME.userId, server);
  vi.stubGlobal("fetch", router.fetch);
  planner = new Planner(page, ME, server, readGate?.fetch);
  planner.open();
  await vi.advanceTimersByTimeAsync(3_000);
  return planner;
}

/** The depths of the stored rows standing at this x, in order. */
function depthsAt(server: StandInServer, positionX: number): number[] {
  return server.storedAt(positionX).map((row) => Number(row.positionZ)).sort((a, b) => a - b);
}

/** The one save the gate holds at the store. */
function onlyHeld(gate: SaveGate): HeldSave {
  const held = gate.held();
  const save = held[0];
  if (held.length !== 1 || save === undefined) throw new Error(`${String(held.length)} saves are held, not one`);
  return save;
}

/** The person moves the first table back by seven, and the autosave goes after its pause: the gate holds it. */
async function moveAndHold(here: Planner, gate: SaveGate): Promise<HeldSave> {
  here.move(FIRST, 7);
  await vi.advanceTimersByTimeAsync(3_100);
  return onlyHeld(gate);
}

describe("a save held at the store", () => {
  it("has stored nothing, and the page says it is saving", async () => {
    const server = new StandInServer();
    const gate = new SaveGate();
    server.gate = gate;
    const here = await open(server);
    const save = await moveAndHold(here, gate);
    expect(save).toMatchObject({ id: 1, person: ME.userId, expectedRevision: START_REVISION, phase: "held" });
    expect(server.counts.saves).toBe(1);
    expect(server.revision).toBe(START_REVISION);
    expect(depthsAt(server, 1)).toEqual([1]);
    expect(here.state.isSaving).toBe(true);
  });

  // The revision after: the save is stored, so it is the one past where the layout began (2), or it is not, so it is where it began.
  it.each<[GateFate, number, number[]]>([
    ["answer", 3, [7]],
    ["answer-lost", 3, [7]],
    ["twice", 3, [7]],
    ["vanish", 2, [1]],
  ])("is stored as the fate says when released with %s", async (fate, revision, depths) => {
    const server = new StandInServer();
    const gate = new SaveGate();
    server.gate = gate;
    const here = await open(server);
    const save = await moveAndHold(here, gate);
    gate.release(save.id, fate);
    await flushMicrotasks();
    expect(server.revision).toBe(revision);
    expect(depthsAt(server, 1)).toEqual(depths);
    if (fate === "vanish") {
      expect(gate.awaiting()).toEqual([]);
    } else {
      expect(gate.awaiting().map((one) => one.id)).toEqual([save.id]);
      gate.deliver(save.id);
      await vi.advanceTimersByTimeAsync(100);
      expect(depthsAt(server, 1)).toEqual(depths);
    }
  });

  it("is told its answer when the fate is answer, and the page then holds what was stored", async () => {
    const server = new StandInServer();
    const gate = new SaveGate();
    server.gate = gate;
    const here = await open(server);
    const save = await moveAndHold(here, gate);
    gate.release(save.id, "answer");
    await flushMicrotasks();
    expect(here.state.isSaving).toBe(true);
    gate.deliver(save.id);
    await vi.advanceTimersByTimeAsync(100);
    expect(here.state.isSaving).toBe(false);
    expect(here.state.configRevision).toBe(START_REVISION + 1);
    expect(here.state.isDirty).toBe(false);
  });

  it("is refused when released after a colleague stored a change, and stores nothing of its own", async () => {
    const server = new StandInServer();
    const gate = new SaveGate();
    server.gate = gate;
    const here = await open(server);
    const save = await moveAndHold(here, gate);
    server.colleagueMoves("colleague", SECOND, 9);
    gate.release(save.id, "answer");
    await flushMicrotasks();
    expect(server.revision).toBe(START_REVISION + 1);
    expect(depthsAt(server, 1)).toEqual([1]);
    expect(depthsAt(server, 2)).toEqual([9]);
    expect(gate.awaiting().map((one) => one.id)).toEqual([save.id]);
  });

  it("is lost without a trace when released as a vanish, though a colleague stored a change", async () => {
    const server = new StandInServer();
    const gate = new SaveGate();
    server.gate = gate;
    const here = await open(server);
    const save = await moveAndHold(here, gate);
    server.colleagueMoves("colleague", SECOND, 9);
    gate.release(save.id, "vanish");
    await flushMicrotasks();
    expect(server.revision).toBe(START_REVISION + 1);
    expect(depthsAt(server, 1)).toEqual([1]);
    expect(gate.awaiting()).toEqual([]);
  });
});

describe("the live client's read, held", () => {
  it("is served as the server was when it was issued, and the read the client then asks for is served as the server is by then", async () => {
    const server = new StandInServer();
    const reads = new ReadGate(server);
    const here = await open(server, reads);
    // The read the client makes on joining the room.
    expect(reads.holding).toBe(1);
    server.colleagueMoves("colleague", SECOND, 9);
    await vi.advanceTimersByTimeAsync(300);
    // One read at a time: the announcement of the colleague's change waits for it.
    expect(reads.holding).toBe(1);
    expect(Number(here.piecesAt(2)[0]?.positionZ)).toBeCloseTo(1, 3);
    reads.serve("issued");
    await vi.advanceTimersByTimeAsync(300);
    // The copy served was the layout as it stood before the change; the client asks again at once.
    expect(Number(here.piecesAt(2)[0]?.positionZ)).toBeCloseTo(1, 3);
    expect(reads.holding).toBe(1);
    reads.serve("now");
    await vi.advanceTimersByTimeAsync(300);
    expect(Number(here.piecesAt(2)[0]?.positionZ)).toBeCloseTo(9, 3);
    expect(here.state.configRevision).toBe(START_REVISION + 1);
  });
});
