import { appendFileSync, mkdirSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EditorObject } from "../../../stores/editor-store.js";
import { signedInPlannerDraftKey } from "../../anonymous-planner-draft.js";
import {
  CONFIG, Planner, ROUND_TABLE, StandInServer, loadPlannerPage, until, type PlannerModules, type SaveFate,
} from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// Generated sessions of two people on one layout, while answers are lost
// often, rooms drop, a page is reloaded and a question is answered either way.
// Both place, move, dress, take away, undo and redo, their own tables and each
// other's, on ground of their own or on one grid of spots.
//
// The rule, for every session, asked or not: a table is where the last person
// who touched it left it, once, or gone because someone took it away. "Where
// they left it" is read from that person's own screen just after their act;
// "Keep mine" is an act of the chooser's on every table, "Show their version"
// gives up the chooser's unsaved acts. Now and then another layout takes the id
// of a table taken away here, so that bringing it back needs a new one.
//
// A table only one person acted on is held to that rule, and no table may ever
// stand twice, whoever acted on it. Two people's acts on one table meet in the
// product's merge, which takes the later save, not the later act: such a table
// may end as either of them left it last, whole, and never in a way neither
// did. Told beside it: the tables whose last act no save ever stored (a
// colleague's live change can take its place on screen first), and the tables
// that changed on a person's screen while a question waited for their answer.
//
// No save may name a row twice, by its id and by its identity: the API would
// take the last entry, and the planner reads every copy before it sends again.
// And every session ends settled: on both pages nothing waits to be saved,
// nobody is being asked, and the revision held is the one stored.
//
// A share of the moves go as a drag on the page goes: every piece the scene
// shows rebuilt through the bridge and handed to the store whole. They take
// dice of their own, and only while no live drawing is shown (the scene then
// holds the document's pieces in the document's order), so the sessions' choices
// stay as they were; at least one session in five makes one.
//
// Every save the stand-in refuses fails with one of three messages. Any other
// failure the planner reports, and any error thrown while a copy of the layout
// is taken in (the live room's reader catches those without a word), is a fault
// of the planner's own, and fails the sessions even when every table ends right.
//
// A page reloaded as its link drops cannot read the layout: it says "Layout
// could not be loaded" and shows no planner, so its person does nothing there
// but reload it once their link is up, and the work this device kept comes
// back then. Nobody presses that screen's one button, which starts another
// draft and leaves the layout: these sessions are about this one.
//
// Not here: a note, and a guest whose notes are hidden from their own browser.
// Those are named cases, in editor-store-guest-notes.test.ts and the suites
// beside it. "Show their version" pressed while the person's own link is down
// cannot read that version: the question stays, with their work, until they
// answer it again, and the rule holds for the answer that is taken.
// ---------------------------------------------------------------------------

const SESSIONS = Number(process.env["LAB_SESSIONS"] ?? "40");
/**
 * Sessions that once ended wrong, run every time: two people each brought the same removed table back, one with Undo
 * and one with "Keep mine", and two stood (417); a save named by id and by identity a table taken away and brought back
 * while a colleague changed it (557); two people each brought back a removed table whose id another layout had taken,
 * each page gave the id up for a random one of its own, and two stood (398, 1761, 1882, 2629) or one stood where
 * neither had left it (5284); a page reloaded as its link dropped could not load the layout, and the person went on
 * placing tables on it, which no person can (4540, 6001, 8538); a person took away a table a colleague had changed
 * live, and the next copy taken in brought it back, so it ended as neither left it (1951, 2679, 3446, 5486) or, put
 * back again by Undo, stood twice in one save (3552, 6888, 8779, 9952); a person chose "Show their version" and the
 * work they gave up came back with a copy taken in while that version was read (3063, 5126, 7757); a save was stored
 * with its answer lost, the person undid what it stored (a placing, a dressing) and reloaded, and what they had undone
 * stood again (3748, 4920, 5062, 7940).
 */
