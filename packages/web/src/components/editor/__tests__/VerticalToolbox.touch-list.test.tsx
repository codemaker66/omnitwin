import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VerticalToolbox } from "../VerticalToolbox.js";
import { getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import { createTableGroup } from "../../../lib/table-group.js";
import { useCatalogueStore } from "../../../stores/catalogue-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { usePlacementStore } from "../../../stores/placement-store.js";
import { useSelectionStore } from "../../../stores/selection-store.js";
import { useToolStore } from "../../../stores/tool-store.js";

// The furniture list under a finger. Each row turned the browser's scrolling
// off and was picked up by a move of 7 px in any direction, so a finger that
// landed on a row to scroll the list lifted a piece instead.

const media = vi.hoisted(() => ({ narrow: true, coarse: true }));
vi.mock("../../../hooks/use-media-query.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../hooks/use-media-query.js")>()),
  useIsNarrowViewport: () => media.narrow,
  useIsCoarsePointer: () => media.coarse,
}));

const FROM = { clientX: 160, clientY: 420 };

/** The round table's row, with the list open. */
function openList(): HTMLElement {
  render(<MemoryRouter><VerticalToolbox /></MemoryRouter>);
  act(() => { useToolStore.getState().setTool("add"); });
  return screen.getByTestId("catalogue-item-round-table-6ft");
}

/** A press on `row` that goes `across` and `down` in steps, still held. */
function press(row: HTMLElement, pointerType: string, across: number, down: number): void {
  const pointer = { pointerId: 7, pointerType, button: 0, isPrimary: true };
  fireEvent.pointerDown(row, { ...pointer, ...FROM });
  for (const share of [0.1, 0.4, 0.7, 1]) {
    fireEvent.pointerMove(window, { ...pointer, clientX: FROM.clientX + across * share, clientY: FROM.clientY + down * share });
  }
}

const pickedUp = (): boolean => useCatalogueStore.getState().dragActive;

beforeEach(() => {
  media.narrow = true;
  media.coarse = true;
  window.localStorage.clear();
  window.localStorage.setItem("omnitwin_onboarding_seen", "1");
  useEditorStore.getState().reset();
  usePlacementStore.setState({ placedItems: [] });
  useSelectionStore.getState().clearSelection();
  useCatalogueStore.getState().clearSelection();
  useToolStore.getState().setTool("select");
});

afterEach(() => {
  cleanup();
  useCatalogueStore.getState().clearSelection();
  useToolStore.getState().setTool("select");
});

