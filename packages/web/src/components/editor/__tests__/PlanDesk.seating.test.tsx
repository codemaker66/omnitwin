import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { rememberTradesHallVenue, resetTradesHallVenueReads } from "../../../hooks/use-trades-hall-venue.js";
import { emptyGuestList } from "../../../lib/guest-list/model.js";
import { createGuestListStore } from "../../../lib/guest-list/store.js";
import { memoryBackend, withBackend } from "../../../lib/idb-cache.js";
import { BlueprintPage } from "../../../pages/BlueprintPage.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useGuestListStore } from "../../../stores/guest-list-store.js";
import { usePlacementStore } from "../../../stores/placement-store.js";
import { useSelectionStore } from "../../../stores/selection-store.js";
import { DeviceListContext } from "../../guest-list/use-device-list.js";
import { EditorBridge } from "../EditorBridge.js";

const venueId = "0230fff0-eadb-4751-97ba-e6f0030d5da8";
const configId = "c8ec82c2-9db0-4492-9c3c-05c05bacb336";
const space = {
  id: "e1818d7b-1979-4a3f-9222-3f3d55386c6a", venueId, name: "Grand Hall", slug: "grand-hall",
  widthM: "21.14", lengthM: "10.59", heightM: "6.7", floorPlanOutline: [],
};
const originalSave = useEditorStore.getState().saveToServer;
const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });
const dialog = { name: "Table seating" };
const seating = () => screen.findByRole("dialog", dialog, { timeout: 5000 });

async function desk(withParty = false) {
  const store = createGuestListStore(withBackend<unknown>(memoryBackend()));
  if (withParty) {
    const guests = ["Amy M", "Jo R", "Kai L"].map(name => ({
      id: crypto.randomUUID(), name, party: "Ford", tableId: null, seat: null,
    }));
    const tables = [{ id: crypto.randomUUID(), number: 1, name: "", seats: 8 }];
    expect((await store.save({ ...emptyGuestList(configId, new Date().toISOString()), guests, tables }, null)).kind).toBe("saved");
  }
  rememberTradesHallVenue(venueId, true);
  useEditorStore.setState({ space, spaceId: space.id, venueId, configId, configRevision: 1,
    isPublicPreview: true, saveToServer: () => Promise.resolve(true), isOnline: true });
  render(<DeviceListContext.Provider value={store}>
    <EditorBridge /><BlueprintPage source="editor-store" />
  </DeviceListContext.Provider>);
  await act(() => Promise.resolve());
  for (const name of ["Furniture", "Round table", "Place centrally"]) fireEvent.click(button(name));
  const drawing = screen.getByRole("group", { name: "Room plan" });
  fireEvent.keyDown(drawing, { key: "Escape" });
  return { drawing, table: button("Table 01") };
}

afterEach(() => {
  cleanup();
  useGuestListStore.getState().reset();
  useEditorStore.getState().reset();
  useEditorStore.setState({ saveToServer: originalSave });
  useSelectionStore.getState().clearSelection();
  usePlacementStore.setState({ placedItems: [] });
  resetTradesHallVenueReads();
});

function expectPlanOnly(): void {
  expect(screen.queryByRole("dialog", dialog)).toBeNull();
  expect(screen.queryByText("Opening table…")).toBeNull();
}

