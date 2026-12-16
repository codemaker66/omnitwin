import { appendFileSync, mkdirSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { BatchObjectInput } from "../../../api/configurations.js";
import type { EditorObject } from "../../../stores/editor-store.js";
import { plannerDraftBaseObjects, signedInPlannerDraftKey, type AnonymousPlannerDraft } from "../../anonymous-planner-draft.js";
import {
  CONFIG, Planner, ROUND_TABLE, StandInServer, loadPlannerPage, until, type PlannerModules, type SaveFate,
} from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// A lab probe, never merged: the generated sessions of piece-identity-sessions.test.ts, as they are there, with
// everything said that happens inside them, for the sessions named. Nothing here rolls a die the generator does not,
// and every request is handed on untouched, so each session plays as it does there. LAB_RETRY_FAILED_LOAD=1: a person
// whose reloaded page could not load the layout reloads it again once their link is up, instead of acting on a page
// that shows no planner. As this head's generator has it, nobody presses "Show their version" while their own link is
// down.
// ---------------------------------------------------------------------------

const SESSIONS = Number(process.env["LAB_SESSIONS"] ?? "0");
const NAMED = (process.env["LAB_SEEDS"] ?? "").split(",").map((one) => one.trim()).filter((one) => one !== "");
const RETRY_FAILED_LOAD = process.env["LAB_RETRY_FAILED_LOAD"] === "1";
type Ground = "own ground" | "one grid";
const ONCE_WRONG: readonly { readonly seed: number; readonly ground: Ground }[] = NAMED.map((one) => {
  const [seed, ground] = one.split(":");
  return { seed: Number(seed), ground: ground === "own" ? "own ground" : "one grid" };
});
const ACTIVE_MS = 25_000;
const VARIANT = process.env["LAB_VARIANT"] ?? "trace";
const OLD_API = process.env["LAB_OLD_API"] === "1";
const PEOPLE = [{ userId: "planner-a", name: "A" }, { userId: "planner-b", name: "B" }];
const GRID = [10, 12, 14, 16].flatMap((x) => [10, 12].map((z) => ({ x, z })));
const OWN_GROUND = [GRID.filter((spot) => spot.x <= 12), GRID.filter((spot) => spot.x >= 14)];
let pages: PlannerModules[] = [];
/** Where the session running now says things. */
let sayNow: (line: string) => void = () => {};

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// --- saying things short ---------------------------------------------------------
function short(id: string): string {
  const row = /^00000000-0000-4000-8000-0*(\d+)$/u.exec(id);
  if (row?.[1] !== undefined) return `#${row[1]}`;
  if (/^local-\d+$/u.test(id)) return id;
  if (id.startsWith("local-")) return `local-${id.slice(6, 14)}`;
  if (/^[0-9][:]/u.test(id)) return `${id.slice(0, 2)}${short(id.slice(2))}`;
  return id.slice(0, 8);
}
function fmt(object: EditorObject | null | undefined): string {
  if (object === null || object === undefined) return "none";
  return `${short(object.id)}@${String(object.positionX)},${String(object.positionZ)}${object.centerpiece === null ? "" : "c"}${object.notes === "" ? "" : "n"}`;
}
function fmtAll(objects: readonly EditorObject[]): string {
  return `[${objects.map(fmt).join(" ")}]`;
}
function diff(before: readonly EditorObject[], after: readonly EditorObject[]): string {
  const was = new Map(before.map((object) => [object.id, object]));
  const now = new Map(after.map((object) => [object.id, object]));
  const parts: string[] = [];
  for (const object of after) {
    const prior = was.get(object.id);
    if (prior === undefined) parts.push(`+${fmt(object)}`);
    else if (fmt(prior) !== fmt(object)) parts.push(`~${fmt(object)}`);
  }
  for (const object of before) if (!now.has(object.id)) parts.push(`-${short(object.id)}`);
  return parts.length === 0 ? "(same pieces, new list)" : parts.join(" ");
}
function batchPiece(input: BatchObjectInput): string {
  const metadata = (input.metadata ?? {}) as { centerpiece?: unknown };
  const name = input.id !== undefined ? `=${short(input.id)}` : input.newId !== undefined ? `+${short(input.newId)}` : "+?";
  return `${name}@${String(input.positionX)},${String(input.positionZ)}${typeof metadata.centerpiece === "string" ? "c" : ""}`;
}

/** How one person left a table last, and when: null when they took it away. */
interface Left {
  readonly state: EditorObject | null;
  readonly atMs: number;
}

/** What a table is expected to be at the end, and who acted on it. */
interface Expected {
  state: EditorObject | null;
  readonly actors: Set<number>;
  last: number;
  atMs: number;
  readonly lefts: Map<number, Left>;
}

type Failure = "gone" | "back" | "twice" | "elsewhere" | "stray";

interface Outcome {
  readonly seed: number;
  readonly ground: Ground;
  readonly asked: boolean;
  readonly reloaded: boolean;
  readonly storedUnheard: number;
  readonly refusedIdentities: number;
  readonly namedTwice: number;
  readonly own: readonly string[];
  readonly shared: readonly string[];
  readonly nobodys: readonly string[];
  readonly neverSaved: readonly string[];
  readonly changedWhileAsked: readonly string[];
  readonly strays: number;
  readonly unsettled: boolean;
}

function sameAsLeft(row: EditorObject, left: EditorObject): boolean {
  return Math.abs(row.positionX - left.positionX) < 0.001 && Math.abs(row.positionZ - left.positionZ) < 0.001
    && (row.centerpiece ?? null) === (left.centerpiece ?? null) && row.notes === left.notes;
}

function alike(one: EditorObject | null, other: EditorObject | null): boolean {
  return one === null || other === null ? one === other : sameAsLeft(one, other);
}

async function session(seed: number, ground: Ground): Promise<{ readonly outcome: Outcome; readonly story: readonly string[] }> {
  const random = seeded(seed * 7 + (ground === "one grid" ? 1 : 0));
  const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
  const server = new StandInServer({
    knowsIdentities: !OLD_API,
    timing: { commitMs: between(20, 120), answerMs: between(1, 60), announceMs: 0, readMs: between(40, 250) },
  });
  const down = new Set<string>();
  let settling = false;
  let startMs = Date.now();
  const story: string[] = [];
  const say = (line: string): void => { story.push(`${((Date.now() - startMs) / 1000).toFixed(3)} s ${line}`); };
  sayNow = say;
  const nameOf = (userId: string): string => PEOPLE.find((one) => one.userId === userId)?.name ?? userId;
  server.fate = (person): SaveFate => {
    const roll = random();
    const how: SaveFate = settling ? "answered"
      : down.has(person) ? (roll < 0.5 ? "dropped-before-commit" : "dropped-after-commit")
        : roll < 0.7 ? "answered" : roll < 0.8 ? "dropped-after-commit" : roll < 0.85 ? "gateway-after-commit"
          : roll < 0.9 ? "sent-twice-after-commit" : roll < 0.95 ? "unavailable" : "dropped-before-commit";
    say(`${person} saves on ${String(server.revision)}: ${how}`);
    return how;
  };
  server.readFails = (person) => down.has(person);
  // Every request said as it goes, then handed on untouched: the same promise comes back.
  const traced = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(href, "http://stand-in.invalid").pathname;
    const method = init?.method ?? "GET";
    const userId = new Headers(init?.headers).get("Authorization")?.replace(/^Bearer /u, "") ?? "guest";
    const person = nameOf(userId);
    if (method === "POST" && path.endsWith("/objects/batch") && typeof init?.body === "string") {
      const body = JSON.parse(init.body) as { readonly expectedRevision: number; readonly objects: readonly BatchObjectInput[] };
      say(`  ${person} sends on ${String(body.expectedRevision)}: [${body.objects.map(batchPiece).join(" ")}]`);
    } else if (method === "GET" && /\/configurations\/[^/]+$/u.test(path)) {
      say(`  ${person} reads (server at ${String(server.revision)}${server.readFails(userId) ? ", refused 503" : ""})`);
    }
    return server.fetch(input, init);
  };
  vi.stubGlobal("fetch", traced);
  const hear = server.hear.bind(server);
  server.hear = (socket, data) => {
    const frame = JSON.parse(data) as { readonly type?: string; readonly ops?: unknown; readonly ids?: unknown; readonly revision?: unknown };
    if (frame.type === "live.ops") say(`  ${socket.person.name} live ops ${JSON.stringify(frame.ops).slice(0, 400)}`);
    else if (frame.type === "live.saved") say(`  ${socket.person.name} live saved ${String(frame.revision)} ${JSON.stringify(frame.ids)}`);
    hear(socket, data);
  };
  const desks = PEOPLE.map((person, index) => new Planner(pages[index] ?? pages[0] as PlannerModules, person, server));
  for (const desk of desks) desk.open();
  await vi.advanceTimersByTimeAsync(3_000);
  startMs = Date.now();
  say(`server opens at ${String(server.revision)} ${fmtAll(server.rows.map((row) => desks[0]?.page.store.placedObjectToEditor(row) as EditorObject))}`);

  // What each page does by itself (not by the person's act), said as it happens.
  let acting = -1;
  const watchingAll = desks.map((desk, person) => desk.page.store.useEditorStore.subscribe((state, previous) => {
    const name = PEOPLE[person]?.name ?? "";
    if (state.configRevision !== previous.configRevision) say(`  ${name} holds ${String(state.configRevision)}`);
    if ((state.saveConflict === null) !== (previous.saveConflict === null)
      || (state.saveConflict !== null && previous.saveConflict !== null && state.saveConflict.currentRevision !== previous.saveConflict.currentRevision)) {
      say(`  ${name} question: ${state.saveConflict === null ? "none" : `from ${String(state.saveConflict.expectedRevision)} against ${String(state.saveConflict.currentRevision)}`}`);
    }
    if (state.error !== previous.error) say(`  ${name} page error: ${String(state.error)}`);
    if (state.configId !== previous.configId) say(`  ${name} layout open: ${String(state.configId)}`);
    if (state.objects !== previous.objects && acting !== person) say(`  ${name} doc: ${diff(previous.objects, state.objects)}`);
    if (state.baseObjects !== previous.baseObjects) say(`  ${name} base: ${diff(previous.baseObjects, state.baseObjects)}`);
  }));
  const keptCopy = (person: number): string => {
    const desk = desks[person];
    if (desk === undefined) return "none";
    const raw = localStorage.getItem(signedInPlannerDraftKey(desk.person.userId, CONFIG));
    if (raw === null) return "none";
    const draft = JSON.parse(raw) as AnonymousPlannerDraft;
    const base = plannerDraftBaseObjects(draft);
    return `at ${String(draft.baseRevision)} objects ${fmtAll(draft.objects as readonly EditorObject[])} base ${base === null ? "?" : fmtAll(base)} identities ${JSON.stringify((draft.identities ?? []).map(([local, identity]) => `${short(local)}=${short(identity)}`))}`;
  };

  const elsewhere = seeded(seed * 13 + (ground === "one grid" ? 5 : 2));
  const considered = new Set<string>();
  const othersTakeIds = (): void => {
    const standing = new Set(server.rows.map((row) => row.id));
    for (const id of server.commits.flatMap((commit) => commit.removed)) {
      if (considered.has(id) || standing.has(id)) continue;
      considered.add(id);
      if (elsewhere() >= 0.4) continue;
      server.takenElsewhere.add(id);
      say(`another layout takes the id ${id}`);
    }
  };

  const seenWhenAsked = new Map<number, readonly EditorObject[]>();
  const watching = desks.map((desk, person) => desk.page.store.useEditorStore.subscribe((state, previous) => {
    if (state.saveConflict !== null && previous.saveConflict === null) seenWhenAsked.set(person, state.objects);
    else if (state.saveConflict === null) seenWhenAsked.delete(person);
  }));
  const changedWhileAsked: string[] = [];

  const tables = new Map<string, Expected>();
  const tableOf = new Map<string, string>();
  const scoped = (person: number, id: string): string => (id.startsWith("local-") ? `${String(person)}:${id}` : id);
  for (const row of server.rows) {
    tables.set(row.id, { state: desks[0]?.page.store.placedObjectToEditor(row) ?? null, actors: new Set(), last: -1, atMs: -1, lefts: new Map() });
    tableOf.set(row.id, row.id);
  }
  const join = (into: string, from: string): void => {
    const kept = tables.get(into);
    const other = tables.get(from);
    if (into === from || kept === undefined || other === undefined) return;
    say(`  judge: the table ${short(from)} is the table ${short(into)}`);
    for (const actor of other.actors) kept.actors.add(actor);
    for (const [actor, left] of other.lefts) {
      const mine = kept.lefts.get(actor);
      if (mine === undefined || left.atMs >= mine.atMs) kept.lefts.set(actor, left);
    }
    if (other.atMs > kept.atMs) {
      kept.state = other.state;
      kept.last = other.last;
      kept.atMs = other.atMs;
    }
    tables.delete(from);
    for (const [id, table] of [...tableOf]) if (table === from) tableOf.set(id, into);
  };
  const learn = (person: number): void => {
    const desk = desks[person];
    if (desk === undefined) return;
    const kept: unknown = JSON.parse(localStorage.getItem(signedInPlannerDraftKey(desk.person.userId, CONFIG)) ?? "null");
    const pairs = typeof kept === "object" && kept !== null ? (kept as { identities?: unknown }).identities : undefined;
    const list: readonly unknown[] = Array.isArray(pairs) ? (pairs as unknown[]) : [];
    for (const pair of list) {
      if (!Array.isArray(pair)) continue;
      const [localId, identity] = pair as unknown[];
      if (typeof localId !== "string" || typeof identity !== "string") continue;
      const table = tableOf.get(scoped(person, localId));
      if (table === undefined) continue;
      const known = tableOf.get(identity);
      if (known === undefined) {
        tableOf.set(identity, table);
        say(`  judge: ${short(identity)} is the table ${short(table)}`);
      } else if (known !== table) join(table, known);
    }
    for (const id of [...tableOf.keys()]) {
      if (id.includes(":") && !id.startsWith(`${String(person)}:`)) continue;
      const table = tableOf.get(id);
      const raw = id.includes(":") ? id.slice(id.indexOf(":") + 1) : id;
      const now = desk.page.store.currentPieceId(raw);
      if (table === undefined || now === raw) continue;
      const known = tableOf.get(scoped(person, now));
      if (known === undefined) {
        tableOf.set(scoped(person, now), table);
        say(`  judge: ${PEOPLE[person]?.name ?? ""}'s ${short(now)} is the table ${short(table)}`);
      } else if (known !== table) join(table, known);
    }
  };
  const act = (person: number, run: () => void, step?: "undo" | "redo"): void => {
    const desk = desks[person];
    if (desk === undefined) return;
    learn(person);
    const before = new Map(desk.state.objects.map((object) => [object.id, object]));
    const entry = step === "undo" ? desk.state.history.past.at(-1) : step === "redo" ? desk.state.history.future.at(-1) : undefined;
    const coming = (step === "undo" ? entry?.removed : entry?.added)?.map((placed) => placed.object.id) ?? [];
    acting = person;
    try {
      run();
    } finally {
      acting = -1;
    }
    const after = desk.state.objects;
    const afterIds = new Set(after.map((object) => object.id));
    const fresh = after.filter((object) => !before.has(object.id) && !tableOf.has(scoped(person, object.id)));
    const healedFrom = coming.filter((id) => !afterIds.has(id));
    if (fresh.length === 1 && healedFrom.length === 1) {
      const from = tableOf.get(scoped(person, healedFrom[0] ?? ""));
      if (from !== undefined) {
        tableOf.set(scoped(person, fresh[0]?.id ?? ""), from);
        say(`  judge: ${short(fresh[0]?.id ?? "")} is the table ${short(from)} brought back`);
      }
    }
    const touched: string[] = [];
    const touch = (id: string, state: EditorObject | null): void => {
      let table = tableOf.get(scoped(person, id));
      if (table === undefined) {
        table = scoped(person, id);
        tableOf.set(table, table);
        tables.set(table, { state: null, actors: new Set(), last: person, atMs: Date.now(), lefts: new Map() });
      }
      const expected = tables.get(table);
      if (expected === undefined) return;
      expected.state = state;
      expected.actors.add(person);
      expected.last = person;
      expected.atMs = Date.now();
      expected.lefts.set(person, { state, atMs: Date.now() });
      touched.push(`${short(table)}${table === scoped(person, id) ? "" : `(as ${short(id)})`}=${state === null ? "away" : fmt(state)}`);
    };
    for (const object of after) {
      const prior = before.get(object.id);
      if (prior === undefined || !desk.page.liveDocument.sameObjectState(prior, object)) touch(object.id, object);
    }
    for (const id of before.keys()) if (!afterIds.has(id)) touch(id, null);
    say(`  ${PEOPLE[person]?.name ?? ""} acted: ${touched.length === 0 ? "nothing changed" : touched.join(" ")}; doc ${fmtAll(after)}`);
  };
  const answer = (person: number, keep: boolean): void => {
    const desk = desks[person];
    if (desk === undefined || desk.state.saveConflict === null) return;
    asked = true;
    learn(person);
    const seen = seenWhenAsked.get(person);
    seenWhenAsked.delete(person);
    if (seen !== undefined) {
      const byTable = (objects: readonly EditorObject[]): Map<string, EditorObject> =>
        new Map(objects.map((object) => [tableOf.get(scoped(person, object.id)) ?? scoped(person, object.id), object]));
      const then = byTable(seen);
      const now = byTable(desk.state.objects);
      for (const table of new Set([...then.keys(), ...now.keys()])) {
        if (!alike(then.get(table) ?? null, now.get(table) ?? null)) changedWhileAsked.push(table);
      }
    }
    if (keep) {
      const mine = new Map<string, EditorObject>();
      for (const object of desk.state.objects) {
        const table = tableOf.get(scoped(person, object.id));
        if (table !== undefined) mine.set(table, object);
      }
      for (const [table, expected] of tables) {
        const state = mine.get(table) ?? null;
        expected.lefts.set(person, { state, atMs: Date.now() });
        const same = state === null ? expected.state === null : expected.state !== null && sameAsLeft(state, expected.state);
        if (same) continue;
        expected.state = state;
        expected.actors.add(person);
        expected.last = person;
        expected.atMs = Date.now();
      }
      say(`${PEOPLE[person]?.name ?? ""} keeps theirs: doc ${fmtAll(desk.state.objects)}`);
      void desk.state.keepMine(true);
    } else {
      const stored = new Map(server.rows.map((row) => [tableOf.get(row.id) ?? row.id, desk.page.store.placedObjectToEditor(row)]));
      for (const [table, expected] of tables) {
        if (expected.lefts.has(person)) expected.lefts.set(person, { state: stored.get(table) ?? null, atMs: Date.now() });
        if (expected.last !== person) continue;
        expected.state = stored.get(table) ?? null;
      }
      say(`${PEOPLE[person]?.name ?? ""} takes their version`);
      void desk.state.showTheirVersion(true);
    }
  };

  let asked = false;
  let reloaded = false;
  const reopening = new Set<number>();
  const reopen = (person: number, again: boolean): void => {
    const desk = desks[person];
    if (desk === undefined) return;
    const name = PEOPLE[person]?.name ?? "";
    say(`${name}'s page reloads${again ? " again" : ""}; kept: ${keptCopy(person)}`);
    learn(person);
    reopening.add(person);
    void desk.reopen().finally(() => {
      reopening.delete(person);
      learn(person);
      const state = desk.state;
      say(`  ${name}'s page opened: layout ${state.configId === null ? "NOT LOADED" : "open"} at ${String(state.configRevision)}, error ${String(state.error)}, dirty ${String(state.isDirty)}, question ${state.saveConflict === null ? "none" : String(state.saveConflict.currentRevision)}, restored ${state.restoredFromDevice === null ? "nothing" : String(state.restoredFromDevice.changes)}; doc ${fmtAll(state.objects)} base ${fmtAll(state.baseObjects)}`);
    });
  };
  const steps: { readonly at: number; readonly order: number; readonly run: () => void }[] = [];
  const schedule = (at: number, run: () => void): void => { steps.push({ at, order: steps.length, run }); };
  desks.forEach((desk, person) => {
    const spots = ground === "one grid" ? GRID : OWN_GROUND[person] ?? GRID;
    const free = (): { readonly x: number; readonly z: number } | undefined => {
      const taken = new Set(desk.shown().map((object) => `${object.positionX.toFixed(0)},${object.positionZ.toFixed(0)}`));
      const open = spots.filter((spot) => !taken.has(`${String(spot.x)},${String(spot.z)}`));
      return open[Math.floor(random() * open.length)];
    };
    const turn = (): void => {
      if (reopening.has(person)) return;
      if (RETRY_FAILED_LOAD && desk.state.configId === null) {
        if (!down.has(desk.person.userId)) reopen(person, true);
        return;
      }
      if (desk.state.saveConflict !== null) {
        const keep = random() < 0.7;
        answer(person, keep || down.has(desk.person.userId));
        return;
      }
      const roll = random();
      const onScreen = desk.state.objects.filter((object) => object.assetDefinitionId === ROUND_TABLE);
      const chosen = onScreen[Math.floor(random() * onScreen.length)];
      const spot = free();
      const name = PEOPLE[person]?.name ?? "";
      if (roll < 0.3 && spot !== undefined) {
        say(`${name} places a table at ${String(spot.x)},${String(spot.z)}`);
        act(person, () => { desk.place(ROUND_TABLE, spot.x, spot.z); });
      } else if (roll < 0.5 && chosen !== undefined && spot !== undefined) {
        say(`${name} moves ${chosen.id} to ${String(spot.x)},${String(spot.z)}`);
        act(person, () => {
          desk.state.bumpHistoryEpoch();
          desk.state.updateObject(chosen.id, { positionX: spot.x, positionZ: spot.z });
          desk.page.bridge.scheduleAutoSave(true);
        });
      } else if (roll < 0.6 && chosen !== undefined) {
        say(`${name} dresses ${chosen.id}`);
        act(person, () => {
          desk.state.bumpHistoryEpoch();
          desk.state.setObjectDressing(chosen.id, { centerpiece: chosen.centerpiece === null ? "Candles" : null });
          desk.page.bridge.scheduleAutoSave(true);
        });
      } else if (roll < 0.72 && chosen !== undefined) {
        say(`${name} takes ${chosen.id} away`);
        act(person, () => { desk.takeAway(chosen.id); });
      } else if (roll < 0.86) {
        say(`${name} undoes`);
        act(person, () => { desk.state.undo(); }, "undo");
      } else if (roll < 0.97) {
        say(`${name} redoes`);
        act(person, () => { desk.state.redo(); }, "redo");
      } else if (!reloaded && !down.has(desk.person.userId)) {
        reloaded = true;
        reopen(person, false);
      }
    };
    let at = between(0, 2_000);
    while (at < ACTIVE_MS) {
      schedule(at, turn);
      at += between(400, 3_500);
    }
    let dropAt = between(1_000, 8_000);
    while (dropAt < ACTIVE_MS) {
      const backAt = dropAt + between(2_000, 9_000);
      schedule(dropAt, () => { say(`${desk.person.name}'s link goes down`); down.add(desk.person.userId); server.dropRoom(desk.person.userId); });
      schedule(backAt, () => { say(`${desk.person.name}'s link is back`); down.delete(desk.person.userId); server.restoreRoom(desk.person.userId); });
      dropAt = backAt + between(3_000, 12_000);
    }
  });
  for (const step of [...steps].sort((a, b) => a.at - b.at || a.order - b.order)) {
    await until(startMs, step.at);
    desks.forEach((_, person) => { learn(person); });
    othersTakeIds();
    step.run();
  }
  say("settling: every link healthy from here");
  settling = true;
  down.clear();
  const from = Math.max(ACTIVE_MS, Date.now() - startMs);
  for (const desk of desks) server.dropRoom(desk.person.userId);
  await until(startMs, from + 100);
  for (const desk of desks) server.restoreRoom(desk.person.userId);
  for (let round = 0; round < 4; round += 1) {
    await until(startMs, from + 8_000 + round * 15_000);
    if (RETRY_FAILED_LOAD) {
      desks.forEach((desk, person) => { if (desk.state.configId === null && !reopening.has(person)) reopen(person, true); });
      await until(startMs, from + 8_000 + round * 15_000 + 2_000);
    }
    desks.forEach((_, person) => { answer(person, random() < 0.7); });
    for (const [person, desk] of desks.entries()) {
      await until(startMs, from + 12_000 + person * 2_000 + round * 15_000);
      learn(person);
      void desk.page.bridge.flushAutoSave();
    }
  }
  await until(startMs, from + 90_000);
  desks.forEach((_, person) => { learn(person); });

  const rowsOf = new Map<string, EditorObject[]>();
  let strays = 0;
  for (const row of server.rows) {
    const table = tableOf.get(row.id);
    if (table === undefined) {
      strays += 1;
      continue;
    }
    rowsOf.set(table, [...(rowsOf.get(table) ?? []), desks[0]?.page.store.placedObjectToEditor(row) ?? ({} as EditorObject)]);
  }
  const own: string[] = [];
  const shared: string[] = [];
  const nobodys: string[] = [];
  const neverSaved: string[] = [];
  const storedSo = (table: string, state: EditorObject | null, sinceMs: number): boolean => server.commits.some((commit) => {
    if (commit.atMs < sinceMs) return false;
    const row = commit.rows.find((stored) => tableOf.get(stored.id) === table);
    return alike(row === undefined ? null : desks[0]?.page.store.placedObjectToEditor(row) ?? null, state);
  });
  for (const [table, expected] of tables) {
    const rows = rowsOf.get(table) ?? [];
    let failure: Failure | null = null;
    if (rows.length > 1) failure = "twice";
    else if (expected.state === null) failure = rows.length > 0 ? "back" : null;
    else if (rows.length === 0) failure = "gone";
    else if (!sameAsLeft(rows[0] as EditorObject, expected.state)) failure = "elsewhere";
    if (failure === null) continue;
    if (failure === "twice" || expected.actors.size < 2) {
      own.push(`${failure} ${table}`);
      continue;
    }
    shared.push(`${failure} ${table}`);
    if (![...expected.lefts.values()].some((left) => alike(rows[0] ?? null, left.state))) nobodys.push(`${failure} ${table}`);
    if (!storedSo(table, expected.state, expected.atMs)) neverSaved.push(`${failure} ${table}`);
  }
  if (strays > 0) own.push(`stray x${String(strays)}`);
  const outcome: Outcome = {
    seed, ground, asked, reloaded,
    storedUnheard: server.commits.filter((commit) => !commit.heard).length,
    refusedIdentities: server.refusedIdentities.length, namedTwice: server.namedTwice.length,
    own, shared, nobodys, neverSaved, changedWhileAsked, strays,
    unsettled: desks.some((desk) => desk.state.isDirty || desk.state.saveConflict !== null || desk.state.configRevision !== server.revision),
  };
  say(`verdict ${JSON.stringify({ own, shared, nobodys, neverSaved, changedWhileAsked })}`);
  // Everything the verdict was made from.
  say(`named twice: ${JSON.stringify(server.namedTwice.map(short))}; refused identities: ${JSON.stringify(server.refusedIdentities.map((ids) => ids.map(short)))}`);
  for (const commit of server.commits) {
    say(`  commit ${String(commit.revision)} by ${nameOf(commit.by)} at ${((commit.atMs - startMs) / 1000).toFixed(3)} s ${commit.heard ? "heard" : "UNHEARD"}: ${fmtAll(commit.rows.map((row) => desks[0]?.page.store.placedObjectToEditor(row) as EditorObject))} placed ${JSON.stringify(commit.placed.map(short))} removed ${JSON.stringify(commit.removed.map(short))}`);
  }
  for (const [table, expected] of tables) {
    const aliases = [...tableOf].filter(([, of]) => of === table).map(([id]) => short(id));
    const lefts = [...expected.lefts].map(([actor, left]) => `${PEOPLE[actor]?.name ?? ""}:${left.state === null ? "away" : fmt(left.state)}@${((left.atMs - startMs) / 1000).toFixed(2)}`);
    say(`  table ${short(table)} aka ${JSON.stringify(aliases)}: expected ${expected.state === null ? "away" : fmt(expected.state)} by ${PEOPLE[expected.last]?.name ?? "nobody"} at ${((expected.atMs - startMs) / 1000).toFixed(2)}; lefts ${JSON.stringify(lefts)}; rows ${fmtAll(rowsOf.get(table) ?? [])}`);
  }
  for (const desk of desks) {
    say(`  ${desk.person.name} ends: layout ${String(desk.state.configId)} at ${String(desk.state.configRevision)} dirty ${String(desk.state.isDirty)} question ${desk.state.saveConflict === null ? "none" : "yes"} doc ${fmtAll(desk.state.objects)}`);
  }
  for (const stop of watching) stop();
  for (const stop of watchingAll) stop();
  for (const desk of desks) desk.close();
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  sayNow = () => {};
  return { outcome, story };
}

