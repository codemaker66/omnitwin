import { describe, it, expect, beforeEach, vi } from "vitest";
import { RENDER_SCALE } from "../constants/scale.js";
import { deriveEditorSaveStatus } from "../lib/editor-save-status.js";

// ---------------------------------------------------------------------------
// Editor store tests — mock API modules
// ---------------------------------------------------------------------------

vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../api/configurations.js", () => ({
  getPublicConfig: vi.fn(),
  getConfig: vi.fn(),
  createPublicConfig: vi.fn(),
  publicBatchSave: vi.fn(),
  authBatchSave: vi.fn(),
  claimConfig: vi.fn(),
  submitGuestEnquiry: vi.fn(),
}));

vi.mock("../api/spaces.js", () => ({
  listVenues: vi.fn(),
  listSpaces: vi.fn(),
  getSpace: vi.fn(),
}));

// G4 slice 3: successful saves fire-and-forget an action-log flush; stub it
// so this suite's save tests don't trip the real-traffic guard.
vi.mock("../api/action-log.js", () => ({
  postActionBatch: vi.fn(
    (_configId: string, batch: { actions: readonly unknown[] }) =>
      Promise.resolve({ accepted: batch.actions.length, duplicates: 0 }),
  ),
}));

const configMock = vi.mocked(await import("../api/configurations.js"));
const conflictApi = vi.mocked(await import("../api/configuration-conflict.js"));
const spacesMock = vi.mocked(await import("../api/spaces.js"));

const { useEditorStore, editorToBatch } = await import("../stores/editor-store.js");
const { useCockpitStore } = await import("../stores/cockpit-store.js");
const { getCatalogueItemBySlug } = await import("../lib/catalogue.js");
const { anonymousPlannerDraftKey } = await import("../lib/anonymous-planner-draft.js");

const CHAIR_ID = getCatalogueItemBySlug("banquet-chair")?.id ?? "missing-chair-id";
const ROUND_TABLE_ID = getCatalogueItemBySlug("round-table-6ft")?.id ?? "missing-round-table-id";
const BLACK_TABLE_CLOTH_ID = getCatalogueItemBySlug("black-table-cloth")?.id
  ?? "missing-black-table-cloth-id";

