import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlacedObject } from "../../../api/configurations.js";
import type { EditorObject } from "../../../stores/editor-store.js";
import { FIRST, Planner, SECOND, START_REVISION, StandInServer, loadPlannerPage, until, type PlannerModules, type SaveFate } from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// A person works on a table (a note, a move), takes the table away before that
// work is stored, and brings it back with Undo, their work on it. Meanwhile a
// colleague changes the same table, or takes it away, or puts it back
// themselves. A put-back nothing else was done to gives way to the colleague's
// table, but never where the person's unsaved work would go with it: nobody
// would be told, and the step that held the work is forgotten.
// ---------------------------------------------------------------------------

vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

const ME = { userId: "planner-here", name: "Planner Here" };
const THERE = { userId: "planner-there", name: "Planner There" };
const COLLEAGUE = THERE.userId;
const NOTE = "Nut allergy";

let pages: readonly PlannerModules[] = [];
let desks: Planner[] = [];
let startMs = 0;

/** The layout open on this person's page, and on the colleague's too where asked, from now. */
async function open(server: StandInServer, together = false): Promise<Planner[]> {
  vi.stubGlobal("fetch", server.fetch);
  desks = [ME, ...(together ? [THERE] : [])].flatMap((person, index) => {
    const page = pages[index];
    return page === undefined ? [] : [new Planner(page, person, server)];
  });
  for (const desk of desks) desk.open();
  await vi.advanceTimersByTimeAsync(3_000);
  startMs = Date.now();
  return desks;
}

/** This person's page alone on the layout. */
async function openHere(server: StandInServer): Promise<Planner> {
  const [here] = await open(server);
  if (here === undefined) throw new Error("no page");
  return here;
}

/** The person's saves go so, until told otherwise, and their page is out of the live room. */
function badLink(server: StandInServer, fate: SaveFate = "dropped-before-commit"): { readonly goes: (next: SaveFate) => void; readonly isBack: () => void } {
  let now = fate;
  server.fate = (person) => (person === ME.userId ? now : "answered");
  server.dropRoom(ME.userId);
  return { goes: (next) => { now = next; }, isBack: () => { now = "answered"; server.restoreRoom(ME.userId); } };
}

function writeNote(here: Planner): void {
  here.state.bumpHistoryEpoch();
  here.state.setObjectNotes(SECOND, NOTE);
}

/** The colleague puts the second table back at this depth, under a mark of their own, with nothing of the person's on it. */
function colleaguePutsBack(server: StandInServer, original: PlacedObject | undefined, positionZ: number): void {
  if (original === undefined) throw new Error("no such table");
  server.commitAs(COLLEAGUE, (rows) => [...rows, { ...original, positionZ: positionZ.toFixed(3), metadata: { putBackAs: "c0113a90" } }]);
}

/** The second table as stored, one entry for each row of it. */
function stored(server: StandInServer): { readonly depth: number; readonly note: string }[] {
  return server.storedAt(2).map((row) => ({ depth: Number(row.positionZ), note: row.metadata?.notes ?? "" }));
}

/** The second table as a page shows it. */
function shown(desk: Planner | undefined): { readonly depth: number; readonly note: string }[] {
  return (desk?.piecesAt(2) ?? []).map((piece: EditorObject) => ({ depth: piece.positionZ, note: piece.notes }));
}

/** The page's next save goes, and its answer or the lack of one is known. */
async function nextSaveGoes(here: Planner): Promise<void> {
  await vi.waitUntil(() => here.state.isSaving, { timeout: 60_000, interval: 50 });
  await vi.waitUntil(() => !here.state.isSaving, { timeout: 60_000, interval: 50 });
}

/** A minute on, everything has settled: nothing waits to be saved, nobody is asked, and the page holds what is stored. */
async function settles(server: StandInServer, fromMs = startMs): Promise<void> {
  await until(fromMs, 60_000);
  for (const desk of desks) {
    expect(desk.state).toMatchObject({ isDirty: false, isSaving: false, saveConflict: null, configRevision: server.revision });
    expect(shown(desk)).toEqual(stored(server));
  }
}

beforeAll(async () => { pages = [await loadPlannerPage(), await loadPlannerPage()]; }, 180_000);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});