beforeAll(async () => { pages = [await loadPlannerPage(), await loadPlannerPage()]; }, 180_000);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const PLANNED_FAILURE = /save failed: (Network error|Service unavailable|Request failed \(HTTP 502\))/u;

describe(`traced sessions, on ${VARIANT}`, () => {
  it("says everything inside the named sessions", async () => {
    vi.useFakeTimers();
    localStorage.clear();
    const unplanned = new Map<string, number>();
    vi.spyOn(console, "error").mockImplementation((...said: readonly unknown[]) => {
      const line = said.map((one) => (one instanceof Error ? `${one.name}: ${one.message}` : typeof one === "string" ? one : "")).join(" ").trim();
      if (!PLANNED_FAILURE.test(line)) unplanned.set(line, (unplanned.get(line) ?? 0) + 1);
    });
    pages.forEach((page, index) => {
      const { useEditorStore } = page.store;
      const name = PEOPLE[index]?.name ?? "";
      const takeIn = useEditorStore.getState().adoptServerConfiguration;
      const yieldTo = useEditorStore.getState().yieldObjectsToRemote;
      useEditorStore.setState({
        adoptServerConfiguration: (config, options) => {
          try {
            const outcome = takeIn(config, options);
            sayNow(`  ${name} takes in ${String(config.revision)}${options?.whileSaving === true ? " (its save met it)" : ""}: ${outcome.status}`);
            return outcome;
          } catch (error) {
            const line = `taking a copy in: ${error instanceof Error ? `${error.name}: ${error.message}` : "not an Error"}`;
            unplanned.set(line, (unplanned.get(line) ?? 0) + 1);
            throw error;
          }
        },
        yieldObjectsToRemote: (ids) => {
          sayNow(`  ${name} yields ${ids.map(short).join(" ")}`);
          yieldTo(ids);
        },
      });
    });
    const outcomes: Outcome[] = [];
    const runs = [
      ...Array.from({ length: SESSIONS }, (_, index) => index + 1)
        .flatMap((seed) => (["own ground", "one grid"] as const).map((ground) => ({ seed, ground }))),
      ...ONCE_WRONG.filter(({ seed }) => seed > SESSIONS),
    ];
    const out = process.env["LAB_OUT"];
    if (out !== undefined) mkdirSync(`${out}/notes/${VARIANT}`, { recursive: true });
    for (const { seed, ground } of runs) {
      localStorage.clear();
      const { outcome, story } = await session(seed, ground);
      outcomes.push(outcome);
      const clean = outcome.own.length + outcome.nobodys.length + outcome.strays + outcome.namedTwice === 0;
      process.stdout.write(`seed ${String(seed)} ${ground}: ${clean ? "clean" : "NOT CLEAN"} ${JSON.stringify(outcome)}\n`);
      if (out !== undefined) {
        appendFileSync(`${out}/notes/${VARIANT}/seed-${String(seed)}-${ground.replace(" ", "-")}.txt`, `${JSON.stringify(outcome)}\n${story.join("\n")}\n`);
        appendFileSync(`${out}/notes/${VARIANT}/verdicts.jsonl`, `${JSON.stringify(outcome)}\n`);
      }
    }
    process.stdout.write(`unplanned ${JSON.stringify(Object.fromEntries(unplanned))}\n`);
    expect(outcomes.length).toBeGreaterThan(0);
  }, 2_400_000);
});
