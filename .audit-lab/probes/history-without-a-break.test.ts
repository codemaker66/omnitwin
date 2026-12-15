import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { beginActionLogForConfig, closeLayout, isEditorGestureActive, placedObjectToEditor, setEditorAutosaveRequester, setEditorConflictPolicy, useEditorStore } from "../editor-store.js";
import { useActionLogStore } from "../action-log-store.js";
import { resetActionLogSyncForTests } from "../action-log-sync.js";
import { useSelectionStore } from "../selection-store.js";
import { watchPlannerPageLeave } from "../../components/editor/EditorBridge.js";
import { getCatalogueItem } from "../../lib/catalogue.js";
import { ApiError } from "../../api/client.js";
import { authBatchSave, getConfig, type BatchObjectInput, type Configuration, type PlacedObject } from "../../api/configurations.js";
import { postActionBatch } from "../../api/action-log.js";

// Measuring only, never kept. Generated sessions as a planner has them:
// saves take time to be answered and go on their own a moment after each
// change, an edit goes on while one is out, a colleague saves the same
// layout, a save meets theirs, and the page is hidden and comes back.
//
// The judge does not only compare the last picture. It follows every piece
// through the history: each entry must start from where the history left the
// piece, and so must every value a colleague's change replaced. A change the
// history never heard of breaks that chain even when something later covers it.

vi.mock("../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/configurations.js")>(),
  getConfig: vi.fn(),
  getPublicConfig: vi.fn(),
  createPublicConfig: vi.fn(),
  authBatchSave: vi.fn(),
  publicBatchSave: vi.fn(),
  updatePublicThumbnail: vi.fn(),
  claimConfig: vi.fn(),
  patchConfigMetadata: vi.fn(),
  submitGuestEnquiry: vi.fn(),
}));
vi.mock("../../api/spaces.js", () => ({
  listVenues: vi.fn(),
  listSpaces: vi.fn(),
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));
vi.mock("../../api/action-log.js", () => ({
  getActionLog: vi.fn(),
  postActionBatch: vi.fn((_layout: string, batch: { readonly actions: readonly unknown[] }) =>
    Promise.resolve({ accepted: batch.actions.length, duplicates: 0 })),
}));
vi.mock("../../lib/anonymous-planner-draft.js", () => ({
  persistAnonymousPlannerDraft: vi.fn(() => false),
  readAnonymousPlannerDraft: vi.fn(() => null),
  plannerDraftBaseObjects: vi.fn(() => null),
  discardPlannerDraft: vi.fn(),
}));

const SESSIONS_ALONE = 150;
const SESSIONS_SHARED = 250;
const THINGS_DONE = 120;
const LAYOUT = "00000000-0000-4000-8000-0000000000e2";
const TABLE = ((): string => {
  const item = getCatalogueItem("round-table-6ft");
  if (item === undefined) throw new Error("the catalogue has no round table");
  return item.id;
})();
const WORDS = ["Table", "5,", "seat", "4:", "severe", "peanut", "allergy"] as const;
const KEYS = ["positionX", "positionY", "positionZ", "rotationY", "scale", "notes"] as const;

type Fields = Readonly<Record<string, unknown>>;
type Bag = Readonly<Record<string, unknown>>;

const store = (): ReturnType<typeof useEditorStore.getState> => useEditorStore.getState();
const entries = (): ReturnType<typeof useActionLogStore.getState>["entries"] => useActionLogStore.getState().entries;
const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
const wait = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); };
const short = (id: string): string => id.slice(-4);
const same = (a: unknown, b: unknown): boolean => a === b || ((a ?? "") === "" && (b ?? "") === "");
const fieldsOf = (piece: object): Fields => Object.fromEntries(KEYS.map((key) => [key, (piece as Bag)[key]]));
const differingKey = (a: Fields, b: Fields): string | undefined => KEYS.find((key) => !same(a[key], b[key]));