afterEach(async () => {
  for (const desk of desks) desk.close();
  desks = [];
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a table put back with Undo, with work on it from before it was taken away that no save had stored", () => {
  /** The person's link is down from the start: their work, the removal (whose save never arrives), Undo at 6 s, the colleague at 8 s, and the link back at 12 s. */
  async function onABadLink(work: (here: Planner) => void, colleague: (server: StandInServer) => void): Promise<StandInServer> {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server);
    work(here);
    await until(startMs, 200);
    here.takeAway(SECOND);
    expect(here.piecesAt(2)).toHaveLength(0);
    await until(startMs, 6_000);
    here.state.undo();
    expect(here.piecesAt(2)).toHaveLength(1);
    await until(startMs, 8_000);
    colleague(server);
    expect(server.revision).toBe(START_REVISION + 1);
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    return server;
  }

  it("keeps the person's note when the link was down and a colleague moved the table meanwhile", async () => {
    const server = await onABadLink(writeNote, (there) => { there.colleagueMoves(COLLEAGUE, SECOND, 5); });
    expect(stored(server)).toEqual([{ depth: 1, note: NOTE }]);
  });

  it("keeps the person's move when the link was down and a colleague dressed the table meanwhile", async () => {
    const server = await onABadLink((here) => { here.move(SECOND, 3); }, (there) => { there.colleagueDresses(COLLEAGUE, SECOND, { notes: "Window seat" }); });
    expect(stored(server).map((table) => table.depth)).toEqual([3]);
  });

  it("keeps the person's note when the removal's save was still out at the Undo and a colleague's move had been stored first", async () => {
    const server = new StandInServer();
    // The person's save takes 1.5 s longer to reach the store.
    server.slowerBy = (person) => (person === ME.userId ? 1_500 : 0);
    const here = await openHere(server);
    writeNote(here);
    await until(startMs, 200);
    here.takeAway(SECOND);
    // That save goes at about 3.2 s. The colleague's reaches the store before it, and refuses it.
    await until(startMs, 3_500);
    expect(here.state.isSaving).toBe(true);
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await until(startMs, 3_700);
    expect(here.state.isSaving).toBe(true);
    here.state.undo();
    await settles(server);
    expect(stored(server).map((table) => table.note)).toEqual([NOTE]);
  });

  it("keeps the person's note, on one table, when the removal was stored and answered and a colleague put the table back before the Undo", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const [original] = server.storedAt(2);
    writeNote(here);
    await until(startMs, 200);
    here.takeAway(SECOND);
    await until(startMs, 4_500);
    expect(stored(server)).toEqual([]);
    expect(here.state).toMatchObject({ isDirty: false, configRevision: server.revision });
    const link = badLink(server);
    colleaguePutsBack(server, original, 5);
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    expect(stored(server)).toEqual([{ depth: 1, note: NOTE }]);
  });

  it("keeps the person's note when a save of the note alone went out first and never landed", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server);
    writeNote(here);
    await until(startMs, 3_400);
    here.takeAway(SECOND);
    await until(startMs, 7_000);
    here.state.undo();
    await until(startMs, 8_000);
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    expect(stored(server).map((table) => table.note)).toEqual([NOTE]);
  });

  it("keeps the person's note when the page reloads after the Undo and a colleague then moves the table", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server);
    writeNote(here);
    await until(startMs, 200);
    here.takeAway(SECOND);
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 6_500);
    const reopening = here.reopen();
    await until(startMs, 7_000);
    await reopening;
    expect(here.state.saveConflict).toBeNull();
    expect(shown(here)).toEqual([{ depth: 1, note: NOTE }]);
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await until(startMs, 8_000);
    link.isBack();
    await settles(server);
    expect(stored(server).map((table) => table.note)).toEqual([NOTE]);
  });

  it("keeps the person's note when the removal was stored, its answer lost, and a colleague put the table back before the Undo", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const [original] = server.storedAt(2);
    const link = badLink(server, "dropped-after-commit");
    writeNote(here);
    await until(startMs, 200);
    here.takeAway(SECOND);
    await until(startMs, 3_400);
    expect(stored(server)).toEqual([]);
    link.goes("dropped-before-commit");
    colleaguePutsBack(server, original, 5);
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    expect(stored(server)).toEqual([{ depth: 1, note: NOTE }]);
  });

  it("keeps the person's note on both screens when the colleague moves the table on a planner of their own", async () => {
    const server = new StandInServer();
    const [here, there] = await open(server, true);
    const link = badLink(server);
    if (here === undefined || there === undefined) throw new Error("two pages");
    writeNote(here);
    await until(startMs, 200);
    here.takeAway(SECOND);
    await until(startMs, 5_000);
    here.state.undo();
    await until(startMs, 6_000);
    there.move(SECOND, 5);
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    expect(stored(server).map((table) => table.note)).toEqual([NOTE]);
  });
});

