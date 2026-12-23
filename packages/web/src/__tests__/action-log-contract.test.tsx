import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { PlacedObject } from "../api/configurations.js";
import type { CardParams } from "../lib/setup-cards.js";

// ---------------------------------------------------------------------------
// The action log's contract with the API. Every kind of action the planner
// writes (lib/action-log-intents.ts) is made here by the planner's own
// builders, at the sizes a real plan reaches, flushed by the planner's own
// sender, and parsed by the schema the API parses it with: the JSON body the
// browser sends, through ActionLogBatchSchema from @omnitwin/types. The API's
// route POST /configurations/:configId/actions first counts the body's list
// of actions and looks the body over (checkJsonShape) before that schema;
// every body refused there the schema refuses too, so the schema alone stands
// in for both here.
// ---------------------------------------------------------------------------

const { sent, refusals } = vi.hoisted(() => ({
  sent: [] as { readonly configId: string; readonly body: string }[],
  refusals: [] as string[],
}));

vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../api/configurations.js", () => ({
  getConfig: vi.fn(),
  getPublicConfig: vi.fn(),
  createPublicConfig: vi.fn(),
  publicBatchSave: vi.fn(),
  authBatchSave: vi.fn(),
  updatePublicThumbnail: vi.fn(),
  claimConfig: vi.fn(),
  patchConfigMetadata: vi.fn(),
  submitGuestEnquiry: vi.fn(),
}));
vi.mock("../api/spaces.js", () => ({
  listVenues: vi.fn(),
  listSpaces: vi.fn(),
  getSpace: vi.fn(),
}));
// The browser's request, answered as the API's schema answers it: the same
// body, the same schema, refused with the schema's words when it refuses it.
vi.mock("../api/action-log.js", async () => {
  const { ActionLogBatchSchema } = await import("@omnitwin/types");
  return {
    getActionLog: vi.fn(),
    postActionBatch: vi.fn((configId: string, batch: unknown) => {
      const body = JSON.stringify(batch);
      sent.push({ configId, body });
      const parsed = ActionLogBatchSchema.safeParse(JSON.parse(body));
      if (!parsed.success) {
        const sizes = (batch as { readonly actions: readonly unknown[] }).actions.map((action) => JSON.stringify(action).length);
        refusals.push(`${parsed.error.issues.map((issue) => issue.message).join("; ")} (action sizes ${sizes.join(", ")})`);
        return Promise.reject(new Error("Invalid action batch"));
      }
      return Promise.resolve({ accepted: parsed.data.actions.length, duplicates: 0 });
    }),
  };
});

const React = await import("react");
const { render, cleanup } = await import("@testing-library/react");
const { ACTION_LOG_MAX_REQUEST_BYTES, emptyEventInstructions, jsonDepth } = await import("@omnitwin/types");
const { useEditorStore, beginActionLogForConfig, closeLayout, placedObjectToEditor } = await import("../stores/editor-store.js");
const { usePlacementStore } = await import("../stores/placement-store.js");
const { useRoomDimensionsStore } = await import("../stores/room-dimensions-store.js");
const { useActionLogStore, MAX_ACTION_LOG_ENTRIES } = await import("../stores/action-log-store.js");
const { flushActionLog } = await import("../stores/action-log-sync.js");
const { logPlannerAction, plannerActionContext } = await import("../stores/planner-action-log.js");
const { useMarkupStore } = await import("../stores/markup-store.js");
const { useLightingRigStore } = await import("../stores/lighting-rig-store.js");
const { postActionBatch } = await import("../api/action-log.js");
const { EditorBridge, __resetEditorBridgeMountCountForTests } = await import("../components/editor/EditorBridge.js");
const { getCatalogueItem, getCatalogueItemBySlug } = await import("../lib/catalogue.js");
const { DEFAULT_PLANNER_ROUND_TABLE_SLUG, plannerChairSlug } = await import("../lib/furniture-defaults.js");
const { banquetSeatsPerTable } = await import("../lib/table-group.js");
const { grandHallExits } = await import("../lib/auto-fill.js");
const { GRAND_HALL_RENDER_DIMENSIONS } = await import("../constants/scale.js");
const { setPlannerFeaturesForTesting } = await import("../lib/planner-features.js");
const { planRestore } = await import("../lib/time-machine.js");
const { PLANNER_ACTION_INTENTS } = await import("../lib/action-log-intents.js");
const { useSelectionStore } = await import("../stores/selection-store.js");
const { useAuthStore } = await import("../stores/auth-store.js");
const { copySelection, duplicateSelection, pasteAt, resetEditingMemoryForTesting } = await import("../lib/planner-keymap.js");
const { replaceSelection } = await import("../lib/planner-edit-commands.js");
const { cardParamsFor, stampSetup } = await import("../lib/setup-cards.js");
const { settleOnSurfaces } = await import("../lib/placement.js");