/** Mulberry32, so a session can be run again from its seed. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const OPENED: readonly PlacedObject[] = Array.from({ length: 5 }, (_, n) => ({
  id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`, configurationId: LAYOUT, assetDefinitionId: TABLE,
  positionX: String(n * 2 - 4), positionY: "0", positionZ: n % 2 === 0 ? "-2" : "2", rotationX: "0", rotationY: "0", rotationZ: "0",
  scale: "1", sortOrder: 0, metadata: null }));

function toPlaced(sent: BatchObjectInput, id: string): PlacedObject {
  return { id, configurationId: LAYOUT, assetDefinitionId: sent.assetDefinitionId, positionX: String(sent.positionX),
    positionY: String(sent.positionY), positionZ: String(sent.positionZ), rotationX: String(sent.rotationX),
    rotationY: String(sent.rotationY), rotationZ: String(sent.rotationZ), scale: String(sent.scale), sortOrder: sent.sortOrder,
    metadata: sent.metadata ?? null };
}

/** The stand-in server: one layout, one revision number, answers after a while. */
const server = { revision: 3, pieces: new Map<string, PlacedObject>(), latency: (): number => 100 };

function serverCopy(): Configuration {
  return { id: LAYOUT, spaceId: "00000000-0000-4000-8000-000000000051", venueId: "00000000-0000-4000-8000-0000000000a1", userId: null,
    name: "Dinner", isPublicPreview: false, revision: server.revision, objects: [...server.pieces.values()] };
}

/** A change on screen this planner did not make, and what their undo forgot with it. */
interface Outside {
  /** How many entries the history held then. */
  readonly at: number;
  readonly held: boolean;
  readonly how: string;
  readonly moves: readonly { readonly id: string; readonly from: Fields | null; readonly to: Fields | null }[];
  /** Pieces whose part left every step of the undo timeline, as they stand on screen after it. */
  readonly forgotten: readonly { readonly id: string; readonly now: Fields | null }[];
  readonly line: number;
}

/** What is being watched, for the session under way. */
const watch = { on: false, mine: false, outside: [] as Outside[], journal: [] as string[], entryLines: [] as number[], startedAt: 0 };

function note(text: string): void {
  watch.journal.push(`${String(Date.now() - watch.startedAt).padStart(6)} ms  ${text}`);
}

function outside(how: string, moves: Outside["moves"], forgotten: readonly string[]): void {
  const now = new Map(store().objects.map((object) => [object.id, fieldsOf(object)]));
  note(`${how}: ${[...moves.map((move) => `${short(move.id)} on screen to ${JSON.stringify(move.to?.["positionX"] ?? null)}`), ...forgotten.map((id) => `undo forgets ${short(id)}`)].join(", ")}`);
  watch.outside.push({ at: entries().length, held: isEditorGestureActive(), how, moves,
    forgotten: forgotten.map((id) => ({ id, now: now.get(id) ?? null })), line: watch.journal.length - 1 });
}

interface Patch { readonly id: string; readonly before: Bag; readonly after: Bag }
interface Delta {
  readonly added: readonly { readonly object: Bag & { readonly id: string } }[];
  readonly removed: readonly { readonly object: Bag & { readonly id: string } }[];
  readonly updated: readonly Patch[];
}
const deltaOf = (value: unknown): Delta => {
  const bag = (value ?? {}) as Partial<Delta>;
  return { added: bag.added ?? [], removed: bag.removed ?? [], updated: bag.updated ?? [] };
};
const without = (delta: Delta, ids: ReadonlySet<string>): Delta => ({
  added: delta.added.filter((placed) => !ids.has(placed.object.id)),
  removed: delta.removed.filter((placed) => !ids.has(placed.object.id)),
  updated: delta.updated.filter((patch) => !ids.has(patch.id)),
});
const empty = (delta: Delta): boolean => delta.added.length + delta.removed.length + delta.updated.length === 0;

interface Problem { readonly cause: string; readonly detail: string; readonly line: number }

const HELD = "while a drag is held: what it did to a piece a colleague then changed is not in the history";

