import { beforeEach, describe, expect, it, vi } from "vitest";
import { beginActionLogForConfig, placedObjectToEditor, useEditorStore } from "../editor-store.js";
import { useActionLogStore } from "../action-log-store.js";
import { useSelectionStore } from "../selection-store.js";
import type { PlacedObject } from "../../api/configurations.js";

// Measuring only, never kept: whether every gesture reaches the change
// history when the undo timeline drops a step. It drops a step that ends
// where it began (a piece picked up and put back, a note cleared and put
// straight back) and a step whose pieces someone else has since changed. The
// next step then takes the dropped step's number, and the recorder passes
// over any number it has already recorded (createActionEmitter's seal).
// Every case states what a planner did, in order; a case that fails shows
// which of those gestures the history never heard of.

vi.mock("../../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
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

const LAYOUT = "00000000-0000-4000-8000-0000000000e0";
const FIRST = "00000000-0000-4000-8000-000000000001";
const SECOND = "00000000-0000-4000-8000-000000000002";
const TABLE = "round-table-6ft";
const NOTE = "Table 5, seat 4: severe peanut allergy";

function wire(id: string, positionX: number, notes: string): PlacedObject {
  return { id, configurationId: LAYOUT, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa", positionX: positionX.toFixed(3),
    positionY: "0.000", positionZ: "1.000", rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: 0,
    metadata: notes === "" ? null : { notes } };
}

const store = (): ReturnType<typeof useEditorStore.getState> => useEditorStore.getState();

/** A layout open as it was last saved, with nothing on its undo timeline. */
function open(pieces: readonly PlacedObject[]): void {
  const objects = pieces.map(placedObjectToEditor);
  useEditorStore.setState({ configId: LAYOUT, configRevision: 3, isPublicPreview: false, objects, baseObjects: objects,
    history: { past: [], future: [] }, selectedObjectId: null, isDirty: false });
  beginActionLogForConfig(LAYOUT);
}

/** The server takes the next save and answers with these pieces. */
async function serverAnswers(pieces: readonly PlacedObject[]): Promise<void> {
  const configurations = await import("../../api/configurations.js");
  vi.mocked(configurations.authBatchSave).mockResolvedValue({ revision: 4, objects: [...pieces] });
}

/** Every gesture the change history holds, in order: its kind and its label. */
function recorded(): readonly string[] {
  return useActionLogStore.getState().entries.map((entry) => `${entry.intent}: ${String((entry.payload as { label?: unknown } | null)?.label ?? "")}`);
}

/** The kinds alone. */
function kinds(): readonly string[] {
  return useActionLogStore.getState().entries.map((entry) => entry.intent);
}

/** A table set down, then a piece moved, then Undo: the last two are there to
 *  seal the table's own step, as any later work does. */
function setDownATableAndGoOn(movedAfterwards: string): void {
  store().bumpHistoryEpoch();
  store().addObject(TABLE, 3, 0, 3);
  store().bumpHistoryEpoch();
  store().updateObject(movedAfterwards, { positionX: 7 });
  store().undo();
}

beforeEach(() => {
  localStorage.clear();
  store().reset();
  useSelectionStore.getState().clearSelection();
  useActionLogStore.getState().reset();
});

describe("every gesture reaches the change history", () => {
  it("records a table set down after an Undo and a piece picked up and put back where it was", () => {
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    store().updateObject(FIRST, { positionX: 2 });
    store().bumpHistoryEpoch();
    store().updateObject(SECOND, { positionX: 5 });
    store().undo();

    // One pointer drag: a step along, and back to where it stood.
    const drag = store().beginHistoryGesture();
    if (drag === null) throw new Error("no gesture began");
    store().updateObject(SECOND, { positionX: 6 });
    store().updateObject(SECOND, { positionX: 4 });
    store().endHistoryGesture(drag);

    setDownATableAndGoOn(FIRST);
    expect(kinds(), recorded().join(" | ")).toEqual(
      ["object.update", "object.update", "history.undo", "object.place", "object.update", "history.undo"]);
  });

  it("records a drag after an Undo whose path crosses the spot it began at", () => {
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    store().updateObject(FIRST, { positionX: 2 });
    store().bumpHistoryEpoch();
    store().updateObject(SECOND, { positionX: 5 });
    store().undo();

    const drag = store().beginHistoryGesture();
    if (drag === null) throw new Error("no gesture began");
    store().updateObject(SECOND, { positionX: 3 });
    store().updateObject(SECOND, { positionX: 4 });
    store().updateObject(SECOND, { positionX: 9 });
    store().endHistoryGesture(drag);

    expect(store().objects.find((object) => object.id === SECOND)?.positionX).toBe(9);
    expect(kinds(), recorded().join(" | ")).toEqual(["object.update", "object.update", "history.undo", "object.update"]);
  });

  it("records a note put straight back after a save of its clearing, and the gesture after it", async () => {
    open([wire(FIRST, 1, NOTE)]);
    await serverAnswers([wire(FIRST, 1, "")]);
    store().setObjectNotes(FIRST, "");
    expect(await store().saveToServer(true)).toBe(true);
    store().setObjectNotes(FIRST, NOTE);

    expect(store().objects.find((object) => object.id === FIRST)?.notes).toBe(NOTE);
    setDownATableAndGoOn(FIRST);
    expect(kinds(), recorded().join(" | ")).toEqual(
      ["object.update", "object.update", "object.place", "object.update", "history.undo"]);
  });

  it("records the rest of a note typed on after a save took its first words", async () => {
    open([wire(FIRST, 1, "")]);
    await serverAnswers([wire(FIRST, 1, "Table 5, seat 4")]);
    store().setObjectNotes(FIRST, "Table 5, seat 4");
    expect(await store().saveToServer(true)).toBe(true);
    store().setObjectNotes(FIRST, NOTE);

    setDownATableAndGoOn(FIRST);
    const notesSaid = useActionLogStore.getState().entries.flatMap((entry) =>
      ((entry.payload as { updated?: readonly { after: { notes?: string } }[] }).updated ?? []).flatMap((patch) => patch.after.notes ?? []));
    expect(notesSaid, recorded().join(" | ")).toEqual(["Table 5, seat 4", NOTE]);
  });

  it("records a table set down after someone else changed the piece of the last step", () => {
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    store().updateObject(FIRST, { positionX: 2 });
    store().bumpHistoryEpoch();
    store().updateObject(SECOND, { positionX: 5 });
    store().yieldObjectsToRemote([SECOND]);

    setDownATableAndGoOn(FIRST);
    expect(kinds(), recorded().join(" | ")).toEqual(
      ["object.update", "object.update", "object.place", "object.update", "history.undo"]);
  });
});
