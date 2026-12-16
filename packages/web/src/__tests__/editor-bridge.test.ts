import { describe, it, expect, beforeEach, vi } from "vitest";

// ---------------------------------------------------------------------------
// Editor bridge + selection integration tests
// ---------------------------------------------------------------------------

vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../api/configurations.js", () => ({
  getPublicConfig: vi.fn(),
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

const { useEditorStore } = await import("../stores/editor-store.js");

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useEditorStore.getState().reset();
});

describe("selectedObjectId", () => {
  it("is null by default", () => {
    expect(useEditorStore.getState().selectedObjectId).toBeNull();
  });

  it("selectObject sets selectedObjectId", () => {
    useEditorStore.getState().selectObject("obj-1");
    expect(useEditorStore.getState().selectedObjectId).toBe("obj-1");
  });

  it("deselectObject clears selectedObjectId", () => {
    useEditorStore.getState().selectObject("obj-1");
    useEditorStore.getState().deselectObject();
    expect(useEditorStore.getState().selectedObjectId).toBeNull();
  });

  it("removeObject deselects if removed object was selected", () => {
    useEditorStore.getState().addObject("a1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";
    useEditorStore.getState().selectObject(id);
    expect(useEditorStore.getState().selectedObjectId).toBe(id);

    useEditorStore.getState().removeObject(id);
    expect(useEditorStore.getState().selectedObjectId).toBeNull();
  });

  it("removeObject keeps selection if different object removed", () => {
    useEditorStore.getState().addObject("a1", 0, 0, 0);
    useEditorStore.getState().addObject("a2", 1, 0, 1);
    const [first, second] = useEditorStore.getState().objects;
    useEditorStore.getState().selectObject(second?.id ?? "");

    useEditorStore.getState().removeObject(first?.id ?? "");
    expect(useEditorStore.getState().selectedObjectId).toBe(second?.id);
  });
});

describe("rotation via updateObject", () => {
  it("rotates object by updating rotationY", () => {
    useEditorStore.getState().addObject("a1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";

    useEditorStore.getState().updateObject(id, { rotationY: Math.PI / 4 });

    const obj = useEditorStore.getState().objects[0];
    expect(obj?.rotationY).toBeCloseTo(Math.PI / 4);
  });
});

describe("EditorBridge component", () => {
  it("exports EditorBridge", async () => {
    const { EditorBridge } = await import("../components/editor/EditorBridge.js");
    expect(typeof EditorBridge).toBe("function");
  });

  // -------------------------------------------------------------------------
  // Mount uniqueness: a second concurrent EditorBridge logs a console.error
  // so a future refactor that accidentally double-mounts the bridge surfaces
  // the regression in any console (browser, CI, server) without taking the
  // user offline. We don't throw because a sync-flag mistake shouldn't
  // white-screen the editor — loud warning is the right runtime behaviour.
  // -------------------------------------------------------------------------
  it("logs an error if a second EditorBridge mounts concurrently", async () => {
    const React = await import("react");
    const { render, cleanup } = await import("@testing-library/react");
    const { EditorBridge, __resetEditorBridgeMountCountForTests } = await import("../components/editor/EditorBridge.js");

    __resetEditorBridgeMountCountForTests();
    useEditorStore.setState({ configId: "cfg-uniq" });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => { /* silence */ });

    const { unmount: unmount1 } = render(React.createElement(EditorBridge));
    const { unmount: unmount2 } = render(React.createElement(EditorBridge));

    const warned = errSpy.mock.calls.some((call) => {
      const msg = call[0];
      return typeof msg === "string" && msg.includes("EditorBridge mounted more than once");
    });
    expect(warned).toBe(true);

    errSpy.mockRestore();
    unmount2();
    unmount1();
    cleanup();
    __resetEditorBridgeMountCountForTests();
  });

  // -------------------------------------------------------------------------
  // Sync-flag pin: a placement-store update should round-trip into the
  // editor-store EXACTLY ONCE per change. Without the `syncing` ref, the
  // editor→placement effect would re-fire on the placement→editor write,
  // bouncing forever. We mount the bridge, push a placement, and assert
  // that React's effects settled inside one tick (no infinite loop), and
  // that the editor-store has the new item but didn't accumulate
  // duplicates from a self-echo.
  // -------------------------------------------------------------------------
  it("placement-store update flows into editor-store exactly once (no self-echo)", async () => {
    const React = await import("react");
    const { render, cleanup } = await import("@testing-library/react");
    const { EditorBridge, __resetEditorBridgeMountCountForTests } = await import("../components/editor/EditorBridge.js");
    const { usePlacementStore } = await import("../stores/placement-store.js");

    // Reset the singleton counter from the previous test run.
    __resetEditorBridgeMountCountForTests();
    // Seed a configId so the placement→editor effect is enabled
    useEditorStore.setState({ configId: "cfg-test" });
    usePlacementStore.setState({ placedItems: [] });

    const { unmount } = render(React.createElement(EditorBridge));

    // Push directly into placement-store to simulate a user interaction.
    usePlacementStore.setState({
      placedItems: [
        { id: "p1", catalogueItemId: "round-table", x: 1, y: 0, z: 2, rotationY: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null },
      ],
    });

    // Yield to React for the subscription effect to flush.
    await new Promise((r) => { setTimeout(r, 0); });

    const editorObjects = useEditorStore.getState().objects;
    expect(editorObjects).toHaveLength(1);
    expect(editorObjects[0]?.id).toBe("p1");

    // The placement store should still have exactly one item — if the
    // sync-flag had failed, the editor→placement effect would have
    // re-fired on its own write and we'd see a thrash signature here.
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);

    unmount();
    cleanup();
  });

  // -------------------------------------------------------------------------
  // Undo-timeline pin: scene interactions must flow through the store's
  // replaceObjectsFromScene action (which records an invertible history
  // entry), never through a raw setState that would bypass the timeline.
  // -------------------------------------------------------------------------
  it("records a placement mutation on the undo timeline", async () => {
    const React = await import("react");
    const { render, cleanup } = await import("@testing-library/react");
    const { EditorBridge, __resetEditorBridgeMountCountForTests } = await import("../components/editor/EditorBridge.js");
    const { usePlacementStore } = await import("../stores/placement-store.js");
    const { canUndo } = await import("../lib/editor-history.js");

    __resetEditorBridgeMountCountForTests();
    useEditorStore.setState({ configId: "cfg-hist" });
    usePlacementStore.setState({ placedItems: [] });

    const { unmount } = render(React.createElement(EditorBridge));

    usePlacementStore.setState({
      placedItems: [
        { id: "p1", catalogueItemId: "round-table", x: 1, y: 0, z: 2, rotationY: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null },
      ],
    });
    await new Promise((r) => { setTimeout(r, 0); });

    expect(useEditorStore.getState().objects).toHaveLength(1);
    expect(canUndo(useEditorStore.getState().history)).toBe(true);
    expect(useEditorStore.getState().history.past).toHaveLength(1);

    unmount();
    cleanup();
  });

  // A piece can become another where it stands (Fill sets a reused chair as
  // the event's chair): that is a change like a move, so the save has it.
  it("carries a piece that becomes another in place, though it has not moved", async () => {
    const React = await import("react");
    const { render, cleanup } = await import("@testing-library/react");
    const { EditorBridge, __resetEditorBridgeMountCountForTests } = await import("../components/editor/EditorBridge.js");
    const { usePlacementStore } = await import("../stores/placement-store.js");

    __resetEditorBridgeMountCountForTests();
    useEditorStore.setState({ configId: "cfg-identity" });
    usePlacementStore.setState({ placedItems: [] });
    const { unmount } = render(React.createElement(EditorBridge));

    const chair = { id: "c1", catalogueItemId: "burgess-turini", x: 1, y: 0, z: 2, rotationY: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null };
    usePlacementStore.setState({ placedItems: [chair] });
    await new Promise((r) => { setTimeout(r, 0); });
    const stepsBefore = useEditorStore.getState().history.past.length;

    usePlacementStore.setState({ placedItems: [{ ...chair, catalogueItemId: "chiavari" }] });
    await new Promise((r) => { setTimeout(r, 0); });
    expect(useEditorStore.getState().objects.find((object) => object.id === "c1")?.assetDefinitionId).toBe("chiavari");
    expect(useEditorStore.getState().history.past).toHaveLength(stepsBefore + 1);

    unmount();
    cleanup();
  });

  // -------------------------------------------------------------------------
  // Autosave-requester pin: while the bridge is mounted, store-initiated
  // mutations (undo/redo) must schedule the same debounced auto-save as
  // scene interactions — otherwise an undone change never reaches the
  // server until the user happens to touch the scene again.
  // -------------------------------------------------------------------------
  it("registers the autosave requester so undo schedules a save", async () => {
    const React = await import("react");
    const { render, cleanup } = await import("@testing-library/react");
    const { EditorBridge, __resetEditorBridgeMountCountForTests } = await import("../components/editor/EditorBridge.js");
    const configApi = await import("../api/configurations.js");

    __resetEditorBridgeMountCountForTests();
    useEditorStore.setState({ configId: "cfg-undo", configRevision: 1, isPublicPreview: true });

    const { unmount } = render(React.createElement(EditorBridge));

    vi.useFakeTimers();
    try {
      useEditorStore.getState().addObject("a1", 0, 0, 0);
      vi.mocked(configApi.publicBatchSave).mockResolvedValue({ objects: [], revision: 2 });

      useEditorStore.getState().undo();
      await vi.advanceTimersByTimeAsync(3000);
      expect(configApi.publicBatchSave).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }

    unmount();
    cleanup();
  });
});

