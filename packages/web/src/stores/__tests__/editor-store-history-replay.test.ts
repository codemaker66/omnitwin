import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Action } from "@omnitwin/types";
import {
  beginActionLogForConfig, closeLayout, editorToBatch, isEditorGestureActive, placedObjectToEditor, setEditorConflictPolicy, useEditorStore,
  type EditorObject,
} from "../editor-store.js";
import { useActionLogStore } from "../action-log-store.js";
import { useSelectionStore } from "../selection-store.js";
import { applyDelta, replayActions, ReplayDeltaSchema, type ReplayObject } from "../../lib/action-log-replay.js";
import { MAX_HISTORY_ENTRIES } from "../../lib/editor-history.js";
import { getCatalogueItem } from "../../lib/catalogue.js";
import type { AuditLogEntry } from "../../api/action-log.js";
import { ApiError } from "../../api/client.js";
import { authBatchSave, getConfig, type BatchObjectInput, type Configuration, type PlacedObject } from "../../api/configurations.js";

// ---------------------------------------------------------------------------
// The change history, replayed, gives the layout on screen. Seeded sequences
// of what a planner does (edits of one field and of several, held drags with
// pauses, nudges, a note typed across a save, pieces placed and removed, a
// room laid out over what stands, Undo and Redo, a drag out and back, saves,
// pauses shorter and longer than the coalescing window) run against the
// editor's store, long enough to pass the undo timeline's cap. When all is
// settled and the layout closed, what the store sent is replayed from the
// layout as it was opened, and must give the pieces as they stand.
//
// Most sequences have no one else in the layout and go through the
// repository's own replay (replayActions). The rest have a colleague change a
// piece now and then: as a live move, as a save of theirs taken in, or as a
// save of theirs that this planner's save meets and is laid over.
// replayActions has no notion of another person, so those replay each delta
// with the repository's applyDelta, the colleague's change applied where it
// came in the history's order (the pieces it changed on screen), and the
// replay's undo and redo stacks forget the pieces it took from this planner's
// undo as the planner's undo does: written here from the rule itself, every
// step loses its part for the piece and a step left with nothing goes.
//
// The last picture is not the only judge: a change that something later
// covered could vanish unseen. Every entry must start where the history left
// each piece it touches, and where a colleague's change came, the piece must
// stand in the history as it stood on screen. The one exception is the
// agreed one: a held drag's movement of a piece a colleague then moved is
// not in the history; such partings are counted, not failed.
//
// Saves change no undo step: the same sequences without their saves give the
// same timeline.
// ---------------------------------------------------------------------------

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
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));
vi.mock("../../api/action-log.js", () => ({
  postActionBatch: vi.fn((_layout: string, batch: { readonly actions: readonly unknown[] }) =>
    Promise.resolve({ accepted: batch.actions.length, duplicates: 0 })),
}));
vi.mock("../../lib/anonymous-planner-draft.js", () => ({
  persistAnonymousPlannerDraft: vi.fn(() => false),
  readAnonymousPlannerDraft: vi.fn(() => null),
  plannerDraftBaseObjects: vi.fn(() => null),
  discardPlannerDraft: vi.fn(),
}));

const LAYOUT = "00000000-0000-4000-8000-0000000000e1";
/** A round table, under the catalogue's id: the planner places a piece under it
 *  and a save sends it, so the server holds it and opens a layout with it. */
const TABLE = ((): string => {
  const item = getCatalogueItem("round-table-6ft");
  if (item === undefined) throw new Error("the catalogue has no round table");
  return item.id;
})();
const NOTE_WORDS = ["Table", "5,", "seat", "4:", "severe", "peanut", "allergy"] as const;
const SEQUENCE_LENGTH = 300;
const ALONE = 150;
const SHARED = 50;
const WITHOUT_SAVES = 60;

// Sequences that once parted, met in a run of many more: kept among the seeds
// whatever the counts above. A sequence depends only on its seed and on
// whether someone else is in the layout.
const ALONE_KEPT: readonly number[] = [268, 460, 2422, 2927];
const SHARED_KEPT: readonly number[] = [3529, 3563, 3664];

/** The kept seeds, then seeds counted up from `from`, until there are `count`. */
function seedsOf(count: number, kept: readonly number[], from: number): readonly number[] {
  const seeds = [...kept];
  for (let seed = from; seeds.length < count; seed += 1) if (!kept.includes(seed)) seeds.push(seed);
  return seeds.slice(0, count);
}

