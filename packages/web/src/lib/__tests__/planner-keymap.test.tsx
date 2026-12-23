import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TRADES_HALL_ROOMS } from "@omnitwin/types";
import {
  A_TABLE_KEEPS_ITS_CHAIRS,
  NOT_MOVED_OUTSIDE_ROOM,
  NUDGE_METRES,
  TABLES_KEEP_THEIR_CHAIRS,
  arrowFloorDirection,
  copySelection,
  nudgeMetres,
  placingKeyBindings,
  resetEditingMemoryForTesting,
  selectionKeyBindings,
  turnForKey,
  turnedAboutTheirTables,
  usePlannerToolKeys,
} from "../planner-keymap.js";
import { registerKeyBindings } from "../planner-keys.js";
import { setPlannerFeaturesForTesting } from "../planner-features.js";
import type { PlacedItem } from "../placement.js";
import { ROTATION_SNAP_RAD } from "../selection.js";
import { createTableGroup } from "../table-group.js";
import { getCatalogueItemBySlug } from "../catalogue.js";
import type { Space } from "../../api/spaces.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { useToolStore } from "../../stores/tool-store.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useMeasurementStore } from "../../stores/measurement-store.js";
import { useMarkupStore } from "../../stores/markup-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { postPlacementNotice, usePlacementNoticeStore } from "../../stores/placement-notice-store.js";

// ---------------------------------------------------------------------------
// The planner's keymap (T-671 slice 5; spec 11 and 4.5) over the real stores.
// ---------------------------------------------------------------------------

/** A press as a browser sends it: a letter key carries its character, capital with Shift. */
function press(code: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const letter = code.startsWith("Key") ? code.slice(3) : null;
  const key = letter === null ? code : init.shiftKey === true ? letter : letter.toLowerCase();
  const event = new KeyboardEvent("keydown", { code, key, bubbles: true, cancelable: true, ...init });
  window.dispatchEvent(event);
  return event;
}

function ToolKeys(): null {
  usePlannerToolKeys();
  return null;
}

const SCREEN_UP_NORTH = (): { x: number; z: number } => ({ x: 0, z: -1 });
const cleanups: (() => void)[] = [];
let tableId = "";

function tableRotation(): number {
  return usePlacementStore.getState().placedItems.find((item) => item.id === tableId)?.rotationY ?? Number.NaN;
}

beforeEach(() => {
  render(<ToolKeys />);
  const table = getCatalogueItemBySlug("round-table-6ft");
  if (table === undefined) throw new Error("Missing canonical table");
  const group = createTableGroup(table.id, 0, 0, 0, 8);
  tableId = group.find((item) => item.catalogueItemId === table.id)?.id ?? "";
  usePlacementStore.setState({ placedItems: group, ghostRotation: 0 });
  useSelectionStore.getState().clearSelection();
  useCatalogueStore.getState().clearSelection();
  useToolStore.getState().setTool("select");
  useMeasurementStore.setState({ pendingPoint: null });
  useMarkupStore.setState({ draftStroke: null, strokes: [] });
  useCockpitStore.getState().setWalkMode(false);
});

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
  cleanup();
});

