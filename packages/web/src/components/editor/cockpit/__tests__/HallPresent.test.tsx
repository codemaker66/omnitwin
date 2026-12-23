import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRADES_HALL_ROOMS } from "@omnitwin/types";
import { resetAssemblyRecallForTests, useAssemblyRecallStore } from "../../../../floor/assembly/recall.js";
import { grandHallDinner180 } from "../../../../floor/assembly/fixture.js";
import { useBookmarkStore } from "../../../../stores/bookmark-store.js";
import { useCockpitStore } from "../../../../stores/cockpit-store.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { usePlacementStore } from "../../../../stores/placement-store.js";
import { useRoomDimensionsStore } from "../../../../stores/room-dimensions-store.js";
import { PRESENT_NOT_READY } from "../../planner-present.js";
import { HallPresent } from "../HallPresent.js";
import { HallViewSheetControls } from "../CanvasLayerControls.js";

// The Grand Hall's venue reads as Trades Hall without a network request.
vi.mock("../../../../hooks/use-trades-hall-venue.js", () => ({ useTradesHallVenue: () => true }));

// The Grand Hall as production stores its row: the recorded hall, which alone has the hall's views (T-773 R3).
const GRAND_HALL = {
  id: "space-grand-hall", venueId: "venue-trades-hall", name: "Grand Hall", slug: "grand-hall",
  widthM: "21.14", lengthM: "10.59", heightM: "7",
  floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
};

/** The words written under Present, which its button points to. */
function lineUnder(button: HTMLElement): string {
  const id = button.getAttribute("aria-describedby");
  return id === null ? "" : document.getElementById(id)?.textContent ?? "";
}

function layoutOnTheFloor(): void {
  usePlacementStore.setState({ placedItems: grandHallDinner180().slice(0, 11) });
}

/** A press from the keys (a click with no pointer behind it) whose own time is `at`. */
function pressFromKeysAt(target: HTMLElement, at: number): void {
  const event = createEvent.click(target, { detail: 0 });
  Object.defineProperty(event, "timeStamp", { value: at });
  fireEvent(target, event);
}

/** A key held down, repeating. Answers false when the repeat's default (for Enter, another click) was prevented. */
function heldKey(target: HTMLElement, key: string): boolean {
  const event = createEvent.keyDown(target, { key });
  Object.defineProperty(event, "repeat", { value: true });
  return fireEvent(target, event);
}

beforeEach(() => {
  resetAssemblyRecallForTests();
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: "config-a", space: GRAND_HALL });
  useCockpitStore.getState().reset();
  useBookmarkStore.setState({ tour: null, transition: null, activeReferenceId: null, pendingNavigationId: null });
  usePlacementStore.setState({ placedItems: [] });
  useRoomDimensionsStore.setState({ dimensions: { width: 21, length: 10.5, height: 7 } });
});

afterEach(() => {
  cleanup();
  resetAssemblyRecallForTests();
  usePlacementStore.setState({ placedItems: [] });
  useBookmarkStore.setState({ tour: null });
  useEditorStore.getState().reset();
});

describe("Present in a phone's View sheet", () => {
  it("is the Grand Hall sheet's last row, after its views and lights", () => {
    render(<HallViewSheetControls onViewChosen={() => undefined} />);
    const buttons = within(screen.getByTestId("hall-view-sheet")).getAllByRole("button");
    expect(buttons[buttons.length - 1]?.textContent).toBe("Present");
  });

  it("replays the Assembly over the drawn hall's layout, then steps the sheet aside", () => {
    layoutOnTheFloor();
    act(() => { useAssemblyRecallStore.setState({ onStage: true }); });
    const presented = vi.fn();
    render(<HallPresent onPresented={presented} />);
    const present = screen.getByRole("button", { name: "Present" });
    expect(lineUnder(present)).toBe("Watch the room set itself");
    fireEvent.click(present, { detail: 1 });
    expect(useAssemblyRecallStore.getState().request).toMatchObject({ configId: "config-a", reason: "replay" });
    expect(presented).toHaveBeenCalledTimes(1);
  });

  it("writes why it can't beneath it, where a touch screen shows no tooltip, and leaves the sheet open", () => {
    // The Grand Hall in the combined view with no capture to tour, and the Assembly off its stage.
    layoutOnTheFloor();
    const presented = vi.fn();
    render(<HallPresent onPresented={presented} />);
    const present = screen.getByRole<HTMLButtonElement>("button", { name: "Present" });
    expect(present.disabled).toBe(true);
    expect(lineUnder(present)).toBe(PRESENT_NOT_READY);
    expect(screen.getByText(PRESENT_NOT_READY)).toBeTruthy();
    fireEvent.click(present, { detail: 1 });
    expect(presented).not.toHaveBeenCalled();
    expect(useAssemblyRecallStore.getState().request).toBeNull();
  });

  it("plays the room's tour where there is one, then steps the sheet aside", () => {
    act(() => { useCockpitStore.setState({ layerMode: "mesh" }); });
    const presented = vi.fn();
    render(<HallPresent onPresented={presented} />);
    const present = screen.getByRole("button", { name: "Present" });
    expect(lineUnder(present)).toBe("Play the room as your guests will see it");
    fireEvent.click(present, { detail: 1 });
    expect(useBookmarkStore.getState().tour).not.toBeNull();
    expect(presented).toHaveBeenCalledTimes(1);
  });

  it("hurries a show under way from the keys and leaves the sheet where it is", () => {
    layoutOnTheFloor();
    act(() => { useAssemblyRecallStore.setState({ onStage: true, active: true }); });
    const presented = vi.fn();
    render(<HallPresent onPresented={presented} />);
    const present = screen.getByRole("button", { name: "Present" });
    expect(lineUnder(present)).toBe("The room is setting itself");
    fireEvent.click(present, { detail: 0 });
    expect(useAssemblyRecallStore.getState()).toMatchObject({ fast: true, request: null });
    expect(presented).not.toHaveBeenCalled();
  });

  it("passes each press's own time on: a doubled press is told from a new one by the events' times, not by when they are handled", () => {
    layoutOnTheFloor();
    act(() => { useAssemblyRecallStore.setState({ onStage: true }); });
    render(<HallPresent onPresented={() => undefined} />);
    const present = screen.getByRole("button", { name: "Present" });
    // Times far from the clock this test runs on: only the events' own times can decide what follows.
    const first = 900_000_000;
    pressFromKeysAt(present, first);
    expect(useAssemblyRecallStore.getState().request).toMatchObject({ reason: "replay" });
    // The Assembly takes the request up and is on.
    act(() => { useAssemblyRecallStore.setState({ request: null, active: true }); });
    const before = useAssemblyRecallStore.getState().skipNonce;
    pressFromKeysAt(present, first + 150);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ fast: false, skipNonce: before });
    pressFromKeysAt(present, first + 500);
    expect(useAssemblyRecallStore.getState().fast).toBe(true);
  });

  it("takes a held Enter as one press: its repeats are stopped before they can become clicks", () => {
    layoutOnTheFloor();
    act(() => { useAssemblyRecallStore.setState({ onStage: true, active: true }); });
    render(<HallPresent onPresented={() => undefined} />);
    const present = screen.getByRole("button", { name: "Present" });
    const before = useAssemblyRecallStore.getState().skipNonce;
    expect(heldKey(present, "Enter")).toBe(false);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ fast: false, skipNonce: before });
    // The first Enter is a press, and Space acts as it is let go: both are left alone.
    expect(fireEvent.keyDown(present, { key: "Enter" })).toBe(true);
    expect(heldKey(present, " ")).toBe(true);
  });
});