// Two ways a piece changes its id are not in the history, whatever is sent,
// and are left out here: a server that gives a new piece an id of its own
// (the history keeps the id the piece was placed under), and a saved piece
// removed, saved away and brought back with Undo, which returns under a new
// id. Each can be switched on to measure it.
const SERVER_ASSIGNS_IDS = false;
const REMOVES_SAVED_PIECES = false;
let serverIds = 0;

function wire(id: string, positionX: number, positionZ: number): PlacedObject {
  return { id, configurationId: LAYOUT, assetDefinitionId: TABLE, positionX: positionX.toFixed(2),
    positionY: "0", positionZ: positionZ.toFixed(2), rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null };
}

const OPENED: readonly PlacedObject[] = Array.from({ length: 6 }, (_, n) =>
  wire(`00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`, n * 2 - 5, n % 2 === 0 ? -2 : 2));

/** The pieces a save sent, as a server that keeps every row and its id answers them. */
function toPlaced(sent: BatchObjectInput, id: string): PlacedObject {
  return { id, configurationId: LAYOUT, assetDefinitionId: sent.assetDefinitionId, positionX: String(sent.positionX),
    positionY: String(sent.positionY), positionZ: String(sent.positionZ), rotationX: String(sent.rotationX),
    rotationY: String(sent.rotationY), rotationZ: String(sent.rotationZ), scale: String(sent.scale), sortOrder: sent.sortOrder,
    metadata: sent.metadata ?? null };
}

const store = (): ReturnType<typeof useEditorStore.getState> => useEditorStore.getState();

/** Mulberry32: a small seeded generator, so a failing sequence can be run again from its seed. */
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

type Op =
  | { readonly kind: "edit"; readonly r: number; readonly x: number }
  | { readonly kind: "edit-several"; readonly r: number; readonly x: number; readonly z: number; readonly turn: number }
  | { readonly kind: "nudge"; readonly r: number }
  | { readonly kind: "group-nudge"; readonly r: number }
  | {
    readonly kind: "drag"; readonly r: number; readonly group: boolean;
    readonly frames: readonly { readonly wait: number; readonly x: number; readonly z: number }[];
    /** Someone else changes a dragged piece before this frame (-1: no one does). */
    readonly theirsAt: number; readonly theirsX: number; readonly goOnWithIt: boolean;
  }
  | { readonly kind: "out-and-back"; readonly r: number }
  | { readonly kind: "type"; readonly r: number; readonly waits: readonly number[]; readonly saveAfter: number }
  | { readonly kind: "place"; readonly x: number; readonly z: number }
  | { readonly kind: "remove"; readonly r: number }
  | { readonly kind: "lay-out"; readonly r: number; readonly x: number; readonly adds: number }
  | { readonly kind: "undo" }
  | { readonly kind: "redo" }
  | { readonly kind: "save" }
  | { readonly kind: "pause"; readonly ms: number }
  | { readonly kind: "theirs"; readonly r: number; readonly x: number; readonly z: number; readonly how: Coming };

/** How a colleague's change comes to this planner. */
type Coming = "a live move" | "their save taken in" | "their save met by this planner's";

