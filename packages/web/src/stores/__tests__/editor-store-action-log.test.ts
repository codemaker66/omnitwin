import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import { beginActionLogForConfig, closeLayout, useEditorStore } from "../editor-store.js";
import { useActionLogStore } from "../action-log-store.js";
import { flushActionLog, resetActionLogSyncForTests } from "../action-log-sync.js";
import { postActionBatch } from "../../api/action-log.js";
import type { Configuration, PlacedObject } from "../../api/configurations.js";
import { useAuthStore, type AuthUser } from "../auth-store.js";
import { useSelectionStore } from "../selection-store.js";

// ---------------------------------------------------------------------------
// editor-store × action-log integration (G4 Slice 1).
//
// The undo timeline's behaviour is pinned by editor-store-history.test.ts and
// must not change; THIS suite proves the side channel: every completed
// gesture lands in the append-only action log with the right intent, and
// undo/redo write their own history.* records.
// ---------------------------------------------------------------------------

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

const { postActionBatchMock } = vi.hoisted(() => ({
  postActionBatchMock: vi.fn(
    (_configId: string, batch: { readonly revision: number; readonly actions: readonly { readonly id: string; readonly intent: string }[] }) =>
      Promise.resolve({ accepted: batch.actions.length, duplicates: 0 }),
  ),
}));
vi.mock("../../api/action-log.js", () => ({
  postActionBatch: postActionBatchMock,
}));

const TABLE_ID = "round-table-6ft";

function store(): ReturnType<typeof useEditorStore.getState> {
  return useEditorStore.getState();
}

function loggedIntents(): readonly string[] {
  return useActionLogStore.getState().entries.map((entry) => entry.intent);
}

beforeEach(() => {
  useEditorStore.setState({
    configId: "cfg-log-test",
    objects: [],
    history: { past: [], future: [] },
    selectedObjectId: null,
  });
  useSelectionStore.getState().clearSelection();
  useActionLogStore.getState().reset();
  // The real config boundary: opens the log AND resets the seal cursor
  // (gesture seqs restart at 1 on the fresh timeline set above).
  beginActionLogForConfig("cfg-log-test");
});