describe("turning", () => {
  it("Q and E turn opposite ways by 15°, and R a quarter turn with Shift R back", () => {
    expect(turnForKey({ code: "KeyQ", key: "q", shiftKey: false })).toBeCloseTo(ROTATION_SNAP_RAD);
    expect(turnForKey({ code: "KeyE", key: "e", shiftKey: false })).toBeCloseTo(-ROTATION_SNAP_RAD);
    expect(turnForKey({ code: "KeyR", key: "r", shiftKey: false })).toBeCloseTo(-Math.PI / 2);
    expect(turnForKey({ code: "KeyR", key: "R", shiftKey: true })).toBeCloseTo(Math.PI / 2);
    expect(turnForKey({ code: "KeyW", key: "w", shiftKey: false })).toBeNull();
  });

  it("turns the piece in hand, not a selection held at the same time, the same way a selection turns", () => {
    let frames = 0;
    const deps = { invalidate: () => { frames += 1; }, cancelGesture: () => undefined, screenUp: SCREEN_UP_NORTH };
    cleanups.push(registerKeyBindings(selectionKeyBindings(deps)));
    cleanups.push(registerKeyBindings(placingKeyBindings(deps)));
    useSelectionStore.getState().select(tableId);
    const before = tableRotation();

    act(() => { useCatalogueStore.getState().selectItem("round-table-6ft"); });
    press("KeyQ");
    expect(usePlacementStore.getState().ghostRotation).toBeCloseTo(ROTATION_SNAP_RAD);
    expect(tableRotation()).toBeCloseTo(before);

    act(() => { useCatalogueStore.getState().clearSelection(); });
    press("KeyQ");
    expect(tableRotation()).toBeCloseTo(before + ROTATION_SNAP_RAD);
    press("KeyE");
    press("KeyE");
    expect(tableRotation()).toBeCloseTo(before - ROTATION_SNAP_RAD);
    expect(frames).toBeGreaterThan(0);
  });
});

describe("turning a table with its chairs", () => {
  it("carries the chairs round the table, each facing it as before, and snaps only the table's angle", () => {
    const placed = usePlacementStore.getState().placedItems;
    const table = placed.find((item) => item.id === tableId);
    if (table === undefined) throw new Error("no table");
    const chairs = placed.filter((item) => item.id !== tableId);
    const turned = turnedAboutTheirTables(placed, new Set([tableId]), -Math.PI / 2);

    expect(turned.get(tableId)?.x).toBe(table.x);
    expect(turned.get(tableId)?.z).toBe(table.z);
    expect(turned.get(tableId)?.rotationY).toBeCloseTo(-Math.PI / 2);
    for (const chair of chairs) {
      const next = turned.get(chair.id);
      if (next === undefined) throw new Error("a chair stayed behind");
      // Same distance from the table, a quarter turn clockwise seen from above.
      expect(Math.hypot(next.x - table.x, next.z - table.z)).toBeCloseTo(Math.hypot(chair.x - table.x, chair.z - table.z));
      expect(next.x - table.x).toBeCloseTo(-(chair.z - table.z));
      expect(next.z - table.z).toBeCloseTo(chair.x - table.x);
      // Unsnapped: a chair at 36° stays 36° off the table's own turn.
      expect(next.rotationY).toBeCloseTo(chair.rotationY - Math.PI / 2);
    }
  });

  it("turns a lone piece in place, to the 15° step", () => {
    const first = usePlacementStore.getState().placedItems[0];
    if (first === undefined) throw new Error("no piece");
    const lone = { ...first, id: "lone", groupId: null, x: 3, z: 4, rotationY: 0.1 };
    const turned = turnedAboutTheirTables([lone], new Set(["lone"]), ROTATION_SNAP_RAD);
    expect(turned.get("lone")?.x).toBe(3);
    expect(turned.get("lone")?.rotationY).toBeCloseTo(ROTATION_SNAP_RAD);
  });
});