describe("a table put back with Undo that loses nothing of its person's", () => {
  it("keeps the person's note when nobody else changed the table", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server);
    writeNote(here);
    await until(startMs, 200);
    here.takeAway(SECOND);
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 8_000);
    server.colleagueMoves(COLLEAGUE, FIRST, 5);
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    expect(stored(server)).toEqual([{ depth: 1, note: NOTE }]);
  });

  it("keeps the person's note over a colleague's move when the table was never taken away", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server);
    writeNote(here);
    await until(startMs, 8_000);
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    expect(stored(server).map((table) => table.note)).toEqual([NOTE]);
  });

  it("stands where the colleague moved it, with the note, when the note's own save was stored and its answer lost", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server, "dropped-after-commit");
    writeNote(here);
    await until(startMs, 3_300);
    expect(stored(server)).toEqual([{ depth: 1, note: NOTE }]);
    link.goes("dropped-before-commit");
    here.takeAway(SECOND);
    await until(startMs, 7_000);
    here.state.undo();
    await until(startMs, 8_000);
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    expect(stored(server)).toEqual([{ depth: 5, note: NOTE }]);
  });

  it("stands where the colleague moved it since when the save that put it back with the person's own move was stored and its answer lost", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server);
    here.move(SECOND, 3);
    await until(startMs, 200);
    here.takeAway(SECOND);
    await until(startMs, 5_000);
    here.state.undo();
    link.goes("dropped-after-commit");
    await vi.waitUntil(() => stored(server)[0]?.depth === 3, { timeout: 30_000, interval: 50 });
    link.goes("dropped-before-commit");
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await vi.advanceTimersByTimeAsync(1_000);
    link.isBack();
    await settles(server);
    expect(stored(server)).toEqual([{ depth: 5, note: "" }]);
  });

  it("comes back with the note on a good link, the note and the removal stored in one save", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    writeNote(here);
    await until(startMs, 200);
    here.takeAway(SECOND);
    await until(startMs, 6_000);
    expect(stored(server)).toEqual([]);
    here.state.undo();
    await settles(server);
    expect(stored(server)).toEqual([{ depth: 1, note: NOTE }]);
  });

  it("stands again with the note when a colleague took the table away meanwhile", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server);
    writeNote(here);
    await until(startMs, 200);
    here.takeAway(SECOND);
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 8_000);
    server.colleagueRemoves(COLLEAGUE, SECOND);
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    expect(stored(server)).toEqual([{ depth: 1, note: NOTE }]);
  });

  it("stands with the note when a colleague in the room takes the table away while the removal's save is out", async () => {
    const server = new StandInServer();
    server.slowerBy = (person) => (person === ME.userId ? 2_500 : 0);
    const [here, there] = await open(server, true);
    if (here === undefined || there === undefined) throw new Error("two pages");
    writeNote(here);
    await until(startMs, 150);
    here.takeAway(SECOND);
    await until(startMs, 1_200);
    here.state.undo();
    await until(startMs, 1_500);
    expect(here.state.isSaving).toBe(true);
    there.takeAway(SECOND);
    await settles(server);
    expect(stored(server)).toEqual([{ depth: 1, note: NOTE }]);
  });

  it("stands where the colleague moved it once the person has stepped back over their note too", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server);
    writeNote(here);
    await until(startMs, 1_500);
    here.takeAway(SECOND);
    await until(startMs, 6_000);
    here.state.undo();
    here.state.undo();
    expect(shown(here)).toEqual([{ depth: 1, note: "" }]);
    await until(startMs, 8_000);
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    expect(stored(server)).toEqual([{ depth: 5, note: "" }]);
  });

  it("stands where the colleague moved it when nothing unsaved was on it", async () => {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server);
    here.takeAway(SECOND);
    await until(startMs, 6_000);
    here.state.undo();
    await until(startMs, 8_000);
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await until(startMs, 12_000);
    link.isBack();
    await settles(server);
    expect(stored(server)).toEqual([{ depth: 5, note: "" }]);
  });
});

describe("a table put back with Undo, then one Undo too many and a Redo", () => {
  // Two saves go under one mark, one with the note and one without it, and one of them is stored with its answer lost.
  // Which one, the page cannot tell from the mark.
  async function oneUndoTooManyThenRedo(landed: "the save with the note" | "the save without it"): Promise<StandInServer> {
    const server = new StandInServer();
    const here = await openHere(server);
    const link = badLink(server);
    const withNote: SaveFate = landed === "the save with the note" ? "dropped-after-commit" : "dropped-before-commit";
    const without: SaveFate = landed === "the save with the note" ? "dropped-before-commit" : "dropped-after-commit";
    writeNote(here);
    await until(startMs, 1_500);
    here.takeAway(SECOND);
    await until(startMs, 6_000);
    await vi.waitUntil(() => !here.state.isSaving, { timeout: 60_000, interval: 50 });
    here.state.undo();
    expect(shown(here)).toEqual([{ depth: 1, note: NOTE }]);
    link.goes(withNote);
    await nextSaveGoes(here);
    here.state.undo();
    expect(shown(here)).toEqual([{ depth: 1, note: "" }]);
    link.goes(without);
    await nextSaveGoes(here);
    link.goes("dropped-before-commit");
    expect(server.revision).toBe(START_REVISION + 1);
    expect(stored(server)).toEqual([{ depth: 1, note: landed === "the save with the note" ? NOTE : "" }]);
    here.state.redo();
    expect(shown(here)).toEqual([{ depth: 1, note: NOTE }]);
    server.colleagueMoves(COLLEAGUE, SECOND, 5);
    await vi.advanceTimersByTimeAsync(1_000);
    link.isBack();
    await settles(server, Date.now());
    return server;
  }

  it("keeps the note where the save without it was the one stored", async () => {
    const server = await oneUndoTooManyThenRedo("the save without it");
    expect(stored(server).map((table) => table.note)).toEqual([NOTE]);
  });

  it("stands where the colleague moved it, with the note, where the save with it was the one stored", async () => {
    const server = await oneUndoTooManyThenRedo("the save with the note");
    expect(stored(server)).toEqual([{ depth: 5, note: NOTE }]);
  });
});