/** One sequence, every choice drawn from its seed before it runs. */
function script(seed: number, shared: boolean): readonly Op[] {
  const random = seeded(seed);
  // A second stream, so that the choices below the first are as they were.
  const aside = seeded(seed * 7919 + 17);
  const coming = (): Coming => {
    const roll = aside();
    return roll < 0.4 ? "a live move" : roll < 0.7 ? "their save taken in" : "their save met by this planner's";
  };
  const among = (choices: readonly number[]): number => choices[Math.floor(random() * choices.length)] ?? 0;
  const spot = (): number => Math.round(random() * 1600 - 800) / 100;
  const ops: Op[] = [];
  for (let n = 0; n < SEQUENCE_LENGTH; n += 1) {
    const roll = random();
    if (roll < 0.14) ops.push({ kind: "edit", r: random(), x: spot() });
    else if (roll < 0.2) ops.push({ kind: "edit-several", r: random(), x: spot(), z: spot(), turn: Math.round(random() * 314) / 100 });
    else if (roll < 0.25) ops.push({ kind: "nudge", r: random() });
    else if (roll < 0.28) ops.push({ kind: "group-nudge", r: random() });
    else if (roll < 0.38) {
      const frames = Array.from({ length: 2 + Math.floor(random() * 5) }, () => ({ wait: among([16, 16, 16, 120, 450, 900]), x: spot(), z: spot() }));
      const theirsAt = shared && random() < 0.3 ? Math.floor(random() * frames.length) : -1;
      ops.push({ kind: "drag", r: random(), group: random() < 0.4, frames, theirsAt, theirsX: spot(), goOnWithIt: random() < 0.5 });
    } else if (roll < 0.42) ops.push({ kind: "out-and-back", r: random() });
    else if (roll < 0.5) {
      const waits = NOTE_WORDS.map(() => among([60, 140, 400, 700, 950]));
      ops.push({ kind: "type", r: random(), waits, saveAfter: random() < 0.5 ? 1 + Math.floor(random() * (NOTE_WORDS.length - 1)) : -1 });
    } else if (roll < 0.57) ops.push({ kind: "place", x: spot(), z: spot() });
    else if (roll < 0.62) ops.push({ kind: "remove", r: random() });
    else if (roll < 0.66) ops.push({ kind: "lay-out", r: random(), x: spot(), adds: 1 + Math.floor(random() * 2) });
    else if (roll < 0.76) ops.push({ kind: "undo" });
    else if (roll < 0.81) ops.push({ kind: "redo" });
    else if (roll < 0.88) ops.push({ kind: "save" });
    else if (roll < 0.96 || !shared) ops.push({ kind: "pause", ms: among([100, 450, 790, 810, 1500]) });
    else ops.push({ kind: "theirs", r: random(), x: spot(), z: spot(), how: coming() });
  }
  return ops;
}

/** A colleague's change as this planner's editor took it in. */
interface Outside {
  /** How many entries the history held then. */
  readonly at: number;
  /** A drag of this planner's was held. */
  readonly held: boolean;
  readonly how: Coming;
  /** The pieces it changed on screen: as they stood before and after (null: not there). */
  readonly moves: readonly { readonly id: string; readonly from: ReplayObject | null; readonly to: ReplayObject | null }[];
  /** The pieces whose parts left this planner's undo, as they stand on screen after it. */
  readonly forgotten: readonly { readonly id: string; readonly now: ReplayObject | null }[];
}

interface Run {
  readonly sent: readonly Action[];
  readonly onScreen: readonly EditorObject[];
  readonly theirs: readonly Outside[];
  readonly timeline: unknown;
  /** The most steps the undo timeline held at once. */
  readonly peak: number;
}

const pick = <T,>(items: readonly T[], r: number): T | undefined => items[Math.floor(r * items.length)];

let sceneIds = 0;
/** The colleague's save the next save of this planner's meets, and what a read of the layout gives. */
let meeting: Configuration | null = null;
let serverCopy: Configuration | null = null;