describe("editor-store action log emission", () => {
  it("logs one action per completed gesture and history.* records for undo/redo", () => {
    // Place a table: the gesture opens but is not sealed yet.
    store().addObject(TABLE_ID, 1, 0, 2);
    expect(loggedIntents()).toEqual([]);

    // A new gesture (separate epoch) seals the place.
    store().bumpHistoryEpoch();
    const placed = store().objects[0];
    if (placed === undefined) throw new Error("expected a placed object");
    store().updateObject(placed.id, { positionX: 5 });
    expect(loggedIntents()).toEqual(["object.place"]);

    // Undo seals the open move, then records the undo itself.
    store().undo();
    expect(loggedIntents()).toEqual(["object.place", "object.update", "history.undo"]);

    // Redo records its own entry without re-emitting the gesture.
    store().redo();
    expect(loggedIntents()).toEqual([
      "object.place",
      "object.update",
      "history.undo",
      "history.redo",
    ]);
  });

  it("stamps actions with the operator actor and planner surface", () => {
    store().addObject(TABLE_ID, 0, 0, 0);
    store().bumpHistoryEpoch();
    store().removeObject(store().objects[0]?.id ?? "");
    const first = useActionLogStore.getState().entries[0];
    expect(first?.actor.kind).toBe("operator");
    expect(first?.provenance.surface).toBe("planner");
    expect(first?.intent).toBe("object.place");
  });

  it("object notes ride the engine path — setObjectNotes lands as object.update (slice-2 audit correction)", () => {
    // The G4 programme audit listed object notes as API-direct; they are
    // not — setObjectNotes records through editor-history, so Slice 1
    // already covers them. This pins that coverage.
    store().addObject(TABLE_ID, 1, 0, 2);
    store().bumpHistoryEpoch();
    const placed = store().objects[0];
    if (placed === undefined) throw new Error("expected a placed object");
    store().setObjectNotes(placed.id, "VIP table — board seated here");
    store().undo(); // seals the open notes gesture, then logs the undo

    expect(loggedIntents()).toEqual(["object.place", "object.update", "history.undo"]);
    const notesAction = useActionLogStore.getState().entries[1];
    expect((notesAction?.payload as { label: string }).label).toBe("Edit note");
  });

  it("a successful authenticated save flushes the log's unsent tail to the API (slice 3)", async () => {
    postActionBatchMock.mockClear();
    useEditorStore.setState({ configRevision: 3, isPublicPreview: false });
    const saveMock = vi.mocked(
      (await import("../../api/configurations.js")).authBatchSave,
    );
    saveMock.mockResolvedValue({ revision: 8, objects: [] } as never);

    store().addObject(TABLE_ID, 1, 0, 2);
    store().bumpHistoryEpoch();
    const placed = store().objects[0];
    if (placed === undefined) throw new Error("expected a placed object");
    store().updateObject(placed.id, { positionX: 5 });

    const saved = await store().saveToServer(true);
    expect(saved).toBe(true);
    // saveToServer seals the open gesture before the request, so both
    // gestures are in the log; the post-success flush ships them stamped
    // with the SAVED revision (the anchor the audit trail records).
    expect(postActionBatchMock).toHaveBeenCalledTimes(1);
    const firstCall = postActionBatchMock.mock.calls[0];
    if (firstCall === undefined) throw new Error("expected a flush call");
    const [configId, batch] = firstCall;
    expect(configId).toBe("cfg-log-test");
    expect(batch.revision).toBe(8);
    expect(batch.actions.map((a) => a.intent)).toEqual(["object.place", "object.update"]);
    await vi.waitFor(() => {
      expect(useActionLogStore.getState().sentCount).toBe(2);
    });
  });

  it("undo/redo behaviour itself is untouched (spot check alongside the pinned suite)", () => {
    store().addObject(TABLE_ID, 1, 0, 2);
    store().bumpHistoryEpoch();
    expect(store().objects).toHaveLength(1);
    store().undo();
    expect(store().objects).toHaveLength(0);
    store().redo();
    expect(store().objects).toHaveLength(1);
  });

  it("still sends every gesture recorded during an upload when the layout is closed and another opened", async () => {
    postActionBatchMock.mockClear();
    resetActionLogSyncForTests();
    let answer: (() => void) | undefined;
    postActionBatchMock.mockImplementationOnce((_configId, batch) => new Promise((resolve) => {
      answer = () => { resolve({ accepted: batch.actions.length, duplicates: 0 }); };
    }));
    useEditorStore.setState({ configRevision: 3, isPublicPreview: false });

    // One gesture recorded, and its upload in flight.
    store().addObject(TABLE_ID, 1, 0, 2);
    store().bumpHistoryEpoch();
    const placed = store().objects[0];
    if (placed === undefined) throw new Error("expected a placed object");
    store().updateObject(placed.id, { positionX: 5 });
    const uploading = flushActionLog({ revision: 3, post: postActionBatch });
    expect(postActionBatchMock).toHaveBeenCalledTimes(1);

    // Two more while it is in flight; then the layout closes and another opens.
    store().bumpHistoryEpoch();
    store().removeObject(placed.id);
    closeLayout();
    beginActionLogForConfig("cfg-log-next");
    expect(loggedIntents()).toEqual([]);

    // Closing sent all three at once, beside the upload that has no answer yet.
    const sent = () => postActionBatchMock.mock.calls.map(([configId, batch]) => [configId, batch.actions.map((action) => action.intent)]);
    const both = [
      ["cfg-log-test", ["object.place"]],
      ["cfg-log-test", ["object.place", "object.update", "object.remove"]],
    ];
    expect(sent()).toEqual(both);
    answer?.();
    await uploading;
    expect(sent()).toEqual(both);
  });

  it("still records every gesture when the layout is closed during an upload that fails before another opens", async () => {
    postActionBatchMock.mockClear();
    resetActionLogSyncForTests();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let fail: (() => void) | undefined;
    postActionBatchMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = () => { reject(new Error("Network error")); };
    }));
    useEditorStore.setState({ configRevision: 3, isPublicPreview: false });
    store().addObject(TABLE_ID, 1, 0, 2);
    store().bumpHistoryEpoch();
    const placed = store().objects[0];
    if (placed === undefined) throw new Error("expected a placed object");
    store().updateObject(placed.id, { positionX: 5 });
    const uploading = flushActionLog({ revision: 3, post: postActionBatch });
    closeLayout();
    fail?.();
    await uploading;
    await vi.waitFor(() => { expect(useActionLogStore.getState().sentCount).toBe(2); });
    expect(postActionBatchMock.mock.calls.map(([, batch]) => batch.actions.map((action) => action.intent)))
      .toEqual([["object.place"], ["object.place", "object.update"]]);
  });
});