describe("nudging", () => {
  it("moves 10 cm, 1 m with Shift and 1 cm with Alt", () => {
    expect(nudgeMetres({ shiftKey: false, altKey: false })).toBe(NUDGE_METRES.step);
    expect(nudgeMetres({ shiftKey: true, altKey: false })).toBe(1);
    expect(nudgeMetres({ shiftKey: false, altKey: true })).toBe(0.01);
    expect(NUDGE_METRES.step).toBe(0.1);
  });

  it("moves along the room axis nearest the view: Up away from the viewer, Right square to it", () => {
    // Looking north (-z), as the Room view's default does.
    expect(arrowFloorDirection("ArrowUp", { x: 0.2, z: -0.9 })).toEqual({ x: 0, z: -1 });
    expect(arrowFloorDirection("ArrowRight", { x: 0.2, z: -0.9 })).toEqual({ x: 1, z: 0 });
    expect(arrowFloorDirection("ArrowDown", { x: 0.2, z: -0.9 })).toEqual({ x: 0, z: 1 });
    expect(arrowFloorDirection("ArrowLeft", { x: 0.2, z: -0.9 })).toEqual({ x: -1, z: 0 });
    // Turned to look east (+x): Up moves east, Right moves south.
    expect(arrowFloorDirection("ArrowUp", { x: 0.95, z: 0.1 })).toEqual({ x: 1, z: 0 });
    expect(arrowFloorDirection("ArrowRight", { x: 0.95, z: 0.1 })).toEqual({ x: 0, z: 1 });
    expect(arrowFloorDirection("KeyW", { x: 0, z: -1 })).toBeNull();
  });

  it("nudges the selected table with its chairs, and only with something selected", () => {
    let frames = 0;
    cleanups.push(registerKeyBindings(selectionKeyBindings({
      invalidate: () => { frames += 1; }, cancelGesture: () => undefined, screenUp: SCREEN_UP_NORTH,
    })));
    const start = usePlacementStore.getState().placedItems.map((item) => ({ id: item.id, x: item.x, z: item.z }));

    const unclaimed = press("ArrowUp");
    expect(unclaimed.defaultPrevented).toBe(false);
    expect(frames).toBe(0);

    useSelectionStore.getState().select(tableId);
    press("ArrowUp");
    press("ArrowRight", { shiftKey: true });
    press("ArrowRight", { altKey: true });
    for (const item of usePlacementStore.getState().placedItems) {
      const was = start.find((entry) => entry.id === item.id);
      expect(item.z).toBeCloseTo((was?.z ?? 0) - 0.1);
      expect(item.x).toBeCloseTo((was?.x ?? 0) + 1.01);
    }
  });
});