describe("legacy table-dressing roundtrip", () => {
  it("retains a loaded applicator row instead of silently deleting it", async () => {
    const { editorToPlacedItem, placedItemToEditor } = await import("../components/editor/EditorBridge.js");
    const { getCatalogueItemBySlug } = await import("../lib/catalogue.js");
    const { createPlacedItem } = await import("../lib/placement.js");
    const applicatorId = getCatalogueItemBySlug("black-table-cloth")?.id;
    expect(applicatorId).toBeDefined();
    if (applicatorId === undefined) return;
    const placed = {
      ...createPlacedItem(applicatorId, 1.25, -2.5, 0.4),
      id: "legacy-applicator-row",
    };

    const editor = placedItemToEditor(placed, undefined);
    const restored = editorToPlacedItem(editor);

    expect(restored).toEqual({ ...placed, scale: 1 });
  });
});

describe("keyboard-driven actions", () => {
  it("delete selected: removeObject + deselect", () => {
    useEditorStore.getState().addObject("a1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";
    useEditorStore.getState().selectObject(id);

    // Simulate Delete key action
    useEditorStore.getState().removeObject(id);

    expect(useEditorStore.getState().objects).toHaveLength(0);
    expect(useEditorStore.getState().selectedObjectId).toBeNull();
  });

  it("R key rotates selected: updateObject with +45deg", () => {
    useEditorStore.getState().addObject("a1", 0, 0, 0);
    const id = useEditorStore.getState().objects[0]?.id ?? "";
    useEditorStore.getState().selectObject(id);

    const current = useEditorStore.getState().objects[0]?.rotationY ?? 0;
    useEditorStore.getState().updateObject(id, { rotationY: current + Math.PI / 4 });

    expect(useEditorStore.getState().objects[0]?.rotationY).toBeCloseTo(Math.PI / 4);
  });
});

describe("dressing metadata bridge roundtrip (C2)", () => {
  it("carries chair style and centrepiece both ways across the bridge", async () => {
    const { editorToPlacedItem, placedItemToEditor } = await import("../components/editor/EditorBridge.js");
    const { getCatalogueItemBySlug } = await import("../lib/catalogue.js");
    const { createPlacedItem } = await import("../lib/placement.js");
    const tableId = getCatalogueItemBySlug("round-table-6ft")?.id;
    expect(tableId).toBeDefined();
    if (tableId === undefined) return;

    const placed = {
      ...createPlacedItem(tableId, 1, -2, 0),
      id: "dressed-table",
      chairStyle: "Chiavari gold",
      centerpiece: "candelabra",
    };

    const editor = placedItemToEditor(placed, undefined);
    expect(editor.chairStyle).toBe("Chiavari gold");
    expect(editor.centerpiece).toBe("candelabra");

    const restored = editorToPlacedItem(editor);
    expect(restored.chairStyle).toBe("Chiavari gold");
    expect(restored.centerpiece).toBe("candelabra");
  });
});

// The bridge copies the store's pieces into the room's store in an effect, with the pieces of its last render, and
// its guard keeps that copy from coming back as the person's change. The guard can only matter when the copy differs
// from the store as it then stands. Here another component writes the store in a layout effect of the same commit,
// which runs before the bridge's effect: without the guard, the bridge's older copy comes back over that write.
describe("EditorBridge's guard against taking its own copy for the person's change", () => {
  it("keeps a store write made in the same commit as its copy, marks nothing unsaved, and tells the live room nothing", async () => {
    const React = await import("react");
    const { act, render, cleanup } = await import("@testing-library/react");
    const { EditorBridge, __resetEditorBridgeMountCountForTests } = await import("../components/editor/EditorBridge.js");
    const { placedObjectToEditor, setEditorLiveHooks } = await import("../stores/editor-store.js");
    const { usePlacementStore } = await import("../stores/placement-store.js");
    type Pieces = ReturnType<typeof useEditorStore.getState>["objects"];
    const row = { id: "t1", configurationId: "cfg", assetDefinitionId: "round-table-6ft", positionX: "1", positionY: "0",
      positionZ: "2", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null };
    const at = (x: string): Pieces => [placedObjectToEditor({ ...row, positionX: x })];
    const first = at("1");
    const second = at("2");
    const third = at("3");
    function RewriteInTheSameCommit(): null {
      const objects = useEditorStore((s) => s.objects);
      React.useLayoutEffect(() => { if (objects === second) useEditorStore.setState({ objects: third }); }, [objects]);
      return null;
    }
    vi.useFakeTimers();
    try {
      __resetEditorBridgeMountCountForTests();
      usePlacementStore.setState({ placedItems: [] });
      useEditorStore.setState({ configId: "cfg", configRevision: 1, objects: first, baseObjects: first, isDirty: false });
      const heard = { onLocalChange: vi.fn(), onSaved: vi.fn() };
      setEditorLiveHooks(heard);
      render(React.createElement(React.Fragment, null, React.createElement(RewriteInTheSameCommit), React.createElement(EditorBridge)));

      act(() => { useEditorStore.setState({ objects: second }); });

      const state = useEditorStore.getState();
      expect(state.objects[0]?.positionX).toBe(third[0]?.positionX);
      expect(state.isDirty).toBe(false);
      expect(heard.onLocalChange).not.toHaveBeenCalled();
    } finally {
      setEditorLiveHooks(null);
      cleanup();
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