/** Follows every piece through the history, a colleague's changes where they came, to what is on screen. */
function judge(said: ReturnType<typeof entries>, changes: readonly Outside[], screen: ReadonlyMap<string, Fields>, entryLines: readonly number[]): readonly Problem[] {
  const problems: Problem[] = [];
  const doc = new Map<string, Bag>(OPENED.map((piece) => [piece.id, fieldsOf(placedObjectToEditor(piece))]));
  let undo: { readonly forward: Delta; readonly back: Delta }[] = [];
  let redo: typeof undo = [];
  const apply = (delta: Delta, line: number, what: string): void => {
    for (const { object } of delta.removed) {
      const now = doc.get(object.id);
      if (now === undefined) problems.push({ cause: "an entry takes away a piece the history does not have", detail: `${what}: ${short(object.id)}`, line });
      else {
        const key = differingKey(now, fieldsOf(object));
        if (key !== undefined) problems.push({ cause: "a change before a removal is not in the history", detail: `${what}: ${short(object.id)} ${key} ${JSON.stringify(now[key])}, removed at ${JSON.stringify(object[key])}`, line });
      }
      doc.delete(object.id);
    }
    for (const { object } of delta.added) {
      if (doc.has(object.id)) problems.push({ cause: "an entry sets down a piece the history already has", detail: `${what}: ${short(object.id)}`, line });
      doc.set(object.id, { ...object });
    }
    for (const patch of delta.updated) {
      const now = doc.get(patch.id);
      if (now === undefined) { problems.push({ cause: "an entry changes a piece the history does not have", detail: `${what}: ${short(patch.id)}`, line }); continue; }
      for (const key of KEYS) {
        if (key in patch.before && !same(now[key], patch.before[key])) {
          problems.push({ cause: "a change before this one is not in the history", detail: `${what}: ${short(patch.id)} ${key} stood at ${JSON.stringify(now[key])}, the entry starts from ${JSON.stringify(patch.before[key])}`, line });
        }
      }
      doc.set(patch.id, { ...now, ...patch.after });
    }
  };
  const happen = (change: Outside): void => {
    for (const move of change.moves) {
      const now = doc.get(move.id);
      const key = now === undefined || move.from === null ? undefined : differingKey(now, move.from);
      if (key !== undefined) {
        problems.push({ cause: change.held ? HELD : `${change.how}: this planner's change it replaced is not in the history`,
          detail: `${short(move.id)} ${key} stood at ${JSON.stringify(now?.[key])}, on screen it was ${JSON.stringify(move.from?.[key])}`, line: change.line });
      }
      if (move.to === null) doc.delete(move.id); else doc.set(move.id, { ...(now ?? {}), ...move.to });
    }
    const ids = new Set(change.forgotten.map((piece) => piece.id));
    for (const { id, now } of change.forgotten) {
      const there = doc.get(id);
      const key = there === undefined || now === null ? undefined : differingKey(there, now);
      if (key !== undefined && now !== null) {
        problems.push({ cause: change.held ? HELD : `${change.how}: this planner's change stays on screen and is not in the history`,
          detail: `${short(id)} ${key} stands at ${JSON.stringify(there?.[key])}, on screen ${JSON.stringify(now[key])}`, line: change.line });
        doc.set(id, { ...there, ...now });
      }
    }
    if (ids.size > 0) {
      const forget = (steps: typeof undo): typeof undo => steps
        .map((step) => ({ forward: without(step.forward, ids), back: without(step.back, ids) }))
        .filter((step) => !(empty(step.forward) && empty(step.back)));
      undo = forget(undo);
      redo = forget(redo);
    }
  };

  let next = 0;
  const upTo = (count: number): void => { for (; next < changes.length && (changes[next]?.at ?? 0) <= count; next += 1) { const change = changes[next]; if (change !== undefined) happen(change); } };
  said.forEach((entry, index) => {
    upTo(index);
    const line = entryLines[index] ?? 0;
    const what = `entry ${String(index + 1)} (${entry.intent})`;
    if (entry.intent === "history.undo") {
      const step = undo.pop();
      if (step === undefined) { problems.push({ cause: "an undo with nothing to undo", detail: what, line }); return; }
      apply(step.back, line, what);
      redo.push(step);
    } else if (entry.intent === "history.redo") {
      const step = redo.pop();
      if (step === undefined) { problems.push({ cause: "a redo with nothing to redo", detail: what, line }); return; }
      apply(step.forward, line, what);
      undo.push(step);
    } else {
      const step = { forward: deltaOf(entry.payload), back: deltaOf(entry.inverse) };
      apply(step.forward, line, what);
      undo.push(step);
      redo = [];
    }
  });
  upTo(Number.POSITIVE_INFINITY);
  const last = watch.journal.length - 1;
  for (const [id, piece] of screen) {
    const there = doc.get(id);
    const key = there === undefined ? "the piece" : differingKey(there, piece);
    if (key !== undefined) problems.push({ cause: "at the end the history and the screen part", detail: `${short(id)} ${key}: history ${JSON.stringify(there?.[key])}, screen ${JSON.stringify(piece[key])}`, line: last });
  }
  for (const id of doc.keys()) if (!screen.has(id)) problems.push({ cause: "at the end the history has a piece the screen does not", detail: short(id), line: last });
  return problems;
}