function tick(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}

/** "Lay out" for this many guests, as the prompt's button does it for rounds. */
function layOutRounds(guests: number): number {
  const table = getCatalogueItemBySlug(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
  if (table === undefined) throw new Error("no round table in the catalogue");
  const plan = usePlacementStore.getState().autoArrangeBanquet(table.id, guests, banquetSeatsPerTable(table), grandHallExits());
  if (plan === null) throw new Error(`Lay out placed nothing for ${String(guests)} guests`);
  return usePlacementStore.getState().placedItems.length;
}

/** A pointer's path across the floor, as raycasts give it: full-precision
 *  coordinates, each step farther than the markup store's minimum. */
function pointerPath(points: number, seed: number): readonly { readonly x: number; readonly z: number }[] {
  return Array.from({ length: points }, (_, i) => ({
    x: -9 + ((i * 0.0731 + seed * 1.37) % 18) + Math.sin(i * 0.37 + seed) * 0.0123456789,
    z: -4 + ((seed * 0.613 + Math.cos(i * 0.11) * 3.9) % 8) + i * 1e-7,
  }));
}

function drawStroke(points: number, seed: number): void {
  const markup = useMarkupStore.getState();
  const path = pointerPath(points, seed);
  const first = path[0];
  if (first === undefined) return;
  markup.beginStroke(first);
  for (const point of path.slice(1)) useMarkupStore.getState().appendPoint(point);
  useMarkupStore.getState().commitStroke();
}

const LONG_NOTE = "Guests arrive through the main door; the hearing loop covers the front rows. ";

/** Sends the open log's unsent tail through the planner's sender, as every save does. */
async function flushOpenLog(): Promise<void> {
  await flushActionLog({ revision: 4, post: postActionBatch });
}

function bodyBytes(body: string): number {
  return new TextEncoder().encode(body).length;
}

beforeEach(() => {
  localStorage.clear();
  sent.length = 0;
  refusals.length = 0;
  useEditorStore.getState().reset();
  usePlacementStore.setState({ placedItems: [] });
  useRoomDimensionsStore.setState({ dimensions: GRAND_HALL_RENDER_DIMENSIONS });
  useActionLogStore.getState().reset();
  useMarkupStore.setState({ active: false, strokes: [], draftStroke: null, nextStrokeIndex: 1, clearedStrokes: null });
  useLightingRigStore.getState().startNewLayout();
  __resetEditorBridgeMountCountForTests();
  setPlannerFeaturesForTesting(null);
});

afterEach(() => {
  cleanup();
  setPlannerFeaturesForTesting(null);
  useAuthStore.getState().setUser(null);
  useSelectionStore.getState().clearSelection();
});

describe("the action log's contract with the API", () => {
  it("records Lay out for 90 guests on a new draft: the batch the planner sends is accepted whole", async () => {
    const configId = "00000000-0000-4000-8000-0000000000c0";
    useEditorStore.setState({ configId, configRevision: 2, isPublicPreview: false });
    beginActionLogForConfig(configId);
    const { unmount } = render(React.createElement(EditorBridge));

    expect(layOutRounds(90)).toBe(99);
    await tick();
    expect(useEditorStore.getState().history.past.at(-1)?.label).toBe("Place 99 items");

    // Leaving the layout seals the gesture and sends the log's tail, as a save does.
    closeLayout();
    await vi.waitFor(() => { expect(sent.length).toBeGreaterThan(0); });
    await tick();

    expect(refusals).toEqual([]);
    const intents = sent.flatMap((request) => (JSON.parse(request.body) as { readonly actions: readonly { readonly intent: string }[] }).actions.map((action) => action.intent));
    expect(intents).toEqual(["object.place"]);
    unmount();
  });

  it("accepts one of every kind the planner writes, built by its own builders at the sizes a real plan reaches", async () => {
    const run = await recordOneOfEveryKind("00000000-0000-4000-8000-0000000000c1");
    expect(refusals).toEqual([]);
    expect(run.sentCount).toBe(run.entries);
    expect(run.setAside).toEqual([]);
    expect(run.foldedFirst).toBe("log.summarized");

    // Every listed kind was made and sent: a kind added to the list without a
    // case here fails this line.
    const intents = new Set(sentActions().map((action) => action.intent));
    expect([...PLANNER_ACTION_INTENTS].filter((intent) => !intents.has(intent))).toEqual([]);
    expect([...intents].filter((intent) => !(PLANNER_ACTION_INTENTS as readonly string[]).includes(intent))).toEqual([]);
    // The deepest action sent is the Event details save with its door
    // schedule, 9 levels counted as the API counts them, and it was taken:
    // the depth the API's limits are measured against.
    const details = sentActions().filter((action) => action.intent === "event.details.update");
    expect(details.map((action) => jsonDepth(action))).toEqual([9]);
    expect(Math.max(...sentActions().map((action) => jsonDepth(action)))).toBe(9);
    expect(Math.max(...sent.map((request) => jsonDepth(JSON.parse(request.body))))).toBe(11);
    // Each request fits the body the API takes, and nothing was set aside.
    expect(sent.map((request) => bodyBytes(request.body)).filter((bytes) => bytes > ACTION_LOG_MAX_REQUEST_BYTES)).toEqual([]);
    expect(useActionLogStore.getState().setAside).toEqual([]);
  });

  it("writes a piece's note only at the places the file of note places records, kind by kind", async () => {
    // A note on a piece ("Table 5, seat 4: severe peanut allergy") is health
    // information with a removal date: the nightly retention pass (the API's
    // services/piece-note-retention.ts) takes it out of every stored action.
    // Which kinds carry the note, and where in each, is kept in
    // fixtures/planner-note-places.json, from what this planner sends with a
    // note on every piece. The API's retention suite stores each kind with a
    // note at each of those places through the log's write route and runs
    // the real pass over them. A kind that newly carries a note, or a note
    // kept at another place, fails here until the file says so, and then
    // fails there if the pass would keep it.
    const run = await recordOneOfEveryKind("00000000-0000-4000-8000-0000000000c3");
    expect(refusals).toEqual([]);
    const actions = sentActions();

    // Every kind the planner lists was made, so every one is recorded below.
    const made = new Set(actions.map((action) => action.intent));
    expect([...PLANNER_ACTION_INTENTS].filter((intent) => !made.has(intent))).toEqual([]);

    // A note on every piece: each piece a step took away held its note, and
    // a copy starts without its original's note.
    expect(run.notes.takenWithoutNote).toEqual([]);
    expect(run.notes.copiesWithNote).toEqual([]);

    const found = notePlaces(actions);
    const bodies = sent.map((request) => request.body).join("\n");
    // Every note in what was sent is at a place recorded here, not in a
    // member's name or anywhere else the walk does not reach, and none is
    // cut or split: each of its distinctive parts stands only where it does.
    expect(found.notes).toBe(occurrences(bodies, PIECE_NOTE));
    for (const part of PIECE_NOTE_PARTS) expect(occurrences(bodies, part), part).toBe(found.notes);
    // As many as the steps set down, took away and changed, read from the
    // stores around each step: every piece's note travels with it.
    expect(found.notes).toBe(run.notes.expected);
    // The full log folded actions that carried the note, and its summary
    // keeps none of them.
    expect(run.foldedNoted).toBeGreaterThan(0);
    expect(occurrences(sent.filter((request) => request.configId === FOLD_CONFIG).map((request) => request.body).join("\n"), PIECE_NOTE)).toBe(0);

    expect(found.kinds).toEqual(recordedNotePlaces());
    // The file holds every place the builders write a note: whole pieces set
    // down and taken away, and a changed note before and after, each mirrored.
    expect(Object.values(found.kinds).reduce((sum, kind) => sum + kind.payload.length + kind.inverse.length, 0)).toBe(24);
  });
});

/** A piece's note, as a planner writes one. It holds no character JSON
 *  escapes, so it reads the same in a request body as in its value. */
const PIECE_NOTE = "Table 5, seat 4: severe peanut allergy";

function occurrences(text: string, part: string): number {
  return text.split(part).length - 1;
}

/** Distinctive parts of the note: a cut or split copy holds one without the rest. */
const PIECE_NOTE_PARTS = ["seat 4", "peanut", "allergy"] as const;

/** The note reworded: it still holds the whole note, and none of its parts again. */
const REWORDED_NOTE = `${PIECE_NOTE}; keep the bread basket away`;

/** The layout whose full log folds its oldest entries. */
const FOLD_CONFIG = "00000000-0000-4000-8000-0000000000c2";

/** Where a piece's note sits in a payload or inverse: the members that lead
 *  to it, any item of a list written 0. */
type NotePath = readonly (string | 0)[];
interface KindNotePlaces { readonly payload: readonly NotePath[]; readonly inverse: readonly NotePath[] }

/** Puts every place the note sits in `value` into `into`, and answers how
 *  many notes stand there. */
function notePlacesIn(value: unknown, into: Map<string, NotePath>): number {
  let notes = 0;
  const visit = (node: unknown, path: NotePath): void => {
    if (typeof node === "string") {
      const here = occurrences(node, PIECE_NOTE);
      if (here === 0) return;
      notes += here;
      into.set(JSON.stringify(path), path);
    } else if (Array.isArray(node)) {
      for (const item of node) visit(item, [...path, 0]);
    } else if (typeof node === "object" && node !== null) {
      for (const [member, item] of Object.entries(node)) visit(item, [...path, member]);
    }
  };
  visit(value, []);
  return notes;
}

/** Each kind sent, with every place its payloads and inverses hold the note,
 *  and how many notes stand in them all. */
function notePlaces(actions: readonly { readonly intent: string; readonly payload: unknown; readonly inverse: unknown }[]): {
  readonly kinds: Readonly<Record<string, KindNotePlaces>>;
  readonly notes: number;
} {
  const byKind = new Map<string, { readonly payload: Map<string, NotePath>; readonly inverse: Map<string, NotePath> }>();
  let notes = 0;
  for (const action of actions) {
    const kind = byKind.get(action.intent) ?? { payload: new Map<string, NotePath>(), inverse: new Map<string, NotePath>() };
    byKind.set(action.intent, kind);
    notes += notePlacesIn(action.payload, kind.payload) + notePlacesIn(action.inverse, kind.inverse);
  }
  const sorted = (paths: Map<string, NotePath>): NotePath[] => [...paths.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, path]) => path);
  const kinds = Object.fromEntries([...byKind.entries()].map(([intent, kind]) => [intent, { payload: sorted(kind.payload), inverse: sorted(kind.inverse) }]));
  return { kinds, notes };
}

