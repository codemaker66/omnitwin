// ---------------------------------------------------------------------------
// Object actions as the planner records them, for the piece-note retention
// tests (services/piece-note-retention.ts). The API cannot import the web
// app, so each fixture is copied from the real builder's output, captured by
// driving the editor store, with the note's text made a parameter. A piece
// travels whole, as { object, index } (PlacedAt in
// packages/web/src/lib/editor-history.ts): its note at object.notes and its
// label at object.label.
//
// Kinds that cannot carry a piece's note, for the record: history.undo and
// history.redo hold only the gesture's label, which is the store's own words
// ("Edit note", "Delete 6ft Round Table"); log.summarized holds counts and
// times; markup, lighting and event-details actions hold no pieces.
// ---------------------------------------------------------------------------

import { ACTION_MAX_DEPTH } from "@omnitwin/types";

export interface RecordedAction {
  readonly intent: string;
  readonly payload: Record<string, unknown>;
  readonly inverse: Record<string, unknown>;
}

/** A table as the editor store holds it (EditorObject in
 *  packages/web/src/stores/editor-store.ts). */
export function table(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, assetDefinitionId: "round-table-6ft", positionX: 1, positionY: 0, positionZ: 2, rotationX: 0, rotationY: 0, rotationZ: 0,
    scale: 1, sortOrder: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null,
    ...extra,
  };
}

const UNSELECTED = { selectionBefore: [], selectionAfter: [] };

/** One of each kind of object action whose payload or inverse can carry a
 *  piece's note, holding `note`. */
export function recordedObjectActions(note: string) {
  const noted = table("local-1", { notes: note, label: "Table 5" });
  const pasted = table("local-900", { positionX: 4, sortOrder: 1, notes: note, label: "Table 5" });
  const fresh = table("local-901", { positionX: 7, notes: "" });
  const gone = { id: "t-1", assetDefinitionId: "round-table-6ft", positionX: 1, positionZ: 2, label: "Table 5", notes: note };
  const back = { id: "t-2", assetDefinitionId: "round-table-6ft", positionX: 5, positionZ: 2, label: "Table 6", notes: note };
  const later = `${note}, seat 2`;
  return {
    // actionFromHistoryEntry (packages/web/src/lib/action-log.ts) of the
    // gesture removeObject records (packages/web/src/stores/editor-store.ts).
    deleted: {
      intent: "object.remove",
      payload: { label: "Delete 6ft Round Table", added: [], removed: [{ object: noted, index: 0 }], updated: [], ...UNSELECTED },
      inverse: { label: "Delete 6ft Round Table", added: [{ object: noted, index: 0 }], removed: [], updated: [], ...UNSELECTED },
    },
    // The same builder, of replaceObjectsFromScene setting out a copy of a
    // piece that holds a note.
    placed: {
      intent: "object.place",
      payload: { label: "Place 6ft Round Table", added: [{ object: pasted, index: 1 }], removed: [], updated: [], ...UNSELECTED },
      inverse: { label: "Place 6ft Round Table", added: [], removed: [{ object: pasted, index: 1 }], updated: [], ...UNSELECTED },
    },
    // The same builder, of setObjectNotes.
    noteEdited: {
      intent: "object.update",
      payload: { label: "Edit note", added: [], removed: [], updated: [{ id: "local-1", before: { notes: "" }, after: { notes: note } }], ...UNSELECTED },
      inverse: { label: "Edit note", added: [], removed: [], updated: [{ id: "local-1", before: { notes: note }, after: { notes: "" } }], ...UNSELECTED },
    },
    // The same builder, of replaceObjectsFromScene taking a piece that holds
    // a note away and setting another out in one gesture.
    rearranged: {
      intent: "object.batch",
      payload: { label: "Rearrange items", added: [{ object: fresh, index: 0 }], removed: [{ object: pasted, index: 0 }], updated: [], ...UNSELECTED },
      inverse: { label: "Rearrange items", added: [{ object: pasted, index: 0 }], removed: [{ object: fresh, index: 0 }], updated: [], ...UNSELECTED },
    },
    // planRestore (packages/web/src/lib/time-machine.ts), the time machine's
    // restore: its pieces are the objects the log's replay rebuilt.
    restored: {
      intent: "layout.restore",
      payload: { label: "Restore to change 7", targetOrdinal: 7, added: [{ object: back, index: 0 }], removed: [{ object: gone, index: 0 }],
        updated: [{ id: "t-3", before: { notes: later }, after: { notes: note } }] },
      inverse: { label: "Restore to change 7", targetOrdinal: 7, added: [{ object: gone, index: 0 }], removed: [{ object: back, index: 0 }],
        updated: [{ id: "t-3", before: { notes: note }, after: { notes: later } }] },
    },
  } satisfies Readonly<Record<string, RecordedAction>>;
}