describe("opening a dining table from the 2D plan", () => {
  it("opens an eight-place portrait on tap without creating guests, then keeps the selection on Escape", async () => {
    const { table, drawing } = await desk();
    const point = { pointerId: 1, clientX: 10, clientY: 5, button: 0 };
    fireEvent.pointerDown(table, point);
    fireEvent.pointerUp(drawing, point);
    const view = await seating();
    await waitFor(() => { expect(useGuestListStore.getState().phase).toBe("ready"); });
    const portrait = within(view).getByRole("group", { name: /^Table 0?1 seats$/ });
    expect(within(portrait).getByText("01")).toBeTruthy();
    expect(within(portrait).getAllByRole("button", { name: /^Seat \d+\./ })).toHaveLength(8);
    expect(useGuestListStore.getState().list).toMatchObject({ guests: [], tables: [] });
    // Native modal dialogs own Escape. jsdom doesn't synthesize the
    // browser's cancel event after keydown.
    fireEvent(view, new Event("cancel", { cancelable: true }));
    expectPlanOnly();
    expect(useEditorStore.getState().selectedObjectId).toBe(useEditorStore.getState().objects[0]?.id);
  });

  it("shows the drawing without reading guest data when the guest kit is off", async () => {
    const { table } = await desk(true);
    const url = window.location.href;
    try {
      window.history.replaceState(null, "", "?kit=off");
      fireEvent.click(table);
      const view = within(await seating());
      expect(view.getByRole("group", { name: "Table 01 seats" })).toBeTruthy();
      expect(view.getByText(/guest list is turned off/)).toBeTruthy();
      expect(view.queryByText("Amy M")).toBeNull();
      expect(useGuestListStore.getState().list).toBeNull();
    } finally {
      window.history.replaceState(null, "", url);
    }
  });

  it("does not let seating undo erase the table setup or a guest import", async () => {
    const { table } = await desk();
    fireEvent.click(table);
    const view = within(await seating());
    fireEvent.click(await view.findByRole("button", { name: "Use 1 table" }));
    expect(view.getByRole("button", { name: "Undo seating" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Add guests" }));
    const entry = view.getAllByRole("textbox").find(input => input instanceof HTMLTextAreaElement);
    if (!entry) throw new Error("Guest paste box missing");
    fireEvent.change(entry, { target: { value: "Amy M\nJo R\nKai L" } });
    fireEvent.click(view.getByRole("button", { name: /Add 3 guests/ }));
    expect(useGuestListStore.getState().list?.guests).toHaveLength(3);
    expect(view.getByRole("button", { name: "Undo seating" }).hasAttribute("disabled")).toBe(true);
  });

  it("moves furniture by drag or keyboard without opening a table, and opens it on Enter", async () => {
    const { table, drawing } = await desk();
    const x = (): number | undefined => useEditorStore.getState().objects[0]?.positionX;
    const start = x();
    fireEvent.pointerDown(table, { pointerId: 1, clientX: 10, button: 0 });
    fireEvent.pointerMove(drawing, { pointerId: 1, clientX: 14 });
    fireEvent.pointerUp(drawing, { pointerId: 1, clientX: 14 });
    fireEvent.click(table, { detail: 1 });
    expectPlanOnly();
    const moved = x();
    expect(moved).not.toBe(start);
    fireEvent.keyDown(table, { key: " " });
    fireEvent.keyDown(drawing, { key: "ArrowLeft" });
    expect(x()).not.toBe(moved);
    expectPlanOnly();
    fireEvent.keyDown(table, { key: "Enter" });
    const view = await seating();
    fireEvent.click(await within(view).findByRole("button", { name: "Back to 2D plan" }));
    expectPlanOnly();
  });

  it("does not treat a pinch, a cancelled touch or a drag back to its origin as a tap", async () => {
    const { table, drawing } = await desk();
    const objects = useEditorStore.getState().objects;
    const touch = { pointerId: 1, pointerType: "touch", clientX: 10, button: 0 };
    fireEvent.pointerDown(table, touch);
    fireEvent.pointerDown(drawing, { ...touch, pointerId: 2, clientX: 30 });
    fireEvent.pointerMove(drawing, { ...touch, pointerId: 2, clientX: 40 });
    fireEvent.pointerUp(drawing, { ...touch, pointerId: 2, clientX: 40 });
    fireEvent.pointerUp(drawing, touch);
    expectPlanOnly();
    fireEvent.pointerDown(table, touch);
    fireEvent.pointerCancel(drawing, touch);
    fireEvent.pointerUp(drawing, touch);
    expectPlanOnly();
    fireEvent.pointerDown(table, touch);
    fireEvent.pointerMove(drawing, { ...touch, clientX: 14 });
    fireEvent.pointerUp(drawing, touch);
    expectPlanOnly();
    expect(useEditorStore.getState().objects).toBe(objects);
  });

  it("previews a party from the local list and commits or undoes their seats as a group", async () => {
    const { table } = await desk(true);
    const seats = () => useGuestListStore.getState().list?.guests.map(g => g.seat);
    fireEvent.click(table);
    const view = within(await seating());
    const commit = await view.findByRole("button", { name: "Seat 3 guests" });
    expect(view.getAllByRole("button", { name: /^Seat [123]\. Proposed for/ })).toHaveLength(3);
    fireEvent.click(view.getByRole("button", { name: /^Seat 8\./ }));
    expect(seats()).toEqual([null, null, null]);
    fireEvent.click(commit);
    expect(seats()).toEqual(expect.arrayContaining([8, 1, 2]));
    fireEvent.click(view.getByRole("button", { name: "Undo seating" }));
    expect(seats()).toEqual([null, null, null]);
  });
});