/** What the scenario's steps did to the pieces' notes, read from the editor's
 *  store before and after each step. */
interface NoteLedger {
  /** Notes the sent actions should hold in all: for each step, every noted
   *  piece set down or taken away whole and every changed note before and
   *  after, once in the payload and once in the inverse. */
  expected: number;
  /** Pieces a step took away without a note, as "step: piece". */
  readonly takenWithoutNote: string[];
  /** Copies a duplicate or a paste set down holding a note, as "step: piece". */
  readonly copiesWithNote: string[];
}

type PieceNotes = ReadonlyMap<string, string>;

function notesOf(objects: readonly { readonly id: string; readonly notes?: unknown }[]): PieceNotes {
  return new Map(objects.map((object) => [object.id, typeof object.notes === "string" ? object.notes : ""]));
}

function notesNow(): PieceNotes {
  return new Map(useEditorStore.getState().objects.map((object) => [object.id, object.notes]));
}

/** The notes one side of a step's record holds: each noted piece taken away
 *  or set down whole, and a changed note before and after. */
function notesInStep(before: PieceNotes, after: PieceNotes): number {
  let notes = 0;
  for (const [id, note] of before) {
    const now = after.get(id);
    if (now === undefined) notes += occurrences(note, PIECE_NOTE);
    else if (now !== note) notes += occurrences(note, PIECE_NOTE) + occurrences(now, PIECE_NOTE);
  }
  for (const [id, note] of after) if (!before.has(id)) notes += occurrences(note, PIECE_NOTE);
  return notes;
}