async function run(ops: readonly Op[], options: { readonly saves: boolean }): Promise<Run> {
  meeting = null;
  serverCopy = null;
  store().reset();
  useSelectionStore.getState().clearSelection();
  useActionLogStore.getState().reset();
  const opened = OPENED.map(placedObjectToEditor);
  useEditorStore.setState({ configId: LAYOUT, configRevision: 3, isPublicPreview: false, objects: opened, baseObjects: opened,
    history: { past: [], future: [] }, selectedObjectId: null, isDirty: false });
  beginActionLogForConfig(LAYOUT);
  const theirs: Outside[] = [];
  const wait = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); };
  const save = async (): Promise<void> => { if (options.saves) await store().saveToServer(true); };
  const present = (): readonly EditorObject[] => store().objects;
  const screen = (): Map<string, ReplayObject> => new Map(present().map((object) => [object.id, { ...object }]));
  /** Records a colleague's change: what it did on screen and what it took from this planner's undo. */
  const record = (how: Coming, before: ReadonlyMap<string, ReplayObject>, forgotten: readonly string[], held: boolean): void => {
    const after = screen();
    const ids = [...new Set([...before.keys(), ...after.keys()])];
    const moves = ids
      .filter((id) => firstDifference(plain(before.get(id) ?? null), plain(after.get(id) ?? null), "") !== null)
      .map((id) => ({ id, from: before.get(id) ?? null, to: after.get(id) ?? null }));
    theirs.push({ at: useActionLogStore.getState().entries.length, held, how, moves,
      forgotten: forgotten.map((id) => ({ id, now: after.get(id) ?? null })) });
  };
  /** A colleague moves this piece live, and this planner's editor yields it to them. */
  const theirChange = (id: string, x: number, z: number): boolean => {
    const confirmed = store().baseObjects;
    const piece = confirmed.find((object) => object.id === id);
    if (piece === undefined) return false;
    const held = isEditorGestureActive();
    const before = screen();
    useEditorStore.setState({ baseObjects: confirmed.map((object) => (object.id === id ? { ...piece, positionX: x, positionZ: z } : object)) });
    store().yieldObjectsToRemote([id]);
    record("a live move", before, [id], held);
    return true;
  };
  /** A colleague saves this piece where they put it; this planner's editor takes their copy in, or meets it with a save. */
  const colleagueSaves = async (id: string, x: number, z: number, how: Coming): Promise<void> => {
    const base = store().baseObjects;
    if (!base.some((object) => object.id === id)) return;
    const copy: Configuration = { id: LAYOUT, spaceId: "00000000-0000-4000-8000-000000000051", venueId: "00000000-0000-4000-8000-0000000000a1",
      userId: null, name: "Dinner", isPublicPreview: false, revision: (store().configRevision ?? 3) + 1,
      objects: base.map((object) => toPlaced(editorToBatch(object.id === id ? { ...object, positionX: x, positionZ: z } : object), object.id)) };
    const theirCopy = new Map((copy.objects ?? []).map((wired) => [wired.id, placedObjectToEditor(wired)]));
    const forgotten = base.filter((object) => firstDifference(plain(object), plain(theirCopy.get(object.id) ?? null), "") !== null).map((object) => object.id);
    const before = screen();
    const meets = how === "their save met by this planner's" && options.saves && store().isDirty;
    if (meets) {
      serverCopy = copy;
      meeting = copy;
      await store().saveToServer(true);
      meeting = null;
    } else {
      const outcome = store().adoptServerConfiguration(copy);
      if (outcome.status !== "adopted" && outcome.status !== "rebased") return;
    }
    record(meets ? how : "their save taken in", before, forgotten, false);
  };
  /** Two pieces side by side in the layout, as a table and its chair are moved together. */
  const pair = (r: number): readonly string[] => {
    const pieces = present();
    const first = Math.floor(r * pieces.length);
    return pieces.length < 2 ? [] : [pieces[first]?.id ?? "", pieces[(first + 1) % pieces.length]?.id ?? ""];
  };

  let peak = 0;
  for (const op of ops) {
    peak = Math.max(peak, store().history.past.length);
    switch (op.kind) {
      case "edit": { const piece = pick(present(), op.r); if (piece !== undefined) store().updateObject(piece.id, { positionX: op.x }); break; }
      case "edit-several": {
        const piece = pick(present(), op.r);
        if (piece !== undefined) store().updateObject(piece.id, { positionX: op.x, positionZ: op.z, rotationY: op.turn });
        break;
      }
      case "nudge": { const piece = pick(present(), op.r); if (piece !== undefined) store().updateObject(piece.id, { positionX: piece.positionX + 0.25 }); break; }
      case "group-nudge": {
        const ids = pair(op.r);
        if (ids.length > 0) store().moveObjectsByDelta(new Set(ids), 0.25, 0);
        break;
      }
      case "drag": {
        const piece = pick(present(), op.r);
        if (piece === undefined) break;
        let dragged = op.group ? pair(op.r) : [piece.id];
        if (dragged.length === 0) break;
        const token = store().beginHistoryGesture();
        if (token === null) break;
        for (const [index, frame] of op.frames.entries()) {
          await wait(frame.wait);
          if (index === op.theirsAt) {
            const target = dragged.find((id) => store().baseObjects.some((object) => object.id === id));
            // The drag goes on with the piece they changed, or without it.
            if (target !== undefined && theirChange(target, op.theirsX, frame.z) && !op.goOnWithIt) {
              dragged = dragged.filter((id) => id !== target);
            }
          }
          if (dragged.length === 0) continue;
          if (op.group) {
            const lead = present().find((object) => object.id === dragged[0]);
            if (lead !== undefined) store().moveObjectsByDelta(new Set(dragged), frame.x - lead.positionX, frame.z - lead.positionZ);
          } else {
            store().updateObject(piece.id, { positionX: frame.x, positionZ: frame.z });
          }
        }
        store().endHistoryGesture(token);
        break;
      }
      case "out-and-back": {
        const piece = pick(present(), op.r);
        const token = store().beginHistoryGesture();
        if (piece === undefined || token === null) break;
        store().updateObject(piece.id, { positionX: piece.positionX + 1 });
        store().updateObject(piece.id, { positionX: piece.positionX });
        store().endHistoryGesture(token);
        break;
      }
      case "type": {
        const piece = pick(present(), op.r);
        if (piece === undefined) break;
        for (const [index, pause] of op.waits.entries()) {
          store().setObjectNotes(piece.id, NOTE_WORDS.slice(0, index + 1).join(" "));
          if (index + 1 === op.saveAfter) await save();
          await wait(pause);
        }
        break;
      }
      case "place": store().addObject(TABLE, op.x, 0, op.z); break;
      case "remove": {
        const piece = pick(present().filter((object) => REMOVES_SAVED_PIECES || object.id.startsWith("local-")), op.r);
        if (piece !== undefined) store().removeObject(piece.id);
        break;
      }
      case "lay-out": {
        const pieces = present();
        const taken = pick(pieces.filter((object) => REMOVES_SAVED_PIECES || object.id.startsWith("local-")), op.r);
        const moved = pick(pieces, 1 - op.r);
        const model = pieces[0] ?? placedObjectToEditor(wire("00000000-0000-4000-8000-0000000002ff", 0, 0));
        const added = Array.from({ length: op.adds }, (_, n) => ({ ...model, id: `local-scene-${String(++sceneIds)}`, positionX: op.x + n, notes: "" }));
        store().replaceObjectsFromScene([
          ...pieces.filter((object) => object.id !== taken?.id).map((object) => (object.id === moved?.id && object.id !== taken?.id ? { ...object, positionZ: op.x } : object)),
          ...added,
        ]);
        break;
      }
      case "undo": store().undo(); break;
      case "redo": store().redo(); break;
      case "save": await save(); break;
      case "pause": await wait(op.ms); break;
      case "theirs": {
        const piece = pick(store().baseObjects, op.r);
        if (piece === undefined) break;
        if (op.how === "a live move") theirChange(piece.id, op.x, op.z);
        else await colleagueSaves(piece.id, op.x, op.z, op.how);
        break;
      }
    }
  }

  // Everything that can be sent is sent: the coalescing window passes, and
  // the layout closes.
  await wait(2_000);
  const onScreen = present();
  const timeline = canonicalTimeline();
  closeLayout();
  await wait(10);
  return { sent: useActionLogStore.getState().entries, onScreen, theirs, timeline, peak };
}

