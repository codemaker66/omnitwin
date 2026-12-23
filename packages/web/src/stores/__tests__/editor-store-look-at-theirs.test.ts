import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import * as configApi from "../../api/configurations.js";
import type { PlacedObject } from "../../api/configurations.js";
import { ApiError } from "../../api/client.js";
import { leaveLosesWork } from "../../components/editor/EditorBridge.js";
import { anonymousPlannerDraftKey, signedInPlannerDraftKey } from "../../lib/anonymous-planner-draft.js";
import { describeLayoutChange, leftBehindWords } from "../../lib/editor-save-status.js";
import { sweepExpiredPlannerDrafts } from "../../lib/planner-draft-storage.js";
import { useAuthStore, type AuthUser } from "../auth-store.js";
import { useLayoutTimelinePreviewStore } from "../layout-timeline-preview-store.js";
import { usePlacementNoticeStore } from "../placement-notice-store.js";
import {
  SERVER_COPY_READ_MS,
  bringOwnVersionBack,
  currentPieceId,
  hasUnsavedWork,
  keepUnsavedWorkOnDevice,
  noteChangedOverColleague,
  ownVersionKeptHere,
  placedObjectToEditor,
  putBackStandsFor,
  saveBeforeLayoutChange,
  setEditorAutosaveRequester,
  setEditorConflictPolicy,
  setEditorLiveHooks,
  useEditorStore,
  type EditorObject,
} from "../editor-store.js";

// ---------------------------------------------------------------------------
// A person whose layout was saved by somebody else looks at the newer version
// before choosing. While they look, their own version waits, whole: on this
// page with everything the page knew about it, and on this device in case the
// page goes. Undo brings it back and asks again; nothing is saved over
// anybody's work, or told to anybody, by looking or by going back.
// ---------------------------------------------------------------------------

vi.mock("../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/configurations.js")>(),
  getConfig: vi.fn(),
  getPublicConfig: vi.fn(),
  authBatchSave: vi.fn(),
  publicBatchSave: vi.fn(),
}));
vi.mock("../../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));
vi.mock("../../api/action-log.js", () => ({ postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })) }));

const CONFIG = "00000000-0000-4000-8000-00000000c0f2";
const OTHER_CONFIG = "00000000-0000-4000-8000-00000000c0f3";
const SPACE = "00000000-0000-4000-8000-000000000052";
const VENUE = "00000000-0000-4000-8000-0000000000a2";
const ASSET = "9a6c1f3e-0000-4000-8000-0000000000aa";
const T1 = "00000000-0000-4000-8000-000000000011";
const T2 = "00000000-0000-4000-8000-000000000012";
const T3 = "00000000-0000-4000-8000-000000000013";
const T4 = "00000000-0000-4000-8000-000000000014";

const ME: AuthUser = { id: "test-me", email: "planner@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "TEST ONLY Me" };
const COLLEAGUE = { userId: "test-colleague", name: "TEST ONLY Colleague" };
const THIRD_PERSON = { userId: "test-third", name: "TEST ONLY Third" };
const DRAFT_KEY = signedInPlannerDraftKey(ME.id, CONFIG);

function wire(id: string, positionX: number, extra: Readonly<Record<string, unknown>> = {}): PlacedObject {
  return {
    id, configurationId: CONFIG, assetDefinitionId: ASSET,
    positionX: String(positionX), positionY: "0", positionZ: "1",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0,
    metadata: { displayLabel: `Table ${id.slice(-1)}`, ...extra },
  };
}

const editor = (id: string, positionX: number): EditorObject => placedObjectToEditor(wire(id, positionX));

// Revision 2, which this person worked from; their Table 1 has moved since.
const BASE = [wire(T1, 1), wire(T2, 2), wire(T3, 3)].map((row) => placedObjectToEditor(row));
const MINE = [editor(T1, 10), editor(T2, 2), editor(T3, 3)];
// The colleague's revision 3: Table 2 moved, Table 3 taken away, Table 4 placed.
const THEIRS = [wire(T1, 1), wire(T2, 20), wire(T4, 4)];
const THEIRS_OPEN = THEIRS.map((row) => placedObjectToEditor(row));

function onServer(revision: number, objects: readonly PlacedObject[]): configApi.Configuration {
  return { id: CONFIG, spaceId: SPACE, venueId: VENUE, userId: ME.id, name: "TEST ONLY layout", isPublicPreview: false, revision, objects: [...objects] };
}

const NO_CONNECTION = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");

function refused(expectedRevision: number, currentRevision: number, changedBy: { userId: string; name: string } | null = COLLEAGUE): ApiError {
  return new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
    expectedRevision, currentRevision, changedBy, changedAt: "2026-12-22T19:00:00.000Z",
  });
}

const store = (): ReturnType<typeof useEditorStore.getState> => useEditorStore.getState();
const at = (id: string): number | undefined => store().objects.find((piece) => piece.id === id)?.positionX;
const lineSaid = (): string => usePlacementNoticeStore.getState().notice?.text ?? "";
/** What the next layout says of the one left behind. */
const saidNext = (): string => { const note = store().leftBehind; return note === null ? "" : leftBehindWords(note); };

function open(objects: readonly EditorObject[], isDirty: boolean, baseObjects: readonly EditorObject[] = BASE, revision = 2): void {
  useEditorStore.setState({
    configId: CONFIG, spaceId: SPACE, venueId: VENUE, configRevision: revision, isPublicPreview: false, notesIncluded: true,
    objects, baseObjects, isDirty, isSaving: false, saveError: null, saveConflict: null, history: { past: [], future: [] },
  });
}

/** What a save sent, call by call. */
function sent(call: number): readonly configApi.BatchObjectInput[] {
  return vi.mocked(configApi.authBatchSave).mock.calls[call]?.[1] ?? [];
}
const sentOver = (): (number | undefined)[] => vi.mocked(configApi.authBatchSave).mock.calls.map((call) => call[2]);
const sentTable = (call: number, id: string): configApi.BatchObjectInput | undefined => sent(call).find((piece) => piece.id === id || piece.newId === id);

/** What the API stores of a save: each piece under its id or its identity. */
function rowsOf(objects: readonly configApi.BatchObjectInput[]): PlacedObject[] {
  return objects.map((piece) => ({
    id: piece.id ?? piece.newId ?? "", configurationId: CONFIG, assetDefinitionId: piece.assetDefinitionId,
    positionX: String(piece.positionX), positionY: String(piece.positionY), positionZ: String(piece.positionZ),
    rotationX: String(piece.rotationX), rotationY: String(piece.rotationY), rotationZ: String(piece.rotationZ),
    scale: String(piece.scale), sortOrder: piece.sortOrder, metadata: piece.metadata ?? null,
  }));
}

/** The answer the API gives a save it stored. */
function storedAs(revision: number): void {
  vi.mocked(configApi.authBatchSave).mockImplementationOnce((_id, objects) => Promise.resolve({ revision, objects: rowsOf(objects) }));
}

/**
 * This device keeps nothing more, until the call this gives back or the end of the case. The spy is emptied by its own
 * mockRestore: restoreAllMocks takes a spy off its object, which this environment's storage does not let go of.
 */
function deviceIsFull(): () => void {
  const full = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
  const roomAgain = (): void => { full.mockRestore(); };
  onTestFinished(roomAgain);
  return roomAgain;
}

/** The save of what is open now meets the colleague's newer version. */
async function meet(theirs: readonly PlacedObject[] = THEIRS, revision = 3, changedBy: { userId: string; name: string } | null = COLLEAGUE): Promise<void> {
  vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(refused(store().configRevision ?? 0, revision, changedBy));
  vi.mocked(configApi.getConfig).mockResolvedValueOnce(onServer(revision, theirs));
  expect(await store().saveToServer(true)).toBe(false);
  expect(store().saveConflict?.currentRevision).toBe(revision);
}

async function show(theirs: readonly PlacedObject[] = THEIRS, revision = 3): Promise<void> {
  vi.mocked(configApi.getConfig).mockResolvedValueOnce(onServer(revision, theirs));
  expect(await store().showTheirVersion(true)).toBe(true);
  expect(store()).toMatchObject({ configRevision: revision, isDirty: false, saveConflict: null });
}

/** The page is gone and the layout is opened again on this device. */
async function openAgain(server: configApi.Configuration): Promise<void> {
  store().reset();
  vi.mocked(configApi.getConfig).mockResolvedValueOnce(server);
  await store().loadConfiguration(CONFIG, true);
}

const requestedSaves = vi.fn();

beforeEach(() => {
  localStorage.clear();
  useAuthStore.getState().setUser(ME);
  store().reset();
  usePlacementNoticeStore.setState({ notice: null });
  requestedSaves.mockReset();
  setEditorAutosaveRequester(requestedSaves);
  vi.mocked(configApi.getConfig).mockReset();
  vi.mocked(configApi.authBatchSave).mockReset();
  vi.mocked(configApi.getPublicConfig).mockReset();
  vi.mocked(configApi.publicBatchSave).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  useLayoutTimelinePreviewStore.getState().clear();
  setEditorAutosaveRequester(null);
  setEditorConflictPolicy("report");
  setEditorLiveHooks(null);
  useAuthStore.getState().setUser(null);
  vi.restoreAllMocks();
});

