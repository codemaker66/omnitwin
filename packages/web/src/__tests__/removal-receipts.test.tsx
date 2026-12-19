import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement, ReactNode } from "react";
import * as configApi from "../api/configurations.js";
import type { Configuration, PlacedObject } from "../api/configurations.js";
import { EditorBridge, __resetEditorBridgeMountCountForTests } from "../components/editor/EditorBridge.js";
import { PlacementNotice } from "../components/editor/PlacementNotice.js";
import { PlannerCommandDeck } from "../components/editor/PlannerCommandDeck.js";
import { VerticalToolbox } from "../components/editor/VerticalToolbox.js";
import { SelectedFurnitureInspector } from "../components/editor/cockpit/SelectedFurnitureInspector.js";
import { useRemovalReceipts } from "../components/editor/use-removal-receipts.js";
import { GRAND_HALL_RENDER_DIMENSIONS, toRealWorld } from "../constants/scale.js";
import { getCatalogueItemBySlug } from "../lib/catalogue.js";
import { createPlacedItem, type PlacedItem } from "../lib/placement.js";
import { selectionKeyBindings } from "../lib/planner-keymap.js";
import { registerKeyBindings } from "../lib/planner-keys.js";
import { createTableGroup } from "../lib/table-group.js";
import { useEditorStore } from "../stores/editor-store.js";
import { usePlacementNoticeStore } from "../stores/placement-notice-store.js";
import { usePlacementStore } from "../stores/placement-store.js";
import { useRoomDimensionsStore } from "../stores/room-dimensions-store.js";
import { useSelectionStore } from "../stores/selection-store.js";

// ---------------------------------------------------------------------------
// Removing furniture says what went, with Undo beside it, whichever control
// removed it. On a phone the bar's Delete stands a finger's width from Rotate
// and takes a table with its ten chairs, and Undo is folded away under More.
// The real controls run, through the real stores and the scene bridge; only
// the network is replaced.
// ---------------------------------------------------------------------------

const media = vi.hoisted(() => ({ narrow: false, coarse: false }));
vi.mock("../hooks/use-media-query.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hooks/use-media-query.js")>()),
  useIsNarrowViewport: () => media.narrow,
  useIsCoarsePointer: () => media.coarse,
}));
vi.mock("../api/configurations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/configurations.js")>()),
  getPublicConfig: vi.fn(),
  publicBatchSave: vi.fn(),
}));
vi.mock("../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));
vi.mock("../api/action-log.js", () => ({ postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })) }));

const PLAN = "0f0f0f0f-0000-4000-8000-0000000000a1";
const ROUND = getCatalogueItemBySlug("round-table-6ft-white")?.id ?? "missing-round";

/** Rounds of ten in a row across the hall: Table 1 up, each with its chairs. */
function rounds(count: number): readonly (readonly PlacedItem[])[] {
  return Array.from({ length: count }, (_, i) => {
    const n = String(i + 1);
    return createTableGroup(ROUND, (i - (count - 1) / 2) * 3.2, 0, 0, 10).map((piece, p): PlacedItem => ({
      ...piece,
      id: `0a0a0a0${n}-0000-4000-8000-${String(p).padStart(12, "0")}`,
      groupId: `0b0b0b0${n}-0000-4000-8000-000000000000`,
      ...(p === 0 ? { label: `Table ${n}` } : {}),
    }));
  });
}

function wire(piece: PlacedItem, sortOrder: number): PlacedObject {
  const label = (piece.label ?? "").trim();
  return {
    id: piece.id, configurationId: PLAN, assetDefinitionId: piece.catalogueItemId,
    positionX: String(toRealWorld(piece.x)), positionY: String(piece.y), positionZ: String(toRealWorld(piece.z)),
    rotationX: "0", rotationY: String(piece.rotationY), rotationZ: "0", scale: "1", sortOrder,
    metadata: { clothed: piece.clothed, clothStyle: piece.clothStyle, groupId: piece.groupId, ...(label === "" ? {} : { displayLabel: label }) },
  };
}

/** Today's planner, as far as removing goes: the bridge, the receipts and the line they are said in. */
function Planner({ children }: { readonly children?: ReactNode }): ReactElement {
  useRemovalReceipts();
  return <MemoryRouter><EditorBridge />{children}<PlacementNotice /></MemoryRouter>;
}

async function openPlan(count: number): Promise<readonly (readonly PlacedItem[])[]> {
  const floor = rounds(count);
  const plan: Configuration = {
    id: PLAN, spaceId: "0f0f0f0f-0000-4000-8000-00000000005a", venueId: "0f0f0f0f-0000-4000-8000-0000000000fe", userId: null,
    name: "TEST ONLY plan", isPublicPreview: true, notesIncluded: true, revision: 4, objects: floor.flat().map(wire),
  };
  vi.mocked(configApi.getPublicConfig).mockResolvedValue(plan);
  await act(async () => { await useEditorStore.getState().loadConfiguration(PLAN, false); });
  expect(usePlacementStore.getState().placedItems).toHaveLength(count * 11);
  return floor;
}