const mockConfig = {
  id: "cfg-1",
  spaceId: "s-1",
  venueId: "v-1",
  userId: null,
  name: "Test Layout",
  isPublicPreview: true,
  revision: 1,
  objects: [
    {
      id: "obj-1", configurationId: "cfg-1", assetDefinitionId: "a-1",
      positionX: "1.0", positionY: "0.0", positionZ: "2.0",
      rotationX: "0.0", rotationY: "0.0", rotationZ: "0.0",
      scale: "1.0", sortOrder: 0, metadata: null,
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useEditorStore.getState().reset();
  useCockpitStore.getState().reset();
});

describe("guest target configuration lifecycle", () => {
  it("preserves the target through same-config reload and clears it only after a different config commits", async () => {
    configMock.getPublicConfig.mockResolvedValue(mockConfig);
    await useEditorStore.getState().loadConfiguration(mockConfig.id);
    useCockpitStore.getState().setPlannedGuestCount(144);
    await useEditorStore.getState().loadConfiguration(mockConfig.id);
    expect(useCockpitStore.getState().plannedGuestCount).toBe(144);
    configMock.getPublicConfig.mockRejectedValueOnce(new Error("load failed"));
    await useEditorStore.getState().loadConfiguration("unavailable");
    expect(useCockpitStore.getState().plannedGuestCount).toBe(144);
    configMock.getPublicConfig.mockResolvedValue({ ...mockConfig, id: "different-config" });
    await useEditorStore.getState().loadConfiguration("different-config");
    expect(useCockpitStore.getState().plannedGuestCount).toBeNull();
  });

  it("clears only the guest target on successful new draft and explicit editor reset", async () => {
    useCockpitStore.getState().setPlannedGuestCount(144);
    useCockpitStore.getState().setLayerMode("splat");
    configMock.createPublicConfig.mockRejectedValueOnce(new Error("create failed"));
    await expect(useEditorStore.getState().createPublicConfig("s-1")).rejects.toThrow("create failed");
    expect(useCockpitStore.getState().plannedGuestCount).toBe(144);
    configMock.createPublicConfig.mockResolvedValue(mockConfig);
    await useEditorStore.getState().createPublicConfig("s-1");
    expect(useCockpitStore.getState().plannedGuestCount).toBeNull();
    expect(useCockpitStore.getState().layerMode).toBe("splat");
    useEditorStore.getState().reset();
    useCockpitStore.getState().setPlannedGuestCount(50);
    useEditorStore.getState().reset();
    expect(useCockpitStore.getState().plannedGuestCount).toBeNull();
    expect(useCockpitStore.getState().layerMode).toBe("splat");
  });
});

describe("loadConfiguration", () => {
  it("loads the server save time without claiming that an old layout was saved now", async () => {
    const updatedAt = "2026-09-04T10:30:00.000Z";
    configMock.getPublicConfig.mockResolvedValue({ ...mockConfig, updatedAt });
    await useEditorStore.getState().loadConfiguration("cfg-1");
    expect(useEditorStore.getState().lastSavedAt?.toISOString()).toBe(updatedAt);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it("does not borrow a previous configuration's save time when a legacy response has none", async () => {
    useEditorStore.setState({ lastSavedAt: new Date("2026-09-04T10:30:00.000Z") });
    configMock.getPublicConfig.mockResolvedValue(mockConfig);
    await useEditorStore.getState().loadConfiguration("cfg-1");
    expect(useEditorStore.getState().lastSavedAt).toBeNull();
  });

  it("populates state from API", async () => {
    configMock.getPublicConfig.mockResolvedValue(mockConfig);

    await useEditorStore.getState().loadConfiguration("cfg-1");

    const s = useEditorStore.getState();
    expect(s.configId).toBe("cfg-1");
    expect(s.spaceId).toBe("s-1");
    expect(s.configRevision).toBe(1);
    expect(s.isPublicPreview).toBe(true);
    expect(s.objects).toHaveLength(1);
    // Wire positions are real metres; the store is render-space (× RENDER_SCALE).
    expect(s.objects[0]?.positionX).toBe(1.0 * RENDER_SCALE);
    expect(s.objects[0]?.positionZ).toBe(2.0 * RENDER_SCALE);
    expect(s.isDirty).toBe(false);
    expect(s.isLoading).toBe(false);
  });

  it("restores unsaved anonymous public-preview draft over stale server objects", async () => {
    const updatedAt = "2026-09-04T10:30:00.000Z";
    configMock.getPublicConfig.mockResolvedValue({ ...mockConfig, updatedAt });
    const localDraftObject = {
      id: "local-draft-1",
      assetDefinitionId: ROUND_TABLE_ID,
      positionX: 7,
      positionY: 0,
      positionZ: -2,
      rotationX: 0,
      rotationY: 0.5,
      rotationZ: 0,
      scale: 1,
      sortOrder: 0,
      clothed: true, clothStyle: "black", tableSetting: null, chairStyle: null, centerpiece: null,
      groupId: "group-draft",
      notes: "Head table",
    };
    localStorage.setItem(anonymousPlannerDraftKey("cfg-1"), JSON.stringify({
      version: 1,
      configId: "cfg-1",
      spaceId: "s-1",
      venueId: "v-1",
      baseRevision: 1,
      updatedAtMs: Date.now(),
      hasUnsavedLocalChanges: true,
      objects: [localDraftObject],
    }));

    await useEditorStore.getState().loadConfiguration("cfg-1");

    const s = useEditorStore.getState();
    expect(s.objects).toEqual([localDraftObject]);
    expect(s.isDirty).toBe(true);
    expect(s.lastSavedAt?.toISOString()).toBe(updatedAt);
    expect(deriveEditorSaveStatus(s)).toBe("unsaved");
  });

  it("rejects an anonymous draft based on an older server revision", async () => {
    configMock.getPublicConfig.mockResolvedValue({ ...mockConfig, revision: 2 });
    const localDraftObject = {
      id: "local-stale-draft-1",
      assetDefinitionId: ROUND_TABLE_ID,
      positionX: 7,
      positionY: 0,
      positionZ: -2,
      rotationX: 0,
      rotationY: 0.5,
      rotationZ: 0,
      scale: 1,
      sortOrder: 0,
      clothed: true,
      clothStyle: "black",
      tableSetting: null, chairStyle: null, centerpiece: null,
      groupId: "group-draft",
      notes: "Stale head table",
    };
    localStorage.setItem(anonymousPlannerDraftKey("cfg-1"), JSON.stringify({
      version: 1,
      configId: "cfg-1",
      spaceId: "s-1",
      venueId: "v-1",
      baseRevision: 1,
      updatedAtMs: Date.now(),
      hasUnsavedLocalChanges: true,
      objects: [localDraftObject],
    }));

    await useEditorStore.getState().loadConfiguration("cfg-1");

    const s = useEditorStore.getState();
    expect(s.configRevision).toBe(2);
    expect(s.objects).toHaveLength(1);
    expect(s.objects[0]?.id).toBe("obj-1");
    expect(s.isDirty).toBe(false);
    expect(localStorage.getItem(anonymousPlannerDraftKey("cfg-1"))).toBeNull();
  });

  it("sets error on failure", async () => {
    configMock.getPublicConfig.mockRejectedValue(new Error("Not found"));

    await useEditorStore.getState().loadConfiguration("bad");

    expect(useEditorStore.getState().error).toBe("Not found");
    expect(useEditorStore.getState().isLoading).toBe(false);
  });

  // Punch list #2 / #33: load path must branch on auth state.
  // The previous version always called getPublicConfig, which silently
  // depended on the backend's permissive no-filter behavior.
  it("uses public endpoint when called without auth flag", async () => {
    configMock.getPublicConfig.mockResolvedValue(mockConfig);
    configMock.getConfig.mockResolvedValue(mockConfig);

    await useEditorStore.getState().loadConfiguration("cfg-1");

    expect(configMock.getPublicConfig).toHaveBeenCalledWith("cfg-1");
    expect(configMock.getConfig).not.toHaveBeenCalled();
  });

  it("uses public endpoint when isAuthenticated is false", async () => {
    configMock.getPublicConfig.mockResolvedValue(mockConfig);
    configMock.getConfig.mockResolvedValue(mockConfig);

    await useEditorStore.getState().loadConfiguration("cfg-1", false);

    expect(configMock.getPublicConfig).toHaveBeenCalledWith("cfg-1");
    expect(configMock.getConfig).not.toHaveBeenCalled();
  });

  it("uses authenticated endpoint when isAuthenticated is true", async () => {
    configMock.getPublicConfig.mockResolvedValue(mockConfig);
    configMock.getConfig.mockResolvedValue(mockConfig);

    await useEditorStore.getState().loadConfiguration("cfg-1", true);

    expect(configMock.getConfig).toHaveBeenCalledWith("cfg-1");
    expect(configMock.getPublicConfig).not.toHaveBeenCalled();
  });
});

describe("loadSpace", () => {
  const space = {
    id: "s-1", venueId: "v-1", name: "Grand Hall", slug: "grand-hall",
    widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [],
  };

  it("records a failed room read so nothing waits on it for ever, and clears it on the next read", async () => {
    useEditorStore.setState({ spaceId: "s-1", venueId: "v-1", space: null });
    spacesMock.getSpace.mockRejectedValueOnce(new Error("offline"));
    await useEditorStore.getState().loadSpace("v-1", "s-1");
    expect(useEditorStore.getState().space).toBeNull();
    expect(useEditorStore.getState().spaceLoadFailed).toBe(true);

    let resolve: (value: typeof space) => void = () => undefined;
    spacesMock.getSpace.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    const retry = useEditorStore.getState().loadSpace("v-1", "s-1");
    // A new read is in flight: the failure no longer stands.
    expect(useEditorStore.getState().spaceLoadFailed).toBe(false);
    resolve(space);
    await retry;
    expect(useEditorStore.getState().space?.slug).toBe("grand-hall");
    expect(useEditorStore.getState().spaceLoadFailed).toBe(false);
  });

  it("ignores a failed read for a room that is no longer open", async () => {
    useEditorStore.setState({ spaceId: "s-2", venueId: "v-1", space: null });
    spacesMock.getSpace.mockRejectedValueOnce(new Error("offline"));
    await useEditorStore.getState().loadSpace("v-1", "s-1");
    expect(useEditorStore.getState().spaceLoadFailed).toBe(false);
  });

  it("starts each editor session with no failed read", () => {
    useEditorStore.setState({ spaceLoadFailed: true });
    useEditorStore.getState().reset();
    expect(useEditorStore.getState().spaceLoadFailed).toBe(false);
  });
});

describe("addObject", () => {
  it("adds object and marks dirty", () => {
    useEditorStore.getState().addObject("asset-1", 5, 0, 3);

    const s = useEditorStore.getState();
    expect(s.objects).toHaveLength(1);
    expect(s.objects[0]?.assetDefinitionId).toBe("asset-1");
    expect(s.objects[0]?.positionX).toBe(5);
    expect(s.isDirty).toBe(true);
  });

  it("assigns local ID prefix", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);
    expect(useEditorStore.getState().objects[0]?.id).toMatch(/^local-/);
  });

  it("rejects a new standalone dressing applicator without dirtying the editor", () => {
    useEditorStore.getState().addObject(BLACK_TABLE_CLOTH_ID, 0, 0, 0);
    useEditorStore.getState().addObject("black-table-cloth", 0, 0, 0);

    const state = useEditorStore.getState();
    expect(state.objects).toHaveLength(0);
    expect(state.isDirty).toBe(false);
  });
});

describe("editorToBatch", () => {
  it("omits local scene IDs so new objects insert on save", () => {
    const batch = editorToBatch({
      id: "local-550e8400-e29b-41d4-a716-446655440000",
      assetDefinitionId: CHAIR_ID,
      positionX: 1,
      positionY: 0,
      positionZ: 2,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
      scale: 1,
      sortOrder: 0,
      clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null,
      groupId: null,
      notes: "",
    });

    expect(batch.id).toBeUndefined();
    expect(batch.assetDefinitionId).toBe(CHAIR_ID);
  });

  it("canonicalizes legacy catalogue slugs before sending the save payload", () => {
    const batch = editorToBatch({
      id: "local-550e8400-e29b-41d4-a716-446655440001",
      assetDefinitionId: "banquet-chair",
      positionX: 1,
      positionY: 0,
      positionZ: 2,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
      scale: 1,
      sortOrder: 0,
      clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null,
      groupId: null,
      notes: "",
    });

    expect(batch.id).toBeUndefined();
    expect(batch.assetDefinitionId).toBe(CHAIR_ID);
  });

  it("stores hallkeeper-visible display labels in metadata", () => {
    const batch = editorToBatch({
      id: "local-550e8400-e29b-41d4-a716-446655440003",
      assetDefinitionId: CHAIR_ID,
      positionX: 1,
      positionY: 0,
      positionZ: 2,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
      scale: 1,
      sortOrder: 0,
      clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null,
      groupId: null,
      label: "Bride",
      notes: "",
    });

    expect(batch.metadata?.displayLabel).toBe("Bride");
  });


  it("preserves persisted IDs for existing rows", () => {
    const persistedId = "550e8400-e29b-41d4-a716-446655440002";
    const batch = editorToBatch({
      id: persistedId,
      assetDefinitionId: ROUND_TABLE_ID,
      positionX: 1,
      positionY: 0,
      positionZ: 2,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
      scale: 1,
      sortOrder: 0,
      clothed: true, clothStyle: "black", tableSetting: null, chairStyle: null, centerpiece: null,
      groupId: "group-1",
      notes: "",
    });

    expect(batch.id).toBe(persistedId);
    expect(batch.assetDefinitionId).toBe(ROUND_TABLE_ID);
  });
});

describe("updateObject", () => {
  it("updates transform and marks dirty", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";

    useEditorStore.getState().updateObject(id, { positionX: 10, positionZ: 5 });

    const obj = useEditorStore.getState().objects[0];
    expect(obj?.positionX).toBe(10);
    expect(obj?.positionZ).toBe(5);
    expect(useEditorStore.getState().isDirty).toBe(true);
  });
});