/** The undo timeline with every id named by the order it first appears in. */
function canonicalTimeline(): unknown {
  const { past, future } = store().history;
  const shape = (entry: (typeof past)[number]): unknown => ({ seq: entry.seq, label: entry.label, added: entry.added, removed: entry.removed,
    updated: entry.updated, selectionBefore: entry.selectionBefore, selectionAfter: entry.selectionAfter });
  const text = JSON.stringify({ past: past.map(shape), future: future.map(shape) });
  const names = new Map<string, string>();
  const named = text.replace(/"(local-[^"]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gu, (_match, id: string) => {
    const name = names.get(id) ?? `piece ${String(names.size + 1)}`;
    names.set(id, name);
    return `"${name}"`;
  });
  return JSON.parse(named) as unknown;
}

function asAudit(sent: readonly Action[]): AuditLogEntry[] {
  return sent.map((action, index) => ({
    ordinal: index + 1, id: action.id, batchId: "00000000-0000-4000-8000-0000000000b1", revision: 3,
    submittedBy: "00000000-0000-4000-8000-0000000000b2", actor: action.actor, intent: action.intent, payload: action.payload,
    inverse: action.inverse ?? null, provenance: action.provenance, recordedTs: action.ts, receivedAt: action.ts,
  }));
}

type Delta = ReturnType<typeof ReplayDeltaSchema.parse>;
interface Step { readonly payload: Delta; readonly inverse: Delta }

/** A step without its part for this piece. */
function withoutPiece(delta: Delta, id: string): Delta {
  return {
    added: delta.added.filter((placed) => placed.object.id !== id),
    removed: delta.removed.filter((placed) => placed.object.id !== id),
    updated: delta.updated.filter((patch) => patch.id !== id),
  };
}