const placed = (): readonly string[] => usePlacementStore.getState().placedItems.map((piece) => piece.id).sort();
const choose = (piece: PlacedItem | undefined): void => { act(() => { useSelectionStore.getState().selectMultiple([piece?.id ?? ""]); }); };
const line = (): string | null => screen.queryByTestId("placement-notice")?.querySelector("span")?.textContent ?? null;
/** The receipt's own Undo: the command deck has one too. */
const pressItsUndo = (): void => { fireEvent.click(within(screen.getByTestId("placement-notice")).getByRole("button", { name: "Undo" })); };
const pressDelete = (): void => { act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "Delete", key: "Delete", bubbles: true, cancelable: true })); }); };

beforeEach(() => {
  vi.clearAllMocks();
  media.narrow = false;
  media.coarse = false;
  window.localStorage.clear();
  window.localStorage.setItem("omnitwin_onboarding_seen", "1");
  useEditorStore.getState().reset();
  usePlacementStore.setState({ placedItems: [] });
  useSelectionStore.getState().clearSelection();
  usePlacementNoticeStore.getState().dismiss();
  useRoomDimensionsStore.setState({ dimensions: GRAND_HALL_RENDER_DIMENSIONS });
  __resetEditorBridgeMountCountForTests();
});

afterEach(() => {
  cleanup();
  usePlacementNoticeStore.getState().dismiss();
});

describe("removing furniture", () => {
  const WAYS: readonly { readonly way: string; readonly phone?: true; readonly mount: ReactNode; readonly press: () => void }[] = [
    { way: "the command deck's Delete", mount: <PlannerCommandDeck />, press: () => { fireEvent.click(screen.getByTestId("planner-command-action-delete")); } },
    { way: "the Delete on a phone's bar", phone: true, mount: <VerticalToolbox />, press: () => { fireEvent.click(screen.getByRole("button", { name: "Delete" })); } },
    { way: "the inspector's Remove", mount: <SelectedFurnitureInspector />, press: () => { fireEvent.click(screen.getByRole("button", { name: /^Remove / })); } },
  ];

  it.each(WAYS)("says what went after $way, and its Undo brings the table and all its chairs back", async ({ phone, mount, press }) => {
    media.narrow = phone === true;
    media.coarse = phone === true;
    render(<Planner>{mount}</Planner>);
    const [first] = await openPlan(2);
    const before = placed();
    choose(first?.[0]);

    press();

    expect(line()).toBe("Removed Table 1 and 10 chairs");
    expect(placed()).toHaveLength(11);
    pressItsUndo();
    expect(placed()).toEqual(before);
    expect(screen.queryByTestId("placement-notice")).toBeNull();
  });

  it("says it after the Delete key too", async () => {
    const release = registerKeyBindings(selectionKeyBindings({ invalidate: () => undefined, cancelGesture: () => undefined, screenUp: () => ({ x: 0, z: -1 }) }));
    try {
      render(<Planner />);
      const [first] = await openPlan(1);
      choose(first?.[0]);
      pressDelete();
      expect(line()).toBe("Removed Table 1 and 10 chairs");
    } finally {
      release();
    }
  });

  it.each(WAYS)("takes back one press at a time, however quickly two follow each other, after $way", async ({ phone, mount, press }) => {
    media.narrow = phone === true;
    media.coarse = phone === true;
    render(<Planner>{mount}</Planner>);
    const [first, second] = await openPlan(3);
    choose(first?.[0]);
    press();
    choose(second?.[0]);
    press();

    expect(line()).toBe("Removed Table 2 and 10 chairs");
    pressItsUndo();

    const left = placed();
    expect(left).toContain(second?.[0]?.id);
    expect(left).not.toContain(first?.[0]?.id);
  });

  it("takes the line away when the table is brought back another way, as Ctrl and Z bring it", async () => {
    const release = registerKeyBindings(selectionKeyBindings({ invalidate: () => undefined, cancelGesture: () => undefined, screenUp: () => ({ x: 0, z: -1 }) }));
    try {
      render(<Planner />);
      const [first] = await openPlan(2);
      const before = placed();
      choose(first?.[0]);
      pressDelete();
      expect(line()).toBe("Removed Table 1 and 10 chairs");

      act(() => { useEditorStore.getState().undo(); });

      expect(placed()).toEqual(before);
      expect(screen.queryByTestId("placement-notice")).toBeNull();
    } finally {
      release();
    }
  });

  it("says nothing when Delete is pressed with nothing chosen", async () => {
    const release = registerKeyBindings(selectionKeyBindings({ invalidate: () => undefined, cancelGesture: () => undefined, screenUp: () => ({ x: 0, z: -1 }) }));
    try {
      render(<Planner />);
      await openPlan(1);
      pressDelete();
      expect(placed()).toHaveLength(11);
      expect(screen.queryByTestId("placement-notice")).toBeNull();
    } finally {
      release();
    }
  });

  // A piece the catalogue does not know has no name to be told of (lib/pieces-label counts only what it can name).
  // It goes like any other, and "Removed" with nothing after it is not said.
  it("says nothing of a removal it has no name for", () => {
    render(<Planner />);
    const unknown = createPlacedItem("0f0f0f0f-0000-4000-8000-0000000000ee", 0, 0);
    act(() => { usePlacementStore.setState({ placedItems: [unknown] }); });
    act(() => { usePlacementStore.getState().removeItems(new Set([unknown.id])); });
    expect(placed()).toEqual([]);
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });

  it("is quiet once the planner that mounted it has gone", async () => {
    const view = render(<Planner />);
    const [first] = await openPlan(1);
    view.unmount();
    act(() => { usePlacementStore.getState().removeItems(new Set([first?.[0]?.id ?? ""])); });
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });
});