interface Outcome {
  readonly problems: readonly Problem[];
  readonly journal: readonly string[];
  readonly entries: number;
  readonly outside: number;
  /** Entries never posted by the end, out of order, or posted more than once. */
  readonly unsent: number;
  readonly outOfOrder: boolean;
  readonly again: number;
  readonly unsettled: boolean;
}

let sceneIds = 0;

async function session(seed: number, shared: boolean): Promise<Outcome> {
  const random = seeded(seed);
  const among = <T,>(choices: readonly T[]): T => choices[Math.floor(random() * choices.length)] as T;
  const spot = (): number => Math.round(random() * 1600 - 800) / 100;

  watch.on = false;
  vi.clearAllTimers();
  store().reset();
  useSelectionStore.getState().clearSelection();
  useActionLogStore.getState().reset();
  resetActionLogSyncForTests();
  vi.mocked(postActionBatch).mockClear();
  const opened = OPENED.map(placedObjectToEditor);
  useEditorStore.setState({ configId: LAYOUT, spaceId: serverCopy().spaceId, venueId: serverCopy().venueId, configRevision: 3, isPublicPreview: false,
    objects: opened, baseObjects: opened, history: { past: [], future: [] }, selectedObjectId: null, isDirty: false, isSaving: false, isOnline: true,
    saveConflict: null, saveError: null, saveErrorCode: null });
  beginActionLogForConfig(LAYOUT);
  server.revision = 3;
  server.pieces = new Map(OPENED.map((piece) => [piece.id, piece]));
  const latencies = Array.from({ length: 64 }, () => among([30, 80, 150, 400, 1_200, 2_500]));
  let asked = 0;
  server.latency = () => latencies[asked++ % latencies.length] ?? 100;
  Object.assign(watch, { mine: false, outside: [], journal: [], entryLines: [], startedAt: Date.now() });
  setEditorConflictPolicy("rebase");

  // The planner's own autosave: 400 ms after a change beside a colleague, 3 s alone.
  let timer: ReturnType<typeof setTimeout> | null = null;
  const trySave = (): void => {
    timer = null;
    const now = store();
    if (now.isSaving) { timer = setTimeout(trySave, 400); return; }
    if (now.saveConflict !== null || !now.isDirty) return;
    note("a save goes");
    void now.saveToServer(true).then((saved) => { note(`the save is answered: ${String(saved)}, revision ${String(store().configRevision)}`); });
  };
  const planSave = (): void => { if (timer !== null) clearTimeout(timer); timer = setTimeout(trySave, shared ? 400 : 3_000); };
  setEditorAutosaveRequester(planSave);
  const stopWatchingThePage = watchPlannerPageLeave();
  watch.on = true;

  /** Something the planner does. */
  const act = (what: string, change: () => void): void => {
    note(what);
    watch.mine = true;
    try { change(); } finally { watch.mine = false; }
    if (store().isDirty && !isEditorGestureActive()) planSave();
  };
  const some = (): string | undefined => { const pieces = store().objects; return pieces[Math.floor(random() * pieces.length)]?.id; };
  const several = (): readonly string[] => {
    const pieces = store().objects;
    const from = Math.floor(random() * pieces.length);
    return [...new Set([0, 1, 2].slice(0, 2 + Math.floor(random() * 2)).map((n) => pieces[(from + n) % pieces.length]?.id ?? ""))].filter((id) => id !== "");
  };

  /** The colleague's editor has announced their save: this one reads the layout and takes it in. */
  const readTheirs = async (): Promise<void> => {
    await pause(60);
    const outcome = store().adoptServerConfiguration(serverCopy());
    if (outcome.status === "busy") setTimeout(() => { void readTheirs(); }, 250);
  };
  const colleague = (): void => {
    const ids = [...new Set([among(OPENED).id, ...(random() < 0.3 ? [among(OPENED).id] : [])])];
    const places = ids.map(() => ({ x: spot(), z: spot() }));
    // Their move can be seen here before their save: it takes back an unsaved move of this planner's made before it.
    // It may land while this planner holds a drag.
    const live = random() < 0.5;
    const landsAfter = among([0, 150, 600]);
    if (live) {
      setTimeout(() => {
        note(`the colleague moves ${ids.map(short).join(", ")}`);
        const now = store();
        const changedHere = ids.filter((id) => {
          const base = now.baseObjects.find((object) => object.id === id);
          const here = now.objects.find((object) => object.id === id);
          return base !== undefined && here !== undefined && differingKey(fieldsOf(base), fieldsOf(here)) !== undefined;
        });
        if (changedHere.length === 0 || now.saveConflict !== null) return;
        now.yieldObjectsToRemote(changedHere);
        outside("their later move", [], changedHere);
      }, landsAfter);
    }
    setTimeout(() => {
      ids.forEach((id, n) => {
        const piece = server.pieces.get(id);
        const place = places[n];
        if (piece !== undefined && place !== undefined) server.pieces.set(id, { ...piece, positionX: String(place.x), positionZ: String(place.z) });
      });
      server.revision += 1;
      note(`the colleague's save of ${ids.map(short).join(", ")} is revision ${String(server.revision)}`);
      setTimeout(() => { void readTheirs(); }, 40);
    }, landsAfter + (live ? 460 : 0));
  };

  for (let n = 0; n < THINGS_DONE; n += 1) {
    if (store().saveConflict !== null && !store().isSaving) {
      note("the planner keeps their own version");
      const kept = store().keepMine(true);
      await wait(6_000);
      await kept;
    }
    const roll = random();
    if (roll < 0.12) { const id = some(), x = spot(); if (id !== undefined) act(`moves ${short(id)} to ${String(x)}`, () => { store().updateObject(id, { positionX: x }); }); }
    else if (roll < 0.22) {
      const id = some(), times = 1 + Math.floor(random() * 4);
      for (let k = 0; id !== undefined && k < times; k += 1) {
        act(`nudges ${short(id)}`, () => { store().moveObjectsByDelta(new Set([id]), 0.25, 0); });
        await wait(among([60, 120, 300, 500]));
      }
    } else if (roll < 0.36) {
      const ids = several(), times = 1 + Math.floor(random() * 4);
      for (let k = 0; k < times; k += 1) {
        act(`nudges ${ids.map(short).join(" and ")}`, () => { store().moveObjectsByDelta(new Set(ids), 0.25, 0); });
        await wait(among([60, 120, 300, 500]));
      }
    } else if (roll < 0.5) {
      const ids = random() < 0.5 ? several() : [some() ?? ""].filter((id) => id !== "");
      const token = store().beginHistoryGesture();
      const undoneAt = random() < 0.15 ? 1 : -1;
      if (ids.length > 0 && token !== null) {
        note(`takes hold of ${ids.map(short).join(" and ")}`);
        const frames = 2 + Math.floor(random() * 4);
        for (let k = 0; k < frames; k += 1) {
          await wait(among([16, 16, 120, 450, 900]));
          const dx = among([1, -1, 0.5, 2]);
          act("drags", () => { store().moveObjectsByDelta(new Set(ids), dx, 0); });
          if (k === undoneAt) act("undoes while holding", () => { store().undo(); });
        }
      }
      if (token !== null) { store().endHistoryGesture(token); note("lets go"); }
    } else if (roll < 0.58) {
      const id = some();
      for (let k = 1; id !== undefined && k <= WORDS.length; k += 1) {
        act(`types on ${short(id)}`, () => { store().setObjectNotes(id, WORDS.slice(0, k).join(" ")); });
        await wait(among([60, 140, 400, 700, 950]));
      }
    } else if (roll < 0.64) act("sets a table down", () => { store().addObject(TABLE, spot(), 0, spot()); });
    else if (roll < 0.69) {
      const local = store().objects.filter((object) => object.id.startsWith("local-"));
      const id = local[Math.floor(random() * local.length)]?.id;
      if (id !== undefined) act(`takes ${short(id)} away`, () => { store().removeObject(id); });
    } else if (roll < 0.73) {
      const pieces = store().objects, model = pieces[0], moved = some(), x = spot();
      if (model !== undefined) act("lays out beside what stands", () => {
        store().replaceObjectsFromScene([...pieces.map((object) => (object.id === moved ? { ...object, positionZ: x } : object)),
          { ...model, id: `local-scene-${String(++sceneIds)}`, positionX: x, notes: "" }]);
      });
    } else if (roll < 0.81) act("undoes", () => { store().undo(); });
    else if (roll < 0.85) act("redoes", () => { store().redo(); });
    else if (roll < 0.88) { note("presses Save"); if (!store().isSaving && store().saveConflict === null) trySave(); }
    else if (roll < 0.9) { note("the page is left and comes back"); window.dispatchEvent(new Event("pagehide")); }
    else if (shared) colleague();
    await wait(among([0, 16, 120, 300, 450, 790, 810, 1_500]));
  }

  // Everything that can settle does: answers come, conflicts are decided, the last step closes.
  await wait(20_000);
  for (let tries = 0; tries < 5 && (store().saveConflict !== null || store().isDirty); tries += 1) {
    if (store().saveConflict !== null && !store().isSaving) { const kept = store().keepMine(true); await wait(6_000); await kept; } else planSave();
    await wait(8_000);
  }
  const unsettled = store().isDirty || store().saveConflict !== null;
  const said = entries();
  const screen = new Map(store().objects.map((object) => [object.id, fieldsOf(object)]));
  const changes = [...watch.outside];
  const lines = [...watch.entryLines];
  const problems = judge(said, changes, screen, lines);
  const posted = vi.mocked(postActionBatch).mock.calls.flatMap(([, batch]) => batch.actions.map((action) => action.id));
  const first = [...new Set(posted)];
  const ids = said.map((entry) => entry.id);
  watch.on = false;
  const journal = [...watch.journal];
  stopWatchingThePage();
  setEditorAutosaveRequester(null);
  closeLayout();
  await wait(50);
  return { problems, journal, entries: said.length, outside: changes.length, unsent: ids.filter((id) => !first.includes(id)).length,
    outOfOrder: first.join() !== ids.filter((id) => first.includes(id)).join(), again: posted.length - first.length, unsettled };
}

beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T10:00:00.000Z"));
  vi.mocked(getConfig).mockImplementation(async () => { await pause(50); return serverCopy(); });
  vi.mocked(authBatchSave).mockImplementation(async (_layout, batch, expected) => {
    // A new piece keeps the id the planner gave it: what its renaming does to the history is counted elsewhere.
    const local = store().objects.filter((object) => object.id.startsWith("local-")).map((object) => object.id);
    let taken = 0;
    const pieces = batch.map((sent) => toPlaced(sent, sent.id ?? local[taken++] ?? "local-unanswered"));
    const latency = server.latency();
    await pause(latency / 2);
    if (expected !== server.revision) {
      const current = server.revision;
      await pause(latency / 2);
      throw new ApiError(409, "Layout changed on the server.", "REVISION_CONFLICT", { expectedRevision: expected, currentRevision: current, changedBy: null, changedAt: null });
    }
    server.pieces = new Map(pieces.map((piece) => [piece.id, piece]));
    server.revision += 1;
    const answer = { revision: server.revision, objects: pieces };
    await pause(latency / 2);
    return answer;
  });
  // What the colleague's copies take from the undo timeline, seen from outside: the pieces they changed since this editor last agreed with the server.
  const adopt = store().adoptServerConfiguration;
  useEditorStore.setState({ adoptServerConfiguration: (config, options) => {
    const before = new Map(store().baseObjects.map((object) => [object.id, fieldsOf(object)]));
    const outcome = adopt(config, options);
    if (watch.on && (outcome.status === "adopted" || outcome.status === "rebased")) {
      const theirs = (config.objects ?? []).map(placedObjectToEditor).filter((object) => {
        const base = before.get(object.id);
        return base === undefined || differingKey(base, fieldsOf(object)) !== undefined;
      }).map((object) => object.id);
      outside(`their save arrives (${outcome.status})`, [], theirs);
    }
    return outcome;
  } });
  useEditorStore.subscribe((state, previous) => {
    if (!watch.on || watch.mine || state.objects === previous.objects || state.configId !== LAYOUT || previous.configId !== LAYOUT) return;
    const before = new Map(previous.objects.map((object) => [object.id, fieldsOf(object)]));
    const after = new Map(state.objects.map((object) => [object.id, fieldsOf(object)]));
    const moves = [...new Set([...before.keys(), ...after.keys()])].flatMap((id) => {
      const from = before.get(id) ?? null, to = after.get(id) ?? null;
      return from !== null && to !== null && differingKey(from, to) === undefined ? [] : [{ id, from, to }];
    });
    if (moves.length > 0) outside("a colleague's change replaces", moves, []);
  });
  useActionLogStore.subscribe((state, previous) => {
    if (!watch.on) return;
    for (let n = previous.entries.length; n < state.entries.length; n += 1) {
      const entry = state.entries[n];
      if (entry === undefined) continue;
      watch.entryLines[n] = watch.journal.length;
      const delta = deltaOf(entry.payload);
      note(`   history ${String(n + 1)}: ${entry.intent} ${[...delta.added.map((p) => `+${short(p.object.id)}`), ...delta.removed.map((p) => `-${short(p.object.id)}`), ...delta.updated.map((p) => short(p.id))].join(" ")}`);
    }
  });
});

