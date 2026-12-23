import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as configApi from "../../api/configurations.js";
import type { PlacedObject } from "../../api/configurations.js";
import { ApiError } from "../../api/client.js";
import { leaveLosesWork } from "../../components/editor/EditorBridge.js";
import { signedInPlannerDraftKey } from "../../lib/anonymous-planner-draft.js";
import { useAuthStore, type AuthUser } from "../auth-store.js";
import { useLayoutTimelinePreviewStore } from "../layout-timeline-preview-store.js";
import { usePlacementNoticeStore } from "../placement-notice-store.js";
import {
  SERVER_COPY_READ_MS,
  currentPieceId,
  hasUnsavedWork,
  keepUnsavedWorkOnDevice,
  noteChangedOverColleague,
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

/** The answer the API gives a save it stored: each piece under its id or its identity. */
function storedAs(revision: number): void {
  vi.mocked(configApi.authBatchSave).mockImplementationOnce((_id, objects) => Promise.resolve({
    revision,
    objects: objects.map((piece): PlacedObject => ({
      id: piece.id ?? piece.newId ?? "", configurationId: CONFIG, assetDefinitionId: piece.assetDefinitionId,
      positionX: String(piece.positionX), positionY: String(piece.positionY), positionZ: String(piece.positionZ),
      rotationX: String(piece.rotationX), rotationY: String(piece.rotationY), rotationZ: String(piece.rotationZ),
      scale: String(piece.scale), sortOrder: piece.sortOrder, metadata: piece.metadata ?? null,
    })),
  }));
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

describe("while the newer version is only looked at, my own is still what this device keeps", () => {
  it("opens as mine, with the choice asked again, when the page is closed before the Undo", async () => {
    open(MINE, true);
    await meet();
    const kept = localStorage.getItem(DRAFT_KEY);
    await show();
    keepUnsavedWorkOnDevice();
    expect(localStorage.getItem(DRAFT_KEY)).toBe(kept);
    expect(store().keptOnDevice).toBe(true);

    await openAgain(onServer(3, THEIRS));

    expect(store().objects).toEqual(MINE);
    expect(store()).toMatchObject({ isDirty: true, configRevision: 2, saveErrorCode: "REVISION_CONFLICT" });
    expect(store().saveConflict?.currentRevision).toBe(3);
    expect(requestedSaves).not.toHaveBeenCalled();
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
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    open(MINE, true);
    await meet();
    await show();

    expect(store().keptOnDevice).toBe(false);
    expect(leaveLosesWork(store())).toBe(true);
    expect(await saveBeforeLayoutChange()).toBe("not-kept");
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
