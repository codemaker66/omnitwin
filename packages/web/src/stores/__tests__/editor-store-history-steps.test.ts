import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginActionLogForConfig, closeLayout, placedObjectToEditor, sendHistoryAsPageGoes, setEditorConflictPolicy, useEditorStore } from "../editor-store.js";
import { useActionLogStore } from "../action-log-store.js";
import { resetActionLogSyncForTests } from "../action-log-sync.js";
import { useSelectionStore } from "../selection-store.js";
import { useAuthStore } from "../auth-store.js";
import { watchPlannerPageLeave } from "../../components/editor/EditorBridge.js";
import { ApiError } from "../../api/client.js";
import { authBatchSave, getConfig, type BatchObjectInput, type Configuration, type PlacedObject } from "../../api/configurations.js";
import { postActionBatch } from "../../api/action-log.js";
import { applyDelta, ReplayDeltaSchema, type ReplayObject } from "../../lib/action-log-replay.js";

// ---------------------------------------------------------------------------
// Every change a planner makes reaches the layout's change history, once and
// whole. Each undo step is one action in the history: its number is the
// timeline's own and never used twice (a step dropped from the timeline keeps
// its number), it is sent only once nothing more can fold into it, and it is
// sent before it is dropped for someone else's change.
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
  return useActionLogStore.getState().entries.map((entry) => {
    const label = (entry.payload as { label?: unknown } | null)?.label;
    return `${entry.intent}: ${typeof label === "string" ? label : ""}`;
  });
}

/** The kinds alone. */
function kinds(): readonly string[] {
  return useActionLogStore.getState().entries.map((entry) => entry.intent);
}