describe("the change record lets go of what it holds for a person who has gone", () => {
  const SIGNED_OUT_KEY = "venviewer:planner-drafts-signed-out";
  const FIONA: AuthUser = { id: "user-fiona", email: "fiona@example.test", role: "planner", platformRole: "none", venueId: null, name: "Fiona" };
  const MORAG: AuthUser = { ...FIONA, id: "user-morag", email: "morag@example.test", name: "Morag" };
  const AN_HOUR = 3_600_000;

  /** Another tab signs this person out: what this tab hears of it. */
  function signedOutElsewhere(userId: string): void {
    window.dispatchEvent(new StorageEvent("storage", { key: SIGNED_OUT_KEY, newValue: JSON.stringify({ userId, atMs: Date.now() }) }));
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    resetActionLogSyncForTests();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    useAuthStore.getState().setUser(FIONA);
    // A change of hers waits to be tried again, and another, refused for good, is set aside.
    store().addObject(TABLE_ID, 1, 0, 2);
    store().bumpHistoryEpoch();
    const placed = store().objects[0];
    if (placed === undefined) throw new Error("expected a placed object");
    store().updateObject(placed.id, { positionX: 5 });
    const [recorded] = useActionLogStore.getState().entries;
    if (recorded === undefined) throw new Error("expected a recorded gesture");
    useActionLogStore.getState().setAsideAction("cfg-log-earlier", recorded, "refused", 200);
    postActionBatchMock.mockReset();
    postActionBatchMock.mockImplementation(() => Promise.reject(new Error("Network error")));
    void flushActionLog({ revision: 3, post: postActionBatch });
    await vi.advanceTimersByTimeAsync(0);
    expect(postActionBatchMock).toHaveBeenCalledTimes(1);
    expect(useActionLogStore.getState().setAside).toHaveLength(1);
  });

  afterEach(() => {
    resetActionLogSyncForTests();
    useAuthStore.getState().setUser(null);
    vi.useRealTimers();
    postActionBatchMock.mockReset();
    postActionBatchMock.mockImplementation((_configId, batch) => Promise.resolve({ accepted: batch.actions.length, duplicates: 0 }));
  });

  async function heldAndTriedAgain(): Promise<{ readonly aside: number; readonly triedAgain: boolean }> {
    await vi.advanceTimersByTimeAsync(AN_HOUR);
    return { aside: useActionLogStore.getState().setAside.length, triedAgain: postActionBatchMock.mock.calls.length > 1 };
  }

  it("when another tab signs them out", async () => {
    signedOutElsewhere(FIONA.id);
    expect(await heldAndTriedAgain()).toEqual({ aside: 0, triedAgain: false });
  });

  it("when someone else signs in on this page", async () => {
    useAuthStore.getState().setUser(MORAG);
    expect(await heldAndTriedAgain()).toEqual({ aside: 0, triedAgain: false });
  });

  it("when their session ends here", async () => {
    useAuthStore.getState().setUser(null);
    expect(await heldAndTriedAgain()).toEqual({ aside: 0, triedAgain: false });
  });

  it("but not when another tab signs someone else out, or the same person is confirmed again with a changed role", async () => {
    signedOutElsewhere(MORAG.id);
    useAuthStore.getState().confirmUser({ ...FIONA, role: "staff" });
    expect(await heldAndTriedAgain()).toEqual({ aside: 1, triedAgain: true });
  });
});

