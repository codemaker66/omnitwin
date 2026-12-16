import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { useAuthStore } from "../../../stores/auth-store.js";
import { getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import { useEditorStore, type EditorObject } from "../../../stores/editor-store.js";
import { useLayoutLiveStore } from "../../../stores/layout-live-store.js";
import { useSelectionStore } from "../../../stores/selection-store.js";
import { ChangeoverPanel } from "../ChangeoverPanel.js";

const graphState = vi.hoisted(() => ({ wrongEvent: false }));
const freeze = vi.hoisted(() => vi.fn(() => Promise.resolve(null)));
vi.mock("../../../hooks/use-freeze-phase-layout-snapshot.js", () => ({
  useFreezePhaseLayoutSnapshot: () => ({ freeze, status: "idle", error: null, result: null }),
}));
vi.mock("../../../hooks/use-linked-event.js", () => ({
  useLinkedEvent: () => ({
    status: "loaded", eventName: "Dinner", graph: {
      event: { id: "event", venueId: "venue" },
      configurationLinks: [{ eventId: "event", configurationId: "layout", layoutVariantId: null }],
      layoutVariants: [],
      phaseLayoutSnapshots: [],
      phases: [
        { id: "first", eventId: "event", spaceId: "room", name: "Welcome" },
        { id: "last", eventId: "event", spaceId: "room", name: "Dancing" },
        { id: "other", eventId: "event", spaceId: "elsewhere", name: "Drinks" },
        ...(graphState.wrongEvent ? [{ id: "wrong", eventId: "different", spaceId: "room", name: "Breakfast" }] : []),
      ],
    },
  }),
}));

function item(id: string, positionX: number, slug = "banquet-chair"): EditorObject {
  const asset = getCatalogueItemBySlug(slug);
  if (asset === undefined) throw new Error("Missing fixture " + slug);
  return {
    id, positionX, assetDefinitionId: asset.id, groupId: "dinner", positionY: 0, positionZ: 0,
    rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0, notes: "",
    clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null,
  };
}

const table = item("table", 0, "round-table-6ft");
const west = item("west", -1.4);
const east = item("east", 1.4);
const pieces = [table, west, east];
const auth = useAuthStore.getState();
function peerChange(state: EditorObject | null): void {
  useLayoutLiveStore.setState({ overlay: new Map([["east", {
    key: "east", seq: 4, connectionId: "other", userId: "peer", name: "Peer", state, touchedAtMs: 1,
  }]]) });
}

const realSave = useEditorStore.getState().saveToServer;
const save = vi.fn(() => Promise.resolve(true));
function button(name: string): HTMLButtonElement {
  return screen.getByRole("button", { name });
}

beforeEach(() => {
  vi.useFakeTimers();
  save.mockClear();
  freeze.mockClear();
  graphState.wrongEvent = false;
  useEditorStore.getState().reset();
  useEditorStore.setState({
    configId: "layout", configRevision: 3, spaceId: "room", venueId: "venue",
    space: {
      id: "room", venueId: "venue", name: "Test Suite", slug: "suite",
      widthM: "20", lengthM: "10", heightM: "6", floorPlanOutline: [],
    },
    objects: pieces, baseObjects: pieces, isOnline: true, saveToServer: save,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  useEditorStore.getState().reset();
  useEditorStore.setState({ saveToServer: realSave });
  useSelectionStore.getState().selectMultiple([]);
  useAuthStore.setState(auth);
  useLayoutLiveStore.getState().resetLive();
});

describe("Changeover", () => {
  it("previews an exact subset before applying, queues a save and restores it in one undo", async () => {
    const close = vi.fn();
    useSelectionStore.getState().selectMultiple(["west"]);
    render(<ChangeoverPanel onClose={close} />);
    expect(button("Review changes").disabled).toBe(true);
    fireEvent.click(button("Choose individual pieces for Table 01"));
    fireEvent.click(button("Table 01, chair 1"));
    const whole: HTMLInputElement = screen.getByRole("checkbox", { name: "Table 01 with chairs" });
    expect(whole.indeterminate).toBe(true);
    fireEvent.click(button("Review changes"));
    expect(screen.getByText("Table 01 · chair 1")).toBeTruthy();
    fireEvent.click(button("After"));
    expect(useEditorStore.getState().objects).toBe(pieces);
    fireEvent.click(button("Apply to plan"));
    expect(useEditorStore.getState().objects).toEqual([table, east]);
    expect(useSelectionStore.getState().selectedIds.size).toBe(0);
    expect(useEditorStore.getState().isDirty).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.click(button("Done"));
    expect(close).toHaveBeenCalledTimes(1);
    act(() => { useEditorStore.getState().undo(); });
    expect(useEditorStore.getState().objects).toEqual(pieces);
  });

  it("includes chairs with a selected table and allows a chair to stay behind", () => {
    render(<ChangeoverPanel initialSelectedId="table" onClose={vi.fn()} />);
    fireEvent.click(button("Choose individual pieces for Table 01"));
    fireEvent.click(button("Table 01, chair 2"));
    fireEvent.click(button("Move in room"));
    const input = screen.getByLabelText("Right (m)");
    fireEvent.change(input, { target: { value: "25" } });
    expect(button("Review changes").disabled).toBe(true);
    fireEvent.change(input, { target: { value: "-1,25" } });
    fireEvent.click(button("Review changes"));
    expect(screen.getByText("1 chair becomes ungrouped.")).toBeTruthy();
    fireEvent.click(button("Apply to plan"));
    expect(useSelectionStore.getState().selectedIds).toEqual(new Set(["table", "west"]));
    expect(useEditorStore.getState().selectedObjectId).toBe("table");
    expect(useEditorStore.getState().objects).toEqual([
      { ...table, positionX: -1.25 }, { ...west, positionX: -2.65 }, { ...east, groupId: null },
    ]);
  });

  it.each([null, { ...east, positionX: 4 }])("requires a new review after a peer removes or moves a chair", (change) => {
    useEditorStore.getState().selectObject("east");
    useSelectionStore.getState().selectMultiple(["east", "west"]);
    render(<ChangeoverPanel onClose={vi.fn()} />);
    fireEvent.click(button("Review changes"));
    act(() => { peerChange(change); });
    expect(screen.getByText(/A teammate is editing/u)).toBeTruthy();
    expect(button("Apply to plan").disabled).toBe(true);
    fireEvent.click(button("Apply to plan"));
    expect(useEditorStore.getState().objects).toBe(pieces);
    act(() => { useLayoutLiveStore.getState().resetLive(); });
    expect(button("Apply to plan").disabled).toBe(true);
    fireEvent.click(button("Back"));
    fireEvent.click(button("Review changes"));
    fireEvent.click(button("Apply to plan"));
    expect(useSelectionStore.getState().selectedIds).toEqual(new Set(["west"]));
    expect(useEditorStore.getState().selectedObjectId).toBe("west");
  });

  it("blocks a stale review and allows returning to the latest plan", () => {
    render(<ChangeoverPanel initialSelectedId="east" onClose={vi.fn()} />);
    fireEvent.click(button("Review changes"));
    const updated = [table, { ...west, notes: "Check" }, east];
    act(() => { useEditorStore.setState({ objects: updated }); });
    expect(button("Apply to plan").disabled).toBe(true);
    fireEvent.click(button("Back"));
    fireEvent.click(button("Review changes"));
    fireEvent.click(button("Apply to plan"));
    expect(useEditorStore.getState().objects).toEqual(updated.slice(0, 2));
  });

  it.each([
    ["another layout in the same room", "another-layout", false],
    ["a graph containing another event’s phase", "layout", true],
  ] as const)("withholds the phase action for %s", (_label, configId, wrongEvent) => {
    graphState.wrongEvent = wrongEvent;
    useEditorStore.setState({ configId });
    useAuthStore.setState({
      isAuthenticated: true, isLoading: false,
      user: { id: "me", name: "Admin", email: "admin@example.test", venueId: "venue", role: "admin", platformRole: "none" },
    });
    render(<MemoryRouter><ChangeoverPanel initialSelectedId="east" onClose={vi.fn()} /></MemoryRouter>);
    fireEvent.click(button("Review changes"));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(button("Apply to plan").disabled).toBe(false);
    expect(freeze).not.toHaveBeenCalled();
  });

  it("offers only this room’s phases and requires an explicit saved-layout handoff", async () => {
    useAuthStore.setState({
      isAuthenticated: true, isLoading: false,
      user: { id: "me", name: "Admin", email: "admin@example.test", venueId: "venue", role: "admin", platformRole: "none" },
    });
    render(<MemoryRouter><ChangeoverPanel initialSelectedId="east" onClose={vi.fn()} /></MemoryRouter>);
    fireEvent.click(button("Review changes"));
    expect(screen.getAllByRole("option").map((option) => option.textContent))
      .toEqual(["Choose a phase (optional)", "Welcome", "Dancing"]);
    fireEvent.click(button("Apply to plan"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "last" } });
    expect(button("Freeze current saved plan").disabled).toBe(true);
    expect(freeze).not.toHaveBeenCalled();
    act(() => {
      const saved = useEditorStore.getState().objects.map((piece) => ({ ...piece }));
      useEditorStore.setState({ baseObjects: saved, objects: saved, isDirty: false, configRevision: 4 });
    });
    await act(async () => {
      fireEvent.click(button("Freeze current saved plan"));
      await Promise.resolve();
    });
    expect(freeze).toHaveBeenCalledWith({ eventId: "event", phaseId: "last" }, { configurationId: "layout" });
    act(() => { useEditorStore.setState({ objects: pieces, baseObjects: pieces, configRevision: 5 }); });
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("warns when a peer edit arrives during the phase handoff and never applies the old review", async () => {
    useAuthStore.setState({
      isAuthenticated: true, isLoading: false,
      user: { id: "me", name: "Admin", email: "admin@example.test", venueId: "venue", role: "admin", platformRole: "none" },
    });
    render(<MemoryRouter><ChangeoverPanel initialSelectedId="east" onClose={vi.fn()} /></MemoryRouter>);
    fireEvent.click(button("Review changes"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "first" } });
    freeze.mockImplementationOnce(() => { peerChange(null); return Promise.resolve(null); });
    await act(async () => {
      fireEvent.click(button("Freeze current saved plan"));
      await Promise.resolve();
    });
    expect(screen.getByText(/room changed during the phase save/u)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(button("Apply to plan").disabled).toBe(true);
    expect(useEditorStore.getState().objects).toBe(pieces);
  });

  it("protects hidden notes and refuses edits if the plan becomes locked", () => {
    const protectedPieces = [table, { ...west, noteHeld: true }, east];
    useEditorStore.setState({ objects: protectedPieces, baseObjects: protectedPieces, notesIncluded: false, isPublicPreview: true });
    render(<ChangeoverPanel initialSelectedId="table" onClose={vi.fn()} />);
    expect(button("Review changes").disabled).toBe(true);
    fireEvent.click(button("Move in room"));
    fireEvent.change(screen.getByLabelText("Right (m)"), { target: { value: "2" } });
    expect(button("Review changes").disabled).toBe(false);
    fireEvent.click(button("Review changes"));
    act(() => { useEditorStore.setState({ reviewLockRefused: true }); });
    expect(button("Apply to plan").disabled).toBe(true);
    expect(useEditorStore.getState().objects).toBe(protectedPieces);
  });
});
