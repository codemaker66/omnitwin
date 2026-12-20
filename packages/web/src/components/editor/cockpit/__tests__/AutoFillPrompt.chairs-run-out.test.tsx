// What the Fill prompt says when the hall's store, not its floor, is what
// stops the rows. The store's figures are the planner's own reading of them
// (lib/card-stock registerStoreStock), as staff's planner registers it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { GRAND_HALL_RENDER_DIMENSIONS } from "../../../../constants/scale.js";
import { registerStoreStock } from "../../../../lib/card-stock.js";
import { getCatalogueItemBySlug } from "../../../../lib/catalogue.js";
import { useDoorClearSpaceStore } from "../../../../stores/door-clear-space-store.js";
import { usePlacementStore } from "../../../../stores/placement-store.js";
import { useRoomDimensionsStore } from "../../../../stores/room-dimensions-store.js";
import { AutoFillPrompt } from "../AutoFillPrompt.js";
import { openRoom, plannerRoom } from "./planner-truth-fixtures.js";

const CHAIRS = ["chiavari-chair", "pink-chair", "checked-banquet-chair", "gallery-chair-red-gold"].map((slug) => {
  const item = getCatalogueItemBySlug(slug);
  if (item === undefined) throw new Error(`No ${slug} in the catalogue`);
  return item.id;
});

let forget: () => void = () => undefined;
/** The store holds this many of each of the hall's chairs. */
function store(each: number): void {
  forget();
  forget = registerStoreStock(() => new Map(CHAIRS.map((id) => [id, each])));
}

function ask(guests: number): void {
  render(<AutoFillPrompt style="theatre" published={{ kind: "not-published" }} onPlaced={vi.fn()} onCancel={vi.fn()} />);
  fireEvent.change(screen.getByTestId("auto-fill-guests"), { target: { value: String(guests) } });
}

beforeEach(() => {
  useRoomDimensionsStore.setState({ dimensions: GRAND_HALL_RENDER_DIMENSIONS });
  useDoorClearSpaceStore.getState().setRoomSpaces(null);
  usePlacementStore.setState({ placedItems: [], ghostPosition: null });
  openRoom(plannerRoom());
});

afterEach(() => {
  cleanup();
  forget();
  forget = () => undefined;
  openRoom(null);
  usePlacementStore.setState({ placedItems: [] });
  useRoomDimensionsStore.setState({ dimensions: GRAND_HALL_RENDER_DIMENSIONS });
});

describe("Fill's prompt when the hall's chairs run out", () => {
  it("says so when not one row can be set, and never that the hall has no room", () => {
    store(0);
    ask(100);
    expect(screen.getByTestId("auto-fill-no-room").textContent).toBe("The hall's own chairs run out before the first row is set.");
    expect(screen.getByTestId<HTMLButtonElement>("auto-fill-place").disabled).toBe(true);
  });

  it("lays the same room once the store holds a row, and says the chairs are what stops it", () => {
    store(20);
    ask(100);
    expect(screen.queryByTestId("auto-fill-no-room")).toBeNull();
    expect(screen.getByTestId("auto-fill-short").textContent).toBe("The hall's own chairs run out before every guest has a seat.");
    expect(screen.getByTestId<HTMLButtonElement>("auto-fill-place").disabled).toBe(false);
  });

  it("still says there is no room where there is none, whatever the store holds", () => {
    // A room two metres square has space for no row at this spacing.
    useRoomDimensionsStore.setState({ dimensions: { width: 2, length: 2, height: 7 } });
    for (const each of [500, 0]) {
      store(each);
      ask(100);
      expect(screen.getByTestId("auto-fill-no-room").textContent, String(each)).toBe("There is no room for this layout at this spacing.");
      cleanup();
    }
  });
});