/** A noted piece deleted, the deletion undone and redone, then the layout
 *  restored to the moment the piece stood again, each as its builder records
 *  it: actionFromHistoryEntry for the deletion, metaAction's history.undo and
 *  history.redo (packages/web/src/lib/action-log.ts), and planRestore
 *  (packages/web/src/lib/time-machine.ts), whose piece is the one the log
 *  recorded. The web's time-machine tests replay this trail. */
export function recordedDeleteUndoRedoRestore(note: string): readonly RecordedAction[] {
  const { deleted } = recordedObjectActions(note);
  const noted = table("local-1", { notes: note, label: "Table 5" });
  const label = "Delete 6ft Round Table";
  const restore = { label: "Restore to change 2", targetOrdinal: 2 };
  return [
    deleted,
    { intent: "history.undo", payload: { label }, inverse: { intent: "history.redo", label } },
    { intent: "history.redo", payload: { label }, inverse: { intent: "history.undo", label } },
    {
      intent: "layout.restore",
      payload: { ...restore, added: [{ object: noted, index: 0 }], removed: [], updated: [] },
      inverse: { ...restore, added: [], removed: [{ object: noted, index: 0 }], updated: [] },
    },
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a record holds a note: anything but null or "" in its `notes`. */
function holdsNote(record: Record<string, unknown>): boolean {
  const notes = record["notes"];
  return notes !== undefined && notes !== null && notes !== "";
}

/** What the removal walks into below a record: every member, except that
 *  of a record holding a note it takes `notes` and `notesRedacted` whole and
 *  looks inside neither. */
function membersWalked(record: Record<string, unknown>): unknown[] {
  const held = holdsNote(record);
  return Object.entries(record)
    .filter(([key]) => !held || (key !== "notes" && key !== "notesRedacted"))
    .map(([, item]) => item);
}

function sumOver(values: readonly unknown[], count: (value: unknown) => number): number {
  return values.reduce<number>((sum, item) => sum + count(item), 0);
}

/** How many records hold a note, at any depth. */
export function notesHeld(value: unknown): number {
  if (Array.isArray(value)) return sumOver(value, notesHeld);
  if (!isRecord(value)) return 0;
  return (holdsNote(value) ? 1 : 0) + sumOver(membersWalked(value), notesHeld);
}

/** How many records must carry notesRedacted: true once every note is
 *  removed: each record that held a note, and each already marked that held
 *  none (an earlier pass's mark stays). */
export function marksAfterRemoval(value: unknown): number {
  if (Array.isArray(value)) return sumOver(value, marksAfterRemoval);
  if (!isRecord(value)) return 0;
  const marked = holdsNote(value) || value["notesRedacted"] === true;
  return (marked ? 1 : 0) + sumOver(membersWalked(value), marksAfterRemoval);
}

/** How many records carry notesRedacted: true. */
export function marks(value: unknown): number {
  if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + marks(item), 0);
  if (!isRecord(value)) return 0;
  return Object.entries(value).reduce<number>((sum, [key, item]) => sum + (key === "notesRedacted" && item === true ? 1 : marks(item)), 0);
}

/** The value without what the removal takes or writes, and nothing else:
 *  from a record holding a note, its `notes` and `notesRedacted` members;
 *  from any other record, a `notesRedacted` that is true (the removal's own
 *  mark, or an earlier pass's). Everything left must come through the
 *  removal exactly as it was, a `notes` holding null or "" (every planner
 *  piece without a note) and a mark holding anything but true included. */
export function withoutWhatTheRemovalTakes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutWhatTheRemovalTakes);
  if (!isRecord(value)) return value;
  const held = holdsNote(value);
  return Object.fromEntries(Object.entries(value)
    .filter(([key, item]) => (held ? key !== "notes" && key !== "notesRedacted" : !(key === "notesRedacted" && item === true)))
    .map(([key, item]) => [key, withoutWhatTheRemovalTakes(item)]));
}

/** How many levels noteBelow can wrap a noted record in and the write route
 *  still take it as an action's payload: the envelope is one level, the
 *  payload a second, and the note one below its record, so the note sits at
 *  ACTION_MAX_DEPTH (@omnitwin/types). Thirty records counting the
 *  payload's own; the PostgreSQL suite checks the route's schema agrees. */
export const DEEPEST_LEVELS = ACTION_MAX_DEPTH - 3;

/** A record holding `note`, wrapped `levels` times in a record of one
 *  member, or in a list of one item. */