describe("setObjectNotes", () => {
  it("attaches a planner note to a placed object and marks dirty", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";

    useEditorStore.getState().setObjectNotes(id, "VIP table — reserved for bride's family");

    const obj = useEditorStore.getState().objects[0];
    expect(obj?.notes).toBe("VIP table — reserved for bride's family");
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it("clears the note when passed an empty string", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";

    useEditorStore.getState().setObjectNotes(id, "VIP");
    useEditorStore.getState().setObjectNotes(id, "");

    expect(useEditorStore.getState().objects[0]?.notes).toBe("");
  });

  it("is a no-op for unknown object ids (defensive)", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);
    const initialObjects = useEditorStore.getState().objects;

    useEditorStore.getState().setObjectNotes("not-a-real-id", "should not appear");

    expect(useEditorStore.getState().objects[0]?.notes).toBe("");
    expect(useEditorStore.getState().objects).toHaveLength(initialObjects.length);
  });
});

describe("setObjectDressing", () => {
  it("sets chair style and centrepiece and marks dirty", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";

    useEditorStore.getState().setObjectDressing(id, {
      chairStyle: "Chiavari gold",
      centerpiece: "low white florals",
    });

    const obj = useEditorStore.getState().objects[0];
    expect(obj?.chairStyle).toBe("Chiavari gold");
    expect(obj?.centerpiece).toBe("low white florals");
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it("applies a partial patch without touching the other field", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";
    useEditorStore.getState().setObjectDressing(id, { chairStyle: "house banquet" });

    useEditorStore.getState().setObjectDressing(id, { centerpiece: "candelabra" });

    const obj = useEditorStore.getState().objects[0];
    expect(obj?.chairStyle).toBe("house banquet");
    expect(obj?.centerpiece).toBe("candelabra");
  });

  it("trims whitespace and caps at the metadata limits (40/80)", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";

    useEditorStore.getState().setObjectDressing(id, {
      chairStyle: "  " + "c".repeat(60) + "  ",
      centerpiece: "  " + "p".repeat(100) + "  ",
    });

    const obj = useEditorStore.getState().objects[0];
    expect(obj?.chairStyle).toBe("c".repeat(40));
    expect(obj?.centerpiece).toBe("p".repeat(80));
  });

  it("clears a field when passed an empty or whitespace-only string", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";
    useEditorStore.getState().setObjectDressing(id, { chairStyle: "Victoria", centerpiece: "Grand Flora" });

    useEditorStore.getState().setObjectDressing(id, { chairStyle: "", centerpiece: "   " });

    const obj = useEditorStore.getState().objects[0];
    expect(obj?.chairStyle).toBeNull();
    expect(obj?.centerpiece).toBeNull();
  });

  it("is a no-op for unknown object ids (defensive)", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);

    useEditorStore.getState().setObjectDressing("not-a-real-id", { chairStyle: "ghost" });

    expect(useEditorStore.getState().objects[0]?.chairStyle).toBeNull();
  });

  it("lands on the undo timeline", () => {
    useEditorStore.getState().addObject("asset-1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";

    useEditorStore.getState().setObjectDressing(id, { chairStyle: "Chiavari gold" });
    useEditorStore.getState().undo();

    expect(useEditorStore.getState().objects[0]?.chairStyle).toBeNull();

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().objects[0]?.chairStyle).toBe("Chiavari gold");
  });
});