describe("Undo brings my version back with everything this page knew about it", () => {
  it("a table a colleague moved after me goes on as theirs when I keep mine", async () => {
    open(MINE, true);
    store().yieldObjectsToRemote([T2]);
    await meet();
    await show();
    store().undo();

    storedAs(4);
    expect(await store().keepMine(true)).toBe(true);

    expect(sentTable(1, T2)?.positionX).toBe(20);
    expect(sentTable(1, T1)?.positionX).toBe(10);
  });

  /** Table 3 taken away and saved, then put back with Undo: it stands under an id of this page's own, marked as put back. */
  async function putTable3Back(): Promise<string> {
    open(BASE, false);
    store().bumpHistoryEpoch();
    store().removeObject(T3);
    storedAs(3);
    expect(await store().saveToServer(true)).toBe(true);
    store().undo();
    const back = store().objects.find((piece) => piece.positionX === 3)?.id ?? "";
    expect(back).toMatch(/^local-/u);
    return back;
  }

  it("a table I put back keeps the mark it was sent with, and the id it was sent under", async () => {
    await putTable3Back();
    await meet([wire(T1, 1), wire(T2, 20)], 4);
    const first = sentTable(1, T3);
    expect(first?.metadata?.putBackAs).toEqual(expect.any(String));
    await show([wire(T1, 1), wire(T2, 20)], 4);
    store().undo();

    storedAs(5);
    expect(await store().keepMine(true)).toBe(true);

    expect(sentTable(2, T3)).toMatchObject({ newId: T3, metadata: { putBackAs: first?.metadata?.putBackAs } });
  });

  it("a table I put back and moved while a colleague moved it too still stands against their removal, and does not while theirs is open", async () => {
    const back = await putTable3Back();
    noteChangedOverColleague([back]);
    expect(putBackStandsFor(T3)).toBe(true);
    await meet([wire(T1, 1), wire(T2, 20)], 4);
    await show([wire(T1, 1), wire(T2, 20)], 4);
    expect(putBackStandsFor(T3)).toBe(false);

    store().undo();

    expect(putBackStandsFor(T3)).toBe(true);
  });

  it("a table taken away with a move of it unsaved still comes back as my work", async () => {
    // Moved, then taken away before the move was saved: the saved removal leaves only this page knowing where it stood.
    open(BASE, false);
    store().bumpHistoryEpoch();
    store().updateObject(T3, { positionX: 33 });
    store().bumpHistoryEpoch();
    store().removeObject(T3);
    storedAs(3);
    expect(await store().saveToServer(true)).toBe(true);
    store().bumpHistoryEpoch();
    store().updateObject(T1, { positionX: 10 });
    await meet([wire(T1, 1), wire(T2, 20)], 4);
    await show([wire(T1, 1), wire(T2, 20)], 4);
    store().undo();
    expect(at(T1)).toBe(10);

    store().undo();
    store().undo();

    expect(store().objects.some((piece) => piece.positionX === 33)).toBe(true);
    // Its row was last confirmed at 3: standing at 33, it holds work of mine no save has stored.
    expect(putBackStandsFor(T3)).toBe(true);
  });

  it("a table taken away just as it was stored still comes back as nobody's work, and does not stand against a colleague's removal", async () => {
    open(BASE, false);
    store().bumpHistoryEpoch();
    store().removeObject(T3);
    storedAs(3);
    expect(await store().saveToServer(true)).toBe(true);
    store().bumpHistoryEpoch();
    store().updateObject(T1, { positionX: 10 });
    await meet([wire(T1, 1), wire(T2, 20)], 4);
    await show([wire(T1, 1), wire(T2, 20)], 4);
    store().undo();

    store().undo();
    store().undo();

    expect(store().objects.some((piece) => piece.positionX === 3)).toBe(true);
    expect(putBackStandsFor(T3)).toBe(false);
  });

  it("a new piece is sent under the id it was first sent under, so it can never be stored twice", async () => {
    open([...MINE, editor("local-9", 5)], true);
    await meet();
    const first = sent(0).find((piece) => piece.id === undefined)?.newId;
    expect(first).toEqual(expect.any(String));
    await show();
    store().undo();

    storedAs(4);
    expect(await store().keepMine(true)).toBe(true);

    expect(sent(1).map((piece) => piece.newId).filter((id) => id !== undefined).sort()).toEqual([first, T3].sort());
  });

  it("words typed for a piece that goes by another id follow it again, and never to a piece of the newer version", async () => {
    // Keeping mine gives Table 3, which theirs no longer has, an id of this page's; a third version refuses that save.
    open(MINE, true);
    await meet();
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(refused(3, 4, THIRD_PERSON));
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(onServer(4, THEIRS));
    expect(await store().keepMine(true)).toBe(false);
    const now = currentPieceId(T3);
    expect(now).toMatch(/^local-/u);

    await show(THEIRS, 4);
    expect(currentPieceId(T3)).toBe(T3);
    store().undo();

    expect(currentPieceId(T3)).toBe(now);
  });

  it("a table a save of mine may have taken away already comes back as one to store again", async () => {
    // The save that took Table 3 away got no answer: it may have been stored.
    open(BASE, false);
    store().bumpHistoryEpoch();
    store().removeObject(T3);
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_CONNECTION);
    expect(await store().saveToServer(true)).toBe(false);
    store().bumpHistoryEpoch();
    store().updateObject(T1, { positionX: 10 });
    await meet([wire(T1, 1), wire(T2, 20)], 4);
    await show([wire(T1, 1), wire(T2, 20)], 4);
    store().undo();

    store().undo();
    store().undo();

    const back = store().objects.find((piece) => piece.positionX === 3)?.id;
    expect(back).toMatch(/^local-/u);
  });

  it("my own steps are there again, back and forward", async () => {
    open(BASE, false);
    store().bumpHistoryEpoch();
    store().updateObject(T1, { positionX: 10 });
    store().bumpHistoryEpoch();
    store().updateObject(T2, { positionX: 11 });
    store().undo();
    await meet();
    await show();
    store().undo();
    expect([at(T1), at(T2)]).toEqual([10, 2]);

    store().redo();
    expect([at(T1), at(T2)]).toEqual([10, 11]);
    store().undo();
    store().undo();
    expect([at(T1), at(T2)]).toEqual([1, 2]);
  });
});

describe("brought back in one press, without the steps between", () => {
  /** On the newer version Table 4 went there and back, two steps, and that is saved: nothing on it is unsaved. */
  async function thereAndBackSaved(): Promise<void> {
    open(MINE, true);
    await meet();
    await show();
    for (const positionX of [44, 4]) {
      store().bumpHistoryEpoch();
      store().updateObject(T4, { positionX });
    }
    storedAs(4);
    expect(await store().saveToServer(true)).toBe(true);
  }

  it("opens my version with the choice against the newest one, and saves nothing", async () => {
    await thereAndBackSaved();
    requestedSaves.mockReset();

    bringOwnVersionBack();

    expect(store().objects).toEqual(MINE);
    expect(store()).toMatchObject({ isDirty: true, saveErrorCode: "REVISION_CONFLICT" });
    expect(store().saveConflict?.currentRevision).toBe(4);
    expect(requestedSaves).not.toHaveBeenCalled();
    expect(configApi.authBatchSave).toHaveBeenCalledTimes(2);
  });

  it("leaves the newer version open while a move taken back on it is unsaved, for that would be gone with nobody asked", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionX: 44 });
    storedAs(4);
    expect(await store().saveToServer(true)).toBe(true);
    store().undo();
    expect(store().isDirty).toBe(true);
    expect(ownVersionKeptHere()).toBe(true);

    bringOwnVersionBack();

    expect(store().objects).toEqual(THEIRS_OPEN);
    expect(store()).toMatchObject({ isDirty: true, saveConflict: null });
  });

  it("does nothing where no version of mine waits", () => {
    open(MINE, false);

    bringOwnVersionBack();

    expect(store().objects).toEqual(MINE);
    expect(store()).toMatchObject({ isDirty: false, saveConflict: null });
  });
});