describe("the furniture list under a finger", () => {
  it("lets the browser scroll it from a row", () => {
    expect(openList().style.touchAction).toBe("pan-y");
  });

  it.each([
    ["straight up", "touch", 0, -90],
    ["straight down", "touch", 0, 90],
    ["up and a little to the side", "touch", 40, -90],
    ["up, with a pen", "pen", 0, -90],
  ])("picks nothing up when it goes %s", (_way, pointerType, across, down) => {
    press(openList(), pointerType, across, down);
    expect(pickedUp()).toBe(false);
    expect(useCatalogueStore.getState().selectedItemId).toBeNull();
  });

  it("picks the piece up when it goes sideways", () => {
    press(openList(), "touch", 90, -20);
    expect(pickedUp()).toBe(true);
  });

  it("takes the piece in hand with a tap, and says what to do with it", () => {
    const row = openList();
    expect(screen.getByText("Tap a piece, then tap the floor to set it down.")).toBeTruthy();
    fireEvent.click(row);
    const card = screen.getByTestId("mobile-planner-sheet");
    expect(card.textContent).toBe("Tap to place 6ft Round TableTap a clear spot in the hall, or hold and drag to choose one.");
  });

  it("says how a chosen piece is moved, since a finger that moves at once looks round the room", () => {
    const table = createTableGroup(getCatalogueItemBySlug("round-table-6ft")?.id ?? "missing-round", 0, 0, 0, 8);
    usePlacementStore.setState({ placedItems: table });
    useSelectionStore.setState({ selectedIds: new Set(table.map((piece) => piece.id)) });
    render(<MemoryRouter><VerticalToolbox /></MemoryRouter>);
    expect(within(screen.getByTestId("mobile-object-sheet")).getByText("To move: hold for a moment, then drag.")).toBeTruthy();
  });

  /** What the browser sends when it takes the gesture for itself, as it does for a scroll. */
  function takenByTheBrowser(): void {
    fireEvent.pointerCancel(window, { pointerId: 7, pointerType: "touch" });
  }
  const aFrameLater = async (): Promise<void> => { await act(async () => { await new Promise((later) => { setTimeout(later, 40); }); }); };

  it.each([["before it has picked anything up", 0, -90], ["once a piece has been picked up", 90, 0]])(
    "leaves nothing in hand or on the screen when the browser takes the gesture %s, and the next tap takes its piece", async (_when, across, down) => {
      const row = openList();
      press(row, "touch", across, down);

      takenByTheBrowser();
      await aFrameLater();

      expect(pickedUp()).toBe(false);
      expect(useCatalogueStore.getState().selectedItemId).toBeNull();
      expect(screen.queryByTestId("catalogue-drag-preview")).toBeNull();
      fireEvent.click(row);
      expect(useCatalogueStore.getState().selectedItemId).toBe(getCatalogueItemBySlug("round-table-6ft")?.id);
    });

  it("says nothing of holding to a mouse in a narrow window, which just drags", () => {
    media.coarse = false;
    const table = createTableGroup(getCatalogueItemBySlug("round-table-6ft")?.id ?? "missing-round", 0, 0, 0, 8);
    usePlacementStore.setState({ placedItems: table });
    useSelectionStore.setState({ selectedIds: new Set(table.map((piece) => piece.id)) });
    render(<MemoryRouter><VerticalToolbox /></MemoryRouter>);
    expect(within(screen.getByTestId("mobile-object-sheet")).queryByText(/hold for a moment/u)).toBeNull();
  });

  it("says nothing of the chair brush, which a finger cannot paint, and nothing of dragging", () => {
    openList();
    expect(screen.queryByTestId("chair-brush-hint")).toBeNull();
    // The card that leads to the chairs says what a tap sets down there, and promises no row.
    expect(screen.getByTestId("catalogue-workflow-cards").textContent).toBe("Chairsone per tapTablesrounds + rowsDresscloth + plates");
    expect(screen.getByTestId("furniture-panel").textContent).not.toMatch(/drag/iu);
  });

  it("says the same on a tablet, whose screen is wide and whose pointer is a finger's", () => {
    media.narrow = false;
    const row = openList();
    expect(screen.queryByTestId("chair-brush-hint")).toBeNull();
    expect(screen.getByTestId("catalogue-workflow-cards").textContent).toBe("Chairsone per tapTablesrounds + rowsDresscloth + plates");
    expect(screen.getByText("Tap a piece, then tap the floor to set it down.")).toBeTruthy();
    fireEvent.click(row);
    expect(screen.getByTestId("mobile-planner-sheet").textContent).toBe("Tap to place 6ft Round TableTap a clear spot in the hall, or hold and drag to choose one.");
  });

  it("keeps the brush's words for a mouse in a narrow window, which can paint it, and tells it of no hold", () => {
    media.coarse = false;
    const row = openList();
    expect(screen.getByTestId("chair-brush-hint").textContent).toBe("Chair brushDrag straight for a row; diagonally for a block.");
    expect(screen.getByTestId("catalogue-workflow-cards").textContent).toBe("Rowsdrag chairTablesrounds + rowsDresscloth + plates");
    expect(screen.getByText("Drag chairs into rows or blocks. Drop cloths and place settings straight onto selected tables.")).toBeTruthy();
    fireEvent.click(row);
    expect(screen.getByTestId("mobile-planner-sheet").textContent).toBe("Tap to place 6ft Round TableTap a clear spot in the hall.");
  });
});

describe("the furniture list under a mouse", () => {
  it("keeps a second drag's own click from taking a piece, however soon after the first drag it began", async () => {
    media.narrow = false;
    media.coarse = false;
    const row = openList();
    const release = { pointerId: 7, pointerType: "mouse", button: 0, clientX: FROM.clientX + 90, clientY: FROM.clientY };
    press(row, "mouse", 90, 0);
    fireEvent.pointerUp(window, release);
    // Begun before the first drag has tidied up after itself.
    press(row, "mouse", 90, 0);
    await act(async () => { await new Promise((later) => { setTimeout(later, 5); }); });
    fireEvent.pointerUp(window, release);
    fireEvent.click(screen.getByTestId("catalogue-item-trestle-6ft"));
    await act(async () => { await new Promise((later) => { setTimeout(later, 5); }); });

    expect(useCatalogueStore.getState().selectedItemId).toBeNull();
  });

  it("takes the next piece clicked after one was dragged out of it, and not the click that ends a drag", async () => {
    media.narrow = false;
    media.coarse = false;
    const row = openList();
    const other = screen.getByTestId("catalogue-item-trestle-6ft");
    press(row, "mouse", 90, 0);
    fireEvent.pointerUp(window, { pointerId: 7, pointerType: "mouse", button: 0, clientX: FROM.clientX + 90, clientY: FROM.clientY });
    // Let go over the list, the browser sends a click with the release: that is the drag's own, and takes nothing.
    fireEvent.click(other);
    await act(async () => { await new Promise((later) => { setTimeout(later, 5); }); });
    expect(pickedUp()).toBe(false);
    expect(useCatalogueStore.getState().selectedItemId).toBeNull();

    press(row, "mouse", 90, 0);
    fireEvent.pointerUp(window, { pointerId: 7, pointerType: "mouse", button: 0, clientX: FROM.clientX + 90, clientY: FROM.clientY });
    await act(async () => { await new Promise((later) => { setTimeout(later, 5); }); });
    fireEvent.click(other);

    expect(useCatalogueStore.getState().selectedItemId).toBe(getCatalogueItemBySlug("trestle-6ft")?.id);
  });

  it.each([["up", 0, -90], ["down", 0, 90], ["across", 90, 0]])("picks the piece up whichever way it drags: %s", (_way, across, down) => {
    media.narrow = false;
    media.coarse = false;
    press(openList(), "mouse", across, down);
    expect(pickedUp()).toBe(true);
  });
});
