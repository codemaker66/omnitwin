import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginActionLogForConfig, placedObjectToEditor, setEditorConflictPolicy, useEditorStore } from "../editor-store.js";
import { useActionLogStore } from "../action-log-store.js";
import { resetActionLogSyncForTests } from "../action-log-sync.js";
import { useSelectionStore } from "../selection-store.js";
import { useAuthStore } from "../auth-store.js";
import { watchPlannerPageLeave } from "../../components/editor/EditorBridge.js";
import { ApiError } from "../../api/client.js";
import { authBatchSave, getConfig, type BatchObjectInput, type Configuration, type PlacedObject } from "../../api/configurations.js";
import { postActionBatch } from "../../api/action-log.js";

// Measuring only, never kept. Each case is something a planner does while a
// colleague works in the same layout, or as the page is left, and asks one
// thing: is what they did in the change history?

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

const LAYOUT = "00000000-0000-4000-8000-0000000000e0";
const OTHER = "00000000-0000-4000-8000-0000000000e9";
const SPACE = "00000000-0000-4000-8000-000000000051";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
const FIRST = "00000000-0000-4000-8000-000000000001";
const SECOND = "00000000-0000-4000-8000-000000000002";
const NAMES: Readonly<Record<string, string>> = { [FIRST]: "first", [SECOND]: "second" };

function wire(id: string, positionX: number): PlacedObject {
  return { id, configurationId: LAYOUT, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa", positionX: positionX.toFixed(3),
    positionY: "0.000", positionZ: "1.000", rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: 0,
    metadata: null };
}

/** The layout as the server holds it at a revision. */
function copyOf(revision: number, pieces: readonly PlacedObject[], id = LAYOUT): Configuration {
  return { id, spaceId: SPACE, venueId: VENUE, userId: null, name: "Dinner", isPublicPreview: false, revision, objects: [...pieces] };
}

/** What a server answers a save with: the pieces as they were sent. */
function echo(batch: readonly BatchObjectInput[]): PlacedObject[] {
  return batch.map((sent) => ({ id: sent.id ?? "unnamed", configurationId: LAYOUT, assetDefinitionId: sent.assetDefinitionId,
    positionX: String(sent.positionX), positionY: String(sent.positionY), positionZ: String(sent.positionZ), rotationX: String(sent.rotationX),
    rotationY: String(sent.rotationY), rotationZ: String(sent.rotationZ), scale: String(sent.scale), sortOrder: sent.sortOrder,
    metadata: sent.metadata ?? null }));
}

const store = (): ReturnType<typeof useEditorStore.getState> => useEditorStore.getState();
const post = vi.mocked(postActionBatch);
const save = vi.mocked(authBatchSave);
const wait = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); };
const xOf = (id: string): number | undefined => store().objects.find((object) => object.id === id)?.positionX;

function open(pieces: readonly PlacedObject[]): void {
  const objects = pieces.map(placedObjectToEditor);
  useEditorStore.setState({ configId: LAYOUT, spaceId: SPACE, venueId: VENUE, configRevision: 3, isPublicPreview: false, objects,
    baseObjects: objects, history: { past: [], future: [] }, selectedObjectId: null, isDirty: false, isSaving: false, isOnline: true,
    saveConflict: null, saveError: null, saveErrorCode: null });
  beginActionLogForConfig(LAYOUT);
}

interface Patch { readonly id: string; readonly before: Readonly<Record<string, unknown>>; readonly after: Readonly<Record<string, unknown>> }

function patchesOf(payload: unknown): readonly Patch[] {
  return (payload as { readonly updated?: readonly Patch[] } | null)?.updated ?? [];
}

/** Every move along the hall the history holds, in order: which piece, and where to. */
function movesSaid(): readonly string[] {
  return useActionLogStore.getState().entries.flatMap((entry) => patchesOf(entry.payload)
    .flatMap((patch) => ("positionX" in patch.after ? [`${NAMES[patch.id] ?? patch.id} to ${String(patch.after["positionX"])}`] : [])));
}

const BOTH = [wire(FIRST, 1), wire(SECOND, 4)];
let visibility: DocumentVisibilityState = "visible";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T10:00:00.000Z"));
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  localStorage.clear();
  store().reset();
  useSelectionStore.getState().clearSelection();
  useActionLogStore.getState().reset();
  resetActionLogSyncForTests();
  post.mockClear();
  save.mockReset();
  save.mockImplementation((_layout, batch, expected) => Promise.resolve({ revision: expected + 1, objects: echo(batch) }));
});

afterEach(() => {
  setEditorConflictPolicy("report");
  useAuthStore.getState().setUser(null);
  vi.useRealTimers();
});