describe("while the newer version is only looked at, my own is still what this device keeps", () => {
  it("opens as mine, with the choice asked again, when the page is closed before the Undo", async () => {
    open(MINE, true);
    await meet();
    const copy = (): Record<string, unknown> => JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "{}") as Record<string, unknown>;
    const kept = copy();
    await show();
    // A minute later the page goes. The copy still says when the person made their changes; it is kept from now on.
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
    keepUnsavedWorkOnDevice();
    expect(copy()).toEqual({ ...kept, keptAtMs: now + 60_000 });
    expect(store().keptOnDevice).toBe(true);

    await openAgain(onServer(3, THEIRS));

    expect(store().objects).toEqual(MINE);
    expect(store()).toMatchObject({ isDirty: true, configRevision: 2, saveErrorCode: "REVISION_CONFLICT" });
    expect(store().saveConflict?.currentRevision).toBe(3);
    expect(requestedSaves).not.toHaveBeenCalled();
  });

  it("counts its thirty days from when the layout was last open here, not from when I looked", async () => {
    const day = (date: number): number => Date.UTC(2026, 11, date, 9, 0, 0);
    const clock = vi.spyOn(Date, "now").mockReturnValue(day(1));
    open(MINE, true);
    await meet();
    await show();
    // The page stays open, and is hidden and seen again, until the 20th. Then nobody opens the layout before 4 January.
    for (let date = 1; date <= 20; date += 1) {
      clock.mockReturnValue(day(date));
      keepUnsavedWorkOnDevice();
    }
    clock.mockReturnValue(day(35));
    sweepExpiredPlannerDrafts();

    await openAgain(onServer(3, THEIRS));

    expect(store().objects).toEqual(MINE);
    expect(store().restoredFromDevice?.editedAt.getTime()).toBe(day(1));
  });

  it("stands as it was, and is still said to, when the page goes and this device has no more room", async () => {
    open(MINE, true);
    await meet();
    await show();
    const kept = localStorage.getItem(DRAFT_KEY);
    deviceIsFull();

    keepUnsavedWorkOnDevice();

    expect(localStorage.getItem(DRAFT_KEY)).toBe(kept);
    expect(store().keptOnDevice).toBe(true);
    expect(ownVersionKeptHere()).toBe(true);
  });

  it("is no longer said to be, and whoever reads the store hears of it, once another tab's copy stands in its place", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionX: 44 });
    storedAs(4);
    expect(await store().saveToServer(true)).toBe(true);
    store().undo();
    expect(store()).toMatchObject({ isDirty: true, keptOnDevice: false });
    expect(ownVersionKeptHere()).toBe(true);
    const heard = vi.fn();
    onTestFinished(useEditorStore.subscribe(heard));

    localStorage.setItem(DRAFT_KEY, "TEST ONLY another tab's copy");
    window.dispatchEvent(new StorageEvent("storage", { key: DRAFT_KEY, newValue: "TEST ONLY another tab's copy" }));

    expect(ownVersionKeptHere()).toBe(false);
    expect(heard).toHaveBeenCalled();
  });

  it("keeps the work done on the newer version from the first change to it", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().updateObject(T4, { positionX: 44 });

    await openAgain(onServer(3, THEIRS));

    expect(store().saveConflict).toBeNull();
    expect([at(T1), at(T2), at(T4)]).toEqual([1, 20, 44]);
    expect(store()).toMatchObject({ isDirty: true, configRevision: 3 });
  });

  it("keeps nothing more of either once the work on the newer version is saved", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().updateObject(T4, { positionX: 44 });
    storedAs(4);
    expect(await store().saveToServer(true)).toBe(true);

    expect(hasUnsavedWork(store())).toBe(false);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    await openAgain(onServer(4, [wire(T1, 1), wire(T2, 20), wire(T4, 44)]));
    expect([at(T1), at(T2), at(T4)]).toEqual([1, 20, 44]);
    expect(store()).toMatchObject({ isDirty: false, saveConflict: null });
  });

  it("is not read again for the signed-in routes, which would open that read in place of both", async () => {
    // A guest's plan, opened by its link by someone on the venue's staff.
    const guestPlan = (notesIncluded: boolean): configApi.Configuration => ({ ...onServer(3, THEIRS), isPublicPreview: true, notesIncluded });
    open(MINE, true);
    useEditorStore.setState({ isPublicPreview: true, notesIncluded: false });
    vi.mocked(configApi.publicBatchSave).mockRejectedValueOnce(refused(2, 3));
    vi.mocked(configApi.getPublicConfig).mockResolvedValue(guestPlan(false));
    expect(await store().saveToServer(true)).toBe(false);
    expect(await store().showTheirVersion(true)).toBe(true);
    vi.mocked(configApi.getConfig).mockResolvedValue(guestPlan(true));

    expect(await store().readAgainForSignedInRoutes()).toBe(false);

    expect(configApi.getConfig).not.toHaveBeenCalled();
    store().undo();
    expect(store().objects).toEqual(MINE);
  });

  it("writes it back when another tab clears it", async () => {
    open(MINE, true);
    await meet();
    const kept = localStorage.getItem(DRAFT_KEY);
    await show();
    localStorage.removeItem(DRAFT_KEY);
    window.dispatchEvent(new StorageEvent("storage", { key: DRAFT_KEY, oldValue: kept, newValue: null }));

    expect(store().keptOnDevice).toBe(true);
    await openAgain(onServer(3, THEIRS));
    expect(store().objects).toEqual(MINE);
  });

  it("writes it again with the next change on the page, where another tab has put its own copy in that place", async () => {
    open(MINE, true);
    await meet();
    const kept = localStorage.getItem(DRAFT_KEY);
    await show();
    localStorage.setItem(DRAFT_KEY, "TEST ONLY another tab's copy");
    window.dispatchEvent(new StorageEvent("storage", { key: DRAFT_KEY, oldValue: kept, newValue: "TEST ONLY another tab's copy" }));
    expect(leaveLosesWork(store())).toBe(true);

    expect(store().adoptServerConfiguration(onServer(4, [wire(T1, 1), wire(T2, 25), wire(T4, 4)])).status).toBe("adopted");

    expect(store().keptOnDevice).toBe(true);
    await openAgain(onServer(4, [wire(T1, 1), wire(T2, 25), wire(T4, 4)]));
    expect(store().objects).toEqual(MINE);
  });

  it("says it stays on this device, and that nothing of it saves by itself, when another layout is opened", async () => {
    open(MINE, true);
    await meet();
    await show();
    expect(hasUnsavedWork(store())).toBe(true);
    expect(leaveLosesWork(store())).toBe(false);

    expect(await saveBeforeLayoutChange()).toBe("kept");

    expect(store().leftBehind).toMatchObject({ configId: CONFIG, kept: true, savesOnReturn: false });
    expect(configApi.authBatchSave).toHaveBeenCalledTimes(1);
  });

  it("has the browser ask before the page goes, and another layout wait, when this device cannot keep it", async () => {
    deviceIsFull();
    open(MINE, true);
    await meet();
    await show();

    expect(store().keptOnDevice).toBe(false);
    expect(leaveLosesWork(store())).toBe(true);
    expect(await saveBeforeLayoutChange()).toBe("not-kept");
  });

  it("is written as the page goes, when this device could not keep it before and can now", async () => {
    const roomAgain = deviceIsFull();
    open(MINE, true);
    await meet();
    await show();
    expect(store().keptOnDevice).toBe(false);
    roomAgain();

    keepUnsavedWorkOnDevice();

    expect(store().keptOnDevice).toBe(true);
    await openAgain(onServer(3, THEIRS));
    expect(store().objects).toEqual(MINE);
    expect(store().saveConflict?.currentRevision).toBe(3);
  });

  it("is said to be lost in the next layout, when this device cannot keep it and another layout opens all the same", async () => {
    deviceIsFull();
    open(MINE, true);
    await meet();
    await show();
    vi.mocked(configApi.getConfig).mockResolvedValueOnce({ ...onServer(1, []), id: OTHER_CONFIG });

    await store().loadConfiguration(OTHER_CONFIG, true);

    expect(store().configId).toBe(OTHER_CONFIG);
    expect(store().leftBehind?.configId).toBe(CONFIG);
    expect(saidNext()).toBe("Your changes to that layout did not reach Venviewer, and this browser could not keep them.");
  });

  it("is all the next layout speaks of, when what I took back there is saved while that layout is still being read", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().removeObject(T4);
    storedAs(4);
    expect(await store().saveToServer(true)).toBe(true);
    store().undo();
    expect(store()).toMatchObject({ isDirty: true, keptOnDevice: false });
    vi.useFakeTimers();
    vi.mocked(configApi.authBatchSave).mockImplementationOnce((_id, objects) => new Promise((resolve) => {
      setTimeout(() => { resolve({ revision: 5, objects: rowsOf(objects) }); }, 2_500);
    }));
    vi.mocked(configApi.getConfig).mockImplementationOnce(() => new Promise((resolve) => {
      setTimeout(() => { resolve({ ...onServer(1, []), id: OTHER_CONFIG }); }, 3_000);
    }));

    const opened = store().loadConfiguration(OTHER_CONFIG, true);
    await vi.advanceTimersByTimeAsync(3_100);
    await opened;

    expect(store().configId).toBe(OTHER_CONFIG);
    expect(saidNext()).toBe("Your changes to that layout are kept on this device.");
    vi.useRealTimers();
    await openAgain(onServer(5, THEIRS));
    expect(store().objects).toEqual(MINE);
  });

  const DAY = 24 * 60 * 60_000;
  const LOCKED = new ApiError(409, "This configuration is locked.", "CONFIG_LOCKED");
  // Kept for thirty days from the last time it was open, as before: opened on day 20, it is not gone on day 31.
  it.each<readonly [string, () => Promise<void>, () => configApi.Configuration]>([
    ["a choice put off", () => meet(), () => onServer(3, THEIRS)],
    ["a layout that is with the venue", async () => {
      vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(LOCKED);
      expect(await store().saveToServer(true)).toBe(false);
    }, () => ({ ...onServer(2, [wire(T1, 1), wire(T2, 2), wire(T3, 3)]), reviewStatus: "submitted" })],
  ])("is still there on day 31 when I opened it on day 20, and says when I made it: %s", async (_what, stops, server) => {
    const made = Date.UTC(2026, 11, 1, 9, 0, 0);
    const clock = vi.spyOn(Date, "now").mockReturnValue(made);
    open(MINE, true);
    await stops();
    for (const day of [20, 31]) {
      clock.mockReturnValue(made + day * DAY);
      sweepExpiredPlannerDrafts();
      await openAgain(server());
      store().putConflictAway();

      expect(store().objects, `day ${String(day)}`).toEqual(MINE);
      expect(store().restoredFromDevice?.editedAt.getTime()).toBe(made);
    }
    // Nobody opens it for thirty days and more: then it is forgotten.
    clock.mockReturnValue(made + 62 * DAY);
    await openAgain(server());
    expect(store().objects).not.toEqual(MINE);
  });
});