/** One step of the scenario on the editor's timeline, with its account kept.
 *  An undo or redo is recorded by its label alone (`meta`). */
async function step(
  ledger: NoteLedger,
  name: string,
  act: () => void,
  options: { readonly meta?: boolean; readonly copies?: boolean } = {},
): Promise<void> {
  const piecesBefore = JSON.stringify(useEditorStore.getState().objects);
  const before = notesNow();
  act();
  await tick();
  // Every step of the scenario changes the pieces: one that leaves them as
  // they were would pass the account below whatever the planner sent.
  if (JSON.stringify(useEditorStore.getState().objects) === piecesBefore) throw new Error(`the step "${name}" left the pieces as they were`);
  const after = notesNow();
  if (options.meta !== true) ledger.expected += 2 * notesInStep(before, after);
  for (const [id, note] of before) {
    if (!after.has(id) && occurrences(note, PIECE_NOTE) === 0) ledger.takenWithoutNote.push(`${name}: ${id}`);
  }
  if (options.copies === true) {
    for (const [id, note] of after) if (!before.has(id) && note !== "") ledger.copiesWithNote.push(`${name}: ${id}`);
  }
}

/** The file both sides hold: the API's retention suite reads it too. */
function recordedNotePlaces(): unknown {
  const file = JSON.parse(readFileSync(resolve(import.meta.dirname, "fixtures", "planner-note-places.json"), "utf8")) as { readonly kinds?: unknown };
  return file.kinds;
}