function holdsNothing(delta: Delta): boolean {
  return delta.added.length + delta.removed.length + delta.updated.length === 0;
}

/** Every step loses its part for the piece someone else changed; a step left with nothing goes. */
function forgetPiece(steps: readonly Step[], id: string): Step[] {
  return steps
    .map((step) => ({ payload: withoutPiece(step.payload, id), inverse: withoutPiece(step.inverse, id) }))
    .filter((step) => !(holdsNothing(step.payload) && holdsNothing(step.inverse)));
}

/** A chain that breaks: an entry, or a colleague's change, finds a piece not where the history left it. */
interface Break {
  readonly cause: string;
  readonly detail: string;
  /** Inside a held drag: the agreed limit, counted and not failed. */
  readonly held: boolean;
}

/**
 * The history replayed, a colleague's changes where they came in, checking
 * every link: each entry starts where the history left each piece it touches,
 * and where a colleague's change came, each piece stands in the history as it
 * stood on screen.
 */
function walk(sent: readonly Action[], theirs: readonly Outside[], opened: readonly ReplayObject[]): { objects: readonly ReplayObject[]; issues: string[]; breaks: Break[] } {
  const issues: string[] = [];
  const breaks: Break[] = [];
  let objects: readonly ReplayObject[] = [...opened];
  let undo: Step[] = [];
  let redo: Step[] = [];
  const find = (id: string): ReplayObject | undefined => objects.find((object) => object.id === id);
  const check = (ordinal: number, delta: Delta): void => {
    for (const patch of delta.updated) {
      const now = find(patch.id);
      if (now === undefined) continue;
      const difference = firstDifference(plain(Object.fromEntries(Object.keys(patch.before).map((key) => [key, now[key]]))), plain(patch.before), "");
      if (difference !== null) {
        breaks.push({ cause: `an entry starts where the history did not leave the piece: ${difference.path}`, held: false,
          detail: `entry ${String(ordinal)}: ${patch.id} ${difference.path} stood at ${shown(difference.a)}, the entry starts from ${shown(difference.b)}` });
      }
    }
    for (const removal of delta.removed) {
      const now = find(removal.object.id);
      const difference = now === undefined ? null : firstDifference(plain(now), plain(removal.object), "");
      if (difference !== null) {
        breaks.push({ cause: `an entry removes a piece not as the history left it: ${difference.path}`, held: false,
          detail: `entry ${String(ordinal)}: ${removal.object.id} ${difference.path} stood at ${shown(difference.a)}, removed at ${shown(difference.b)}` });
      }
    }
  };
  const theirsAt = (at: number): void => {
    for (const change of theirs.filter((candidate) => candidate.at === at)) {
      for (const move of change.moves) {
        const now = find(move.id);
        const difference = move.from === null ? null : firstDifference(plain(now ?? null), plain(move.from), "");
        if (difference !== null) {
          breaks.push({ cause: `${change.how}: what it replaced on screen is not in the history: ${difference.path}`, held: change.held,
            detail: `${move.id} ${difference.path} stood in the history at ${shown(difference.a)}, on screen at ${shown(difference.b)}` });
        }
        const rest = objects.filter((object) => object.id !== move.id);
        objects = move.to === null ? rest : now === undefined ? [...rest, move.to] : objects.map((object) => (object.id === move.id ? move.to ?? object : object));
      }
      for (const piece of change.forgotten) {
        const now = find(piece.id);
        const difference = firstDifference(plain(now ?? null), plain(piece.now), "");
        if (difference !== null) {
          breaks.push({ cause: `${change.how}: a change of this planner's that stays on screen is not in the history: ${difference.path}`, held: change.held,
            detail: `${piece.id} ${difference.path} stands in the history at ${shown(difference.a)}, on screen at ${shown(difference.b)}` });
        }
        undo = forgetPiece(undo, piece.id);
        redo = forgetPiece(redo, piece.id);
      }
    }
  };
  sent.forEach((action, index) => {
    theirsAt(index);
    const ordinal = index + 1;
    if (action.intent === "history.undo") {
      const step = undo.pop();
      if (step === undefined) { issues.push(`${String(ordinal)}: an undo with nothing to undo`); return; }
      check(ordinal, step.inverse);
      objects = applyDelta(objects, step.inverse, ordinal, issues);
      redo.push(step);
    } else if (action.intent === "history.redo") {
      const step = redo.pop();
      if (step === undefined) { issues.push(`${String(ordinal)}: a redo with nothing to redo`); return; }
      check(ordinal, step.payload);
      objects = applyDelta(objects, step.payload, ordinal, issues);
      undo.push(step);
    } else if (action.intent.startsWith("object.")) {
      const step = { payload: ReplayDeltaSchema.parse(action.payload), inverse: ReplayDeltaSchema.parse(action.inverse) };
      check(ordinal, step.payload);
      objects = applyDelta(objects, step.payload, ordinal, issues);
      undo.push(step);
      redo = [];
    }
  });
  theirsAt(sent.length);
  return { objects, issues, breaks };
}