describe("a newer version I opened and left as it is holds no work of mine, and hides none", () => {
  /** Revision 4, which comes while revision 3 is looked at. */
  const FOURTH = [wire(T1, 1), wire(T2, 25), wire(T4, 4)];

  /** My work is set aside for revision 3; Save is pressed there with nothing changed, and meets revision 4. */
  async function saveWhatIOnlyLookAt(): Promise<void> {
    open(MINE, true);
    await meet();
    await show();
    await meet(FOURTH, 4);
  }

  /** A table is pressed and let go of where it stands. */
  function pressATable(): void {
    const token = store().beginHistoryGesture();
    if (token === null) throw new Error("the press was refused");
    store().endHistoryGesture(token);
  }

  /** The layout, opened again: my work, and the choice against the newest version. Nothing goes by itself. */
  function mineIsBack(currentRevision: number): void {
    expect(store().objects).toEqual(MINE);
    expect(store()).toMatchObject({ isDirty: true, saveErrorCode: "REVISION_CONFLICT" });
    expect(store().saveConflict).toMatchObject({ expectedRevision: 2, currentRevision });
    expect(requestedSaves).not.toHaveBeenCalled();
  }

  it("mine stays what this device keeps when that version, unchanged, meets a newer one still and that is opened too", async () => {
    await saveWhatIOnlyLookAt();
    await show(FOURTH, 4);
    pressATable();

    await openAgain(onServer(4, FOURTH));

    mineIsBack(4);
  });

  it("nothing counts as unsaved where nothing was when the newer version was opened", async () => {
    open(BASE, false);
    await meet();
    await show();

    expect(hasUnsavedWork(store())).toBe(false);
    expect(leaveLosesWork(store())).toBe(false);
    expect(await saveBeforeLayoutChange()).toBe("saved");
    vi.mocked(configApi.getConfig).mockResolvedValueOnce({ ...onServer(1, []), id: OTHER_CONFIG });
    await store().loadConfiguration(OTHER_CONFIG, true);
    expect(store()).toMatchObject({ configId: OTHER_CONFIG, leftBehind: null });
  });

  it("nor where I had only lifted a table and returned it: what I do on the newer version is not hidden behind that", async () => {
    open(BASE, false);
    const token = store().beginHistoryGesture();
    for (const positionX of [3.4, 3]) store().replaceObjectsFromScene(store().objects.map((piece) => (piece.id === T3 ? { ...piece, positionX } : piece)));
    if (token !== null) store().endHistoryGesture(token);
    await meet();
    await show();
    expect(hasUnsavedWork(store())).toBe(false);
    step(9);
    await saved(4);
    store().undo();

    await openAgain(onServer(4, [wire(T1, 1), wire(T2, 20), wire(T4, 9)]));

    expect([at(T1), at(T2), at(T4)]).toEqual([1, 20, 4]);
    expect(store()).toMatchObject({ isDirty: true, saveConflict: null });
  });

  it("keeping that version over a newer one still does not let go of mine", async () => {
    await saveWhatIOnlyLookAt();
    storedAs(5);
    expect(await store().keepMine(true)).toBe(true);
    expect(sentOver()).toEqual([2, 3, 4]);
    expect(sent(2).map((piece) => piece.positionX)).toEqual([1, 20, 4]);
    expect(hasUnsavedWork(store())).toBe(true);

    await openAgain(onServer(5, rowsOf(sent(2))));

    mineIsBack(5);
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["nothing else was pressed", () => Promise.resolve()],
    ["the newest version was opened next", () => show(FOURTH, 4)],
  ])("nor does a try at that which does not go through, when the page is closed after %s", async (_what, next) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await saveWhatIOnlyLookAt();
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_CONNECTION);
    expect(await store().keepMine(true)).toBe(false);
    await next();

    await openAgain(onServer(4, FOURTH));

    mineIsBack(4);
  });

  it("nor does a note there put away as it was", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().setObjectNotes(T4, "");
    requestedSaves.mockClear();
    await meet(FOURTH, 4);
    await show(FOURTH, 4);

    await openAgain(onServer(4, FOURTH));

    mineIsBack(4);
  });

  /** Table 4 is carried from place to place in one hold, each frame written as the scene writes it. */
  function carry(...frames: readonly number[]): void {
    const token = store().beginHistoryGesture();
    if (token === null) throw new Error("the carry was refused");
    for (const positionX of frames) store().replaceObjectsFromScene(store().objects.map((piece) => (piece.id === T4 ? { ...piece, positionX } : piece)));
    store().endHistoryGesture(token);
  }
  function step(positionX: number): void {
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionX });
  }
  async function saved(revision: number): Promise<void> {
    storedAs(revision);
    expect(await store().saveToServer(true)).toBe(true);
  }

  // A second finger lands, or the browser takes the touch away, and the lifted table goes back: x + (origin - x), which
  // can miss the origin by the last bits of a number.
  // What was taken back after a save is unsaved on this page alone: the page says so, and the browser asks before it goes.
  it.each<readonly [string, number, boolean, () => Promise<void> | void]>([
    ["a table lifted, moved and returned to its place", 3, true, () => { carry(4.2, 4.5, 4); }],
    ["a table returned to its place but for the last bits of a number", 3, true, () => { carry(4.2, 4.5, 4 + 8e-16); }],
    ["a table lifted and returned, and that saved", 4, true, async () => { carry(4.2, 4.5, 4); await saved(4); }],
    ["a move undone", 3, true, () => { step(9); store().undo(); }],
    ["a move walked back with the keys", 3, true, () => { step(4.5); step(4); }],
    ["a move saved, and undone", 4, false, async () => { step(9); await saved(4); store().undo(); }],
    ["a move saved, undone, and that saved too", 5, true, async () => { step(9); await saved(4); store().undo(); await saved(5); }],
    ["a table taken away, that saved, and the table brought back", 4, false, async () => { store().removeObject(T4); await saved(4); store().undo(); }],
    ["a table taken away, brought back, and the save of that", 4, true, async () => { store().removeObject(T4); store().undo(); await saved(4); }],
  ])("mine waits again, here and on this device, after %s", async (_what, revision, allKept, act) => {
    open(MINE, true);
    await meet();
    await show();
    await act();

    expect(hasUnsavedWork(store())).toBe(true);
    expect(leaveLosesWork(store())).toBe(!allKept);
    expect(store().keptOnDevice).toBe(allKept);
    requestedSaves.mockClear();
    const last = vi.mocked(configApi.authBatchSave).mock.calls.length - 1;
    await openAgain(onServer(revision, revision === 3 ? THEIRS : rowsOf(sent(last))));

    mineIsBack(revision);
  });

  it.each<readonly [string, number, () => void]>([
    ["a move undone and done again", 9, () => { step(9); store().undo(); store().redo(); }],
    ["a table returned to its place and then moved", 9, () => { carry(4.2, 4); carry(4.2, 9); }],
    ["a move walked back with the keys, and that step undone", 9, () => { step(9); step(4); store().undo(); }],
    ["the second of two moves undone", 5, () => { step(5); step(9); store().undo(); }],
  ])("the work on the newer version is what this device keeps after %s", async (_what, x, act) => {
    open(MINE, true);
    await meet();
    await show();
    act();

    await openAgain(onServer(3, THEIRS));

    expect([at(T1), at(T2), at(T4)]).toEqual([1, 20, x]);
    expect(store()).toMatchObject({ isDirty: true, saveConflict: null });
  });

  it("mine waits again after a move there is walked back, where a piece of that version goes by another id by then", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Revision 4 has Table 2 no more. Kept over it, revision 3 holds that table as a new piece; the save does not go through.
    const without = [wire(T1, 1), wire(T4, 4)];
    open(MINE, true);
    await meet();
    await show();
    await meet(without, 4);
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_CONNECTION);
    expect(await store().keepMine(true)).toBe(false);
    expect(store().objects.map((piece) => piece.id)).not.toContain(T2);
    step(4.5);
    step(4);
    requestedSaves.mockClear();

    await openAgain(onServer(4, without));

    mineIsBack(4);
  });

  it("mine waits again after a table is lifted and returned, where a colleague has changed that version while I looked", async () => {
    open(MINE, true);
    await meet();
    await show();
    expect(store().adoptServerConfiguration(onServer(4, FOURTH)).status).toBe("adopted");
    carry(4.2, 4);
    requestedSaves.mockClear();

    await openAgain(onServer(4, FOURTH));

    mineIsBack(4);
  });

  it.each<readonly [string, readonly PlacedObject[], () => void, readonly number[]]>([
    ["a table placed there", THEIRS, () => { store().addObject(ASSET, 7, 0, 7); }, [1, 20, 4, 7]],
    ["one of two that stood in one place moved there", [wire(T1, 1), wire(T2, 1, { displayLabel: "Table 1" }), wire(T4, 4)], () => {
      store().bumpHistoryEpoch();
      store().updateObject(T2, { positionX: 9 });
    }, [1, 9, 4]],
  ])("%s is work this device keeps", async (_what, theirs, act, places) => {
    open(MINE, true);
    await meet(theirs);
    await show(theirs);
    act();

    await openAgain(onServer(3, theirs));

    expect(store().objects.map((piece) => piece.positionX)).toEqual(places);
    expect(store()).toMatchObject({ isDirty: true, saveConflict: null });
  });

  /** I look at revision 3, and the colleague saves it again. This page takes that in, as the live room has it do. */
  async function lookingAsTheyGoOn(rows: readonly PlacedObject[] = FOURTH): Promise<void> {
    open(MINE, true);
    await meet();
    await show();
    theySave(rows, 4, "adopted");
  }
  /** A save goes, and no answer to it comes: it may have been stored. */
  async function unanswered(): Promise<void> {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_CONNECTION);
    expect(await store().saveToServer(true)).toBe(false);
  }
  function moveTheirs(positionX: number): void {
    store().bumpHistoryEpoch();
    store().updateObject(T2, { positionX });
  }
  function theySave(rows: readonly PlacedObject[], revision: number, how: "adopted" | "rebased"): void {
    expect(store().adoptServerConfiguration(onServer(revision, rows)).status).toBe(how);
  }
  const T5 = "00000000-0000-4000-8000-000000000015";
  const stored = (): readonly PlacedObject[] => rowsOf(sent(vi.mocked(configApi.authBatchSave).mock.calls.length - 1));

  it.each<readonly [string, number, () => Promise<readonly PlacedObject[]> | readonly PlacedObject[]]>([
    ["a table is returned to its place but for the last bits of a number", 4, () => { carry(4.2, 4.5, 4 + 8e-16); return FOURTH; }],
    ["that is saved too", 5, async () => { carry(4.2, 4.5, 4 + 8e-16); await saved(5); return stored(); }],
    ["a move is walked back with the keys", 4, () => { step(4.5); step(4); return FOURTH; }],
    ["a move is undone", 4, () => { step(9); store().undo(); return FOURTH; }],
    ["they save once more between a step there and the step back", 5, () => {
      step(4.5);
      const rows = [wire(T1, 1), wire(T2, 30), wire(T4, 4)];
      theySave(rows, 5, "rebased");
      step(4);
      return rows;
    }],
    ["they take away the table I had moved", 5, () => {
      step(9);
      const rows = [wire(T1, 1), wire(T2, 25)];
      theySave(rows, 5, "rebased");
      return rows;
    }],
    ["they move the table I had moved and saved", 6, async () => {
      step(9);
      await saved(5);
      const rows = [wire(T1, 1), wire(T2, 25), wire(T4, 12)];
      theySave(rows, 6, "adopted");
      return rows;
    }],
    ["they save something else, and I undo a move that had saved", 6, async () => {
      step(9);
      await saved(5);
      const rows = [wire(T1, 1), wire(T2, 30), wire(T4, 9)];
      theySave(rows, 6, "adopted");
      store().undo();
      return rows;
    }],
    ["they move a table I had taken away and brought back, both saved", 7, async () => {
      store().bumpHistoryEpoch();
      store().removeObject(T4);
      await saved(5);
      store().undo();
      await saved(6);
      const rows = stored().map((row) => (row.positionX === "4" ? { ...row, positionX: "14" } : row));
      theySave(rows, 7, "adopted");
      return rows;
    }],
    ["they bring back a table I had taken away and saved", 6, async () => {
      store().bumpHistoryEpoch();
      store().removeObject(T4);
      await saved(5);
      theySave(FOURTH, 6, "adopted");
      return FOURTH;
    }],
    ["a removal of mine that no answer came to gives way to their newer change of that table", 6, async () => {
      store().bumpHistoryEpoch();
      store().removeObject(T2);
      await unanswered();
      step(4.5);
      step(4);
      // Two saves of theirs, read at once: revision 5 moves Table 4, and revision 6 the one I took away.
      const rows = [wire(T1, 1), wire(T2, 30), wire(T4, 14)];
      theySave(rows, 6, "adopted");
      return rows;
    }],
    ["I bring back a table I had taken away, which had saved though I never heard so", 7, async () => {
      store().bumpHistoryEpoch();
      store().removeObject(T4);
      await unanswered();
      moveTheirs(26);
      moveTheirs(25);
      theySave([wire(T1, 1), wire(T2, 30)], 6, "rebased");
      store().undo();
      await saved(7);
      return stored();
    }],
    ["all I did there is undone, one Undo of it saved over their move of the same table", 7, async () => {
      step(9);
      await saved(5);
      store().undo();
      theySave([wire(T1, 1), wire(T2, 30), wire(T4, 12)], 6, "rebased");
      store().bumpHistoryEpoch();
      store().updateObject(T2, { positionX: 40 });
      await saved(7);
      store().undo();
      return stored();
    }],
  ])("mine waits again when they have saved while I looked, and %s", async (_what, revision, act) => {
    await lookingAsTheyGoOn();
    const rows = await act();
    requestedSaves.mockClear();

    await openAgain(onServer(revision, rows));

    mineIsBack(revision);
  });

  /**
   * Table 4 is moved on the newer version and put back again, for each way the saves around that can have gone: what the
   * server holds by then, and whether the browser asks before the page closes. It does not ask while the answer to a save
   * of the move is still out. So it is on every layout: the first of the older faults in T-883's record.
   */
  type Standing = { readonly revision: number; readonly rows: readonly PlacedObject[]; readonly asks: boolean };
  const movedTo9 = [wire(T1, 1), wire(T2, 20), wire(T4, 9)];
  const SAVES_AROUND_IT: readonly (readonly [string, (takeBack: () => void) => Promise<Standing>])[] = [
    ["my save of the move landed", async (takeBack) => {
      step(9);
      await saved(4);
      takeBack();
      return { revision: 4, rows: movedTo9, asks: true };
    }],
    ["the answer to my save of the move came after I took it back", async (takeBack) => {
      step(9);
      let answer: (value: configApi.BatchSaveResponse) => void = () => undefined;
      vi.mocked(configApi.authBatchSave).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      const saving = store().saveToServer(true);
      takeBack();
      answer({ objects: [...movedTo9], revision: 4 });
      await saving;
      return { revision: 4, rows: movedTo9, asks: true };
    }],
    ["my save of the move was not stored, and no answer came", async (takeBack) => {
      step(9);
      await unanswered();
      takeBack();
      return { revision: 3, rows: THEIRS, asks: false };
    }],
    ["my save of the move was stored, and no answer came", async (takeBack) => {
      step(9);
      await unanswered();
      takeBack();
      return { revision: 4, rows: movedTo9, asks: false };
    }],
    ["their next save had come before the move", (takeBack) => {
      theySave(FOURTH, 4, "adopted");
      step(9);
      takeBack();
      return Promise.resolve({ revision: 4, rows: FOURTH, asks: false });
    }],
    ["their next save came after mine of the move had landed", async (takeBack) => {
      step(9);
      await saved(4);
      const rows = [wire(T1, 1), wire(T2, 25), wire(T4, 9)];
      theySave(rows, 5, "adopted");
      takeBack();
      return { revision: 5, rows, asks: true };
    }],
    ["their next save came under the move, before it was saved", (takeBack) => {
      step(9);
      theySave(FOURTH, 4, "rebased");
      takeBack();
      return Promise.resolve({ revision: 4, rows: FOURTH, asks: false });
    }],
  ];
  const TAKING_IT_BACK: readonly (readonly [string, () => void])[] = [
    ["Undo", () => { store().undo(); }],
    ["hand", () => { step(4); }],
  ];
  const EVERY_WAY = SAVES_AROUND_IT.flatMap(([how, around]) => TAKING_IT_BACK.map(([by, takeBack]) => [how, by, around, takeBack] as const));

  it.each(EVERY_WAY)("where %s, and the move is taken back by %s, a page closed then opens with mine and the choice", async (_how, _by, around, takeBack) => {
    open(MINE, true);
    await meet();
    await show();
    const { revision, rows, asks } = await around(takeBack);
    expect(at(T4)).toBe(4);
    expect(hasUnsavedWork(store())).toBe(true);
    expect(leaveLosesWork(store())).toBe(asks);
    requestedSaves.mockClear();

    await openAgain(onServer(revision, rows));

    mineIsBack(revision);
  });

  it.each(EVERY_WAY)("where %s, and the move is taken back by %s, that has reached the server before another layout opens, and mine stays here", async (_how, _by, around, takeBack) => {
    open(MINE, true);
    await meet();
    await show();
    const { revision, rows } = await around(takeBack);
    let now = onServer(revision, rows);
    vi.mocked(configApi.getConfig).mockImplementation(() => Promise.resolve(now));
    vi.mocked(configApi.authBatchSave).mockImplementation((_id, objects, over) => {
      const held = now.revision ?? 0;
      if (over !== held) return Promise.reject(refused(over ?? 0, held, { userId: ME.id, name: "TEST ONLY Me" }));
      now = onServer(held + 1, rowsOf(objects));
      return Promise.resolve({ revision: held + 1, objects: [...now.objects ?? []] });
    });

    expect(await saveBeforeLayoutChange()).toBe("kept");

    // Theirs stands as they have it, with nothing left of a move that was taken back.
    const theirs = rows.map((row) => (row.id === T4 ? 4 : Number(row.positionX)));
    expect((now.objects ?? []).map((row) => Number(row.positionX))).toEqual(theirs);
    requestedSaves.mockClear();
    await openAgain(now);
    mineIsBack(now.revision ?? 0);
  });

  it("the browser asks where a table I took away there is back, and the save that may have taken it off had no answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().removeObject(T4);
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_CONNECTION);
    expect(await store().saveToServer(true)).toBe(false);

    store().undo();

    expect(store().objects.map((piece) => piece.positionX).sort((a, b) => a - b)).toEqual([1, 4, 20]);
    expect(leaveLosesWork(store())).toBe(true);
  });

  it("a table I placed there and saved goes on being my work when they save something else", async () => {
    await lookingAsTheyGoOn();
    store().addObject(ASSET, 7, 0, 7);
    await saved(5);
    const rows = [...stored().filter((row) => row.id !== T2), wire(T2, 30)];
    theySave(rows, 6, "adopted");
    expect(hasUnsavedWork(store())).toBe(false);
    requestedSaves.mockClear();

    await openAgain(onServer(6, rows));

    expect(store().objects.map((piece) => piece.positionX).sort((a, b) => a - b)).toEqual([1, 4, 7, 30]);
    expect(store()).toMatchObject({ isDirty: false, saveConflict: null });
  });

  const CLOTHED = [wire(T1, 1), wire(T2, 20, { clothed: true, clothStyle: "black" }), wire(T4, 4)];
  /** Each leaves the layout as it was when I opened it, by taking back what they did to it since. */
  const TAKEN_BACK_BY_HAND: readonly (readonly [string, readonly PlacedObject[], () => void])[] = [
    ["a table they placed is taken away", [...THEIRS, wire(T5, 5)], () => { store().bumpHistoryEpoch(); store().removeObject(T5); }],
    ["a table they moved is put back where it stood", FOURTH, () => { store().bumpHistoryEpoch(); store().updateObject(T2, { positionX: 20 }); }],
    ["a cloth they laid is taken off", CLOTHED, () => {
      const { clothed, clothStyle } = placedObjectToEditor(wire(T2, 20));
      store().bumpHistoryEpoch();
      store().replaceObjectsFromScene(store().objects.map((piece) => piece.id === T2 ? { ...piece, clothed, clothStyle } : piece));
    }],
  ];
  it.each(TAKEN_BACK_BY_HAND)("what I do against their newest save is work this device keeps: %s", async (_what, rows, act) => {
    await lookingAsTheyGoOn(rows);
    act();
    const mineThere = store().objects;
    expect(store()).toMatchObject({ pendingChanges: 1, keptOnDevice: true });

    await openAgain(onServer(4, rows));

    expect(store().objects).toEqual(mineThere);
    expect(store()).toMatchObject({ isDirty: true, saveConflict: null });
  });

  it.each(TAKEN_BACK_BY_HAND)("and it is saved before another layout opens: %s", async (_what, rows, act) => {
    await lookingAsTheyGoOn(rows);
    act();
    storedAs(5);

    expect(await saveBeforeLayoutChange()).toBe("saved");

    expect(sentOver()).toEqual([2, 4]);
  });

  it.each<readonly [string, () => void]>([
    ["a move", () => { step(9); }],
    ["a table taken away", () => { store().bumpHistoryEpoch(); store().removeObject(T4); }],
  ])("before another layout opens, the Undo of %s that had saved is saved too, and mine is said to stay here", async (_what, act) => {
    open(MINE, true);
    await meet();
    await show();
    act();
    await saved(4);
    store().undo();
    storedAs(5);

    expect(await saveBeforeLayoutChange()).toBe("kept");

    expect(sentOver()).toEqual([2, 3, 4]);
    expect(sent(2).map((piece) => piece.positionX)).toEqual([1, 20, 4]);
    expect(store().leftBehind).toMatchObject({ configId: CONFIG, kept: true, savesOnReturn: false });
    requestedSaves.mockClear();
    await openAgain(onServer(5, stored()));
    mineIsBack(5);
  });

  it("another layout waits, and nothing is called kept, while such an Undo cannot be saved", async () => {
    open(MINE, true);
    await meet();
    await show();
    step(9);
    await saved(4);
    useEditorStore.setState({ isOnline: false });
    store().undo();

    expect(store()).toMatchObject({ pendingChanges: 1, keptOnDevice: false });
    expect(leaveLosesWork(store())).toBe(true);
    expect(await saveBeforeLayoutChange()).toBe("not-kept");

    useEditorStore.setState({ isOnline: true });
    await saved(5);
    expect(store().keptOnDevice).toBe(true);
    expect(leaveLosesWork(store())).toBe(false);
  });

  it("the next layout says that mine is kept here, and that such an Undo is not, when it opens all the same", async () => {
    open(MINE, true);
    await meet();
    await show();
    step(9);
    await saved(4);
    useEditorStore.setState({ isOnline: false });
    onTestFinished(() => { useEditorStore.setState({ isOnline: true }); });
    store().undo();
    vi.mocked(configApi.getConfig).mockResolvedValueOnce({ ...onServer(1, []), id: OTHER_CONFIG });

    await store().loadConfiguration(OTHER_CONFIG, true);

    expect(store().configId).toBe(OTHER_CONFIG);
    const note = store().leftBehind;
    expect(note === null ? "" : leftBehindWords(note)).toBe("Your version of that layout is kept on this device. What you changed on the newer version did not reach Venviewer, and this browser could not keep it.");
    requestedSaves.mockClear();
    await openAgain(onServer(4, stored()));
    mineIsBack(4);
  });

  it("a move still being saved, and taken back, does not stay on the server when another layout opens", async () => {
    open(MINE, true);
    await meet();
    await show();
    step(9);
    let answer: (value: configApi.BatchSaveResponse) => void = () => undefined;
    vi.mocked(configApi.authBatchSave).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const saving = store().saveToServer(true);
    store().undo();
    storedAs(5);
    const leaving = saveBeforeLayoutChange();
    answer({ objects: [wire(T1, 1), wire(T2, 20), wire(T4, 9)], revision: 4 });

    expect(await leaving).toBe("kept");
    await saving;

    expect(sent(2).map((piece) => piece.positionX)).toEqual([1, 20, 4]);
  });

  it("a version that holds an Undo not saved yet is kept, where the one beneath it holds nothing", async () => {
    // Save was pressed with nothing unsaved, and met revision 3.
    open(BASE, false);
    await meet();
    await show();
    step(9);
    await saved(4);
    store().undo();
    const fifth = [wire(T1, 1), wire(T2, 25), wire(T4, 9)];
    await meet(fifth, 5);
    await show(fifth, 5);
    expect(hasUnsavedWork(store())).toBe(true);
    expect(leaveLosesWork(store())).toBe(false);

    await openAgain(onServer(5, fifth));

    expect(at(T4)).toBe(4);
    expect(store().saveConflict).toMatchObject({ expectedRevision: 4, currentRevision: 5 });
  });

  it("with unsaved work in two versions set aside, the one I worked on first is kept, and the page says that the other is not", async () => {
    open(MINE, true);
    await meet();
    await show();
    step(9);
    await saved(4);
    store().undo();
    const fifth = [wire(T1, 1), wire(T2, 25), wire(T4, 9)];
    await meet(fifth, 5);
    await show(fifth, 5);

    expect(hasUnsavedWork(store())).toBe(true);
    expect(store().keptOnDevice).toBe(false);
    expect(leaveLosesWork(store())).toBe(true);
    requestedSaves.mockClear();
    await openAgain(onServer(5, fifth));
    mineIsBack(5);
  });

  it("a move there that I took back does not come back by itself when the device has no room for mine again", async () => {
    open(MINE, true);
    await meet();
    await show();
    step(9);
    const roomAgain = deviceIsFull();
    step(4);
    expect(leaveLosesWork(store())).toBe(true);
    roomAgain();
    requestedSaves.mockClear();

    await openAgain(onServer(3, THEIRS));

    expect(at(T4)).toBe(4);
    expect(requestedSaves).not.toHaveBeenCalled();
  });

  it("the last copy of mine this device took stays, when it takes no more", async () => {
    open(BASE, false);
    store().updateObject(T1, { positionX: 5 });
    const roomAgain = deviceIsFull();
    store().bumpHistoryEpoch();
    store().updateObject(T1, { positionX: 10 });
    await meet();
    await show();
    expect(leaveLosesWork(store())).toBe(true);
    roomAgain();

    await openAgain(onServer(3, THEIRS));

    expect(at(T1)).toBe(5);
    expect(store().saveConflict).toMatchObject({ expectedRevision: 2, currentRevision: 3 });
  });

  it.each<readonly [string, () => Promise<void> | void]>([
    ["after a step there and the step back", async () => { await meet(); await show(); step(4.5); step(4); }],
    ["after Undo has brought it back", async () => { await meet(); await show(); store().undo(); }],
    ["after Undo has gone back to it past a change there", async () => { await meet(); await show(); step(44); store().undo(); store().undo(); }],
    ["after the page was hidden with the choice still open", async () => { await meet(); keepUnsavedWorkOnDevice(); }],
    ["after it was opened from this device, looked away from and opened again", async () => {
      await openAgain(onServer(3, THEIRS));
      await show();
      store().undo();
    }],
  ])("mine still says when I made it, %s", async (_what, act) => {
    const made = Date.UTC(2026, 11, 23, 9, 0, 0);
    const clock = vi.spyOn(Date, "now").mockReturnValue(made);
    open(MINE, true);
    clock.mockReturnValue(made + 2 * 60 * 60_000);
    await act();

    await openAgain(onServer(3, THEIRS));

    expect(store().objects).toEqual(MINE);
    expect(store().restoredFromDevice?.editedAt.getTime()).toBe(made);
  });

  it("what I changed on a newer version waits again after a table is lifted and returned on a newer one still", async () => {
    open(MINE, true);
    await meet();
    await show();
    step(44);
    await meet(FOURTH, 4);
    await show(FOURTH, 4);
    carry(4.2, 4);

    await openAgain(onServer(4, FOURTH));

    expect([at(T1), at(T2), at(T4)]).toEqual([1, 20, 44]);
    expect(store().saveConflict).toMatchObject({ expectedRevision: 3, currentRevision: 4 });
  });

  it.each([
    ["taken back at once", false],
    ["saved, and taken back", true],
  ])("mine is kept here again once Undo has gone back to it past a change %s", async (_what, saved) => {
    await saveWhatIOnlyLookAt();
    await show(FOURTH, 4);
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionX: 44 });
    if (saved) {
      storedAs(5);
      expect(await store().saveToServer(true)).toBe(true);
    }
    store().undo();
    store().undo();
    // Revision 3 is open again, as it was opened, and mine is under it.
    expect([at(T1), at(T2), at(T4)]).toEqual([1, 20, 4]);
    expect(store()).toMatchObject({ isDirty: false, keptOnDevice: true });
    requestedSaves.mockClear();

    await openAgain(saved ? onServer(5, [wire(T1, 1), wire(T2, 25), wire(T4, 44)]) : onServer(4, FOURTH));

    mineIsBack(saved ? 5 : 4);
  });

  it("what I changed on it is what waits, when a newer one still is opened over that", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionX: 44 });
    await meet(FOURTH, 4);
    await show(FOURTH, 4);
    expect(hasUnsavedWork(store())).toBe(true);
    requestedSaves.mockClear();
    pressATable();

    await openAgain(onServer(4, FOURTH));

    expect([at(T1), at(T2), at(T4)]).toEqual([1, 20, 44]);
    expect(store().saveConflict).toMatchObject({ expectedRevision: 3, currentRevision: 4 });
    expect(requestedSaves).not.toHaveBeenCalled();
  });

  it("the copy goes on saying when I made my changes, whatever is pressed there", async () => {
    open(MINE, true);
    await meet();
    await show();
    const kept = localStorage.getItem(DRAFT_KEY);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 60_000);

    pressATable();

    expect(localStorage.getItem(DRAFT_KEY)).toBe(kept);
    expect(store().keptOnDevice).toBe(true);
  });

  // Written again it could be lost: a write that finds no room leaves nothing in its place.
  it.each<readonly [string, () => void]>([
    ["a table is pressed and left where it stands", pressATable],
    ["the page goes", keepUnsavedWorkOnDevice],
  ])("the copy that stands is left as it is, on a device with no room for another, when %s", async (_what, act) => {
    open(MINE, true);
    await meet();
    await show();
    const kept = localStorage.getItem(DRAFT_KEY);
    deviceIsFull();

    act();

    expect(kept).not.toBeNull();
    expect(localStorage.getItem(DRAFT_KEY)).toBe(kept);
    expect(store().keptOnDevice).toBe(true);
  });

  it("mine goes along when a guest signs in and the plan becomes theirs", async () => {
    const guestPlan = (revision: number, objects: readonly PlacedObject[]): configApi.Configuration => ({ ...onServer(revision, objects), isPublicPreview: true, notesIncluded: true });
    useAuthStore.getState().setUser(null);
    open(MINE, true);
    useEditorStore.setState({ isPublicPreview: true });
    for (const [revision, objects] of [[3, THEIRS], [4, FOURTH]] as const) {
      vi.mocked(configApi.publicBatchSave).mockRejectedValueOnce(refused(revision - 1, revision, null));
      vi.mocked(configApi.getPublicConfig).mockResolvedValue(guestPlan(revision, objects));
      expect(await store().saveToServer(false)).toBe(false);
      expect(await store().showTheirVersion(false)).toBe(true);
    }
    expect(localStorage.getItem(anonymousPlannerDraftKey(CONFIG))).not.toBeNull();

    useAuthStore.getState().setUser(ME);
    useEditorStore.setState({ isPublicPreview: false });

    expect(localStorage.getItem(anonymousPlannerDraftKey(CONFIG))).toBeNull();
    await openAgain({ ...onServer(4, FOURTH), notesIncluded: true });
    mineIsBack(4);
  });
});