/** Every value a field took in what the history holds, in order. */
function valuesSent(field: "notes" | "positionX"): readonly unknown[] {
  return useActionLogStore.getState().entries.flatMap((entry) =>
    ((entry.payload as { updated?: readonly { after: Record<string, unknown> }[] } | null)?.updated ?? [])
      .flatMap((patch) => (field in patch.after ? [patch.after[field]] : [])));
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

const post = vi.mocked(postActionBatch);

beforeEach(() => {
  localStorage.clear();
  store().reset();
  useSelectionStore.getState().clearSelection();
  useActionLogStore.getState().reset();
  post.mockClear();
});

afterEach(() => {
  setEditorConflictPolicy("report");
  useAuthStore.getState().setUser(null);
  vi.useRealTimers();
});

describe("every change reaches the change history once and whole", () => {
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

  it("records nothing for a note cleared and put straight back across a save, and every gesture after it", async () => {
    // The clearing and the note put back are one undo step that ends where it
    // began, so neither is a change of the layout's: the history holds the
    // gestures after them, and nothing passes over any of those.
    open([wire(FIRST, 1, NOTE)]);
    await serverAnswers([wire(FIRST, 1, "")]);
    store().setObjectNotes(FIRST, "");
    expect(await store().saveToServer(true)).toBe(true);
    store().setObjectNotes(FIRST, NOTE);

    expect(store().objects.find((object) => object.id === FIRST)?.notes).toBe(NOTE);
    expect(store().history.past).toHaveLength(0);
    setDownATableAndGoOn(FIRST);
    expect(kinds(), recorded().join(" | ")).toEqual(["object.place", "object.update", "history.undo"]);
    expect(valuesSent("notes")).toEqual([]);
  });

  it("records the whole of a note typed on across a save, as the one undo step it is", async () => {
    open([wire(FIRST, 1, "")]);
    await serverAnswers([wire(FIRST, 1, "Table 5, seat 4")]);
    store().setObjectNotes(FIRST, "Table 5, seat 4");
    expect(await store().saveToServer(true)).toBe(true);
    store().setObjectNotes(FIRST, NOTE);

    setDownATableAndGoOn(FIRST);
    expect(valuesSent("notes"), recorded().join(" | ")).toEqual([NOTE]);
    expect(kinds()).toEqual(["object.update", "object.place", "object.update", "history.undo"]);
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

  it("records the whole of a drag held while someone else's change to another piece arrives", () => {
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    const drag = store().beginHistoryGesture();
    if (drag === null) throw new Error("no gesture began");
    store().updateObject(FIRST, { positionX: 2 });
    store().yieldObjectsToRemote([SECOND]);
    store().updateObject(FIRST, { positionX: 3 });
    store().updateObject(FIRST, { positionX: 4 });
    store().endHistoryGesture(drag);

    expect(kinds()).toEqual(["object.update"]);
    expect(valuesSent("positionX")).toEqual([4]);
  });

  it("sends a step a save could not take once the timeline it stood on is replaced", async () => {
    // The answer holds rows the save did not send, so its ids cannot be
    // aligned with the timeline, and the store starts an empty one.
    open([wire(FIRST, 1, "")]);
    const configurations = await import("../../api/configurations.js");
    vi.mocked(configurations.authBatchSave).mockResolvedValue({ revision: 4, objects: [
      wire("00000000-0000-4000-8000-000000000055", 1, ""), wire("00000000-0000-4000-8000-000000000066", 2, ""),
      wire("00000000-0000-4000-8000-000000000077", 3, ""),
    ] });
    store().updateObject(FIRST, { positionX: 2 });
    await store().saveToServer(true);

    expect(store().history.past).toHaveLength(0);
    expect(kinds()).toEqual(["object.update"]);
    expect(valuesSent("positionX")).toEqual([2]);
  });

  it("records a nudge made again just after a note was retyped to the words it already held", () => {
    // A nudge; the note retyped word by word to what it was, a step that ends
    // where it began and goes; the same nudge again, quickly. The first nudge
    // was sent when the note's step began over it, so the second is a step of
    // its own: the history holds both, and so does undo.
    open([wire(FIRST, 1, ""), wire(SECOND, 4, NOTE)]);
    store().updateObject(FIRST, { positionX: 1.25 });
    const words = NOTE.split(" ");
    for (let count = 1; count <= words.length; count += 1) store().setObjectNotes(SECOND, words.slice(0, count).join(" "));
    expect(store().objects.find((object) => object.id === SECOND)?.notes).toBe(NOTE);
    store().updateObject(FIRST, { positionX: 1.5 });
    expect(store().history.past).toHaveLength(2);

    setDownATableAndGoOn(SECOND);
    expect(valuesSent("positionX"), recorded().join(" | ")).toEqual([1.25, 1.5, 7]);
    expect(kinds()).toEqual(["object.update", "object.update", "object.place", "object.update", "history.undo"]);
  });

  it("records a nudge made again just after someone else's change emptied the step above it", () => {
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    store().updateObject(FIRST, { positionX: 1.25 });
    store().updateObject(SECOND, { positionX: 5 });
    store().yieldObjectsToRemote([SECOND]);
    store().updateObject(FIRST, { positionX: 1.5 });
    expect(store().history.past).toHaveLength(2);

    setDownATableAndGoOn(SECOND);
    expect(valuesSent("positionX"), recorded().join(" | ")).toEqual([1.25, 5, 1.5, 7]);
    expect(kinds()).toEqual(["object.update", "object.update", "object.update", "object.place", "object.update", "history.undo"]);
  });

  it("keeps a group drag one step and one entry when someone else changes one of its pieces mid-drag, without that piece", () => {
    // The drag's movement of the piece they changed is replaced on screen by
    // their change and is not in the history: sending it would make one undo
    // step two entries, or lose what the drag did afterwards.
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    const opened = store().objects;
    const drag = store().beginHistoryGesture();
    if (drag === null) throw new Error("no gesture began");
    store().moveObjectsByDelta(new Set([FIRST, SECOND]), 0.5, 0);
    store().moveObjectsByDelta(new Set([FIRST, SECOND]), 0.5, 0);

    const confirmed = store().baseObjects.find((object) => object.id === FIRST);
    if (confirmed === undefined) throw new Error("no confirmed copy");
    const theirs = { ...confirmed, positionX: -3 };
    useEditorStore.setState({ baseObjects: store().baseObjects.map((object) => (object.id === FIRST ? theirs : object)) });
    store().yieldObjectsToRemote([FIRST]);
    expect(kinds()).toEqual([]);

    store().moveObjectsByDelta(new Set([SECOND]), 0.5, 0);
    store().endHistoryGesture(drag);

    expect(store().history.past).toHaveLength(1);
    expect(kinds()).toEqual(["object.update"]);
    const payload = ReplayDeltaSchema.parse(useActionLogStore.getState().entries[0]?.payload);
    expect(payload.updated.map((patch) => patch.id)).toEqual([SECOND]);

    // Replayed from the layout as opened, with their change where it came,
    // the history gives the pieces on screen.
    const issues: string[] = [];
    const withTheirs: readonly ReplayObject[] = opened.map((object) => ({ ...(object.id === FIRST ? theirs : object) }));
    expect(applyDelta(withTheirs, payload, 1, issues)).toEqual(store().objects);
    expect(issues).toEqual([]);

    // Undo takes back the drag of the other piece and leaves theirs alone.
    store().undo();
    expect(store().objects.find((object) => object.id === FIRST)?.positionX).toBe(-3);
    expect(store().objects.find((object) => object.id === SECOND)).toEqual(opened[1]);
  });
});

describe("a change reaches the server without waiting for a save that may never come", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("sends one edit saved while it could still change, once nothing more can fold into it", async () => {
    open([wire(FIRST, 1, "")]);
    await serverAnswers([wire(FIRST, 2, "")]);
    store().updateObject(FIRST, { positionX: 2 });

    // A save as a shared layout makes it, 400 ms after the edit: the same edit
    // can still fold into the step, so the step is not sent with it.
    await vi.advanceTimersByTimeAsync(400);
    expect(await store().saveToServer(true)).toBe(true);
    expect(store().isDirty).toBe(false);
    expect(kinds()).toEqual([]);

    await vi.advanceTimersByTimeAsync(400);
    expect(kinds()).toEqual([]);

    // 850 ms after the edit, with no save after the first, the step is sent,
    // anchored to the revision that holds it.
    await vi.advanceTimersByTimeAsync(60);
    expect(kinds()).toEqual(["object.update"]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toBe(LAYOUT);
    expect(post.mock.calls[0]?.[1].revision).toBe(4);
  });

  it("seals one edit not yet saved once nothing more can fold into it, and the save that carries it sends it", async () => {
    open([wire(FIRST, 1, "")]);
    await serverAnswers([wire(FIRST, 2, "")]);
    store().updateObject(FIRST, { positionX: 2 });

    await vi.advanceTimersByTimeAsync(860);
    expect(kinds()).toEqual(["object.update"]);
    expect(post).not.toHaveBeenCalled();

    expect(await store().saveToServer(true)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[1].revision).toBe(4);
    expect(post.mock.calls[0]?.[1].actions.map((action) => action.intent)).toEqual(["object.update"]);
  });

  it("sends the open step as the page goes, and nothing folds into it afterwards", async () => {
    open([wire(FIRST, 1, "")]);
    await serverAnswers([wire(FIRST, 2, "")]);
    store().updateObject(FIRST, { positionX: 2 });
    await vi.advanceTimersByTimeAsync(400);
    expect(await store().saveToServer(true)).toBe(true);
    expect(kinds()).toEqual([]);

    sendHistoryAsPageGoes();
    expect(kinds()).toEqual(["object.update"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);

    store().updateObject(FIRST, { positionX: 3 });
    expect(store().history.past).toHaveLength(2);
  });

  it("seals the open step as the page goes with work unsaved, for the save sent with it", async () => {
    open([wire(FIRST, 1, "")]);
    store().updateObject(FIRST, { positionX: 2 });

    sendHistoryAsPageGoes();
    expect(kinds()).toEqual(["object.update"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(post).not.toHaveBeenCalled();
  });

  it("leaves a held drag to its own end as the page goes", () => {
    open([wire(FIRST, 1, "")]);
    const drag = store().beginHistoryGesture();
    if (drag === null) throw new Error("no gesture began");
    store().updateObject(FIRST, { positionX: 2 });

    sendHistoryAsPageGoes();
    expect(kinds()).toEqual([]);
    store().updateObject(FIRST, { positionX: 3 });
    store().endHistoryGesture(drag);
    expect(kinds()).toEqual(["object.update"]);
    expect(valuesSent("positionX")).toEqual([3]);
  });
});

// ---------------------------------------------------------------------------
// Beside a colleague. Their save can reach this planner's open step: taken in
// as a newer copy, met by this planner's own save, or as a live move. When no
// drag is held, the step that loses a piece to them is sent whole first, and
// nothing folds into it afterwards.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-0000000000a1";
const SPACE = "00000000-0000-4000-8000-000000000051";
const NAMES: Readonly<Record<string, string>> = { [FIRST]: "first", [SECOND]: "second" };

/** The layout as the server holds it at a revision. */
function copyOf(revision: number, pieces: readonly PlacedObject[]): Configuration {
  return { id: LAYOUT, spaceId: SPACE, venueId: VENUE, userId: null, name: "Dinner", isPublicPreview: false, revision, objects: [...pieces] };
}

/** What a server answers a save with: the pieces as they were sent. */
function echo(batch: readonly BatchObjectInput[]): PlacedObject[] {
  return batch.map((sent) => ({ id: sent.id ?? "unnamed", configurationId: LAYOUT, assetDefinitionId: sent.assetDefinitionId,
    positionX: String(sent.positionX), positionY: String(sent.positionY), positionZ: String(sent.positionZ), rotationX: String(sent.rotationX),
    rotationY: String(sent.rotationY), rotationZ: String(sent.rotationZ), scale: String(sent.scale), sortOrder: sent.sortOrder,
    metadata: sent.metadata ?? null }));
}

/** Every move along the hall the history holds, in order. */
function movesSaid(): readonly string[] {
  return useActionLogStore.getState().entries.flatMap((entry) =>
    ((entry.payload as { updated?: readonly { id: string; after: Record<string, unknown> }[] } | null)?.updated ?? [])
      .flatMap((patch) => ("positionX" in patch.after ? [`${NAMES[patch.id] ?? patch.id} to ${String(patch.after["positionX"])}`] : [])));
}

/** Where each piece stands in what a save sent. */
function sentPositions(batch: readonly BatchObjectInput[]): readonly string[] {
  return batch.map((sent) => `${NAMES[sent.id ?? ""] ?? String(sent.id)} at ${String(sent.positionX)}`);
}

const save = vi.mocked(authBatchSave);
const xOf = (id: string): number | undefined => store().objects.find((object) => object.id === id)?.positionX;

describe("a nudge of two tables while a colleague moves one of them", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetActionLogSyncForTests();
    save.mockReset();
    save.mockImplementation((_layout, batch, expected) => Promise.resolve({ revision: expected + 1, objects: echo(batch) }));
  });

  it("is in the history whole when the colleague's earlier save is taken in and this nudge stays", async () => {
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    store().moveObjectsByDelta(new Set([FIRST, SECOND]), 0.5, 0);
    await vi.advanceTimersByTimeAsync(200);
    expect(store().adoptServerConfiguration(copyOf(4, [wire(FIRST, 1.25, ""), wire(SECOND, 4, "")])).status).toBe("rebased");

    // The screen: this planner moved the first table last, so it stays where they put it.
    expect([xOf(FIRST), xOf(SECOND)]).toEqual([1.5, 4.5]);
    // The history: the nudge, whole, sent as the colleague's copy was taken in.
    expect(movesSaid()).toEqual(["first to 1.5", "second to 4.5"]);
    // The saved layout: the next save sends the first table where this planner put it.
    expect(await store().saveToServer(true)).toBe(true);
    expect(sentPositions(save.mock.calls.at(-1)?.[1] ?? [])).toEqual(["first at 1.5", "second at 4.5"]);
    await vi.advanceTimersByTimeAsync(900);
    expect(movesSaid()).toEqual(["first to 1.5", "second to 4.5"]);
  });

  it("is in the history whole when this planner's save meets the colleague's and is laid over it", async () => {
    setEditorConflictPolicy("rebase");
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    let refused = false;
    save.mockImplementation((_layout, batch, expected) => {
      if (refused) return Promise.resolve({ revision: expected + 1, objects: echo(batch) });
      refused = true;
      return Promise.reject(new ApiError(409, "Layout changed on the server.", "REVISION_CONFLICT",
        { expectedRevision: expected, currentRevision: 4, changedBy: null, changedAt: null }));
    });
    vi.mocked(getConfig).mockResolvedValue(copyOf(4, [wire(FIRST, 1.25, ""), wire(SECOND, 4, "")]));
    store().moveObjectsByDelta(new Set([FIRST, SECOND]), 0.5, 0);
    await vi.advanceTimersByTimeAsync(400);
    expect(await store().saveToServer(true)).toBe(true);

    // The saved layout: the second save, laid over theirs, holds this planner's nudge.
    expect(save).toHaveBeenCalledTimes(2);
    expect(sentPositions(save.mock.calls[1]?.[1] ?? [])).toEqual(["first at 1.5", "second at 4.5"]);
    expect(store().configRevision).toBe(5);
    // The screen: the same.
    expect([xOf(FIRST), xOf(SECOND)]).toEqual([1.5, 4.5]);
    // The history: the nudge, whole.
    await vi.advanceTimersByTimeAsync(900);
    expect(movesSaid()).toEqual(["first to 1.5", "second to 4.5"]);
  });

  it("keeps a table taken away after the colleague's live move of it away when this planner's save meets their next save", async () => {
    // The colleague moves the first table live, and this planner's editor
    // yields it to them; then this planner takes it away. The colleague then
    // saves a move of the second table, their copy holding the first where
    // they left it; this planner's save meets theirs and is laid over it.
    setEditorConflictPolicy("rebase");
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    const confirmed = store().baseObjects.find((object) => object.id === FIRST);
    if (confirmed === undefined) throw new Error("no confirmed copy");
    useEditorStore.setState({ baseObjects: store().baseObjects.map((object) => (object.id === FIRST ? { ...confirmed, positionX: -2 } : object)) });
    store().yieldObjectsToRemote([FIRST]);
    store().removeObject(FIRST);
    let refused = false;
    save.mockImplementation((_layout, batch, expected) => {
      if (refused) return Promise.resolve({ revision: expected + 1, objects: echo(batch) });
      refused = true;
      return Promise.reject(new ApiError(409, "Layout changed on the server.", "REVISION_CONFLICT",
        { expectedRevision: expected, currentRevision: 4, changedBy: null, changedAt: null }));
    });
    vi.mocked(getConfig).mockResolvedValue(copyOf(4, [wire(FIRST, -2, ""), wire(SECOND, 6, "")]));
    await vi.advanceTimersByTimeAsync(400);
    expect(await store().saveToServer(true)).toBe(true);
    const standing = (): readonly number[] => store().objects.map((object) => object.positionX);

    // The screen and the saved layout: the first table stays away, the second
    // stands where the colleague put it.
    expect(standing()).toEqual([6]);
    expect(sentPositions(save.mock.calls[1]?.[1] ?? [])).toEqual(["second at 6"]);
    // Undo and redo are this planner's own steps: the table comes back where
    // it was taken from, and goes again.
    store().undo();
    expect([...standing()].sort((a, b) => a - b)).toEqual([-2, 6]);
    store().redo();
    expect(standing()).toEqual([6]);
    // The history: the table taken away, undone, and taken away again.
    await vi.advanceTimersByTimeAsync(900);
    expect(kinds()).toEqual(["object.remove", "history.undo", "history.redo"]);
  });

  it("is in the history whole before the colleague's live move of one of them replaces it", async () => {
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    store().moveObjectsByDelta(new Set([FIRST, SECOND]), 0.5, 0);
    await vi.advanceTimersByTimeAsync(200);
    const confirmed = store().baseObjects.find((object) => object.id === FIRST);
    if (confirmed === undefined) throw new Error("no confirmed copy");
    useEditorStore.setState({ baseObjects: store().baseObjects.map((object) => (object.id === FIRST ? { ...confirmed, positionX: -3 } : object)) });
    store().yieldObjectsToRemote([FIRST]);

    // The screen: the first table where the colleague put it, the second where this planner did.
    expect([xOf(FIRST), xOf(SECOND)]).toEqual([-3, 4.5]);
    // The history: this planner's nudge, whole, before their move (which is theirs to record).
    expect(movesSaid()).toEqual(["first to 1.5", "second to 4.5"]);
    // The saved layout: the next save sends the colleague's place for the first table.
    expect(await store().saveToServer(true)).toBe(true);
    expect(sentPositions(save.mock.calls.at(-1)?.[1] ?? [])).toEqual(["first at -3", "second at 4.5"]);
    // Nothing more folds into the nudge.
    store().updateObject(SECOND, { positionX: 5 });
    expect(store().history.past).toHaveLength(2);
  });
});

describe("leaving the page and saving for a guest", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetActionLogSyncForTests();
    save.mockReset();
    save.mockImplementation((_layout, batch, expected) => Promise.resolve({ revision: expected + 1, objects: echo(batch) }));
  });

  it("sends the last nudge with the answer to the save made as the page hides", async () => {
    let visibility: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    const stop = watchPlannerPageLeave();
    try {
      store().updateObject(FIRST, { positionX: 2 });
      await vi.advanceTimersByTimeAsync(500);
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(20);
      expect(save).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledTimes(1);
      expect(post.mock.calls[0]?.[1].revision).toBe(4);
      expect(movesSaid()).toEqual(["first to 2"]);
    } finally {
      stop();
      visibility = "visible";
    }
  });

  it("sends the last edit of venue staff on a guest's draft as they close it", async () => {
    useAuthStore.getState().setUser({ id: "user-staff", email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Staff" });
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    useEditorStore.setState({ venueId: VENUE, isPublicPreview: true, notesIncluded: true });
    store().updateObject(FIRST, { positionX: 2 });
    closeLayout();
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[1].actions.map((action) => action.intent)).toEqual(["object.update"]);
  });

  it("sends the last edit of venue staff on a guest's draft, saved while it could still change", async () => {
    useAuthStore.getState().setUser({ id: "user-staff", email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Staff" });
    open([wire(FIRST, 1, ""), wire(SECOND, 4, "")]);
    useEditorStore.setState({ venueId: VENUE, isPublicPreview: true, notesIncluded: true });
    store().updateObject(FIRST, { positionX: 2 });
    await vi.advanceTimersByTimeAsync(400);
    expect(await store().saveToServer(true)).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(movesSaid()).toEqual(["first to 2"]);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