/** Every action the planner's sender sent, in order. */
function sentActions(): readonly { readonly intent: string; readonly payload: unknown; readonly inverse: unknown }[] {
  return sent.flatMap((request) => (JSON.parse(request.body) as { readonly actions: readonly { readonly intent: string; readonly payload: unknown; readonly inverse: unknown }[] }).actions);
}

/** A note on every piece on the floor that has none, each set as a planner
 *  sets one (object.update). */
async function noteEveryPiece(ledger: NoteLedger): Promise<void> {
  await step(ledger, "Note every piece", () => {
    for (const object of useEditorStore.getState().objects) {
      if (occurrences(object.notes, PIECE_NOTE) === 0) useEditorStore.getState().setObjectNotes(object.id, PIECE_NOTE);
    }
  });
}

/** The editor's pieces as the time machine reads them. */
function replayObjects(): readonly Readonly<Record<string, unknown> & { id: string }>[] {
  return useEditorStore.getState().objects.map((object) => ({ ...Object.fromEntries(Object.entries(object)), id: object.id }));
}

function piece<T>(pieces: readonly T[], index: number): T {
  const found = pieces[index];
  if (found === undefined) throw new Error(`no piece ${String(index)} on the floor`);
  return found;
}

/** The two tables standing nearest each other, for a Replace. */
function nearestTwoTables(): readonly string[] {
  const items = usePlacementStore.getState().placedItems;
  const tables = tablesAmong(items.map((item) => item.id)).flatMap((id) => items.filter((item) => item.id === id));
  let best: { readonly pair: readonly string[]; readonly distance: number } | null = null;
  for (const [index, a] of tables.entries()) {
    for (const b of tables.slice(index + 1)) {
      const distance = Math.hypot(a.x - b.x, a.z - b.z);
      if (best === null || distance < best.distance) best = { pair: [a.id, b.id], distance };
    }
  }
  if (best === null) throw new Error("fewer than two tables stand");
  return best.pair;
}

/** The tables among these pieces. */
function tablesAmong(ids: readonly string[]): readonly string[] {
  return usePlacementStore.getState().placedItems
    .filter((item) => ids.includes(item.id) && getCatalogueItem(item.catalogueItemId)?.category === "table")
    .map((item) => item.id);
}

function card(id: "long-table" | "round"): CardParams {
  const found = cardParamsFor(id, {});
  if (found === null) throw new Error(`no ${id} card`);
  return found;
}

/** A planner signed in, for work kept on the device and restored. */
const PLANNER = { id: "user-test-only", email: "", role: "planner", platformRole: "none", venueId: null, name: "Planner" } as const;
const KEPT_LAYOUT = "00000000-0000-4000-8000-0000000000c4";

function wirePiece(id: string, positionX: number, notes: string | null): PlacedObject {
  return { id, configurationId: KEPT_LAYOUT, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa", positionX: positionX.toFixed(3),
    positionY: "0.000", positionZ: "1.000", rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: 0,
    metadata: notes === null ? null : { notes } };
}

/** Work kept on this device as the tab closed, restored as the layout opens
 *  again, then saved: the restore is one step on the timeline, sealed into
 *  the log by the save. */