interface Parting {
  /** Where the two first differ, with list positions left out, so sequences parting the same way count together. */
  readonly cause: string;
  /** Where exactly, and the two values. */
  readonly detail: string;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The first place two plain values differ: its path and the two values, or null when they are the same. */
function firstDifference(a: unknown, b: unknown, path: string): { readonly path: string; readonly a: unknown; readonly b: unknown } | null {
  if (Object.is(a, b)) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
      const at = `${path}[${String(index)}]`;
      if (index >= a.length || index >= b.length) return { path: at, a: a[index], b: b[index] };
      const found = firstDifference(a[index], b[index], at);
      if (found !== null) return found;
    }
    return null;
  }
  if (isRecord(a) && isRecord(b)) {
    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      const found = firstDifference(a[key], b[key], path === "" ? key : `${path}.${key}`);
      if (found !== null) return found;
    }
    return null;
  }
  return { path, a, b };
}

const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value) ?? "null") as unknown;
const shown = (value: unknown): string => JSON.stringify(value) ?? "nothing";
const PIECE_ID = /local-[\w-]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu;

/** Every way the replayed layout and the one on screen part, each with the first field that differs. */
function partings(replayed: readonly ReplayObject[], onScreen: readonly EditorObject[], issues: readonly string[]): readonly Parting[] {
  const found: Parting[] = issues.map((issue) => ({
    cause: `the replay says: ${issue.replace(PIECE_ID, "a piece").replace(/(ordinal )?\d+:? ?/u, "")}`,
    detail: issue,
  }));
  const fromHistory = new Map(replayed.map((object) => [object.id, plain(object)]));
  const onScreenById = new Map(onScreen.map((object) => [object.id, plain(object)]));
  for (const [id, piece] of onScreenById) {
    const again = fromHistory.get(id);
    if (again === undefined) {
      found.push({ cause: "a piece on screen is not in the replay", detail: id });
      continue;
    }
    const difference = firstDifference(piece, again, "");
    if (difference !== null) {
      found.push({ cause: `field ${difference.path}`, detail: `${id} ${difference.path}: on screen ${shown(difference.a)}, in the replay ${shown(difference.b)}` });
    }
  }
  for (const id of fromHistory.keys()) {
    if (!onScreenById.has(id)) found.push({ cause: "a piece in the replay is not on screen", detail: id });
  }
  return found;
}

/** How many sequences part each way: a sequence counts once for every way it parts. */
function byCause(failures: readonly { readonly causes: readonly string[] }[]): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const failure of failures) for (const cause of new Set(failure.causes)) counts[cause] = (counts[cause] ?? 0) + 1;
  return counts;
}

beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T10:00:00.000Z"));
  // A save that meets a colleague's is laid over it, as in the live room.
  setEditorConflictPolicy("rebase");
  vi.mocked(getConfig).mockImplementation(() => (serverCopy === null ? Promise.reject(new Error("no copy")) : Promise.resolve(serverCopy)));
  vi.mocked(authBatchSave).mockImplementation((_layout, batch, expectedRevision) => {
    if (meeting !== null) {
      const theirs = meeting;
      meeting = null;
      return Promise.reject(new ApiError(409, "Layout changed on the server.", "REVISION_CONFLICT",
        { expectedRevision, currentRevision: theirs.revision, changedBy: null, changedAt: null }));
    }
    const local = store().objects.filter((object) => object.id.startsWith("local-")).map((object) => object.id);
    let inserted = 0;
    const newId = (): string => (SERVER_ASSIGNS_IDS
      ? `00000000-0000-4000-9000-${String(++serverIds).padStart(12, "0")}`
      : local[inserted++] ?? `local-unanswered-${String(inserted)}`);
    return Promise.resolve({
      revision: expectedRevision + 1,
      objects: batch.map((sent) => toPlaced(sent, sent.id ?? newId())),
    });
  });
});