describe("editor-only mutations request the debounced autosave", () => {
  it("setObjectNotes and setObjectDressing both ping the requester", async () => {
    const { setEditorAutosaveRequester } = await import("../stores/editor-store.js");
    const requester = vi.fn();
    setEditorAutosaveRequester(requester);
    try {
      useEditorStore.getState().addObject("asset-1", 0, 0, 0);
      const id = useEditorStore.getState().objects[0]?.id ?? "";

      useEditorStore.getState().setObjectNotes(id, "VIP");
      useEditorStore.getState().setObjectDressing(id, { chairStyle: "Victoria" });

      // Notes and dressing never touch the placement store, so the scene
      // bridge cannot schedule their save — the store must ask directly.
      expect(requester).toHaveBeenCalledTimes(2);
    } finally {
      setEditorAutosaveRequester(null);
    }
  });
});

describe("removeObject", () => {
  it("removes object and marks dirty", () => {
    useEditorStore.getState().addObject("a1", 0, 0, 0);
    useEditorStore.getState().addObject("a2", 1, 0, 1);
    const id = useEditorStore.getState().objects[0]?.id ?? "";

    useEditorStore.getState().removeObject(id);

    expect(useEditorStore.getState().objects).toHaveLength(1);
    expect(useEditorStore.getState().isDirty).toBe(true);
  });
});

