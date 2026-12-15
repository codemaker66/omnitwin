import { mkdirSync, appendFileSync } from "node:fs";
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
import { Planner, ROUND_TABLE, StandInServer, storedTable, until, type PlannerModules, type SaveFate } from "./stand-in-layout.js";

// What the change leaves, measured so that it can be said plainly. Each case
// asserts what happens now: if one fails, the limit is not what the hand-back
// says it is. The first three cannot be told apart from the person's own work;
// the fourth is the rule for two pieces of one kind on one spot; the last is
// the guest's way, unchanged.

const PAGE: PlannerModules = { store, bridge, live, liveDocument, liveStore, selection, actionLog, authBridge, auth, configurations };
const ME = { userId: "planner-here", name: "Planner Here" };
const COLLEAGUE = "planner-there";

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

function note(name: string, value: Record<string, unknown>): void {
  const out = process.env["LAB_OUT"];
  if (out === undefined) return;
  mkdirSync(`${out}/notes`, { recursive: true });
  appendFileSync(`${out}/notes/what-remains.jsonl`, `${JSON.stringify({ name, ...value })}\n`);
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

describe("what remains", () => {
  it("a piece of a save stored unheard, moved by a colleague before the planner reads again, stands at both places", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 4_000);
    server.colleagueMoves(COLLEAGUE, server.storedAt(6)[0]?.id ?? "", 5);
    await until(startMs, 5_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    note("only-piece-moved", { stored: server.storedAt(6).map((row) => row.positionZ) });
    expect(server.storedAt(6).map((row) => Number(row.positionZ)).sort()).toEqual([1, 5]);
  });

  it("a piece of a save stored unheard, removed by a colleague before the planner reads again, comes back", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 4_000);
    server.colleagueRemoves(COLLEAGUE, server.storedAt(6)[0]?.id ?? "");
    await until(startMs, 5_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    note("only-piece-removed", { stored: server.storedAt(6).length });
    expect(server.storedAt(6)).toHaveLength(1);
  });

  it("of two saves unheard in a row, the later stored, a piece only it placed and a colleague moved before the read stands at both places", async () => {
    const server = new StandInServer();
    const here = await open(server, ["dropped-before-commit", "dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 2_900);
    server.dropRoom(ME.userId);
    await until(startMs, 3_500);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 7_000);
    server.colleagueMoves(COLLEAGUE, server.storedAt(8)[0]?.id ?? "", 5);
    await until(startMs, 8_000);
    server.restoreRoom(ME.userId);
    await until(startMs, 40_000);
    note("later-save-piece-moved", { at6: server.storedAt(6).length, at8: server.storedAt(8).map((row) => row.positionZ) });
    expect(server.storedAt(6)).toHaveLength(1);
    expect(server.storedAt(8)).toHaveLength(2);
  });

  it("a colleague's identical table on the same spot, stored while the planner's save never reached the store, is taken for the planner's: one stands", async () => {
    const server = new StandInServer();
    const here = await open(server, ["unavailable"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 4_000);
    server.commitAs(COLLEAGUE, (rows) => [...rows, storedTable("00000000-0000-4000-8000-000000000777", 6)]);
    await until(startMs, 20_000);
    note("identical-table-of-a-colleague", { stored: server.storedAt(6).length });
    expect(server.storedAt(6)).toHaveLength(1);
  });

  it("a guest whose newer copy holds their unheard save beside someone else's is asked, as before", async () => {
    const server = new StandInServer({ guest: true });
    const here = await open(server, ["dropped-after-commit"]);
    here.place(ROUND_TABLE, 6);
    await until(startMs, 3_500);
    server.colleagueMoves(COLLEAGUE, "00000000-0000-4000-8000-000000000003", 7);
    here.place(ROUND_TABLE, 8);
    await until(startMs, 20_000);
    note("guest-beside-someone-else", { asked: here.state.saveConflict !== null, at6: server.storedAt(6).length });
    expect(here.state.saveConflict).not.toBeNull();
  });
});