describe("a Keep mine that did not go through has chosen nothing", () => {
  const NOT_GONE_THROUGH = [
    ["for want of a connection", NO_CONNECTION],
    ["for a fault of the server's", new ApiError(503, "The service is unavailable", "UNAVAILABLE")],
    ["for a sign-in that has ended", new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED")],
    ["for the venue's lock on the layout", new ApiError(409, "Configuration is locked for editing", "CONFIG_LOCKED")],
  ] as const;

  /** The person keeps theirs over revision 3, and that save fails. */
  async function keepMineFails(why: ApiError = NO_CONNECTION): Promise<void> {
    open(MINE, true);
    await meet();
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(why);
    expect(await store().keepMine(true)).toBe(false);
    expect(sentOver()).toEqual([2, 3]);
    expect(store().saveConflict?.currentRevision).toBe(3);
  }

  /** The layout, opened again: the person's work, the choice between the two, and nothing on its way. Table 3, which the newer version lacks, has an id of this page's by now. */
  function asksAgain(): void {
    expect(store().objects.map((piece) => piece.positionX)).toEqual([10, 2, 3]);
    expect(store()).toMatchObject({ isDirty: true, saveErrorCode: "REVISION_CONFLICT", restoredFromDevice: { changes: 4 } });
    expect(store().saveConflict).toMatchObject({ expectedRevision: 2, currentRevision: 3 });
    expect(requestedSaves).not.toHaveBeenCalled();
  }

  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

  const pressed = (press: () => void) => (): Promise<void> => { press(); return Promise.resolve(); };
  it.each<readonly [string, () => Promise<void>]>([
    ["nothing else was pressed", pressed(() => undefined)],
    ["the newer version was opened next", () => show()],
    ["the newer version was opened next, and mine again with Undo", async () => { await show(); store().undo(); }],
    ["the choice was put off next", pressed(() => { store().putConflictAway(); })],
    ["the choice was put off next, and a table moved", pressed(() => { store().putConflictAway(); store().updateObject(T2, { positionZ: 5 }); })],
    ["another tab then cleared the copy while the newer version was looked at", async () => {
      const kept = localStorage.getItem(DRAFT_KEY);
      await show();
      localStorage.removeItem(DRAFT_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: DRAFT_KEY, oldValue: kept, newValue: null }));
      expect(store().keptOnDevice).toBe(true);
    }],
  ])("asks again on opening, and saves nothing by itself, when the page is closed after %s", async (_what, next) => {
    await keepMineFails();
    await next();
    requestedSaves.mockClear();

    await openAgain(onServer(3, THEIRS));

    asksAgain();
  });

  it.each(NOT_GONE_THROUGH)("asks again on opening whatever stopped it: %s", async (_why, error) => {
    await keepMineFails(error);
    await show();

    await openAgain(onServer(3, THEIRS));

    asksAgain();
    // What the newer version changed was said before the page closed, against a layout this copy no longer holds: nothing is made up in its place.
    expect(describeLayoutChange(store().saveConflict?.theirChange ?? { moved: [], added: [], removed: [], restyled: [] })).toBeNull();
    storedAs(4);
    expect(await store().keepMine(true)).toBe(true);
    expect(sentOver()).toEqual([2, 3, 3]);
    expect(sent(2).map((piece) => piece.positionX)).toEqual([10, 2, 3]);
    expect(store()).toMatchObject({ configRevision: 4, isDirty: false, saveConflict: null });
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it.each([
    ["asks again when it had not landed", false],
    ["asks nothing when it had", true],
  ])("the page goes with that save on its way: %s", async (_what, landed) => {
    open(MINE, true);
    await meet();
    let noAnswer: (why: ApiError) => void = () => undefined;
    vi.mocked(configApi.authBatchSave).mockReturnValueOnce(new Promise((_resolve, reject) => { noAnswer = reject; }));
    const keeping = store().keepMine(true);
    await vi.waitFor(() => { expect(sentOver()).toEqual([2, 3]); });

    await openAgain(landed ? onServer(4, rowsOf(sent(1))) : onServer(3, THEIRS));
    noAnswer(NO_CONNECTION);
    expect(await keeping).toBe(false);

    if (landed) {
      expect(store().objects.map((piece) => piece.positionX)).toEqual([10, 2, 3]);
      expect(store()).toMatchObject({ configRevision: 4, isDirty: false, saveConflict: null });
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    } else asksAgain();
  });

  it("asks about the version they have reached, when somebody saves again before the page is closed", async () => {
    await keepMineFails();
    const again = [wire(T1, 1), wire(T2, 25), wire(T4, 4)];
    expect(store().adoptServerConfiguration(onServer(4, again))).toMatchObject({ status: "held" });

    await openAgain(onServer(4, again));

    expect(store().objects.map((piece) => piece.positionX)).toEqual([10, 2, 3]);
    expect(store().saveConflict?.currentRevision).toBe(4);
    // The work was put over their first version already: what is new since is said.
    expect(describeLayoutChange(store().saveConflict?.theirChange ?? { moved: [], added: [], removed: [], restyled: [] })).toBe("moved Table 2");
    expect(requestedSaves).not.toHaveBeenCalled();
  });

  it("does not ask about work done on the newer version, opened after it: that is kept as it is", async () => {
    await keepMineFails();
    await show();
    store().updateObject(T4, { positionX: 44 });

    await openAgain(onServer(3, THEIRS));

    expect([at(T1), at(T2), at(T4)]).toEqual([1, 20, 44]);
    expect(store()).toMatchObject({ isDirty: true, configRevision: 3, saveConflict: null });
  });
});

describe("the venue lets go of a layout again", () => {
  const LOCKED = new ApiError(409, "Configuration is locked for editing in state 'submitted'.", "CONFIG_LOCKED");
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

  it("the words that it is locked go, and the work they held back is saved", async () => {
    open(MINE, true);
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(LOCKED);
    expect(await store().saveToServer(true)).toBe(false);
    expect(store()).toMatchObject({ saveErrorCode: "CONFIG_LOCKED", reviewLockRefused: true });
    store().setReviewStatus(CONFIG, "under_review");
    expect(store().saveErrorCode).toBe("CONFIG_LOCKED");
    expect(requestedSaves).not.toHaveBeenCalled();

    store().setReviewStatus(CONFIG, "withdrawn");

    expect(store()).toMatchObject({ saveError: null, saveErrorCode: null, reviewLockRefused: false, lockReason: null, isDirty: true });
    expect(requestedSaves).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the review panel reads it", () => { store().setReviewStatus(CONFIG, "changes_requested"); }],
    ["a newer version still brings it", () => { store().adoptServerConfiguration({ ...onServer(4, THEIRS), reviewStatus: "changes_requested" }); }],
  ])("leaves the choice between two versions standing, without those words, when %s", async (_how, letGo) => {
    open(MINE, true);
    await meet();
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(LOCKED);
    expect(await store().keepMine(true)).toBe(false);
    expect(store().saveErrorCode).toBe("CONFIG_LOCKED");

    letGo();

    expect(store()).toMatchObject({ saveErrorCode: "REVISION_CONFLICT", reviewLockRefused: false, isDirty: true });
    expect(store().saveConflict).not.toBeNull();
    expect(requestedSaves).not.toHaveBeenCalled();
  });

  it("leaves what else stopped a save as it is said", async () => {
    open(MINE, true);
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_CONNECTION);
    expect(await store().saveToServer(true)).toBe(false);
    const { saveError } = store();

    store().setReviewStatus(CONFIG, "draft");

    expect(store()).toMatchObject({ saveError, saveErrorCode: "NETWORK_ERROR" });
    expect(requestedSaves).not.toHaveBeenCalled();
  });
});