const ONCE_WRONG: readonly { readonly seed: number; readonly ground: Ground }[] = [
  { seed: 417, ground: "one grid" }, { seed: 557, ground: "one grid" },
  { seed: 398, ground: "own ground" }, { seed: 1761, ground: "one grid" }, { seed: 1882, ground: "one grid" },
  { seed: 2629, ground: "one grid" }, { seed: 5284, ground: "one grid" },
  { seed: 4540, ground: "own ground" }, { seed: 6001, ground: "one grid" }, { seed: 8538, ground: "one grid" },
  { seed: 1951, ground: "own ground" }, { seed: 2679, ground: "one grid" }, { seed: 3446, ground: "one grid" },
  { seed: 5486, ground: "own ground" }, { seed: 3552, ground: "one grid" }, { seed: 6888, ground: "own ground" },
  { seed: 8779, ground: "own ground" }, { seed: 9952, ground: "one grid" },
  { seed: 3063, ground: "one grid" }, { seed: 5126, ground: "one grid" }, { seed: 7757, ground: "own ground" },
  { seed: 3748, ground: "one grid" }, { seed: 4920, ground: "one grid" }, { seed: 5062, ground: "one grid" },
  { seed: 7940, ground: "one grid" },
];
const ACTIVE_MS = 25_000;
const VARIANT = process.env["LAB_VARIANT"] ?? "unnamed";
const OLD_API = process.env["LAB_OLD_API"] === "1";
const PEOPLE = [{ userId: "planner-a", name: "A" }, { userId: "planner-b", name: "B" }];
type Ground = "own ground" | "one grid";
const GRID = [10, 12, 14, 16].flatMap((x) => [10, 12].map((z) => ({ x, z })));
const OWN_GROUND = [GRID.filter((spot) => spot.x <= 12), GRID.filter((spot) => spot.x >= 14)];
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
  /** When the last act on it was. */
  atMs: number;
  /** How each person who acted on it left it last. */
  readonly lefts: Map<number, Left>;
}

type Failure = "gone" | "back" | "twice" | "elsewhere" | "stray";

interface Outcome {
  readonly seed: number;
  readonly ground: Ground;
  readonly asked: boolean;
  readonly reloaded: boolean;
  readonly storedUnheard: number;
  /** Saves refused for an id another layout has taken. */
  readonly refusedIdentities: number;
  /** Rows a save named more than once. */
  readonly namedTwice: number;
  /** Failures on tables only one person acted on, and every table stored twice, whoever acted on it. */
  readonly own: readonly string[];
  /** Tables both acted on that did not end as the last act left them. */
  readonly shared: readonly string[];
  /** Of those, the ones that ended as neither of them had left it. */
  readonly nobodys: readonly string[];
  /** Of those, the ones whose last act no save stored after it was made. */
  readonly neverSaved: readonly string[];
  /** Tables that changed on the screen of a person who was being asked which version to keep. */
  readonly changedWhileAsked: readonly string[];
  /** Rows no table of anyone's accounts for. */
  readonly strays: number;
  readonly unsettled: boolean;
  /** Moves made as a drag on the page makes them: every piece rebuilt through the scene bridge. */
  readonly sceneMoves: number;
}

function sameAsLeft(row: EditorObject, left: EditorObject): boolean {
  return Math.abs(row.positionX - left.positionX) < 0.001 && Math.abs(row.positionZ - left.positionZ) < 0.001
    && (row.centerpiece ?? null) === (left.centerpiece ?? null) && row.notes === left.notes;
}

/** The same table, gone for both or standing alike. */
function alike(one: EditorObject | null, other: EditorObject | null): boolean {
  return one === null || other === null ? one === other : sameAsLeft(one, other);
}

