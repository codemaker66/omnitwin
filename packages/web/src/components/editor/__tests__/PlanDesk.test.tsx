import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BlueprintPage } from "../../../pages/BlueprintPage.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { usePlacementStore } from "../../../stores/placement-store.js";
import { useSelectionStore } from "../../../stores/selection-store.js";
import { rememberTradesHallVenue, resetTradesHallVenueReads } from "../../../hooks/use-trades-hall-venue.js";
import { gapMovement } from "../../../lib/blueprint/desk-move.js";
import { toRenderSpace } from "../../../constants/scale.js";
import { EditorBridge } from "../EditorBridge.js";

const venueId = "0230fff0-eadb-4751-97ba-e6f0030d5da8";
const space = {
  id: "e1818d7b-1979-4a3f-9222-3f3d55386c6a", venueId, name: "Grand Hall", slug: "grand-hall",
  widthM: "21.14", lengthM: "10.59", heightM: "6.7", floorPlanOutline: [],
};
const originalSave = useEditorStore.getState().saveToServer;
const save = vi.fn(() => Promise.resolve(true));

beforeEach(async () => {
  vi.useFakeTimers();
  save.mockClear();
  rememberTradesHallVenue(venueId, true);
  useEditorStore.setState({ space, spaceId: space.id, venueId, configId: "c8ec82c2-9db0-4492-9c3c-05c05bacb336",
    configRevision: 1, isPublicPreview: true, saveToServer: save, isOnline: true });
  render(<><EditorBridge /><BlueprintPage source="editor-store" /></>);
  await act(() => Promise.resolve());
  fireEvent.click(screen.getByRole("button", { name: "Furniture" }));
  fireEvent.click(screen.getByRole("button", { name: "Round table" }));
  fireEvent.click(screen.getByRole("button", { name: "Place centrally" }));
  expect(useEditorStore.getState().objects).toHaveLength(9);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
  useEditorStore.setState({ saveToServer: originalSave });
  useSelectionStore.getState().clearSelection();
  usePlacementStore.setState({ placedItems: [] });
  resetTradesHallVenueReads();
  vi.useRealTimers();
});

describe("the editable 2D desk", () => {
  it("synchronises selection, moves the entire group once and saves one completed edit", () => {
    const { objects } = useEditorStore.getState();
    const drawing = screen.getByRole("group", { name: "Room plan" });
    fireEvent.keyDown(drawing, { key: "Escape" });
    expect(useSelectionStore.getState().selectedIds.size).toBe(0);
    fireEvent.keyDown(screen.getByRole("button", { name: "Table 01" }), { key: "Enter" });
    expect([...useSelectionStore.getState().selectedIds]).toEqual([objects[0]?.id]);
    act(() => { vi.advanceTimersByTime(3001); });
    save.mockClear();
    fireEvent.keyDown(drawing, { key: "ArrowRight", shiftKey: true });
    const next = useEditorStore.getState().objects;
    next.forEach((o, index) => {
      expect(o.positionX).toBeCloseTo((objects[index]?.positionX ?? Infinity) + toRenderSpace(.1), 6);
      expect(o.positionZ).toEqual(objects[index]?.positionZ);
    });
    act(() => { vi.advanceTimersByTime(3001); });
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTitle("Undo (⌘Z)"));
    expect(useEditorStore.getState().objects).toEqual(objects);
    fireEvent.click(screen.getByTitle("Redo (⌘⇧Z)"));
    expect(useEditorStore.getState().objects).toEqual(next);
  });

  it("steps back from the current operation before the panel and the selection", () => {
    const key = screen.getByRole("button", { name: "Furniture" });
    const id = useEditorStore.getState().selectedObjectId;
    expect(id).toBeTruthy();
    fireEvent.click(key);
    fireEvent.click(screen.getByRole("button", { name: "Round table" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(key.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Round table" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(key.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(key);
    expect(useEditorStore.getState().selectedObjectId).toBe(id);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useEditorStore.getState().selectedObjectId).toBeNull();
  });

  it("keeps geometry unchanged for unparseable distances and refused wall crossings", () => {
    const { objects } = useEditorStore.getState();
    const input = screen.getByLabelText("Right edge gap");
    fireEvent.change(input, { target: { value: "-0.1" } });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(gapMovement(3, "2,125")).toBeCloseTo(.875);
    expect(gapMovement(3, "3.000")).toBe(0);
    expect(gapMovement(3, "3.0001")).toBeNull();
    fireEvent.change(input, { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply gap" }));
    expect(useEditorStore.getState().objects).toBe(objects);
    expect(screen.getByLabelText("Dismiss")).toBeTruthy();
  });
});