describe("going back chooses nothing", () => {
  it("asks against my own later save of the newer version, and Keep mine goes over that", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionX: 44 });
    storedAs(4);
    expect(await store().saveToServer(true)).toBe(true);
    store().undo();
    expect(at(T4)).toBe(4);
    requestedSaves.mockReset();

    store().undo();

    expect(store().objects).toEqual(MINE);
    expect(store()).toMatchObject({ configRevision: 2, isDirty: true });
    expect(store().saveConflict).toMatchObject({ currentRevision: 4, changedBy: null });
    expect(store().saveConflict?.theirChange?.added).toHaveLength(1);
    expect(requestedSaves).not.toHaveBeenCalled();
    vi.mocked(configApi.getConfig).mockResolvedValueOnce(onServer(4, [wire(T1, 1), wire(T2, 20), wire(T4, 44)]));
    storedAs(5);
    expect(await store().keepMine(true)).toBe(true);
    expect(sentOver()).toEqual([2, 3, 4]);
  });

  it("asks against the version a change to the newer one met, and says who made that", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionX: 44 });
    await meet([wire(T1, 1), wire(T2, 25), wire(T4, 4)], 4, THIRD_PERSON);
    store().undo();

    store().undo();

    expect(store().objects).toEqual(MINE);
    expect(store().saveConflict).toMatchObject({ expectedRevision: 2, currentRevision: 4, changedBy: THIRD_PERSON });
  });

  it("goes back one version at a time when a newer one still was looked at", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionX: 44 });
    const fourth = [wire(T1, 1), wire(T2, 25), wire(T4, 4)];
    await meet(fourth, 4, THIRD_PERSON);
    await show(fourth, 4);
    expect(at(T2)).toBe(25);

    store().undo();
    expect([at(T2), at(T4)]).toEqual([20, 44]);
    expect(store().saveConflict?.currentRevision).toBe(4);
    store().undo();
    expect([at(T2), at(T4)]).toEqual([20, 4]);
    store().undo();
    expect(store().objects).toEqual(MINE);
    expect(store().saveConflict?.currentRevision).toBe(4);
  });

  it("waits while a newer version still is being opened, and then goes back one at a time", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionX: 44 });
    const fourth = [wire(T1, 1), wire(T2, 25), wire(T4, 4)];
    await meet(fourth, 4, THIRD_PERSON);
    let answer: (value: configApi.Configuration) => void = () => undefined;
    vi.mocked(configApi.getConfig).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const showing = store().showTheirVersion(true);
    store().undo();
    expect([at(T1), at(T4)]).toEqual([1, 4]);

    store().undo();
    expect(at(T1)).toBe(1);
    expect(lineSaid()).toMatch(/^Nothing was undone/u);

    answer(onServer(4, fourth));
    expect(await showing).toBe(true);
    expect(at(T2)).toBe(25);
    store().undo();
    expect([at(T1), at(T2)]).toEqual([1, 20]);
    store().undo();
    expect(store().objects).toEqual(MINE);
  });

  it("waits for a save of the newer version that is on its way, and says so", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionX: 44 });
    let answer: (value: configApi.BatchSaveResponse) => void = () => undefined;
    vi.mocked(configApi.authBatchSave).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const saving = store().saveToServer(true);
    store().undo();

    store().undo();
    expect(at(T1)).toBe(1);
    expect(lineSaid()).toBe("Nothing was undone: your last change to the newer version is not saved yet. Undo again once it is.");

    answer({ objects: [wire(T1, 1), wire(T2, 20), wire(T4, 44)], revision: 4 });
    expect(await saving).toBe(true);
    store().undo();
    expect(store().objects).toEqual(MINE);
  });
});

