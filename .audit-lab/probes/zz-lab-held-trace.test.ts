import { appendFileSync, mkdirSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EditorObject } from "../../../stores/editor-store.js";
import { Planner, StandInServer, loadPlannerPage, until, type PlannerModules, type SaveFate } from "./stand-in-layout.js";

// The held-table sessions as the family first ran them (one person holds a table and moves it while the other takes it
// away and puts it back with Undo as that removal is saved; the taker sometimes moves it after), on the same dice. For
// the seeds named in LAB_HELD_TRACE_SEEDS, every request, answer, stored revision, page state and notice is told; with
// none named, the first LAB_HELD_SESSIONS seeds run untold and the seeds whose table ends nowhere, or twice, are listed.

const VARIANT = process.env["LAB_VARIANT"] ?? "unnamed";
const TRACED = (process.env["LAB_HELD_TRACE_SEEDS"] ?? "").split(",").filter(Boolean).map(Number);
const SESSIONS = Number(process.env["LAB_HELD_SESSIONS"] ?? "20");
const PEOPLE = [{ userId: "planner-a", name: "A" }, { userId: "planner-b", name: "B" }];
let pages: PlannerModules[] = [];

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

beforeAll(async () => { pages = [await loadPlannerPage(), await loadPlannerPage()]; }, 180_000);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe(`the held-table sessions, told, on ${VARIANT}`, () => {
  it("tells each traced session, or lists the sessions whose table ends nowhere", async () => {
    vi.useFakeTimers();
    const [takerPage, holderPage] = pages;
    const [taking, holding] = PEOPLE;
    if (takerPage === undefined || holderPage === undefined || taking === undefined || holding === undefined) throw new Error("two pages");
    const seeds = TRACED.length > 0 ? TRACED : Array.from({ length: SESSIONS }, (_, index) => index + 1);
    const nowhere: number[] = [];
    const twice: number[] = [];
    const out = process.env["LAB_OUT"];
    const story: string[] = [];
    for (const seed of seeds) {
      const telling = TRACED.length > 0;
      localStorage.clear();
      const random = seeded(seed * 31 + 3);
      const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
      const server = new StandInServer({ timing: { commitMs: between(20, 120), answerMs: between(1, 60), announceMs: 0, readMs: between(40, 250) } });
      let startMs = Date.now();
      const say = (line: string): void => { if (telling) story.push(`${String(seed)} ${((Date.now() - startMs) / 1000).toFixed(3)} ${line}`); };
      const who = (person: string): string => (person === taking.userId ? "taker" : person === holding.userId ? "holder" : person);
      server.fate = (person): SaveFate => {
        const roll = random();
        const fate: SaveFate = person !== taking.userId ? "answered"
          : roll < 0.5 ? "answered" : roll < 0.7 ? "dropped-after-commit" : roll < 0.85 ? "gateway-after-commit" : "sent-twice-after-commit";
        say(`${who(person)} save meets the server at revision ${String(server.revision)}: ${fate}`);
        return fate;
      };
      let table = "";
      let across = Number.NaN;
      const spot = (objects: readonly EditorObject[]): string => objects.filter((object) => Math.abs(object.positionX - across) < 1e-6)
        .map((object) => `${object.id === table ? "T" : object.id}@${String(object.positionZ)}`).join(" ") || "-";
      // The API is the stand-in's own fetch, unwrapped, so that every session runs exactly as the family ran it.
      vi.stubGlobal("fetch", server.fetch);
      const taker = new Planner(takerPage, taking, server);
      const holder = new Planner(holderPage, holding, server);
      taker.open();
      holder.open();
      await vi.advanceTimersByTimeAsync(3_000);
      startMs = Date.now();
      const held = server.rows[Math.floor(random() * server.rows.length)];
      table = held?.id ?? "";
      across = Number(held?.positionX);
      const watching = [
        ...([[taker, "taker"], [holder, "holder"]] as const).map(([desk, name]) => {
          let last = "";
          return desk.page.store.useEditorStore.subscribe((state) => {
            const now = `doc ${spot(state.objects)} | base ${spot(state.baseObjects)} | rev ${String(state.configRevision)}${state.isSaving ? " saving" : ""}${state.isDirty ? " dirty" : ""}${state.saveConflict === null ? "" : " asked"} | yielded ${desk.page.store.editorYieldedIds().has(table) ? "T" : "-"}`;
            if (now !== last) say(`${name}: ${now}`);
            last = now;
          });
        }),
        ...([[taker, "taker"], [holder, "holder"]] as const).map(([desk, name]) => desk.page.liveStore.useLayoutLiveStore.subscribe((state, previous) => {
          if (state.notice !== null && state.notice !== previous.notice) say(`${name} is told: ${state.notice.text}`);
        })),
      ];
      let at = between(200, 1_000);
      await until(startMs, at);
      const token = holder.state.beginHistoryGesture();
      say("holder takes hold of the table and moves it to depth 3");
      holder.state.updateObject(table, { positionZ: 3 });
      at += between(100, 600);
      await until(startMs, at);
      say("taker takes the table away");
      taker.takeAway(table);
      at += taker.page.live.CO_EDITING_AUTOSAVE_MS + between(-50, 150);
      await until(startMs, at);
      say("taker presses Undo");
      taker.state.undo();
      at += between(20, 300);
      await until(startMs, at);
      say("holder moves the table to depth 5");
      holder.state.updateObject(table, { positionZ: 5 });
      const releaseAt = at + between(1_500, 3_000);
      const takerMoveAt = random() < 0.5 ? at + between(100, 4_500) : null;
      for (const step of [{ at: releaseAt, move: false }, ...(takerMoveAt === null ? [] : [{ at: takerMoveAt, move: true }])].sort((a, b) => a.at - b.at)) {
        await until(startMs, step.at);
        if (!step.move) {
          say("holder lets go");
          if (token !== null) holder.state.endHistoryGesture(token);
          continue;
        }
        const copy = taker.state.objects.find((object) => Math.abs(object.positionX - across) < 1e-6);
        say(copy === undefined ? "taker would move the table, but has none at the spot" : "taker moves the table to depth 6");
        if (copy !== undefined) taker.move(copy.id, 6);
      }
      await until(startMs, Math.max(releaseAt, takerMoveAt ?? 0) + 40_000);
      const atSpot = server.rows.filter((row) => Math.abs(Number(row.positionX) - across) < 1e-6);
      if (atSpot.length === 0) nowhere.push(seed);
      if (atSpot.length > 1) twice.push(seed);
      if (telling) {
        for (const commit of server.commits) {
          const row = commit.rows.find((one) => one.id === table);
          story.push(`${String(seed)} commit ${String(commit.revision)} by ${who(commit.by)} at ${((commit.atMs - startMs) / 1000).toFixed(3)}${commit.heard ? "" : " (answer lost)"}: T ${row === undefined ? "absent" : `@${row.positionZ}`}; placed ${commit.placed.join(",") || "-"}; removed ${commit.removed.join(",") || "-"}`);
        }
        story.push(`${String(seed)} ends: at the spot ${atSpot.map((row) => `${row.id === table ? "T" : row.id}@${row.positionZ}`).join(" ") || "nothing"}`, "");
      }
      for (const stop of watching.splice(0)) stop();
      taker.close();
      holder.close();
      await vi.advanceTimersByTimeAsync(1_000);
      vi.clearAllTimers();
    }
    const summary = { variant: VARIANT, sessions: seeds.length, nowhere, twice };
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    if (out !== undefined) {
      mkdirSync(`${out}/notes`, { recursive: true });
      appendFileSync(`${out}/notes/held-trace-${VARIANT}.txt`, `${JSON.stringify(summary)}\n${story.join("\n")}\n`);
    }
    expect(summary.sessions).toBe(seeds.length);
  }, 1_200_000);
});