describe("the change record when another layout is loaded during an upload", () => {
  const GRAND_HALL_LAYOUT = "00000000-0000-4000-8000-00000000c0f1";
  const SALOON_LAYOUT = "00000000-0000-4000-8000-00000000c0f2";
  const VENUE = "00000000-0000-4000-8000-0000000000a1";
  const ASSET = "9a6c1f3e-0000-4000-8000-0000000000aa";
  const [T1, T2, T3] = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003"];
  const ME: AuthUser = { id: "user-fiona", email: "planner@example.test", role: "planner", platformRole: "none", venueId: VENUE, name: "Fiona" };
  function wire(id: string, positionX: number, configurationId = GRAND_HALL_LAYOUT): PlacedObject {
    return { id, configurationId, assetDefinitionId: ASSET, positionX: positionX.toFixed(3), positionY: "0.000", positionZ: "1.000",
      rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: 0, metadata: null };
  }
  function layout(id: string, spaceId: string, revision: number, objects: readonly PlacedObject[]): Configuration {
    return { id, spaceId, venueId: VENUE, userId: ME.id, name: "Dinner", isPublicPreview: false, revision, objects: [...objects], updatedAt: "2026-10-27T20:00:00.000Z" };
  }
  const turns = async (): Promise<void> => { for (let n = 0; n < 8; n += 1) await new Promise((resolve) => { setTimeout(resolve, 0); }); };

  it("still delivers every change of the first layout when the upload in flight fails after the next layout loads", async () => {
    const configurations = await import("../../api/configurations.js");
    useAuthStore.getState().setUser(ME);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    resetActionLogSyncForTests();
    store().reset();
    useActionLogStore.getState().reset();
    postActionBatchMock.mockReset();
    const held = new Set<string>();
    let failFirst: (() => void) | undefined;
    postActionBatchMock.mockImplementation((_configId, batch) => {
      if (postActionBatchMock.mock.calls.length === 1) {
        return new Promise((_resolve, reject) => { failFirst = () => { reject(new Error("Network error")); }; });
      }
      for (const action of batch.actions) held.add(action.id);
      return Promise.resolve({ accepted: batch.actions.length, duplicates: 0 });
    });
    try {
      // The Grand Hall opened, one table moved and saved (its upload begins), two more changes not yet saved.
      vi.mocked(configurations.getConfig).mockResolvedValueOnce(layout(GRAND_HALL_LAYOUT, "00000000-0000-4000-8000-000000000051", 2, [wire(T1, 1), wire(T2, 2), wire(T3, 3)]));
      await store().loadConfiguration(GRAND_HALL_LAYOUT, true);
      store().updateObject(T1, { positionX: 10 });
      vi.mocked(configurations.authBatchSave).mockResolvedValueOnce({ objects: [wire(T1, 10), wire(T2, 2), wire(T3, 3)], revision: 3 });
      await store().saveToServer(true);
      store().bumpHistoryEpoch();
      store().updateObject(T2, { positionX: 20 });
      store().bumpHistoryEpoch();
      store().removeObject(T3);

      // The Saloon is loaded while the Grand Hall's upload is in flight; then that upload fails.
      vi.mocked(configurations.authBatchSave).mockResolvedValueOnce({ objects: [wire(T1, 10), wire(T2, 20)], revision: 4 });
      vi.mocked(configurations.getConfig).mockResolvedValueOnce(layout(SALOON_LAYOUT, "00000000-0000-4000-8000-000000000052", 4, [wire("00000000-0000-4000-8000-0000000000b1", 2, SALOON_LAYOUT)]));
      await store().loadConfiguration(SALOON_LAYOUT, true);
      failFirst?.();
      await turns();

      expect(postActionBatchMock.mock.calls.map(([configId]) => configId)).toEqual([GRAND_HALL_LAYOUT, GRAND_HALL_LAYOUT]);
      expect(held.size).toBe(3);
    } finally {
      useAuthStore.getState().setUser(null);
      postActionBatchMock.mockReset();
      postActionBatchMock.mockImplementation((_configId, batch) => Promise.resolve({ accepted: batch.actions.length, duplicates: 0 }));
    }
  });
});