describe("somebody else saves meanwhile", () => {
  it("opens the version that came while theirs was being read, not the older one the read brings", async () => {
    setEditorConflictPolicy("rebase");
    open(MINE, true);
    await meetInTheRoom();
    let answer: (value: configApi.Configuration) => void = () => undefined;
    vi.mocked(configApi.getConfig).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const showing = store().showTheirVersion(true);
    const fourth = onServer(4, [wire(T1, 1), wire(T2, 25), wire(T4, 4)]);
    expect(store().adoptServerConfiguration(fourth).status).toBe("held");

    answer(onServer(3, THEIRS));

    expect(await showing).toBe(true);
    expect(store().configRevision).toBe(4);
    expect(at(T2)).toBe(25);
    store().undo();
    expect(store().objects).toEqual(MINE);
  });

  /** In the live room a save is rebased, so there the clash is met by work this device kept from before. */
  async function meetInTheRoom(): Promise<void> {
    setEditorConflictPolicy("report");
    await meet();
    setEditorConflictPolicy("rebase");
  }

  it("takes their next change onto the newer version, and leaves mine whole and the choice against the newest", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().yieldObjectsToRemote([T1]);
    expect(store().adoptServerConfiguration(onServer(4, [wire(T1, 6), wire(T2, 25), wire(T4, 4)])).status).toBe("adopted");
    expect([at(T1), at(T2)]).toEqual([6, 25]);

    store().undo();

    expect(store().objects).toEqual(MINE);
    expect(store().baseObjects).toEqual(BASE);
    expect(store().saveConflict).toMatchObject({ currentRevision: 4, changedBy: null });
  });

  it("takes their next change to a table I had left to them, moved in the newer version and put back there", async () => {
    open(MINE, true);
    store().yieldObjectsToRemote([T2]);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T2, { positionX: 21 });
    store().undo();
    expect(at(T2)).toBe(20);

    store().adoptServerConfiguration(onServer(4, [wire(T1, 1), wire(T2, 24), wire(T4, 4)]));

    expect(at(T2)).toBe(24);
  });

  it("does not go back past a change of mine that no step can take back any more, until it is saved", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionZ: 8 });
    // The same table, moved the other way by the colleague: both moves stand, and no step of mine takes it back.
    expect(store().adoptServerConfiguration(onServer(4, [wire(T1, 1), wire(T2, 20), wire(T4, 9)])).status).toBe("rebased");
    expect(store().objects.find((piece) => piece.id === T4)?.positionZ).toBe(8);

    store().undo();
    expect(store().objects.find((piece) => piece.id === T4)?.positionZ).toBe(8);
    expect(lineSaid()).toMatch(/^Nothing was undone/u);

    storedAs(5);
    expect(await store().saveToServer(true)).toBe(true);
    store().undo();
    expect(store().objects).toEqual(MINE);
    expect(store().saveConflict?.currentRevision).toBe(5);
  });

  it("keeps such a change on this device, though no step of mine is left on the newer version", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().bumpHistoryEpoch();
    store().updateObject(T4, { positionZ: 8 });
    const theirs = onServer(4, [wire(T1, 1), wire(T2, 20), wire(T4, 9)]);
    expect(store().adoptServerConfiguration(theirs).status).toBe("rebased");
    expect(store().history.past).toHaveLength(1);

    await openAgain(theirs);

    expect(store().objects.find((piece) => piece.id === T4)?.positionZ).toBe(8);
    expect(store()).toMatchObject({ isDirty: true, saveConflict: null });
  });
});