afterAll(() => {
  setEditorConflictPolicy("report");
  vi.useRealTimers();
});

describe("the change history as one unbroken chain", () => {
  it("holds every change of a planner's, alone and beside a colleague", async () => {
    const causes = new Map<string, { sessions: number; seed: number; detail: string; around: readonly string[] }>();
    const totals = { entries: 0, outside: 0, unsent: 0, outOfOrder: 0, again: 0, unsettled: 0, broken: 0 };
    const seeds = [...Array.from({ length: SESSIONS_ALONE }, (_, n) => ({ seed: n + 1, shared: false })),
      ...Array.from({ length: SESSIONS_SHARED }, (_, n) => ({ seed: 10_001 + n, shared: true }))];
    for (const { seed, shared } of seeds) {
      const outcome = await session(seed, shared);
      totals.entries += outcome.entries;
      totals.outside += outcome.outside;
      totals.unsent += outcome.unsent;
      totals.again += outcome.again;
      totals.outOfOrder += outcome.outOfOrder ? 1 : 0;
      totals.unsettled += outcome.unsettled ? 1 : 0;
      totals.broken += outcome.problems.length > 0 ? 1 : 0;
      for (const cause of new Set(outcome.problems.map((problem) => problem.cause))) {
        const known = causes.get(cause);
        if (known !== undefined) { known.sessions += 1; continue; }
        const problem = outcome.problems.find((candidate) => candidate.cause === cause);
        const line = problem?.line ?? 0;
        causes.set(cause, { sessions: 1, seed, detail: problem?.detail ?? "", around: outcome.journal.slice(Math.max(0, line - 18), line + 3) });
      }
    }
    console.log(`${String(SESSIONS_ALONE)} sessions alone and ${String(SESSIONS_SHARED)} beside a colleague, ${String(THINGS_DONE)} things done in each: ${JSON.stringify(totals)}`);
    for (const [cause, found] of causes) {
      console.log(`${String(found.sessions)} sessions: ${cause}\n  first in seed ${String(found.seed)}: ${found.detail}\n${found.around.map((line) => `    ${line}`).join("\n")}`);
    }
    const counted = Object.fromEntries([...causes].filter(([cause]) => cause !== HELD).map(([cause, found]) => [cause, found.sessions]));
    expect({ counted, unsent: totals.unsent, outOfOrder: totals.outOfOrder }).toEqual({ counted: {}, unsent: 0, outOfOrder: 0 });
  }, 900_000);
});