async function restoreKeptWork(ledger: NoteLedger): Promise<void> {
  const configurations = vi.mocked(await import("../api/configurations.js"));
  const spaces = vi.mocked(await import("../api/spaces.js"));
  const server = wirePiece("00000000-0000-4000-8000-0000000000d1", 1, null);
  useAuthStore.getState().setUser({ ...PLANNER });
  useEditorStore.getState().reset();
  const base = [placedObjectToEditor(server)];
  useEditorStore.setState({ configId: KEPT_LAYOUT, spaceId: "00000000-0000-4000-8000-000000000051", venueId: "00000000-0000-4000-8000-0000000000a1",
    configRevision: 2, isPublicPreview: false, objects: base, baseObjects: base, isDirty: false });
  const kept = { ...piece(base, 0), id: "kept-on-this-device", positionX: 3, notes: PIECE_NOTE };
  useEditorStore.getState().replaceObjectsFromScene([...base, kept]);
  if (!useEditorStore.getState().keptOnDevice) throw new Error("the work was not kept on the device");
  useEditorStore.getState().reset();

  configurations.getConfig.mockResolvedValue({ id: KEPT_LAYOUT, spaceId: "00000000-0000-4000-8000-000000000051", venueId: "00000000-0000-4000-8000-0000000000a1",
    userId: PLANNER.id, name: "Wedding breakfast", isPublicPreview: false, revision: 2, objects: [server], updatedAt: "2026-10-27T20:00:00.000Z" });
  spaces.getSpace.mockRejectedValue(new Error("no space in tests"));
  await useEditorStore.getState().loadConfiguration(KEPT_LAYOUT, true);
  if (useEditorStore.getState().restoredFromDevice === null) throw new Error("the kept work was not restored");
  ledger.expected += 2 * notesInStep(notesOf(base), notesNow());

  configurations.authBatchSave.mockResolvedValue({ objects: [server, wirePiece("00000000-0000-4000-8000-0000000000d2", 3, PIECE_NOTE)], revision: 3 });
  await useEditorStore.getState().saveToServer(true);
  // The save sends the restore itself. Another flush beside it would send the
  // same action again, and what is sent is counted.
  await vi.waitFor(() => {
    const { entries, sentCount } = useActionLogStore.getState();
    expect(sentCount).toBeGreaterThan(0);
    expect(sentCount).toBe(entries.length);
  });
  useAuthStore.getState().setUser(null);
}

/** One action of every kind the planner writes, made by its own builders at
 *  the sizes a real plan reaches, with a note on every piece it lays out
 *  before the next step takes the piece away, and sent by its own sender.
 *  Every place a builder can write a note is reached: whole pieces set down
 *  and taken away, and a note set, reworded and cleared. Returns the open log
 *  as it stood after the first send, the first kind of the log that
 *  overflowed, how many actions carrying the note that log folded, and the
 *  account of the notes. */