describe("two tables nudged together beside a colleague", () => {
  it("are both in the history when the colleague's earlier save of one of them arrives a moment later and this nudge stays", async () => {
    open(BOTH);
    store().moveObjectsByDelta(new Set([FIRST, SECOND]), 0.5, 0);
    await wait(200);
    expect(store().adoptServerConfiguration(copyOf(4, [wire(FIRST, 1.25), wire(SECOND, 4)])).status).toBe("rebased");
    // This planner moved it last, so it stays where they put it and is what the next save sends.
    expect(xOf(FIRST)).toBe(1.5);
    await wait(900);
    expect(movesSaid()).toEqual(["first to 1.5", "second to 4.5"]);
  });

  it("are both in the history when the save of the nudge meets that colleague's save", async () => {
    setEditorConflictPolicy("rebase");
    open(BOTH);
    let refused = false;
    save.mockImplementation((_layout, batch, expected) => {
      if (refused) return Promise.resolve({ revision: expected + 1, objects: echo(batch) });
      refused = true;
      return Promise.reject(new ApiError(409, "Layout changed on the server.", "REVISION_CONFLICT",
        { expectedRevision: expected, currentRevision: 4, changedBy: null, changedAt: null }));
    });
    vi.mocked(getConfig).mockResolvedValue(copyOf(4, [wire(FIRST, 1.25), wire(SECOND, 4)]));
    store().moveObjectsByDelta(new Set([FIRST, SECOND]), 0.5, 0);
    await wait(400);
    expect(await store().saveToServer(true)).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
    expect(xOf(FIRST)).toBe(1.5);
    expect(store().configRevision).toBe(5);
    await wait(900);
    expect(movesSaid()).toEqual(["first to 1.5", "second to 4.5"]);
  });

  it("are both in the history when the nudge was saved before the colleague moved one of them", async () => {
    open(BOTH);
    store().moveObjectsByDelta(new Set([FIRST, SECOND]), 0.5, 0);
    await wait(400);
    expect(await store().saveToServer(true)).toBe(true);
    await wait(100);
    expect(store().adoptServerConfiguration(copyOf(5, [wire(FIRST, -3), wire(SECOND, 4.5)])).status).toBe("adopted");
    expect(xOf(FIRST)).toBe(-3);
    await wait(900);
    expect(movesSaid()).toEqual(["first to 1.5", "second to 4.5"]);
  });
});

describe("the page is left", () => {
  it("has sent the last nudge by the time the save made as the page hides is answered", async () => {
    open(BOTH);
    const stop = watchPlannerPageLeave();
    try {
      store().updateObject(FIRST, { positionX: 2 });
      await wait(500);
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      await wait(20);
      expect(save).toHaveBeenCalledTimes(1);
      expect(store().isDirty).toBe(false);
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("sends the history of a change made a second before the tab closes", async () => {
    // A closed page never hears its save answered.
    save.mockImplementation(() => new Promise(() => undefined));
    open(BOTH);
    const stop = watchPlannerPageLeave();
    try {
      store().updateObject(FIRST, { positionX: 2 });
      await wait(1_000);
      window.dispatchEvent(new Event("pagehide"));
      await wait(5_000);
      expect(save).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });
});

describe("a save", () => {
  it("made by venue staff on a guest's draft within a moment of the last edit is followed by that edit's history", async () => {
    useAuthStore.getState().setUser({ id: "user-staff", email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Staff" });
    open(BOTH);
    useEditorStore.setState({ isPublicPreview: true, notesIncluded: true });
    store().updateObject(FIRST, { positionX: 2 });
    await wait(400);
    expect(await store().saveToServer(true)).toBe(true);
    await wait(2_000);
    expect(movesSaid()).toEqual(["first to 2"]);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("is named by no history entry holding more than that save does", async () => {
    // A slow save; the same table nudged again while it is out.
    save.mockImplementation((_layout, batch, expected) => new Promise((resolve) => {
      const answer = { revision: expected + 1, objects: echo(batch) };
      setTimeout(() => { resolve(answer); }, 2_000);
    }));
    open(BOTH);
    store().updateObject(FIRST, { positionX: 2 });
    await wait(400);
    const saving = store().saveToServer(true);
    await wait(200);
    store().updateObject(FIRST, { positionX: 3 });
    await wait(2_500);
    await saving;
    const said = post.mock.calls.flatMap(([, batch]) => batch.actions.flatMap((action) => patchesOf(action.payload)
      .map((patch) => `revision ${String(batch.revision)} said to hold the first table at ${String(patch.after["positionX"])}`)));
    expect(said).not.toContain("revision 4 said to hold the first table at 3");
  });
});

describe("the clock, and another layout", () => {
  it.each([["back an hour", -3_600_000], ["forward an hour", 3_600_000]])("a device's clock set %s between nudges loses none of them", async (_how, shift) => {
    open(BOTH);
    store().updateObject(FIRST, { positionX: 2 });
    await wait(300);
    vi.setSystemTime(Date.now() + shift);
    store().updateObject(FIRST, { positionX: 3 });
    expect(await store().saveToServer(true)).toBe(true);
    await wait(1_000);
    store().updateObject(FIRST, { positionX: 4 });
    await wait(1_000);
    expect(await store().saveToServer(true)).toBe(true);
    let at: unknown = 1;
    for (const patch of useActionLogStore.getState().entries.flatMap((entry) => patchesOf(entry.payload))) {
      expect(patch.before["positionX"]).toBe(at);
      at = patch.after["positionX"];
    }
    expect(at).toBe(4);
  });

  it("opening another layout while the last nudge's step is open sends it to its own layout and leaves the new history empty", async () => {
    useAuthStore.getState().setUser({ id: "user-planner", email: "planner@example.test", role: "planner", platformRole: "none", venueId: VENUE, name: "Planner" });
    vi.mocked(getConfig).mockResolvedValue(copyOf(7, [{ ...wire("00000000-0000-4000-8000-000000000003", 2), configurationId: OTHER }], OTHER));
    open(BOTH);
    store().updateObject(FIRST, { positionX: 2 });
    await wait(400);
    expect(await store().saveToServer(true)).toBe(true);
    await wait(100);
    const loading = store().loadConfiguration(OTHER, true);
    await wait(3_000);
    await loading;
    expect(store().configId).toBe(OTHER);
    expect(post.mock.calls.map(([layout, batch]) => [layout, batch.revision, batch.actions.length])).toEqual([[LAYOUT, 4, 1]]);
    expect(useActionLogStore.getState().entries).toHaveLength(0);
  });
});
