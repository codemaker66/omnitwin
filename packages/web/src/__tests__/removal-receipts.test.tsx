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
import { forgetHistoryIds } from "../lib/editor-history.js";
import { createPlacedItem, type PlacedItem } from "../lib/placement.js";
import { selectionKeyBindings } from "../lib/planner-keymap.js";
import { registerKeyBindings } from "../lib/planner-keys.js";
import { createTableGroup } from "../lib/table-group.js";
import { placedObjectToEditor, useEditorStore, type EditorObject } from "../stores/editor-store.js";
import { useLayoutLiveStore } from "../stores/layout-live-store.js";
import type { RemoteEntry } from "../lib/layout-live/live-document.js";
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

/** Today's planner, as far as removing goes: the bridge, the receipts and the line they are said in (a phone's stands on its bar). */
function Planner({ children, phone = false }: { readonly children?: ReactNode; readonly phone?: boolean }): ReactElement {
  useRemovalReceipts();
  return <MemoryRouter><EditorBridge />{children}<PlacementNotice mobile={phone} /></MemoryRouter>;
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
  useLayoutLiveStore.getState().resetLive();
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
    render(<Planner phone={phone === true}>{mount}</Planner>);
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

  // A browser gives a pressed button the keyboard. The line's Undo hands it on only when the keyboard was in use.
  describe("the keyboard after the Undo beside the words", () => {
    /** The first button of the phone's bar that takes a press. */
    const barsFirst = (): HTMLElement | null => screen.getByTestId("planner-toolbar").querySelector<HTMLElement>("button:not(:disabled)");

    async function removeAndFocusItsUndo(phone: boolean): Promise<HTMLElement> {
      media.narrow = phone;
      media.coarse = phone;
      render(<Planner phone={phone}>{phone ? <VerticalToolbox /> : <PlannerCommandDeck />}</Planner>);
      const [first] = await openPlan(2);
      choose(first?.[0]);
      fireEvent.click(phone ? screen.getByRole("button", { name: "Delete" }) : screen.getByTestId("planner-command-action-delete"));
      expect(line()).toBe("Removed Table 1 and 10 chairs");
      return within(screen.getByTestId("placement-notice")).getByRole("button", { name: "Undo" });
    }

    it("goes to the first button of a phone's bar from the keyboard, and the bar then has no More", async () => {
      const key = await removeAndFocusItsUndo(true);
      act(() => { key.focus(); });

      await act(async () => { fireEvent.click(key); await Promise.resolve(); });

      // Undo chooses the pieces again: the bar offers what can be done with them, and More is not drawn.
      const bar = screen.getByTestId("planner-toolbar");
      expect(bar.querySelector("button[aria-expanded]")).toBeNull();
      expect(barsFirst()).not.toBeNull();
      expect(document.activeElement).toBe(barsFirst());
    });

    it("stays where it is for a press of a pointer: nothing under the next Space or Enter", async () => {
      const key = await removeAndFocusItsUndo(true);
      fireEvent.pointerDown(key);
      act(() => { key.focus(); });

      await act(async () => { fireEvent.click(key); await Promise.resolve(); });

      expect(placed()).toHaveLength(22);
      expect(document.activeElement).toBe(document.body);
    });

    it("goes to the deck's Redo on a desk from the keyboard when nothing is left to undo", async () => {
      const key = await removeAndFocusItsUndo(false);
      act(() => { key.focus(); });

      await act(async () => { fireEvent.click(key); await Promise.resolve(); });

      expect(placed()).toHaveLength(22);
      expect(screen.getByTestId("planner-command-action-undo").hasAttribute("disabled")).toBe(true);
      expect(document.activeElement).toBe(screen.getByTestId("planner-command-action-redo"));
    });

    it("stays where it is on a desk for a press of a pointer, so that Space or Enter does not take the table away again", async () => {
      const key = await removeAndFocusItsUndo(false);
      fireEvent.pointerDown(key);
      act(() => { key.focus(); });

      await act(async () => { fireEvent.click(key); await Promise.resolve(); });

      expect(placed()).toHaveLength(22);
      expect(document.activeElement).toBe(document.body);
    });
  });

  // A save landing, and a colleague's save, between the removal and the Undo.
  describe("with a save between the removal and the Undo", () => {
    it("still offers the Undo that is right after this person's own save has landed, and it brings everything back", async () => {
      render(<Planner><PlannerCommandDeck /></Planner>);
      const [first, second] = await openPlan(2);
      choose(first?.[0]);
      fireEvent.click(screen.getByTestId("planner-command-action-delete"));
      expect(line()).toBe("Removed Table 1 and 10 chairs");
      vi.mocked(configApi.publicBatchSave).mockResolvedValue({ objects: (second ?? []).map((piece, order) => wire(piece, order)), revision: 5 });

      await act(async () => { expect(await useEditorStore.getState().saveToServer(false)).toBe(true); });

      expect(line()).toBe("Removed Table 1 and 10 chairs");
      pressItsUndo();
      // The table and its chairs are back (a piece the server holds comes back as a new row, under an id of its own).
      expect(placed()).toHaveLength(22);
      expect(usePlacementStore.getState().placedItems.filter((piece) => piece.label === "Table 1")).toHaveLength(1);
      expect(screen.queryByTestId("placement-notice")).toBeNull();
    });

    it("takes the line away when a colleague's save takes a piece out of the step it tells of: its Undo would bring back fewer", async () => {
      render(<Planner><PlannerCommandDeck /></Planner>);
      const [first] = await openPlan(2);
      choose(first?.[0]);
      fireEvent.click(screen.getByTestId("planner-command-action-delete"));
      expect(line()).toBe("Removed Table 1 and 10 chairs");
      const step = useEditorStore.getState().history.past.at(-1);
      expect(step?.removed).toHaveLength(11);
      const chair = first?.[3]?.id ?? "";

      // As the editor does when someone else has changed that piece since: it forgets this person's part of the step.
      act(() => { useEditorStore.setState({ history: forgetHistoryIds(useEditorStore.getState().history, new Set([chair])) }); });

      const shrunk = useEditorStore.getState().history.past.at(-1);
      expect(shrunk?.removed).toHaveLength(10);
      expect(shrunk?.seq).toBe(step?.seq);
      expect(shrunk?.epoch).toBe(step?.epoch);
      expect(screen.queryByTestId("placement-notice")).toBeNull();
    });
  });

  // A colleague's piece is drawn in the scene from the live overlay, and is not this person's to take away: the scene's
  // bridge drops the removal, and the piece comes back with the next live change. Nothing is removed, so nothing is
  // told of, whether the colleague has saved it or not.
  describe("in a shared room", () => {
    const UNSAVED = "remote:conn-7:local-0a0a0a0a-0000-4000-8000-0000000000c1";
    const SAVED_NOT_FETCHED = "0a0a0a0a-0000-4000-8000-0000000000c2";
    /** A colleague's table, as the live overlay carries it. */
    const theirTable = (key: string): RemoteEntry => ({
      key, seq: 1, connectionId: "conn-7", userId: "user-7", name: "A colleague", touchedAtMs: Date.now(),
      state: { ...placedObjectToEditor(wire({ ...createPlacedItem(ROUND, 4, 4), id: key }, 99)), id: key },
    });
    const colleagueArrives = (key: string): void => { act(() => { useLayoutLiveStore.setState({ overlay: new Map([[key, theirTable(key)]]) }); }); };

    it.each([
      ["has not saved yet", UNSAVED],
      ["has saved, and this editor has not fetched yet", SAVED_NOT_FETCHED],
    ])("says nothing of a piece a colleague %s, which is not removed", async (_what, key) => {
      render(<Planner />);
      await openPlan(1);
      colleagueArrives(key);
      expect(placed()).toContain(key);
      const steps = useEditorStore.getState().history.past.length;

      act(() => { usePlacementStore.getState().removeItems(new Set([key])); });

      expect(useEditorStore.getState().history.past).toHaveLength(steps);
      expect(usePlacementNoticeStore.getState().notice).toBeNull();
    });

    it.each([
      ["has not saved yet", UNSAVED],
      ["has saved, and this editor has not fetched yet", SAVED_NOT_FETCHED],
    ])("leaves out of the words a piece a colleague %s when it goes with this person's own, and the Undo brings back what the words name", async (_what, key) => {
      render(<Planner />);
      const [first] = await openPlan(1);
      colleagueArrives(key);

      act(() => { usePlacementStore.getState().removeItems(new Set([first?.[0]?.id ?? "", key])); });

      expect(line()).toBe("Removed Table 1 and 10 chairs");
      expect(useEditorStore.getState().history.past.at(-1)?.removed).toHaveLength(11);
      pressItsUndo();
      expect(placed()).toHaveLength(12);
      expect(placed()).toContain(key);
    });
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
    // The step the bridge records for it, so that the missing name is the only reason for no line.
    act(() => { useEditorStore.setState({ history: { past: [{ label: "Remove", epoch: 1, seq: 1, added: [], updated: [], removed: [{ object: { id: unknown.id } as EditorObject, index: 0 }], selectionBefore: [], selectionAfter: [] }], future: [] } }); });
    act(() => { usePlacementStore.getState().removeItems(new Set([unknown.id])); });
    expect(placed()).toEqual([]);
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });

  it("is quiet once the planner that mounted it has gone", async () => {
    const view = render(<Planner />);
    const [first] = await openPlan(1);
    // The planner has gone, and with it the bridge: the step is put where the bridge would, so that the hook's being
    // gone is the only reason for no line.
    view.unmount();
    act(() => { useEditorStore.setState({ history: { past: [{ label: "Remove", epoch: 1, seq: 1, added: [], updated: [], removed: (first ?? []).map((piece, index) => ({ object: { id: piece.id } as EditorObject, index })), selectionBefore: [], selectionAfter: [] }], future: [] } }); });
    act(() => { usePlacementStore.getState().removeItems(new Set([first?.[0]?.id ?? ""])); });
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });
});