describe("saveToServer", () => {
  it("calls public endpoint for public preview configs", async () => {
    configMock.publicBatchSave.mockResolvedValue({
      revision: 2,
      objects: [
        { id: "srv-1", configurationId: "cfg-1", assetDefinitionId: "a1",
          positionX: "0", positionY: "0", positionZ: "0",
          rotationX: "0", rotationY: "0", rotationZ: "0",
          scale: "1", sortOrder: 0, metadata: null },
      ],
    });

    useEditorStore.setState({ configId: "cfg-1", configRevision: 1, isDirty: true, isPublicPreview: true });
    useEditorStore.getState().addObject("a1", 0, 0, 0);

    const saved = await useEditorStore.getState().saveToServer(false);

    expect(configMock.publicBatchSave).toHaveBeenCalledWith("cfg-1", expect.any(Array), 1);
    expect(saved).toBe(true);
    expect(useEditorStore.getState().configRevision).toBe(2);
    expect(useEditorStore.getState().isDirty).toBe(false);
    expect(useEditorStore.getState().lastSavedAt).not.toBeNull();
  });

  it("calls authenticated endpoint when logged in", async () => {
    configMock.authBatchSave.mockResolvedValue({ revision: 2, objects: [] });

    useEditorStore.setState({ configId: "cfg-1", configRevision: 1, isDirty: true, objects: [] });

    await useEditorStore.getState().saveToServer(true);

    expect(configMock.authBatchSave).toHaveBeenCalledWith("cfg-1", [], 1);
  });

  it("does nothing when configId is null", async () => {
    const saved = await useEditorStore.getState().saveToServer(false);
    expect(saved).toBe(false);
    expect(configMock.publicBatchSave).not.toHaveBeenCalled();
  });

  it("returns false and keeps dirty state when the save request fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => { /* expected save failure */ });
    configMock.publicBatchSave.mockRejectedValue(new Error("Network failed"));

    useEditorStore.setState({ configId: "cfg-1", configRevision: 1, isDirty: true, isPublicPreview: true });
    useEditorStore.getState().addObject("a1", 0, 0, 0);

    try {
      const saved = await useEditorStore.getState().saveToServer(false);

      expect(saved).toBe(false);
      expect(useEditorStore.getState().isDirty).toBe(true);
      expect(useEditorStore.getState().saveError).toBe("Network failed");
      expect(useEditorStore.getState().lastSavedAt).toBeNull();
      expect(errorSpy).toHaveBeenCalledWith(
        "[editor-store] save failed:",
        "Network failed",
        expect.objectContaining({ objects: expect.any(Array) }),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("rejects stale full-sync saves without clearing the local dirty layout", async () => {
    const conflict = {
      expectedRevision: 1,
      currentRevision: 2,
      message: "Layout changed on the server. Reload before saving again.",
      changedBy: null,
      changedAt: null,
    };
    conflictApi.parseRevisionConflict.mockReturnValueOnce(conflict);
    configMock.publicBatchSave.mockRejectedValue(new Error("stale"));

    useEditorStore.setState({ configId: "cfg-1", configRevision: 1, isDirty: true, isPublicPreview: true });
    useEditorStore.getState().addObject("a1", 0, 0, 0);
    const localObjects = useEditorStore.getState().objects;

    const saved = await useEditorStore.getState().saveToServer(false);

    expect(saved).toBe(false);
    expect(configMock.publicBatchSave).toHaveBeenCalledWith("cfg-1", expect.any(Array), 1);
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().objects).toEqual(localObjects);
    expect(useEditorStore.getState().configRevision).toBe(1);
    // The guest route's copy could not be read (the mock answers nothing),
    // so the conflict stands with no summary of their change.
    expect(configMock.getPublicConfig).toHaveBeenCalledWith("cfg-1");
    expect(useEditorStore.getState().saveConflict).toEqual({ ...conflict, byYou: false, theirChange: null });
    expect(useEditorStore.getState().saveErrorCode).toBe("REVISION_CONFLICT");
    expect(useEditorStore.getState().saveError).toContain("changed in another tab");
  });

  it("clears the anonymous draft after a successful public save", async () => {
    configMock.publicBatchSave.mockResolvedValue({
      revision: 2,
      objects: [
        { id: "srv-1", configurationId: "cfg-1", assetDefinitionId: ROUND_TABLE_ID,
          positionX: "0", positionY: "0", positionZ: "0",
          rotationX: "0", rotationY: "0", rotationZ: "0",
          scale: "1", sortOrder: 0, metadata: null },
      ],
    });

    useEditorStore.setState({
      configId: "cfg-1",
      configRevision: 1,
      spaceId: "s-1",
      venueId: "v-1",
      isDirty: false,
      isPublicPreview: true,
    });
    useEditorStore.getState().addObject(ROUND_TABLE_ID, 0, 0, 0);
    expect(localStorage.getItem(anonymousPlannerDraftKey("cfg-1"))).not.toBeNull();

    const saved = await useEditorStore.getState().saveToServer(false);

    expect(saved).toBe(true);
    expect(localStorage.getItem(anonymousPlannerDraftKey("cfg-1"))).toBeNull();
  });
});

// Asking for the saved version after a save clash (the Reload a clash offers)
// lets this person's unsaved work go. It used to stay in the page, unsaved,
// until the read landed, with this device's copy already deleted and still
// said to be kept. So it was sent once more as the planner gave way to the
// loading screen, and a read that failed left it to be sent again, to the very
// plan that could not be read, by whatever next settled the layout's work (T-837).
describe("asking for the saved version after a save clash", () => {
  const theirVersion = {
    ...mockConfig,
    revision: 2,
    objects: [
      {
        id: "obj-1", configurationId: "cfg-1", assetDefinitionId: "a-1",
        positionX: "5.0", positionY: "0.0", positionZ: "2.0",
        rotationX: "0.0", rotationY: "0.0", rotationZ: "0.0",
        scale: "1.0", sortOrder: 0, metadata: null,
      },
    ],
  };

  /** A plan read from the server and changed here, whose save is refused because someone else's change got there first. */
  async function unsavedWorkMeetsAClash(): Promise<ReturnType<typeof useEditorStore.getState>["objects"]> {
    configMock.getPublicConfig.mockResolvedValue(mockConfig);
    await useEditorStore.getState().loadConfiguration("cfg-1", false);
    const base = useEditorStore.getState().objects;
    useEditorStore.getState().updateObject("obj-1", { positionX: 9 });
    conflictApi.parseRevisionConflict.mockReturnValueOnce({
      expectedRevision: 1, currentRevision: 2, message: "Layout changed on the server.", changedBy: null, changedAt: null,
    });
    configMock.publicBatchSave.mockRejectedValueOnce(new Error("stale"));
    // The clash reads their version, to say what they changed.
    configMock.getPublicConfig.mockResolvedValue(theirVersion);
    await useEditorStore.getState().saveToServer(false);
    expect(useEditorStore.getState()).toMatchObject({ isDirty: true, keptOnDevice: true, isSaving: false });
    expect(useEditorStore.getState().saveConflict).not.toBeNull();
    return base;
  }

  /** The person asks for the saved version, and its read fails. */
  async function askForTheSavedVersionAndFail(): Promise<void> {
    configMock.getPublicConfig.mockRejectedValue(new Error("Network failed"));
    await useEditorStore.getState().reloadAfterConflict(false);
    expect(useEditorStore.getState().error).toBe("Network failed");
  }

  it("lets the unsaved work go at once, so a read that then fails leaves nothing to send or to call kept", async () => {
    const { saveBeforeLayoutChange, setEditorLiveHooks } = await import("../stores/editor-store.js");
    const base = await unsavedWorkMeetsAClash();
    const savesAtTheClash = configMock.publicBatchSave.mock.calls.length;
    const toldTheRoom = vi.fn();
    setEditorLiveHooks({ onLocalChange: toldTheRoom, onSaved: vi.fn() });

    try {
      await askForTheSavedVersionAndFail();

      const after = useEditorStore.getState();
      expect(after).toMatchObject({ isDirty: false, keptOnDevice: false, pendingChanges: 0, saveConflict: null });
      expect(after.objects).toEqual(base);
      expect(localStorage.getItem(anonymousPlannerDraftKey("cfg-1"))).toBeNull();
      // Others in the room may hold the newer version: this page's older document is not sent to them as a change.
      expect(toldTheRoom).not.toHaveBeenCalled();
      // Neither a step back nor a step forward brings the work back.
      after.undo();
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().objects).toEqual(base);
      expect(useEditorStore.getState().isDirty).toBe(false);
      // Whatever settles this layout's work next sends nothing and notes nothing as kept.
      await expect(saveBeforeLayoutChange()).resolves.toBe("saved");
      expect(configMock.publicBatchSave.mock.calls.length).toBe(savesAtTheClash);
      expect(useEditorStore.getState().leftBehind).toBeNull();
    } finally {
      setEditorLiveHooks(null);
    }
  });

  it("keeps what was done in the action log, as a reload that works does, and goes on recording afterwards", async () => {
    const { useActionLogStore } = await import("../stores/action-log-store.js");
    await unsavedWorkMeetsAClash();
    // A further change after the clash: its gesture is still open when the saved version is asked for.
    useEditorStore.getState().bumpHistoryEpoch();
    useEditorStore.getState().updateObject("obj-1", { positionZ: 7 });
    const logged = useActionLogStore.getState().entries.length;

    await askForTheSavedVersionAndFail();

    // That gesture is sealed into the log before the timeline starts again.
    expect(useActionLogStore.getState().entries.length).toBe(logged + 1);
    // A gesture on the new timeline is recorded once the next one buries it.
    useEditorStore.getState().updateObject("obj-1", { positionX: 3 });
    useEditorStore.getState().bumpHistoryEpoch();
    useEditorStore.getState().updateObject("obj-1", { positionZ: 4 });
    expect(useActionLogStore.getState().entries.length).toBe(logged + 2);
  });

  it("ends a drag still in progress, whose document is gone", async () => {
    await unsavedWorkMeetsAClash();
    const drag = useEditorStore.getState().beginHistoryGesture();
    if (drag === null) throw new Error("the drag did not begin");
    expect(useEditorStore.getState().isHistoryGestureCurrent(drag)).toBe(true);

    await askForTheSavedVersionAndFail();

    expect(useEditorStore.getState().isHistoryGestureCurrent(drag)).toBe(false);
  });

  it("leaves a note about another layout's work standing", async () => {
    await unsavedWorkMeetsAClash();
    const note = { configId: "cfg-other", roomName: "Saloon", kept: true, savesOnReturn: true };
    useEditorStore.setState({ leftBehind: note });

    await askForTheSavedVersionAndFail();

    expect(useEditorStore.getState().leftBehind).toEqual(note);
  });

  it("changes nothing under a save still in flight: Keep mine, pressed a moment before, finishes with the document it sent", async () => {
    await unsavedWorkMeetsAClash();
    let landKeepMine: (saved: Awaited<ReturnType<typeof configMock.publicBatchSave>>) => void = () => undefined;
    configMock.publicBatchSave.mockReturnValueOnce(new Promise((resolve) => { landKeepMine = resolve; }));
    const keeping = useEditorStore.getState().keepMine(false);
    expect(useEditorStore.getState().isSaving).toBe(true);
    const sent = useEditorStore.getState().objects;
    const saves = configMock.publicBatchSave.mock.calls.length;

    await askForTheSavedVersionAndFail();

    // The document is the one that save carries: their version is not put under it as if it were a change made here.
    expect(useEditorStore.getState().objects).toBe(sent);
    landKeepMine({
      revision: 3,
      objects: [
        {
          id: "obj-1", configurationId: "cfg-1", assetDefinitionId: "a-1",
          positionX: String(9 / RENDER_SCALE), positionY: "0.0", positionZ: "2.0",
          rotationX: "0.0", rotationY: "0.0", rotationZ: "0.0",
          scale: "1.0", sortOrder: 0, metadata: null,
        },
      ],
    });
    await expect(keeping).resolves.toBe(true);
    expect(useEditorStore.getState()).toMatchObject({ isDirty: false, isSaving: false, configRevision: 3 });
    expect(configMock.publicBatchSave.mock.calls.length).toBe(saves);
  });
});

// A read that fails stays on record: which plan it was for, and whether it was
// made as someone signed in. The planner's page says a plan would not open from
// this record, and only at that plan's own address (T-837).
describe("the record of a read that failed", () => {
  it("names the plan, and says the read was made as a visitor", async () => {
    configMock.getPublicConfig.mockRejectedValue(new Error("Network failed"));

    await useEditorStore.getState().loadConfiguration("cfg-1", false);

    expect(useEditorStore.getState()).toMatchObject({
      isLoading: false, error: "Network failed", failedRead: { configId: "cfg-1", signedIn: false },
    });
  });

  it("says when the read was made as someone signed in", async () => {
    configMock.getConfig.mockRejectedValue(new Error("Network failed"));

    await useEditorStore.getState().loadConfiguration("cfg-1", true);

    expect(useEditorStore.getState().failedRead).toEqual({ configId: "cfg-1", signedIn: true });
  });

  it("is put away as the next read begins, before that read has its answer", async () => {
    configMock.getPublicConfig.mockRejectedValue(new Error("Network failed"));
    await useEditorStore.getState().loadConfiguration("cfg-1", false);
    configMock.getPublicConfig.mockReturnValue(new Promise(() => undefined));

    void useEditorStore.getState().loadConfiguration("cfg-2", false);

    expect(useEditorStore.getState()).toMatchObject({ isLoading: true, failedRead: null });
  });

  it("is put away as a new plan is asked for, and none is made when that request fails", async () => {
    configMock.getPublicConfig.mockRejectedValue(new Error("Network failed"));
    await useEditorStore.getState().loadConfiguration("cfg-1", false);
    let refuse: (reason: unknown) => void = () => undefined;
    configMock.createPublicConfig.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));

    const asked = useEditorStore.getState().createPublicConfig("s-1");
    expect(useEditorStore.getState().failedRead).toBeNull();
    refuse(new Error("No plan could be made"));
    await expect(asked).rejects.toThrow("No plan could be made");

    expect(useEditorStore.getState()).toMatchObject({ isLoading: false, error: "No plan could be made", failedRead: null });
  });
});

