import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginActionLogForConfig, placedObjectToEditor, useEditorStore } from "../editor-store.js";
import { resetActionLogSyncForTests } from "../action-log-sync.js";
import { useActionLogStore } from "../action-log-store.js";
import { useAuthStore } from "../auth-store.js";
import { authBatchSave, getConfig, getPublicConfig, publicBatchSave, type BatchObjectInput, type Configuration, type PlacedObject } from "../../api/configurations.js";
import { postActionBatch } from "../../api/action-log.js";

// ---------------------------------------------------------------------------
// A table moved, and another layout opened straight after it (Back, or a link
// to the other layout's address). The layout left behind is saved first, and
// its history should hold the move: in a layout of the planner's own, and in a
// guest's draft that venue staff are working on, which is saved by the same
// route. The history's own route takes only people who are signed in and may
// work on the layout, so a guest's changes to their own plan, and a client's,
// are saved by the public route and go to no history.
// ---------------------------------------------------------------------------

vi.mock("../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/configurations.js")>(),
  getConfig: vi.fn(), getPublicConfig: vi.fn(), createPublicConfig: vi.fn(), authBatchSave: vi.fn(), publicBatchSave: vi.fn(),
}));
vi.mock("../../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));
vi.mock("../../api/action-log.js", () => ({
  postActionBatch: vi.fn((_layout: string, batch: { readonly actions: readonly unknown[] }) => Promise.resolve({ accepted: batch.actions.length, duplicates: 0 })),
}));

const LAYOUT = "00000000-0000-4000-8000-0000000000e0";
const NEXT_LAYOUT = "00000000-0000-4000-8000-0000000000e1";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
const TABLE = "00000000-0000-4000-8000-000000000001";

function wire(id: string, positionX: number, layout: string): PlacedObject {
  return { id, configurationId: layout, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa", positionX: String(positionX), positionY: "0",
    positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null };
}
function later<T>(value: T, ms: number): Promise<T> { return new Promise((resolve) => { setTimeout(() => { resolve(value); }, ms); }); }
const store = () => useEditorStore.getState();
const posts = vi.mocked(postActionBatch);

/** Where the history of the layout left behind says the table went. */
function movesRecorded(): readonly unknown[] {
  return posts.mock.calls.filter(([layout]) => layout === LAYOUT).flatMap(([, batch]) => batch.actions)
    .flatMap((action) => (action.payload as { updated?: readonly { after: Record<string, unknown> }[] } | null)?.updated ?? [])
    .map((patch) => patch.after["positionX"]);
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetActionLogSyncForTests();
  store().reset();
  useActionLogStore.getState().reset();
  posts.mockClear();
  useAuthStore.getState().setUser({ id: "user-staff", email: "", role: "staff", platformRole: "none", venueId: VENUE, name: "Staff" });
  for (const save of [authBatchSave, publicBatchSave]) {
    vi.mocked(save).mockReset();
    vi.mocked(save).mockImplementation((_layout, batch: readonly BatchObjectInput[], expected) => later({ revision: expected + 1,
      objects: batch.map((sent) => wire(sent.id ?? "unnamed", sent.positionX, LAYOUT)) }, 120));
  }
  const next: Configuration = { id: NEXT_LAYOUT, spaceId: "00000000-0000-4000-8000-000000000052", venueId: VENUE, userId: null, name: "Drinks reception",
    isPublicPreview: false, revision: 4, objects: [], updatedAt: new Date(Date.UTC(2026, 9, 27)).toISOString() };
  vi.mocked(getConfig).mockReset();
  vi.mocked(getConfig).mockImplementation(() => later(next, 150));
  vi.mocked(getPublicConfig).mockReset();
  vi.mocked(getPublicConfig).mockImplementation(() => later({ ...next, isPublicPreview: true, notesIncluded: true }, 150));
});
afterEach(() => { resetActionLogSyncForTests(); useAuthStore.getState().setUser(null); vi.useRealTimers(); });

describe("a table moved just before another layout is opened", () => {
  it.each([
    { whose: "a layout of their own", isPublicPreview: false, after: 100 },
    { whose: "a layout of their own", isPublicPreview: false, after: 400 },
    { whose: "a guest's draft", isPublicPreview: true, after: 100 },
    { whose: "a guest's draft", isPublicPreview: true, after: 400 },
  ])("is in the history of $whose, opened $after ms after the move", async ({ isPublicPreview, after }) => {
    const objects = [placedObjectToEditor(wire(TABLE, 1, LAYOUT))];
    useEditorStore.setState({ configId: LAYOUT, spaceId: "00000000-0000-4000-8000-000000000051", venueId: VENUE, configRevision: 3, isPublicPreview, notesIncluded: true,
      objects, baseObjects: objects, history: { past: [], future: [] }, selectedObjectId: null, isDirty: false });
    beginActionLogForConfig(LAYOUT);
    store().updateObject(TABLE, { positionX: 2 });
    await vi.advanceTimersByTimeAsync(after);
    const opening = store().loadConfiguration(NEXT_LAYOUT, true);
    await vi.advanceTimersByTimeAsync(5_000);
    await opening;
    expect(store().configId).toBe(NEXT_LAYOUT);
    // The layout itself was saved with the move in it.
    expect(vi.mocked(authBatchSave).mock.calls.map(([, batch]) => batch[0]?.positionX)).toEqual([2]);
    expect(movesRecorded()).toEqual([2]);
  });

  it.each([
    { who: "a guest who is not signed in", person: null, after: 100 },
    { who: "a guest who is not signed in", person: null, after: 400 },
    { who: "a client signed in on a plan nobody owns", person: { id: "user-client", email: "", role: "client", platformRole: "none" as const, venueId: null, name: "Client" }, after: 100 },
    { who: "a client signed in on a plan nobody owns", person: { id: "user-client", email: "", role: "client", platformRole: "none" as const, venueId: null, name: "Client" }, after: 400 },
  ])("is saved and sent to no history for $who, opened $after ms after the move", async ({ person, after }) => {
    useAuthStore.getState().setUser(person);
    const objects = [placedObjectToEditor(wire(TABLE, 1, LAYOUT))];
    useEditorStore.setState({ configId: LAYOUT, spaceId: "00000000-0000-4000-8000-000000000051", venueId: VENUE, configRevision: 3, isPublicPreview: true, notesIncluded: true,
      objects, baseObjects: objects, history: { past: [], future: [] }, selectedObjectId: null, isDirty: false });
    beginActionLogForConfig(LAYOUT);
    store().updateObject(TABLE, { positionX: 2 });
    await vi.advanceTimersByTimeAsync(after);
    const opening = store().loadConfiguration(NEXT_LAYOUT, person !== null);
    await vi.advanceTimersByTimeAsync(5_000);
    await opening;
    expect(store().configId).toBe(NEXT_LAYOUT);
    expect(vi.mocked(publicBatchSave).mock.calls.map(([, batch]) => batch[0]?.positionX)).toEqual([2]);
    expect(authBatchSave).not.toHaveBeenCalled();
    expect(posts).not.toHaveBeenCalled();
  });
});