describe("group and ungroup, tables keeping their own chairs (QoL B-03)", () => {
  function bindSelectionKeys(): void {
    cleanups.push(registerKeyBindings(selectionKeyBindings({
      invalidate: () => undefined, cancelGesture: () => undefined, screenUp: SCREEN_UP_NORTH,
    })));
  }

  it("refuses Ctrl G across two tables with the reason, and changes nothing", () => {
    bindSelectionKeys();
    const table = getCatalogueItemBySlug("round-table-6ft");
    if (table === undefined) throw new Error("Missing canonical table");
    usePlacementStore.setState({ placedItems: [...usePlacementStore.getState().placedItems, ...createTableGroup(table.id, 4, 0, 0, 8)] });
    const before = usePlacementStore.getState().placedItems;
    useSelectionStore.getState().selectMultiple(before.map((item) => item.id));
    usePlacementNoticeStore.getState().dismiss();
    expect(press("KeyG", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(usePlacementStore.getState().placedItems).toBe(before);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(TABLES_KEEP_THEIR_CHAIRS);
  });

  it("refuses Ctrl Shift G on a lone table's own group with the reason, and its chairs stay", () => {
    bindSelectionKeys();
    const before = usePlacementStore.getState().placedItems;
    useSelectionStore.getState().select(tableId);
    usePlacementNoticeStore.getState().dismiss();
    press("KeyG", { ctrlKey: true, shiftKey: true });
    expect(usePlacementStore.getState().placedItems).toBe(before);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(A_TABLE_KEEPS_ITS_CHAIRS);
  });
});

describe("seats", () => {
  it("+ and − add and take away one chair at the selected table", () => {
    cleanups.push(registerKeyBindings(selectionKeyBindings({
      invalidate: () => undefined, cancelGesture: () => undefined, screenUp: SCREEN_UP_NORTH,
    })));
    const chairs = (): number => usePlacementStore.getState().placedItems.filter((item) => item.id !== tableId).length;
    useSelectionStore.getState().select(tableId);
    expect(chairs()).toBe(8);
    press("Equal", { key: "+", shiftKey: true });
    expect(chairs()).toBe(9);
    press("Minus", { key: "-" });
    press("Minus", { key: "-" });
    expect(chairs()).toBe(7);
  });

  it("+ at a table grouped by hand with another adds one chair there and leaves the other table and its chairs", () => {
    cleanups.push(registerKeyBindings(selectionKeyBindings({
      invalidate: () => undefined, cancelGesture: () => undefined, screenUp: SCREEN_UP_NORTH,
    })));
    const table = getCatalogueItemBySlug("round-table-6ft");
    if (table === undefined) throw new Error("Missing canonical table");
    const other = createTableGroup(table.id, 4, 0, 0, 8);
    const otherTable = other.find((item) => item.catalogueItemId === table.id);
    if (otherTable === undefined) throw new Error("no second table");
    // Group (Ctrl G) puts both tables and all their chairs under one groupId.
    const grouped = [...usePlacementStore.getState().placedItems, ...other].map((item) => ({ ...item, groupId: "grouped-by-hand" }));
    usePlacementStore.setState({ placedItems: grouped });
    useSelectionStore.getState().selectMultiple(grouped.map((item) => item.id));
    press("Equal", { key: "+", shiftKey: true });
    const after = usePlacementStore.getState().placedItems;
    expect(after).toHaveLength(grouped.length + 2);
    expect(after.find((item) => item.id === otherTable.id)).toEqual(grouped.find((item) => item.id === otherTable.id));
    const near = (x: number): number => after.filter((item) => item.catalogueItemId !== table.id && Math.abs(item.x - x) < 2).length;
    expect(near(0)).toBe(9);
    expect(near(4)).toBe(9);
  });
});

/**
 * A carry in the hand is closed before a key's edit: the edit is a new undo step, which would make the carry's gesture
 * stale, and a stale carry is closed by the next move of the pointer without the set-back that a piece stored outside
 * the room is owed. The planner's close is the `cancelGesture` the scene hands the keymap; here it notes the layout as it
 * stood when it was called.
 */
describe("every key that edits closes a carry in the hand first", () => {
  const rows: readonly { readonly name: string; readonly press: () => KeyboardEvent }[] = [
    { name: "Q turns", press: () => press("KeyQ") },
    { name: "an arrow nudges", press: () => press("ArrowLeft") },
    { name: "Delete removes", press: () => press("Delete") },
    { name: "plus adds a seat", press: () => press("Equal", { key: "+", shiftKey: true }) },
    { name: "minus takes a seat away", press: () => press("Minus", { key: "-" }) },
    { name: "C clothes or bares the table", press: () => press("KeyC") },
    { name: "Ctrl G groups", press: () => press("KeyG", { ctrlKey: true }) },
    { name: "Ctrl Shift G ungroups", press: () => press("KeyG", { ctrlKey: true, shiftKey: true }) },
    { name: "Ctrl D duplicates", press: () => press("KeyD", { ctrlKey: true }) },
    { name: "Ctrl V pastes", press: () => press("KeyV", { ctrlKey: true }) },
  ];

  beforeEach(() => {
    resetEditingMemoryForTesting();
    setPlannerFeaturesForTesting({ editingKeys: true });
  });

  afterEach(() => {
    setPlannerFeaturesForTesting(null);
    resetEditingMemoryForTesting();
  });

  for (const row of rows) {
    it(`${row.name}: the carry is closed once, before anything is written`, () => {
      const closedOver: (readonly PlacedItem[])[] = [];
      cleanups.push(registerKeyBindings(selectionKeyBindings({
        invalidate: () => undefined,
        cancelGesture: () => { closedOver.push(usePlacementStore.getState().placedItems); },
        screenUp: SCREEN_UP_NORTH,
        pointerFloor: () => ({ x: 6, z: 3 }),
      })));
      useSelectionStore.getState().select(tableId);
      // Something copied, so that Ctrl V has a piece to set down.
      expect(copySelection()).toBe(true);
      const before = usePlacementStore.getState().placedItems;
      row.press();
      expect(closedOver).toHaveLength(1);
      expect(closedOver[0]).toBe(before);
    });
  }
});

/**
 * The carry's own line stays with the key's. The planner says one line at a time: a key that closes a carry which stood
 * outside the room sets it back and says so, and an edit's refusal posted a moment later would take that line's place,
 * leaving the person a table that jumped back and no word of why.
 */
describe("a key's line beside the line a closed carry said", () => {
  const SET_BACK = "Set back where it was. A piece cannot be set down outside the room's walls.";

  function bindClosingWithSetBack(): void {
    cleanups.push(registerKeyBindings(selectionKeyBindings({
      invalidate: () => undefined,
      cancelGesture: () => { postPlacementNotice(SET_BACK); },
      screenUp: SCREEN_UP_NORTH,
    })));
  }

  it("keeps the set-back line and says the key's own refusal after it, in the one line", () => {
    bindClosingWithSetBack();
    const table = getCatalogueItemBySlug("round-table-6ft");
    if (table === undefined) throw new Error("Missing canonical table");
    usePlacementStore.setState({ placedItems: [...usePlacementStore.getState().placedItems, ...createTableGroup(table.id, 4, 0, 0, 8)] });
    const before = usePlacementStore.getState().placedItems;
    useSelectionStore.getState().selectMultiple(before.map((item) => item.id));
    usePlacementNoticeStore.getState().dismiss();
    press("KeyG", { ctrlKey: true });
    expect(usePlacementStore.getState().placedItems).toBe(before);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(`${SET_BACK} ${TABLES_KEEP_THEIR_CHAIRS}`);
  });

  it("leaves the set-back line as it was when the key's edit says nothing", () => {
    bindClosingWithSetBack();
    useSelectionStore.getState().select(tableId);
    usePlacementNoticeStore.getState().dismiss();
    press("Equal", { key: "+", shiftKey: true });
    expect(usePlacementStore.getState().placedItems).toHaveLength(10);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(SET_BACK);
  });
});

/**
 * A key held down repeats, and the first press is the one that closed the carry. A repeat has no carry left to close,
 * and what it says of its own must not take the place of the line that press left.
 */
describe("a key held down beside the line a closed carry said", () => {
  const SET_BACK = "Set back where it was. A piece cannot be set down outside the room's walls.";
  /** The Grand Hall as its row stores it: the outline a save is judged on. */
  const GRAND_HALL: Space = {
    id: "s-gh", venueId: "v-th", name: "Grand Hall", slug: "grand-hall",
    widthM: "21.14", lengthM: "10.59", heightM: "6.70",
    floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
  };

  afterEach(() => {
    useEditorStore.setState({ space: null });
  });

  function notice(): string | null {
    return usePlacementNoticeStore.getState().notice?.text ?? null;
  }

  it("an arrow: the first press says the set-back beside the key's refusal, and each repeat says the same", () => {
    let carryOpen = true;
    cleanups.push(registerKeyBindings(selectionKeyBindings({
      invalidate: () => undefined,
      // A carry is closed once: a repeat finds none to close.
      cancelGesture: () => {
        if (!carryOpen) return;
        carryOpen = false;
        postPlacementNotice(SET_BACK);
      },
      screenUp: SCREEN_UP_NORTH,
    })));
    // A table stored past the hall's west wall, where no nudge west brings it back.
    useEditorStore.setState({ space: GRAND_HALL });
    const catalogue = getCatalogueItemBySlug("round-table-6ft");
    if (catalogue === undefined) throw new Error("Missing canonical table");
    const group = createTableGroup(catalogue.id, -13, 0, 0, 8);
    const table = group.find((item) => item.catalogueItemId === catalogue.id);
    if (table === undefined) throw new Error("Missing the table");
    usePlacementStore.setState({ placedItems: group, snapEnabled: false });
    useSelectionStore.getState().select(table.id);
    usePlacementNoticeStore.getState().dismiss();

    press("ArrowLeft");
    const line = `${SET_BACK} ${NOT_MOVED_OUTSIDE_ROOM}`;
    expect(notice()).toBe(line);
    press("ArrowLeft", { repeat: true });
    expect(notice()).toBe(line);
    press("ArrowLeft", { repeat: true });
    expect(notice()).toBe(line);

    // Another line has since taken the place: a repeat after that says its own line alone.
    postPlacementNotice("Another line.");
    press("ArrowLeft", { repeat: true });
    expect(notice()).toBe(NOT_MOVED_OUTSIDE_ROOM);
  });
});

describe("the tools", () => {
  it("D picks up the pen; Esc lets go of a stroke, then puts the pen down", () => {
    press("KeyD");
    expect(useToolStore.getState().activeTool).toBe("draw");
    useMarkupStore.getState().beginStroke({ x: 0, z: 0 });
    press("Escape");
    expect(useMarkupStore.getState().draftStroke).toBeNull();
    expect(useToolStore.getState().activeTool).toBe("draw");
    press("Escape");
    expect(useToolStore.getState().activeTool).toBe("select");
    press("KeyD");
    press("KeyD");
    expect(useToolStore.getState().activeTool).toBe("select");
  });

  it("M toggles Measure, and Shift M does not (it is the sound's)", () => {
    press("KeyM", { shiftKey: true });
    expect(useToolStore.getState().activeTool).toBe("select");
    press("KeyM");
    expect(useToolStore.getState().activeTool).toBe("measure");
    useMeasurementStore.getState().placePoint([1, 0, 1]);
    press("Escape");
    expect(useMeasurementStore.getState().pendingPoint).toBeNull();
    expect(useToolStore.getState().activeTool).toBe("measure");
    press("Escape");
    expect(useToolStore.getState().activeTool).toBe("select");
  });

  it("A and F take up Add and put it down; V puts the piece in hand down and goes back to selecting", () => {
    press("KeyA");
    expect(useToolStore.getState().activeTool).toBe("add");
    press("KeyF");
    expect(useToolStore.getState().activeTool).toBe("select");
    press("KeyA");
    press("KeyV");
    expect(useToolStore.getState().activeTool).toBe("select");
    press("KeyF");
    expect(useToolStore.getState().activeTool).toBe("add");
    useCatalogueStore.getState().selectItem("round-table-6ft");
    press("KeyV");
    expect(useCatalogueStore.getState().selectedItemId).toBeNull();
    expect(useToolStore.getState().activeTool).toBe("select");
  });

  it("in Walk, D and A walk: the tool keys stand aside", () => {
    useCockpitStore.getState().setWalkMode(true);
    press("KeyD");
    press("KeyA");
    expect(useToolStore.getState().activeTool).toBe("select");
  });

  it("Ctrl Z takes back the last stroke while drawing, not the last change to the layout", () => {
    press("KeyD");
    useMarkupStore.getState().beginStroke({ x: 0, z: 0 });
    useMarkupStore.getState().appendPoint({ x: 1, z: 1 });
    useMarkupStore.getState().commitStroke();
    const strokes = useMarkupStore.getState().strokes.length;
    expect(strokes).toBeGreaterThan(0);
    press("KeyZ", { ctrlKey: true });
    expect(useMarkupStore.getState().strokes.length).toBe(strokes - 1);
  });
});

describe("Escape, one layer at a time", () => {
  it("puts down the piece in hand, then clears the selection", () => {
    useSelectionStore.getState().select(tableId);
    useCatalogueStore.getState().selectItem("round-table-6ft");
    press("Escape");
    expect(useCatalogueStore.getState().selectedItemId).toBeNull();
    expect(useSelectionStore.getState().selectedIds.size).toBe(1);
    press("Escape");
    expect(useSelectionStore.getState().selectedIds.size).toBe(0);
  });

  it("never leaves Walk", () => {
    useCockpitStore.getState().setWalkMode(true);
    press("Escape");
    expect(useCockpitStore.getState().walkMode).toBe(true);
  });
});
