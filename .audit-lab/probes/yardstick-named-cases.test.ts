import { appendFileSync, mkdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authBridge from "../../../api/auth-bridge.js";
import * as configurations from "../../../api/configurations.js";
import * as bridge from "../../../components/editor/EditorBridge.js";
import * as actionLog from "../../../stores/action-log-store.js";
import * as auth from "../../../stores/auth-store.js";
import * as store from "../../../stores/editor-store.js";
import * as liveStore from "../../../stores/layout-live-store.js";
import * as selection from "../../../stores/selection-store.js";
import * as live from "../live-client.js";
import * as liveDocument from "../live-document.js";
import {
  FIRST, Planner, ROUND_TABLE, SECOND, StandInServer, THIRD, storedTable, until, type PlannerModules, type SaveFate,
} from "./stand-in-layout.js";

// Whose table is it? A person placed one, its save never reached the store, and they moved it on or took it away;
// a colleague then put one of their own on the free spot. And what a person did after a save that was stored
// unheard: a table put back, a move put back, words finished, a note taken off.

vi.mock("../../../api/spaces.js", () => ({
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

const PAGE: PlannerModules = { store, bridge, live, liveDocument, liveStore, selection, actionLog, authBridge, auth, configurations };
const ME = { userId: "planner-here", name: "Planner Here" };
const COLLEAGUE = "planner-there";
const THEIRS = "00000000-0000-4000-8000-000000000777";

let planner: Planner | null = null;
let startMs = 0;

async function open(server: StandInServer, fates: readonly SaveFate[]): Promise<Planner> {
  const queue = [...fates];
  server.fate = () => queue.shift() ?? "answered";
  vi.stubGlobal("fetch", server.fetch);
  planner = new Planner(PAGE, ME, server);
  planner.open();
  await vi.advanceTimersByTimeAsync(3_000);
  startMs = Date.now();
  return planner;
}

function record(name: string, server: StandInServer, here: Planner): void {
  const out = process.env["LAB_OUT"];
  if (out === undefined) return;
  mkdirSync(`${out}/notes`, { recursive: true });
  appendFileSync(`${out}/notes/named-cases-${process.env["LAB_VARIANT"] ?? "unnamed"}.jsonl`, `${JSON.stringify({
    name,
    stored: server.rows.map((row) => [row.id.slice(-3), Number(row.positionX), Number(row.positionZ), row.metadata?.notes ?? "", row.metadata?.centerpiece ?? ""]),
    commits: server.commits.map((commit) => `${String(commit.revision)} by ${commit.by}${commit.heard ? "" : ", unheard"}`),
    told: liveStore.useLayoutLiveStore.getState().notice?.text ?? null,
    asked: here.state.saveConflict !== null, unsaved: here.state.isDirty,
  })}\n`);
}

function depthsAt(server: StandInServer, x: number): number[] {
  return server.storedAt(x).map((row) => Number(row.positionZ)).sort((a, b) => a - b);
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => {
  planner?.close();
  planner = null;
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Since = "moved it on" | "took it away" | "undid it";

describe("a colleague's table on the spot a person's table, never stored, has left", () => {
  /** The person's save is refused by a gateway at 3.06 s; at 3.2 s they move the table on or take it away; at 3.3 s the colleague saves theirs on the spot. */
  async function left(since: Since, options: { readonly roomUp: boolean; readonly more: boolean }): Promise<{ readonly server: StandInServer; readonly here: Planner }> {
    const server = new StandInServer();
    const here = await open(server, ["unavailable"]);
    const table = here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    if (!options.roomUp) server.dropRoom(ME.userId);
    await until(startMs, 3_200);
    if (since === "moved it on") here.move(table, 4);
    else if (since === "took it away") here.takeAway(table);
    else here.state.undo();
    await until(startMs, 3_300);
    server.commitAs(COLLEAGUE, (rows) => [...rows, storedTable(THEIRS, 6)]);
    if (options.more) server.colleagueMoves(COLLEAGUE, FIRST, 7);
    await until(startMs, 5_000);
    if (!options.roomUp) server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    return { server, here };
  }

  for (const roomUp of [true, false]) {
    for (const more of [false, true]) {
      const when = `${roomUp ? "heard in the room" : "while the person's room was down"}${more ? ", with a second save" : ""}`;
      it(`leaves the colleague's table where they put it, and the person's where they moved it (${when})`, async () => {
        const { server, here } = await left("moved it on", { roomUp, more });
        record(`moved-on, ${when}`, server, here);
        expect(depthsAt(server, 6)).toEqual([1, 4]);
      });
      it(`leaves the colleague's table when the person took theirs away (${when})`, async () => {
        const { server, here } = await left("took it away", { roomUp, more });
        record(`took-away, ${when}`, server, here);
        expect(depthsAt(server, 6)).toEqual([1]);
      });
    }
  }

  it("leaves the colleague's table when the person undid their placing (heard in the room)", async () => {
    const { server, here } = await left("undid it", { roomUp: true, more: false });
    record("undid, heard in the room", server, here);
    expect(depthsAt(server, 6)).toEqual([1]);
  });
});

describe("what a person put back after a save that was stored unheard", () => {
  it("keeps a table taken away and put back by Undo, the next save meeting the stored one", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.takeAway(SECOND);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.state.undo();
    expect(here.piecesAt(2)).toHaveLength(1);
    await until(startMs, 12_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    record("put-back-met-by-the-next-save", server, here);
    expect(server.storedAt(2)).toHaveLength(1);
  });

  it("keeps a table taken away and put back by Undo, the room coming back first", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.takeAway(SECOND);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.state.undo();
    await until(startMs, 3_700);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    record("put-back-met-by-the-room", server, here);
    expect(server.storedAt(2)).toHaveLength(1);
  });

  for (const more of [false, true]) {
    it(`keeps a table moved back to where it stood${more ? ", a colleague having saved something else meanwhile" : ""}`, async () => {
      const server = new StandInServer();
      const here = await open(server, ["dropped-after-commit"]);
      here.move(FIRST, 5);
      await until(startMs, 2_900);
      server.dropRoom(ME.userId);
      await until(startMs, 3_500);
      here.state.undo();
      await until(startMs, 3_600);
      if (more) server.colleagueMoves(COLLEAGUE, THIRD, 7);
      await until(startMs, 4_000);
      server.restoreRoom(ME.userId);
      await until(startMs, 40_000);
      record(`moved-back${more ? "-beside-a-colleague" : ""}`, server, here);
      expect(Number(server.rows.find((row) => row.id === FIRST)?.positionZ)).toBe(1);
    });
  }
});

describe("what a person changed on a table stored unheard, which a colleague then labelled", () => {
  async function labelled(before: (here: Planner, table: string) => void, since: (here: Planner, table: string) => void): Promise<{ readonly server: StandInServer; readonly here: Planner }> {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    const table = here.place(ROUND_TABLE, 6);
    before(here, table);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    since(here, table);
    await until(startMs, 3_600);
    server.colleagueDresses(COLLEAGUE, server.storedAt(6)[0]?.id ?? "", { displayLabel: "Top table" });
    await until(startMs, 5_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    return { server, here };
  }

  it("keeps a note finished after the save as they finished it", async () => {
    const { server, here } = await labelled((here, table) => { here.state.setObjectNotes(table, "Nut all"); }, (here, table) => { here.state.setObjectNotes(table, "Nut allergy"); });
    record("note-finished", server, here);
    expect(server.storedAt(6).map((row) => [row.metadata?.notes, row.metadata?.displayLabel])).toEqual([["Nut allergy", "Top table"]]);
  });

  it("leaves off a note they took off after the save", async () => {
    const { server, here } = await labelled((here, table) => { here.state.setObjectNotes(table, "Wrong table"); }, (here, table) => { here.state.setObjectNotes(table, ""); });
    record("note-taken-off", server, here);
    expect(server.storedAt(6).map((row) => [row.metadata?.notes ?? "", row.metadata?.displayLabel])).toEqual([["", "Top table"]]);
  });

  it("leaves off a centrepiece they took off after the save", async () => {
    const { server, here } = await labelled((here, table) => { here.state.setObjectDressing(table, { centerpiece: "Candles" }); }, (here, table) => { here.state.setObjectDressing(table, { centerpiece: null }); });
    record("centrepiece-taken-off", server, here);
    expect(server.storedAt(6).map((row) => [row.metadata?.centerpiece ?? "", row.metadata?.displayLabel])).toEqual([["", "Top table"]]);
  });
});