afterAll(() => {
  setEditorConflictPolicy("report");
  vi.useRealTimers();
});

describe("the change history, replayed, gives the layout on screen", () => {
  it("for seeded sequences of a planner's work, alone and with someone else in the layout", async () => {
    const opened: readonly ReplayObject[] = OPENED.map((wired) => ({ ...placedObjectToEditor(wired) }));
    const failures: { readonly seed: number; readonly shared: boolean; readonly causes: readonly string[]; readonly first: string }[] = [];
    let steps = 0;
    let actions = 0;
    let pastTheCap = 0;
    let insideHeldDrags = 0;
    const sequences = [
      ...seedsOf(ALONE, ALONE_KEPT, 1).map((seed) => ({ seed, shared: false })),
      ...seedsOf(SHARED, SHARED_KEPT, ALONE + 1).map((seed) => ({ seed, shared: true })),
    ];
    for (const { seed, shared } of sequences) {
      const ops = script(seed, shared);
      steps += ops.length;
      const outcome = await run(ops, { saves: true });
      actions += outcome.sent.length;
      if (outcome.peak >= MAX_HISTORY_ENTRIES) pastTheCap += 1;
      const walked = walk(outcome.sent, outcome.theirs, opened);
      const replayed = shared ? walked : replayActions(asAudit(outcome.sent), opened);
      const parted = [
        ...partings(replayed.objects, outcome.onScreen, replayed.issues),
        ...walked.breaks.filter((link) => !link.held).map((link) => ({ cause: link.cause, detail: link.detail })),
      ];
      insideHeldDrags += walked.breaks.filter((link) => link.held).length;
      const first = parted[0];
      if (first !== undefined) failures.push({ seed, shared, causes: parted.map((parting) => parting.cause), first: first.detail });
    }
    const alone = failures.filter((failure) => !failure.shared).length;
    const causes = byCause(failures);
    console.log(`replayed ${String(ALONE + SHARED)} sequences (${String(ALONE)} alone, ${String(SHARED)} with someone else), `
      + `${String(steps)} steps, ${String(actions)} actions sent; failed ${String(failures.length)} (${String(alone)} alone, `
      + `${String(failures.length - alone)} with someone else); ${String(pastTheCap)} reached the undo timeline's cap of ${String(MAX_HISTORY_ENTRIES)} steps`);
    console.log(`sequences per way the history parts from the screen: ${JSON.stringify(causes)}; `
      + `${String(insideHeldDrags)} pieces moved by a colleague inside a held drag, the agreed limit, counted and not failed`);
    expect({
      causes,
      failures: failures.map((failure) => `seed ${String(failure.seed)} (${failure.shared ? "with someone else" : "alone"}): ${failure.first}`),
    }).toEqual({ causes: {}, failures: [] });
  }, 900_000);

  it("gives the same undo steps with and without the saves in a sequence", async () => {
    const failures: { readonly seed: number; readonly causes: readonly string[]; readonly first: string }[] = [];
    for (const seed of seedsOf(WITHOUT_SAVES, ALONE_KEPT, 1)) {
      const ops = script(seed, false);
      const withSaves = await run(ops, { saves: true });
      const withoutSaves = await run(ops, { saves: false });
      const difference = firstDifference(withSaves.timeline, withoutSaves.timeline, "");
      if (difference !== null) {
        failures.push({
          seed,
          causes: [`timeline ${difference.path.replace(/\[\d+\]/gu, "[]")}`],
          first: `${difference.path}: with saves ${shown(difference.a)}, without ${shown(difference.b)}`,
        });
      }
    }
    const causes = byCause(failures);
    console.log(`compared ${String(WITHOUT_SAVES)} sequences with and without their saves; differing ${String(failures.length)}; per place they part: ${JSON.stringify(causes)}`);
    expect({
      causes,
      failures: failures.map((failure) => `seed ${String(failure.seed)}: ${failure.first}`),
    }).toEqual({ causes: {}, failures: [] });
  }, 900_000);
});