export function noteBelow(note: string, levels: number, through: "records" | "lists"): unknown {
  let value: unknown = { id: "deep", notes: note };
  for (let level = 0; level < levels; level += 1) value = through === "records" ? { child: value } : [value];
  return value;
}

// ---------------------------------------------------------------------------
// Generated object actions. Deterministic (mulberry32), so a failing value
// names its seed. Text to be removed is "SECRET-GEN …" and is only ever held
// by a member named notes; every other string is kept.
// ---------------------------------------------------------------------------

export const GENERATED_SECRET = "SECRET-GEN";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What a member named notes can hold: text, and the values a client could
 *  send in its place. */
const NOTE_VALUES: readonly unknown[] = [
  `${GENERATED_SECRET} Table 5: nut allergy`, `${GENERATED_SECRET} ✓ 🍤 coeliac`, " ", "", null, 0, 7, true, false,
  [], [""], [null, ""], [`${GENERATED_SECRET} in a list`], [[`${GENERATED_SECRET} deeper`]], ["", { text: `${GENERATED_SECRET} in a record in a list` }],
  {}, { text: `${GENERATED_SECRET} as a record` }, { notes: `${GENERATED_SECRET} in a note` },
];
const KEYS = ["notes", "notes", "notesRedacted", "object", "index", "id", "label", "added", "removed", "updated", "before", "after",
  "metadata", "displayLabel", "Notes", "note", "noteHeld"] as const;
const KEPT_TEXT: readonly unknown[] = ["Table 5", "keep", "", "Notes: kept words", 3, false, null];
const INTENTS = ["object.place", "object.remove", "object.update", "object.batch", "layout.restore"] as const;

export interface GeneratedAction {
  readonly intent: string;
  readonly shape: "planner" | "flat" | "tree";
  readonly payload: unknown;
  readonly inverse: unknown;
}

export function generatedObjectAction(seed: number): GeneratedAction {
  const next = mulberry32(seed);
  const int = (below: number): number => Math.floor(next() * below);
  const pick = <T>(values: readonly T[]): T => {
    const value = values[int(values.length)];
    if (value === undefined) throw new Error("empty pool");
    return value;
  };
  const list = <T>(make: () => T, most: number): T[] => Array.from({ length: int(most + 1) }, make);
  const note = (): Record<string, unknown> => (int(4) === 0 ? {} : { notes: pick(NOTE_VALUES) });

  // A payload is a record or a list (the column holds no SQL null), and
  // anything below it.
  const tree = (depth: number, container = false): unknown => {
    const kind = container ? 1 + int(2) : depth <= 0 ? 0 : int(3);
    if (kind === 1) return list(() => tree(depth - 1), 3);
    if (kind === 2) {
      return Object.fromEntries(list(() => pick(KEYS), 4).map((key) => {
        if (key === "notes") return [key, pick(NOTE_VALUES)];
        const value = tree(depth - 1);
        // A mark holds true where it would hold a plain value, so records an
        // earlier pass marked appear; no number is drawn for it, so nothing
        // else in any seed changes. A mark holding a list or a record stays.
        const plain = value === null || typeof value !== "object";
        return [key, key === "notesRedacted" && plain ? true : value];
      }));
    }
    return pick(KEPT_TEXT);
  };
  const piece = (): Record<string, unknown> => ({
    object: table(`local-${String(int(999))}`, { positionX: int(20), ...(int(2) === 0 ? { label: `Table ${String(int(30))}` } : {}), ...note() }),
    index: int(12),
  });
  const patch = (): Record<string, unknown> => ({ ...(int(2) === 0 ? { positionX: int(20) } : {}), ...note() });
  const planner = (): Record<string, unknown> => ({
    label: pick(["Delete 6ft Round Table", "Place 3 items", "Rearrange items", "Edit note", "Restore to change 4"]),
    added: list(piece, 3), removed: list(piece, 3),
    updated: list(() => ({ id: `local-${String(int(999))}`, before: patch(), after: patch() }), 2),
    selectionBefore: [], selectionAfter: [],
  });
  const flat = (): Record<string, unknown> => ({
    label: "Edit note",
    added: list(() => ({ id: `local-${String(int(999))}`, ...note() }), 2),
    removed: list(() => ({ id: `local-${String(int(999))}`, ...note() }), 2),
    updated: list(() => ({ id: `local-${String(int(999))}`, before: patch(), after: patch() }), 2),
  });

  const shape = pick(["planner", "planner", "flat", "tree"] as const);
  const make = (): unknown => (shape === "planner" ? planner() : shape === "flat" ? flat() : tree(4, true));
  return { intent: pick(INTENTS), shape, payload: make(), inverse: int(5) === 0 ? null : make() };
}