describe("createPublicConfig", () => {
  it("creates config and stores in localStorage", async () => {
    configMock.createPublicConfig.mockResolvedValue({
      id: "new-cfg", spaceId: "s-1", venueId: "v-1", userId: null, name: "New Layout", isPublicPreview: true,
      revision: 1,
    });

    const id = await useEditorStore.getState().createPublicConfig("s-1");

    expect(id).toBe("new-cfg");
    expect(useEditorStore.getState().configId).toBe("new-cfg");
    expect(useEditorStore.getState().configRevision).toBe(1);
    const stored = JSON.parse(localStorage.getItem("omnitwin_my_configs") ?? "[]") as { configId: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.configId).toBe("new-cfg");
    expect(useEditorStore.getState().objects).toHaveLength(0);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

});

describe("reset", () => {
  it("clears all state", () => {
    useEditorStore.getState().addObject("a1", 0, 0, 0);
    useEditorStore.setState({ configId: "cfg-1" });

    useEditorStore.getState().reset();

    expect(useEditorStore.getState().configId).toBeNull();
    expect(useEditorStore.getState().objects).toHaveLength(0);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Scene ref — punch list #24 (part 2/3)
// ---------------------------------------------------------------------------

describe("scene ref", () => {
  it("starts as null", () => {
    expect(useEditorStore.getState().scene).toBeNull();
  });

  it("can be set via setState (SceneProvider writes it)", () => {
    const fakeScene = { type: "Scene" } as import("three").Scene;
    useEditorStore.setState({ scene: fakeScene });
    expect(useEditorStore.getState().scene).toBe(fakeScene);
    // Cleanup
    useEditorStore.setState({ scene: null });
  });

  it("reset() preserves the scene ref (Canvas is still alive)", () => {
    const fakeScene = { type: "Scene" } as import("three").Scene;
    useEditorStore.setState({ scene: fakeScene, configId: "cfg-1" });

    useEditorStore.getState().reset();

    // configId is cleared, but scene survives
    expect(useEditorStore.getState().configId).toBeNull();
    expect(useEditorStore.getState().scene).toBe(fakeScene);
    // Cleanup
    useEditorStore.setState({ scene: null });
  });
});

// ---------------------------------------------------------------------------
// moveObjectsByDelta — group-aware translation primitive used by 2D drag.
// Without this, dragging a table in 2D moved only the table; grouped
// chairs stayed at their old positions when the user toggled back to 3D.
// ---------------------------------------------------------------------------

function fixtureObj(
  id: string,
  positionX: number,
  positionZ: number,
  groupId: string | null = null,
): import("../stores/editor-store.js").EditorObject {
  return {
    id,
    assetDefinitionId: "asset-x",
    positionX,
    positionY: 0,
    positionZ,
    rotationX: 0,
    rotationY: 0,
    rotationZ: 0,
    scale: 1,
    sortOrder: 0,
    clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null,
    groupId,
    notes: "",
  };
}

describe("moveObjectsByDelta", () => {
  it("translates only objects in the set by (dx, dz)", () => {
    useEditorStore.setState({
      objects: [
        fixtureObj("a", 1, 2, "g1"),
        fixtureObj("b", 3, 4, "g1"),
        fixtureObj("c", 5, 6, null),
      ],
      isDirty: false,
    });

    useEditorStore.getState().moveObjectsByDelta(new Set(["a", "b"]), 0.5, -0.25);

    const objs = useEditorStore.getState().objects;
    expect(objs.find((o) => o.id === "a")?.positionX).toBe(1.5);
    expect(objs.find((o) => o.id === "a")?.positionZ).toBe(1.75);
    expect(objs.find((o) => o.id === "b")?.positionX).toBe(3.5);
    expect(objs.find((o) => o.id === "b")?.positionZ).toBe(3.75);
    expect(objs.find((o) => o.id === "c")?.positionX).toBe(5);
    expect(objs.find((o) => o.id === "c")?.positionZ).toBe(6);
  });

  it("does not touch positionY (vertical axis is not a 2D concern)", () => {
    useEditorStore.setState({
      objects: [{ ...fixtureObj("a", 0, 0), positionY: 1.2 }],
      isDirty: false,
    });
    useEditorStore.getState().moveObjectsByDelta(new Set(["a"]), 1, 1);
    expect(useEditorStore.getState().objects[0]?.positionY).toBe(1.2);
  });

  it("noop on empty set (does not flip isDirty)", () => {
    useEditorStore.setState({
      objects: [fixtureObj("a", 0, 0)],
      isDirty: false,
    });
    useEditorStore.getState().moveObjectsByDelta(new Set(), 1, 1);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it("noop on zero delta (does not flip isDirty)", () => {
    useEditorStore.setState({
      objects: [fixtureObj("a", 0, 0)],
      isDirty: false,
    });
    useEditorStore.getState().moveObjectsByDelta(new Set(["a"]), 0, 0);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it("sets isDirty=true after a real move", () => {
    useEditorStore.setState({
      objects: [fixtureObj("a", 0, 0)],
      isDirty: false,
    });
    useEditorStore.getState().moveObjectsByDelta(new Set(["a"]), 1, 0);
    expect(useEditorStore.getState().isDirty).toBe(true);
  });
});