async function session(seed: number, ground: Ground): Promise<{ readonly outcome: Outcome; readonly story: readonly string[] }> {
  const random = seeded(seed * 7 + (ground === "one grid" ? 1 : 0));
  const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
  // Whether a move goes as the page's drags go, through the scene: dice of its own, so the session's choices stay as they were.
  const sceneDice = seeded(seed * 17 + (ground === "one grid" ? 9 : 4));
  let sceneMoves = 0;
  const server = new StandInServer({
    knowsIdentities: !OLD_API,
    timing: { commitMs: between(20, 120), answerMs: between(1, 60), announceMs: 0, readMs: between(40, 250) },
  });
  const down = new Set<string>();
  let settling = false;
  let startMs = Date.now();
  const story: string[] = [];
  const say = (line: string): void => { story.push(`${((Date.now() - startMs) / 1000).toFixed(2)} s ${line}`); };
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
  vi.stubGlobal("fetch", server.fetch);
  const desks = PEOPLE.map((person, index) => new Planner(pages[index] ?? pages[0] as PlannerModules, person, server));
  for (const desk of desks) desk.open();
  await vi.advanceTimersByTimeAsync(3_000);
  startMs = Date.now();

  // Ids of tables taken away that another layout takes: rolled apart from the session's own dice, which stay as they were.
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

  // What each person saw as they began to be asked which version to keep, until they answer.
  const seenWhenAsked = new Map<number, readonly EditorObject[]>();
  const watching = desks.map((desk, person) => desk.page.store.useEditorStore.subscribe((state, previous) => {
    if (state.saveConflict !== null && previous.saveConflict === null) seenWhenAsked.set(person, state.objects);
    else if (state.saveConflict === null) seenWhenAsked.delete(person);
  }));
  const changedWhileAsked: string[] = [];

  // Every id a table has gone by (a row's, or a page's own), to the table it is.
  const tables = new Map<string, Expected>();
  const tableOf = new Map<string, string>();
  const scoped = (person: number, id: string): string => (id.startsWith("local-") ? `${String(person)}:${id}` : id);
  for (const row of server.rows) {
    tables.set(row.id, { state: desks[0]?.page.store.placedObjectToEditor(row) ?? null, actors: new Set(), last: -1, atMs: -1, lefts: new Map() });
    tableOf.set(row.id, row.id);
  }
  /**
   * One table known by two names: a colleague acted on its row before its author's page had learned the row's id.
   * The later act on it stands, and both people have acted on it.
   */
  const join = (into: string, from: string): void => {
    const kept = tables.get(into);
    const other = tables.get(from);
    if (into === from || kept === undefined || other === undefined) return;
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
  /**
   * Follows each id a page has renamed (an answer, an identity found, "Keep mine") to its table, and each identity
   * its unanswered pieces were sent under, as the work kept on its device says: the row stored under one is that piece.
   */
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
      if (known === undefined) tableOf.set(identity, table);
      else if (known !== table) join(table, known);
    }
    for (const id of [...tableOf.keys()]) {
      if (id.includes(":") && !id.startsWith(`${String(person)}:`)) continue;
      const table = tableOf.get(id);
      const raw = id.includes(":") ? id.slice(id.indexOf(":") + 1) : id;
      const now = desk.page.store.currentPieceId(raw);
      if (table === undefined || now === raw) continue;
      const known = tableOf.get(scoped(person, now));
      if (known === undefined) tableOf.set(scoped(person, now), table);
      else if (known !== table) join(table, known);
    }
  };
  /** Records what the person's act did on their own screen, the step being undo or redo when named. */
  const act = (person: number, run: () => void, step?: "undo" | "redo"): void => {
    const desk = desks[person];
    if (desk === undefined) return;
    learn(person);
    const before = new Map(desk.state.objects.map((object) => [object.id, object]));
    const entry = step === "undo" ? desk.state.history.past.at(-1) : step === "redo" ? desk.state.history.future.at(-1) : undefined;
    const coming = (step === "undo" ? entry?.removed : entry?.added)?.map((placed) => placed.object.id) ?? [];
    run();
    const after = desk.state.objects;
    const afterIds = new Set(after.map((object) => object.id));
    // A row a step brought back under a fresh local id is that row.
    const fresh = after.filter((object) => !before.has(object.id) && !tableOf.has(scoped(person, object.id)));
    const healedFrom = coming.filter((id) => !afterIds.has(id));
    if (fresh.length === 1 && healedFrom.length === 1) {
      const from = tableOf.get(scoped(person, healedFrom[0] ?? ""));
      if (from !== undefined) tableOf.set(scoped(person, fresh[0]?.id ?? ""), from);
    }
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
    };
    for (const object of after) {
      const prior = before.get(object.id);
      if (prior === undefined || !desk.page.liveDocument.sameObjectState(prior, object)) touch(object.id, object);
    }
    for (const id of before.keys()) if (!afterIds.has(id)) touch(id, null);
  };
  /** "Keep mine": the chooser's screen is their act on every table; "Show their version" gives up their unsaved acts. */
  const answer = (person: number, keep: boolean): void => {
    const desk = desks[person];
    if (desk === undefined || desk.state.saveConflict === null) return;
    asked = true;
    learn(person);
    const seen = seenWhenAsked.get(person);
    // Counted once a question: an answer that fails leaves the same question standing.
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
      say(`${PEOPLE[person]?.name ?? ""} keeps theirs`);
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
  /** A page that could not load the layout shows no planner: its person reloads it, once their link is up. */
  const reloadAgain = (person: number): void => {
    const desk = desks[person];
    if (desk === undefined || reopening.has(person) || desk.state.configId !== null || down.has(desk.person.userId)) return;
    // The stand-in refuses a read only while the person's link is down: any other reason is the planner's own fault.
    if (desk.state.error !== PLANNED_READ_FAILURE) console.error(`the layout could not be loaded: ${desk.state.error ?? "no reason given"}`);
    say(`${desk.person.name}'s page could not load the layout, and is reloaded again`);
    learn(person);
    reopening.add(person);
    void desk.reopen().finally(() => { reopening.delete(person); learn(person); });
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
      if (desk.state.configId === null) {
        reloadAgain(person);
        return;
      }
      if (desk.state.saveConflict !== null) {
        const keep = random() < 0.7;
        answer(person, keep);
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
        // Through the scene when no live drawing is shown: then the scene holds the document's pieces in its order.
        const viaScene = sceneDice() < 0.4 && desk.page.liveStore.useLayoutLiveStore.getState().overlay.size === 0;
        act(person, () => {
          if (viaScene) {
            sceneMoves += 1;
            desk.moveThroughScene(chosen.id, { positionX: spot.x, positionZ: spot.z });
            return;
          }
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
        say(`${name}'s page reloads`);
        learn(person);
        reopening.add(person);
        void desk.reopen().finally(() => { reopening.delete(person); learn(person); });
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
  // Every link healthy; each question answered; the work goes.
  settling = true;
  down.clear();
  const from = Math.max(ACTIVE_MS, Date.now() - startMs);
  for (const desk of desks) server.dropRoom(desk.person.userId);
  await until(startMs, from + 100);
  for (const desk of desks) server.restoreRoom(desk.person.userId);
  desks.forEach((_, person) => { reloadAgain(person); });
  for (let round = 0; round < 4; round += 1) {
    await until(startMs, from + 8_000 + round * 15_000);
    desks.forEach((_, person) => { answer(person, random() < 0.7); });
    for (const [person, desk] of desks.entries()) {
      await until(startMs, from + 12_000 + person * 2_000 + round * 15_000);
      learn(person);
      void desk.page.bridge.flushAutoSave();
    }
  }
  await until(startMs, from + 90_000);
  desks.forEach((_, person) => { learn(person); });

  // The verdict, table by table.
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
  /** Whether a save made after this moment stored the table just so. */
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
    sceneMoves,
  };
  say(`verdict ${JSON.stringify({ own, shared, nobodys, neverSaved, changedWhileAsked })}`);
  for (const stop of watching) stop();
  for (const desk of desks) desk.close();
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  return { outcome, story };
}

beforeAll(async () => { pages = [await loadPlannerPage(), await loadPlannerPage()]; }, 180_000);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** What a load says when the stand-in refuses its read, the only way it refuses one. */
const PLANNED_READ_FAILURE = "Service unavailable";

/** What the planner says of a save the stand-in refused, cut off or answered for a gateway (the only ways it fails one). */
const PLANNED_FAILURE = /save failed: (Network error|Service unavailable|Request failed \(HTTP 502\))/u;

describe(`two people on one layout while answers are lost, on ${VARIANT}`, () => {
  it("leaves every table where the last person who touched it left it, once, or gone because someone took it away", async () => {
    vi.useFakeTimers();
    localStorage.clear();
    const unplanned = new Map<string, number>();
    vi.spyOn(console, "error").mockImplementation((...said: readonly unknown[]) => {
      const line = said.map((one) => (one instanceof Error ? `${one.name}: ${one.message}` : typeof one === "string" ? one : "")).join(" ").trim();
      if (!PLANNED_FAILURE.test(line)) unplanned.set(line, (unplanned.get(line) ?? 0) + 1);
    });
    for (const page of pages) {
      const { useEditorStore } = page.store;
      const takeIn = useEditorStore.getState().adoptServerConfiguration;
      useEditorStore.setState({
        adoptServerConfiguration: (config, options) => {
          try {
            return takeIn(config, options);
          } catch (error) {
            const line = `taking a copy in: ${error instanceof Error ? `${error.name}: ${error.message}` : "not an Error"}`;
            unplanned.set(line, (unplanned.get(line) ?? 0) + 1);
            throw error;
          }
        },
      });
    }
    const outcomes: Outcome[] = [];
    const stories: string[] = [];
    const besides: string[] = [];
    const runs = [
      ...Array.from({ length: SESSIONS }, (_, index) => index + 1)
        .flatMap((seed) => (["own ground", "one grid"] as const).map((ground) => ({ seed, ground }))),
      ...ONCE_WRONG.filter(({ seed }) => seed > SESSIONS),
    ];
    for (const { seed, ground } of runs) {
      localStorage.clear();
      const { outcome, story } = await session(seed, ground);
      outcomes.push(outcome);
      const told = `${JSON.stringify(outcome)}\n${story.join("\n")}`;
      if (outcome.own.length + outcome.nobodys.length + outcome.strays + outcome.namedTwice > 0 || outcome.unsettled) {
        if (stories.length < 40) stories.push(told);
      } else if (outcome.neverSaved.length + outcome.changedWhileAsked.length > 0 && besides.length < 10) besides.push(told);
    }
    const count = (found: (outcome: Outcome) => boolean): { count: number; firstSeeds: string[] } => {
      const hits = outcomes.filter(found);
      return { count: hits.length, firstSeeds: hits.slice(0, 10).map((outcome) => `${String(outcome.seed)} ${outcome.ground}`) };
    };
    const kinds = (list: (outcome: Outcome) => readonly string[]): Record<string, number> => {
      const tally: Record<string, number> = {};
      for (const outcome of outcomes) for (const line of list(outcome)) {
        const kind = line.split(" ")[0] ?? "";
        tally[kind] = (tally[kind] ?? 0) + 1;
      }
      return tally;
    };
    const summary = {
      variant: VARIANT, sessions: outcomes.length,
      asked: count((one) => one.asked).count, reloaded: count((one) => one.reloaded).count,
      storingUnheard: count((one) => one.storedUnheard > 0).count,
      refusedAnIdentity: count((one) => one.refusedIdentities > 0).count,
      sessionsNamingARowTwice: count((one) => one.namedTwice > 0),
      sessionsFailingOwnTables: count((one) => one.own.length > 0),
      sessionsWithAStray: count((one) => one.strays > 0),
      sessionsFailingSharedTables: count((one) => one.shared.length > 0),
      sessionsEndingAsNobodyLeftIt: count((one) => one.nobodys.length > 0),
      ownByKind: kinds((one) => one.own), sharedByKind: kinds((one) => one.shared), nobodysByKind: kinds((one) => one.nobodys),
      sessionsWithAnActNeverSaved: count((one) => one.neverSaved.length > 0), neverSavedByKind: kinds((one) => one.neverSaved),
      sessionsChangedWhileAsked: count((one) => one.changedWhileAsked.length > 0),
      sessionsWithASceneMove: count((one) => one.sceneMoves > 0).count,
      unsettled: count((one) => one.unsettled).count,
      unplannedFailures: Object.fromEntries([...unplanned].slice(0, 10)),
    };
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    const out = process.env["LAB_OUT"];
    if (out !== undefined) {
      mkdirSync(`${out}/notes`, { recursive: true });
      appendFileSync(`${out}/notes/identity-sessions-${VARIANT}.jsonl`, outcomes.map((outcome) => `${JSON.stringify(outcome)}\n`).join(""));
      appendFileSync(`${out}/notes/identity-stories-${VARIANT}.txt`, `${[...stories, ...besides].join("\n\n")}\n`);
    }
    expect({
      own: summary.sessionsFailingOwnTables.count, strays: summary.sessionsWithAStray.count,
      nobodys: summary.sessionsEndingAsNobodyLeftIt.count, namedTwice: summary.sessionsNamingARowTwice.count,
      unsettled: summary.unsettled, unplanned: [...unplanned.keys()],
      // At least one session in five moves a table through the scene, in a run long enough to say so.
      sceneMovesEnough: outcomes.length < 50 || summary.sessionsWithASceneMove >= Math.floor(outcomes.length / 5),
    }).toEqual({ own: 0, strays: 0, nobodys: 0, namedTwice: 0, unsettled: 0, unplanned: [], sceneMovesEnough: true });
  }, 2_400_000);
});

// ---------------------------------------------------------------------------
// Generated sessions of a moment the sessions above almost never meet, since
// their people act in single strokes and a colleague takes in a stored
// removal within one read of it: one person holds a table and moves it, while
// the other takes it away and puts it back with Undo as that removal is being
// saved, its answer coming or lost. A held table's page takes in nothing
// while it is held, so its person goes on moving a table that may be gone.
// Now and then the taker moves the table they put back, before or after the
// holder lets go, and drags another table meanwhile; the taker's drags go
// through the scene, every piece rebuilt, as the page's do, in at least one
// session in four. The table must stand once, where one of them left it last
// (a move of the taker's made after the holder's save was stored is the
// last; where the taker put it back, only if the holder was told it was
// removed), held once by each page's document throughout, the others as they
// were, and both pages must end settled. At least one session in ten
// must meet the moment itself: the putting-back page gives the table up live
// to its holder while the piece it put back stands for that row.
// ---------------------------------------------------------------------------

const HELD_SESSIONS = Number(process.env["LAB_HELD_SESSIONS"] ?? "20");

describe("one person holding a table while the other takes it away and puts it back", () => {
  it("leaves the table once, where one of them left it last, and both pages settled", async () => {
    vi.useFakeTimers();
    const [takerPage, holderPage] = pages;
    const [taking, holding] = PEOPLE;
    if (takerPage === undefined || holderPage === undefined || taking === undefined || holding === undefined) throw new Error("two pages");
    const failures: string[] = [];
    let met = 0;
    let metHere = false;
    let throughScene = 0;
    const giveUp = takerPage.store.useEditorStore.getState().yieldObjectsToRemote;
    takerPage.store.useEditorStore.setState({
      yieldObjectsToRemote: (ids) => {
        const kept: unknown = JSON.parse(localStorage.getItem(signedInPlannerDraftKey(taking.userId, CONFIG)) ?? "null");
        const pairs: unknown = typeof kept === "object" && kept !== null ? (kept as { identities?: unknown }).identities : undefined;
        const standing = new Set(takerPage.store.useEditorStore.getState().objects.map((object) => object.id));
        if (Array.isArray(pairs) && pairs.some((pair) => Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string"
          && standing.has(pair[0]) && ids.includes(pair[1]))) metHere = true;
        giveUp(ids);
      },
    });
    try {
      for (let seed = 1; seed <= HELD_SESSIONS; seed += 1) {
        localStorage.clear();
        metHere = false;
        const random = seeded(seed * 31 + 3);
        const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
        const server = new StandInServer({ timing: { commitMs: between(20, 120), answerMs: between(1, 60), announceMs: 0, readMs: between(40, 250) } });
        server.fate = (person): SaveFate => {
          const roll = random();
          if (person !== taking.userId) return "answered";
          return roll < 0.5 ? "answered" : roll < 0.7 ? "dropped-after-commit" : roll < 0.85 ? "gateway-after-commit" : "sent-twice-after-commit";
        };
        vi.stubGlobal("fetch", server.fetch);
        const taker = new Planner(takerPage, taking, server);
        const holder = new Planner(holderPage, holding, server);
        taker.open();
        holder.open();
        await vi.advanceTimersByTimeAsync(3_000);
        const startMs = Date.now();
        const held = server.rows[Math.floor(random() * server.rows.length)];
        const table = held?.id ?? "";
        const another = server.rows.find((row) => row.id !== table)?.id ?? "";
        let sceneMoves = 0;
        const across = Number(held?.positionX);
        // How many pieces either page's document held at once on the table's spot, and whether the holder was told it was removed.
        let mostOnOnePage = 0;
        let holderTold = false;
        const watching = [
          ...[taker, holder].map((desk) => desk.page.store.useEditorStore.subscribe((state) => {
            mostOnOnePage = Math.max(mostOnOnePage, state.objects.filter((object) => Math.abs(object.positionX - across) < 1e-6).length);
          })),
          holder.page.liveStore.useLayoutLiveStore.subscribe((state) => {
            if (state.notice?.text.startsWith("Someone else removed") === true) holderTold = true;
          }),
        ];
        let at = between(200, 1_000);
        await until(startMs, at);
        const token = holder.state.beginHistoryGesture();
        holder.state.updateObject(table, { positionZ: 3 });
        at += between(100, 600);
        await until(startMs, at);
        taker.takeAway(table);
        // The removal goes at the room's pace; the table comes back with Undo at about that moment.
        at += taker.page.live.CO_EDITING_AUTOSAVE_MS + between(-50, 150);
        await until(startMs, at);
        taker.state.undo();
        at += between(20, 300);
        await until(startMs, at);
        holder.state.updateObject(table, { positionZ: 5 });
        // The holder lets go a while later; now and then the taker moves the table they put back, before or after that,
        // and now and then drags another table meanwhile. The taker's drags go through the scene, as the page's do,
        // on dice of their own.
        const releaseAt = at + between(1_500, 3_000);
        const takerMoveAt = random() < 0.5 ? at + between(100, 4_500) : null;
        const sceneDice = seeded(seed * 37 + 11);
        const anotherAt = sceneDice() < 0.5 ? at + Math.round(50 + sceneDice() * 600) : null;
        const copyThroughScene = sceneDice() < 0.5;
        let takerMovedAt: number | null = null;
        let anotherMoved = false;
        const steps = [
          { at: releaseAt, kind: "release" as const },
          ...(takerMoveAt === null ? [] : [{ at: takerMoveAt, kind: "move the copy" as const }]),
          ...(anotherAt === null ? [] : [{ at: anotherAt, kind: "drag another" as const }]),
        ].sort((a, b) => a.at - b.at);
        for (const step of steps) {
          await until(startMs, step.at);
          if (step.kind === "release") {
            if (token !== null) holder.state.endHistoryGesture(token);
          } else if (step.kind === "drag another") {
            sceneMoves += 1;
            anotherMoved = true;
            taker.moveThroughScene(another, { positionZ: 7 });
          } else {
            const copy = taker.state.objects.find((object) => Math.abs(object.positionX - across) < 1e-6);
            if (copy === undefined) continue;
            takerMovedAt = Date.now();
            if (copyThroughScene) {
              sceneMoves += 1;
              taker.moveThroughScene(copy.id, { positionZ: 6 });
            } else {
              taker.move(copy.id, 6);
            }
          }
        }
        await until(startMs, Math.max(releaseAt, takerMoveAt ?? 0, anotherAt ?? 0) + 40_000);
        if (sceneMoves > 0) throughScene += 1;
        if (metHere) met += 1;
        const where = server.rows.filter((row) => row.id === table).map((row) => Number(row.positionZ));
        const others = server.rows.filter((row) => row.id !== table).map((row) => Number(row.positionZ));
        // The other tables as they were, but the one the taker dragged, where they left it.
        const othersRight = server.rows.filter((row) => row.id !== table)
          .every((row) => Number(row.positionZ) === (row.id === another && anotherMoved ? 7 : 1));
        const settled = [taker, holder].every((desk) => !desk.state.isDirty && desk.state.saveConflict === null && desk.state.configRevision === server.revision);
        const onEachPage = [taker, holder].map((desk) => desk.state.objects.filter((object) => object.id === table).length);
        // Where one of them left it last: the taker's move, made after the holder's save was stored, is the last; made
        // before, either may stand. The table where the taker put it back is right only if the holder was told it was removed.
        const holderSavedAt = server.commits.find((commit) => commit.by === holding.userId)?.atMs ?? null;
        const allowed = takerMovedAt !== null
          ? (holderSavedAt !== null && takerMovedAt > holderSavedAt ? [6] : [5, 6])
          : (holderTold ? [1, 5] : [5]);
        if (where.length !== 1 || !allowed.includes(where[0] ?? -1) || others.length !== 2 || !othersRight || !settled
          || onEachPage.some((count) => count !== 1) || mostOnOnePage > 1) {
          failures.push(`seed ${String(seed)}: ${JSON.stringify({ table, where, allowed, others, settled, onEachPage, mostOnOnePage, holderTold, takerMovedAt, holderSavedAt, met: metHere })}`);
        }
        for (const stop of watching.splice(0)) stop();
        taker.close();
        holder.close();
        await vi.advanceTimersByTimeAsync(1_000);
        vi.clearAllTimers();
      }
    } finally {
      takerPage.store.useEditorStore.setState({ yieldObjectsToRemote: giveUp });
    }
    process.stdout.write(`${JSON.stringify({ variant: VARIANT, heldSessions: HELD_SESSIONS, met, throughScene, failures: failures.length })}\n`);
    expect({ failures, metEnough: met >= Math.ceil(HELD_SESSIONS / 10), sceneEnough: throughScene >= Math.ceil(HELD_SESSIONS / 4) })
      .toEqual({ failures: [], metEnough: true, sceneEnough: true });
  }, 600_000);
});