async function recordOneOfEveryKind(configId: string): Promise<{
  readonly sentCount: number;
  readonly entries: number;
  readonly setAside: readonly unknown[];
  readonly foldedFirst: string | undefined;
  readonly foldedNoted: number;
  readonly notes: NoteLedger;
}> {
  const notes: NoteLedger = { expected: 0, takenWithoutNote: [], copiesWithNote: [] };
  resetEditingMemoryForTesting();
  useEditorStore.setState({ configId, configRevision: 3, isPublicPreview: false });
  beginActionLogForConfig(configId);
  const { unmount } = render(React.createElement(EditorBridge));
  const editor = (): ReturnType<typeof useEditorStore.getState> => useEditorStore.getState();

  // A round set down from its card in the empty hall and noted (object.place,
  // then object.update, one per piece). A copy starts without its original's
  // note: Ctrl D, and a copy pasted (object.place). Each lands where there is
  // room for it, as a planner copies a table: beside it, or on a clear floor.
  setPlannerFeaturesForTesting({ editingKeys: true, tableSets: true, replace: true });
  await step(notes, "Set down a round", () => {
    usePlacementStore.getState().placeSetup(settleOnSurfaces(stampSetup(card("round"), { x: -5, z: 0 }, 0), usePlacementStore.getState().placedItems));
  });
  await noteEveryPiece(notes);
  const noted = piece(tablesAmong(usePlacementStore.getState().placedItems.map((item) => item.id)), 0);
  useSelectionStore.getState().select(noted);
  await step(notes, "Duplicate", () => { if (!duplicateSelection()) throw new Error("the duplicate was refused"); }, { copies: true });
  useSelectionStore.getState().select(noted);
  if (!copySelection()) throw new Error("nothing was copied");
  await step(notes, "Paste", () => {
    // The first floor point, row by row from the hall's far end, where the copied round and its chairs land clear.
    const spots = Array.from({ length: 7 * 17 }, (_, n) => ({ x: 8 - (n % 17), z: -3.3 + Math.floor(n / 17) * 1.1 }));
    if (!spots.some((at) => pasteAt(at))) throw new Error("every paste was refused");
  }, { copies: true });
  await noteEveryPiece(notes);

  // Replace: two noted rounds side by side (the round and its copy) by a
  // long table, each round's note carried to it, and the long table by a
  // round again (object.batch).
  useSelectionStore.getState().selectMultiple(nearestTwoTables());
  let longTable: readonly string[] = [];
  await step(notes, "Replace by a long table", () => {
    const replaced = replaceSelection(card("long-table"));
    if (!replaced.ok) throw new Error(replaced.reason);
    longTable = replaced.plan.add.map((added) => added.id);
  });
  await noteEveryPiece(notes);
  useSelectionStore.getState().selectMultiple(tablesAmong(longTable));
  await step(notes, "Replace by a round", () => {
    const replaced = replaceSelection(card("round"));
    if (!replaced.ok) throw new Error(replaced.reason);
  });
  await noteEveryPiece(notes);
  setPlannerFeaturesForTesting(null);
  useSelectionStore.getState().clearSelection();

  // The undo timeline's kinds, from real layout work in the Grand Hall: Lay
  // out over what stands (object.batch), its 9 rounds and 90 chairs noted.
  await step(notes, "Lay out for 90", () => { layOutRounds(90); });
  await noteEveryPiece(notes);
  const laidOut = replayObjects();

  const firstTable = usePlacementStore.getState().placedItems[0];
  if (firstTable === undefined) throw new Error("nothing laid out");
  await step(notes, "Move", () => { usePlacementStore.getState().moveItem(firstTable.id, firstTable.x + 0.75, firstTable.z - 0.5); }); // object.update
  const chair = getCatalogueItemBySlug(plannerChairSlug(null));
  if (chair === undefined) throw new Error("no planner chair in the catalogue");
  await step(notes, "Theatre rows", () => { usePlacementStore.getState().autoArrangeTheatre(chair.id, 250); }); // object.batch: the rounds become rows
  await noteEveryPiece(notes);
  await step(notes, "Lay out for 220", () => { layOutRounds(220); }); // object.batch: the rows become the room's most rounds
  await noteEveryPiece(notes);

  // A note reworded and a note cleared, as the note panel sets them
  // (object.update). The cleared piece is noted again only after other work:
  // the timeline folds a piece's next edit of the same field into the same
  // undo step, so a note cleared and put straight back is no step at all.
  await step(notes, "Reword in the note panel", () => { editor().setObjectNotes(piece(editor().objects, 3).id, REWORDED_NOTE); });
  await step(notes, "Clear in the note panel", () => { editor().setObjectNotes(piece(editor().objects, 4).id, ""); });

  // Every place the undo step's builder writes a note, through the store's
  // own entry for a scene change: a noted piece set down; a note reworded;
  // and a piece set down, one taken away and a note reworded, at once.
  await step(notes, "Set down a noted piece", () => {
    const model = piece(editor().objects, 0);
    editor().replaceObjectsFromScene([...editor().objects, { ...model, id: "set-down-noted", positionX: model.positionX + 0.5, notes: PIECE_NOTE }]);
  }); // object.place
  await step(notes, "Reword a note", () => {
    const reworded = piece(editor().objects, 0).id;
    editor().replaceObjectsFromScene(editor().objects.map((object) => (object.id === reworded ? { ...object, notes: REWORDED_NOTE } : object)));
  }); // object.update
  await step(notes, "Set down, take away and reword at once", () => {
    const taken = piece(editor().objects, 1);
    const reworded = piece(editor().objects, 2).id;
    editor().replaceObjectsFromScene([
      ...editor().objects.filter((object) => object.id !== taken.id).map((object) => (object.id === reworded ? { ...object, notes: REWORDED_NOTE } : object)),
      { ...taken, id: "set-down-with-the-rest", notes: PIECE_NOTE },
    ]);
  }); // object.batch

  await noteEveryPiece(notes);

  // A restore the time machine builds that takes a piece away, puts an
  // earlier one back and rewords a note (layout.restore).
  const current = replayObjects();
  const gone = piece(current, 5);
  const renoted = current.find((object) => object["notes"] === PIECE_NOTE && object.id !== gone.id)?.id;
  const target = [
    ...current.filter((object) => object.id !== gone.id).map((object) => (object.id === renoted ? { ...object, notes: REWORDED_NOTE } : object)),
    piece(laidOut, 0),
  ];
  const restore = planRestore(current, target, plannerActionContext(), { targetOrdinal: 1 });
  if (restore === null) throw new Error("the restore planned nothing");
  useActionLogStore.getState().append(restore);
  notes.expected += 2 * notesInStep(notesOf(current), notesOf(target));

  await step(notes, "Clear the floor", () => { usePlacementStore.getState().clearAll(); }); // object.remove
  await step(notes, "Undo", () => { editor().undo(); }, { meta: true }); // history.undo
  await step(notes, "Redo", () => { editor().redo(); }, { meta: true }); // history.redo

  // Markup: a long stroke at the store's longest, a drawing, its undo, a Clear and its undo.
  useMarkupStore.getState().setActive(true);
  drawStroke(900, 1); // markup.draw
  for (let stroke = 2; stroke <= 24; stroke += 1) drawStroke(300, stroke);
  useMarkupStore.getState().undoStroke(); // markup.erase
  useMarkupStore.getState().clearStrokes(); // markup.clear: every stroke in its inverse
  useMarkupStore.getState().undoStroke(); // markup.restore

  // The lighting rig, every change it records.
  const rig = useLightingRigStore.getState();
  rig.setCount("profile", 12); // lighting.rig.set-count
  const spot = { manufacturer: "Test Only Lights", name: "Spot 700", family: "spot" as const, channels: 24, weightKg: 18.5, modeName: "Standard 24ch" };
  const wash = { manufacturer: "Test Only Lights", name: "Wash 400", family: "wash" as const, channels: 16, weightKg: 9.2, modeName: "Basic" };
  rig.addImportedFixture(spot, 4); // lighting.rig.import-fixture
  rig.addImportedFixture(spot, 2);
  rig.addImportedFixture(wash, 6);
  const [spotId, washId] = useLightingRigStore.getState().imported.map((fixture) => fixture.id);
  if (spotId === undefined || washId === undefined) throw new Error("fixtures not imported");
  useLightingRigStore.getState().setImportedCount(spotId, 8); // lighting.rig.set-imported-count
  useLightingRigStore.getState().setImportedCount(washId, 0); // lighting.rig.remove-fixture
  useLightingRigStore.getState().removeImportedFixture(spotId);
  useLightingRigStore.getState().reset(); // lighting.rig.reset
  useLightingRigStore.getState().setCount("wash", 20);
  useLightingRigStore.getState().clear(); // lighting.rig.clear

  // Event details at the instructions' longest, as the panel records a save,
  // with a full door schedule: the deepest action the planner writes.
  const instructions = {
    ...emptyEventInstructions(),
    specialInstructions: LONG_NOTE.repeat(40).slice(0, 4000),
    accessNotes: LONG_NOTE.repeat(16).slice(0, 1500),
    doorSchedule: {
      entries: Array.from({ length: 12 }, (_, door) => ({
        label: `Door ${String(door + 1)}`,
        events: Array.from({ length: 10 }, (_, time) => ({
          at: `2027-06-12T${String(10 + time).padStart(2, "0")}:00:00.000Z`,
          kind: time % 2 === 0 ? "open" : "lock",
          note: LONG_NOTE.repeat(3).slice(0, 200),
        })),
      })),
    },
  };
  logPlannerAction({
    intent: "event.details.update",
    tool: "event-details",
    payload: { instructions },
    inverse: { instructions: emptyEventInstructions() },
  });

  await flushOpenLog();
  const written = useActionLogStore.getState();
  const first = { sentCount: written.sentCount, entries: written.entries.length, setAside: written.setAside };

  // Work kept on this device, restored as the layout opens, then saved (object.place).
  await restoreKeptWork(notes);

  // A full log folds its oldest entries into one summary (log.summarized):
  // the first it folds are restores that carry the note.
  useActionLogStore.getState().beginLog(FOLD_CONFIG);
  const notedIds = [piece(laidOut, 1), piece(laidOut, 2)].map((back, index) => {
    const folded = planRestore([], [back], plannerActionContext(), { targetOrdinal: index + 1 });
    if (folded === null) throw new Error("the restore planned nothing");
    useActionLogStore.getState().append(folded);
    return folded.id;
  });
  for (let n = 0; n <= MAX_ACTION_LOG_ENTRIES; n += 1) {
    useLightingRigStore.getState().setCount("par", n % 2 === 0 ? 4 : 6);
  }
  const foldedFirst = useActionLogStore.getState().entries[0]?.intent;
  const foldedNoted = notedIds.filter((id) => !useActionLogStore.getState().entries.some((entry) => entry.id === id)).length;
  await flushOpenLog();
  unmount();
  return { ...first, foldedFirst, foldedNoted, notes };
}