describe("the way back stays, however long the newer version is worked on", () => {
  it("outlives the hundred steps a timeline keeps", async () => {
    open(MINE, true);
    await meet();
    await show();
    for (let move = 1; move <= 130; move += 1) {
      store().bumpHistoryEpoch();
      store().updateObject(T4, { positionX: 40 + move });
    }
    for (let step = 0; step < 130; step += 1) store().undo();
    // The oldest thirty moves have no step any more: they are saved before mine takes their place.
    expect(lineSaid()).toMatch(/^Nothing was undone/u);
    expect(at(T1)).toBe(1);
    storedAs(4);
    expect(await store().saveToServer(true)).toBe(true);

    store().undo();

    expect(store().objects).toEqual(MINE);
  });

  it("outlives a save whose answer cannot be matched, which empties the timeline", async () => {
    open(MINE, true);
    await meet();
    await show();
    store().addObject(ASSET, 7, 0, 7);
    // One new piece sent, two new rows answered: which is which cannot be told.
    vi.mocked(configApi.authBatchSave).mockResolvedValueOnce({
      revision: 4,
      objects: [...THEIRS, wire("00000000-0000-4000-8000-000000000081", 7), wire("00000000-0000-4000-8000-000000000082", 8)],
    });
    expect(await store().saveToServer(true)).toBe(true);
    expect(store().history.past).toHaveLength(1);

    store().undo();

    expect(store().objects).toEqual(MINE);
    expect(store().saveConflict?.currentRevision).toBe(4);
  });
});

describe("the newer version is asked for, and no answer comes", () => {
  const never = (): Promise<never> => new Promise<never>(() => undefined);

  it("opens the copy the choice was put from after ten seconds", async () => {
    open(MINE, true);
    await meet();
    vi.useFakeTimers();
    vi.mocked(configApi.getConfig).mockReturnValueOnce(never());
    const showing = store().showTheirVersion(true);
    await vi.advanceTimersByTimeAsync(SERVER_COPY_READ_MS - 1);
    expect(store().objects).toEqual(MINE);
    await vi.advanceTimersByTimeAsync(1);

    expect(await showing).toBe(true);
    expect(store().objects).toEqual(THEIRS_OPEN);
    store().undo();
    expect(store().objects).toEqual(MINE);
  });

  it("says after ten seconds that it could not be read, where no copy of it is held, and lets the person ask again; the late answer changes nothing", async () => {
    open(MINE, true);
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(refused(2, 3));
    vi.mocked(configApi.getConfig).mockRejectedValueOnce(NO_CONNECTION);
    expect(await store().saveToServer(true)).toBe(false);
    vi.useFakeTimers();
    let late: (value: configApi.Configuration) => void = () => undefined;
    vi.mocked(configApi.getConfig).mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
    const showing = store().showTheirVersion(true);
    await vi.advanceTimersByTimeAsync(SERVER_COPY_READ_MS);

    expect(await showing).toBe(false);
    expect(store().saveError).toBe("The newer version could not be read, so yours is still open. Try again.");
    late(onServer(3, THEIRS));
    await vi.advanceTimersByTimeAsync(1);
    expect(store().objects).toEqual(MINE);
    expect(store().saveConflict?.currentRevision).toBe(3);

    vi.mocked(configApi.getConfig).mockReturnValueOnce(never());
    const keeping = store().keepMine(true);
    await vi.advanceTimersByTimeAsync(SERVER_COPY_READ_MS);
    expect(await keeping).toBe(false);
    expect(store().saveError).toBe("The newer version could not be read, so nothing was saved. Try again.");
    expect(configApi.authBatchSave).toHaveBeenCalledTimes(1);
  });

  it("changes nothing when the answer comes under a preview of the event's phases, and can be asked for again after it", async () => {
    open(MINE, true);
    await meet();
    let answer: (value: configApi.Configuration) => void = () => undefined;
    vi.mocked(configApi.getConfig).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const showing = store().showTheirVersion(true);
    useLayoutTimelinePreviewStore.getState().showScheduleGap("No room phase is scheduled now.");
    answer(onServer(3, THEIRS));

    expect(await showing).toBe(false);
    expect(store().objects).toEqual(MINE);
    expect(store().saveConflict?.currentRevision).toBe(3);

    useLayoutTimelinePreviewStore.getState().clear();
    await show();
    expect(store().objects).toEqual(THEIRS_OPEN);
  });

  it("asks for the choice after ten seconds when the refused save cannot read the version it met", async () => {
    open(MINE, true);
    vi.useFakeTimers();
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(refused(2, 3));
    vi.mocked(configApi.getConfig).mockReturnValueOnce(never());
    const saving = store().saveToServer(true);
    await vi.advanceTimersByTimeAsync(SERVER_COPY_READ_MS);

    expect(await saving).toBe(false);
    expect(store()).toMatchObject({ isSaving: false, isDirty: true });
    expect(store().saveConflict).toMatchObject({ currentRevision: 3, changedBy: COLLEAGUE, theirChange: null });
  });
});
