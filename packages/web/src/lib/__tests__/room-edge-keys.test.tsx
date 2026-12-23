import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TRADES_HALL_ROOMS, TRADES_HALL_ROOM_FLOORS, placementsOutsideFloor, storedMillimetres, type FloorPlanPoint } from "@omnitwin/types";
import type { Space } from "../../api/spaces.js";
import { SelectedFurnitureInspector } from "../../components/editor/cockpit/SelectedFurnitureInspector.js";
import { getCatalogueItem, getCatalogueItemBySlug } from "../catalogue.js";
import { computeRotatedFootprint, createPlacedItem, isWithinRoomBounds, type PlacedItem } from "../placement.js";
import { MOVE_CLEAR_REACH_M, moveDoorBlockersClear } from "../door-clear-actions.js";
import { GRAND_HALL_DOOR_CLEAR_SPACES } from "../door-clear-spaces.js";
import { doorSlideForPieces } from "../keep-doors-clear.js";
import { useDoorClearSpaceStore } from "../../stores/door-clear-space-store.js";
import { changeSeatsAtSelectedTables, nudgeSelection, turnSelection, turnedAboutTheirTables } from "../planner-keymap.js";
import { answerChairQuestion } from "../chair-question.js";
import { registerStoreStock, stockIdentity } from "../card-stock.js";
import { NO_PIER_RUNS, plannerRoomOf, type PlannerRoomDimensions } from "../room-floor.js";
import { createTableGroup } from "../table-group.js";
import { useChairDialogStore } from "../../stores/chair-dialog-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { usePlacementNoticeStore } from "../../stores/placement-notice-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useRoomDimensionsStore } from "../../stores/room-dimensions-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";

// ---------------------------------------------------------------------------
// The keys and the inspector keep a piece in the room, in every Trades Hall
// room: arrow nudges stop at the walls and slide along them, a typed X or Z
// past a wall takes the piece to it, and a turn that would swing a chair out
// of the room is not made. "In the room" is the API's rule for a save (the
// centre on the stored outline, @omnitwin/types placementsOutsideFloor) and
// the planner's own for a footprint on the walls it draws.
// ---------------------------------------------------------------------------

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function catalogueId(slug: string): string {
  const item = getCatalogueItemBySlug(slug);
  if (item === undefined) throw new Error(`Missing catalogue fixture ${slug}`);
  return item.id;
}

interface Room {
  readonly name: string;
  readonly space: Space;
  /** The walls the planner draws, as its room store holds them. */
  readonly walls: PlannerRoomDimensions;
}

function roomOf(name: string, slug: string, outline: readonly FloorPlanPoint[], walls: PlannerRoomDimensions): Room {
  return { name, walls, space: { id: `s-${slug}`, venueId: "v-th", name, slug, widthM: "1", lengthM: "1", heightM: "4", floorPlanOutline: [...outline] } };
}

const ROOMS: readonly Room[] = [
  // The Grand Hall's walls are drawn at the scan's 21.135 m; its row stores 21.14 m.
  roomOf("Grand Hall", "grand-hall", TRADES_HALL_ROOMS[0].floorPlanOutline, { width: 21.135, length: 10.59, height: 6.7 }),
  ...(["saloon", "reception-room", "robert-adam-room"] as const).map((slug) => {
    const { outline } = TRADES_HALL_ROOM_FLOORS[slug];
    return roomOf(slug, slug, outline, plannerRoomOf(outline.map(({ x, y }) => [x, y] as const), 4, NO_PIER_RUNS));
  }),
];

const HALL: Room = ROOMS[0] ?? roomOf("Grand Hall", "grand-hall", TRADES_HALL_ROOMS[0].floorPlanOutline, { width: 21.135, length: 10.59, height: 6.7 });

function openRoom(room: Room): void {
  useRoomDimensionsStore.getState().setDimensions(room.walls);
  useEditorStore.setState({ space: room.space });
}

/** The pieces that stand outside the room: through its walls, or where a save of them would be refused. */
function outside(room: Room): readonly string[] {
  const placed = usePlacementStore.getState().placedItems;
  const refused = new Set(placementsOutsideFloor(placed.map((piece) => ({ positionX: piece.x, positionZ: piece.z })), room.space.floorPlanOutline).map(({ index }) => index));
  return placed.flatMap((piece, index) => {
    const item = getCatalogueItem(piece.catalogueItemId);
    const through = item !== undefined && !isWithinRoomBounds(piece.x, piece.z, item, piece.rotationY, room.walls, piece.scale);
    return refused.has(index) || through ? [`${room.name}: ${piece.id} at ${piece.x.toFixed(3)}, ${piece.z.toFixed(3)}`] : [];
  });
}

/** A table of `chairs` set at a random spot where it stands wholly in the room. */
function setTableInRoom(room: Room, slug: string, chairs: number, next: () => number): PlacedItem {
  const xs = room.space.floorPlanOutline.map((point) => point.x);
  const zs = room.space.floorPlanOutline.map((point) => point.y);
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const x = Math.min(...xs) + next() * (Math.max(...xs) - Math.min(...xs));
    const z = Math.min(...zs) + next() * (Math.max(...zs) - Math.min(...zs));
    const group = createTableGroup(catalogueId(slug), x, z, 0, chairs);
    usePlacementStore.setState({ placedItems: group, snapEnabled: false });
    if (outside(room).length > 0) continue;
    const [table] = group;
    if (table === undefined) break;
    useSelectionStore.getState().select(table.id);
    return table;
  }
  throw new Error(`No spot in ${room.name} holds the table`);
}

beforeEach(() => {
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  useSelectionStore.getState().clearSelection();
  usePlacementNoticeStore.getState().dismiss();
});

afterEach(() => {
  cleanup();
  useChairDialogStore.getState().clearDialog();
  useDoorClearSpaceStore.getState().setRoomSpaces(null);
  useEditorStore.getState().reset();
  usePlacementStore.setState({ placedItems: [] });
  useRoomDimensionsStore.getState().setDimensions({ width: 21.135, length: 10.59, height: 6.7 });
});

describe("arrow nudges in every Trades Hall room", () => {
  for (const room of ROOMS) {
    it(`never leave a piece outside the ${room.name}: they stop at its walls and slide along them`, () => {
      openRoom(room);
      const next = seeded(20_261_216 + room.name.length);
      for (let round = 0; round < 6; round += 1) {
        const table = setTableInRoom(room, round % 2 === 0 ? "round-table-6ft" : "trestle-6ft", round % 3 === 0 ? 0 : 6, next);
        // Mostly one way, toward a wall, with a sideways wander: a person walking a table across the room by the keys.
        const heading = next() * Math.PI * 2;
        let moves = 0;
        for (let press = 0; press < 40; press += 1) {
          const wander = heading + (next() - 0.5) * 1.2;
          const metres = [0.01, 0.1, 1, 2.5][Math.floor(next() * 4)] ?? 0.1;
          const before = usePlacementStore.getState().placedItems.find((piece) => piece.id === table.id);
          nudgeSelection({ x: Math.cos(wander), z: Math.sin(wander) }, metres);
          const after = usePlacementStore.getState().placedItems.find((piece) => piece.id === table.id);
          if (before?.x !== after?.x || before?.z !== after?.z) moves += 1;
          expect(outside(room)).toEqual([]);
        }
        // It went somewhere: the keys moved it, and the walls stopped it.
        expect(moves).toBeGreaterThanOrEqual(3);
        // Nothing stood outside, so no nudge was refused.
        expect(usePlacementNoticeStore.getState().notice).toBeNull();
      }
    });
  }
});

describe("a position typed in the inspector", () => {
  function typeIn(label: string, value: string): void {
    const control = screen.getByRole("spinbutton", { name: label });
    fireEvent.change(control, { target: { value } });
    fireEvent.blur(control);
  }

  it("past a wall of the Grand Hall takes the table and its chairs to the wall, and one inside lands where typed", () => {
    const hall = HALL;
    openRoom(hall);
    const group = createTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 8);
    const [table] = group;
    if (table === undefined) throw new Error("Missing the table");
    usePlacementStore.setState({ placedItems: group, snapEnabled: false });
    useSelectionStore.getState().select(table.id);
    render(<SelectedFurnitureInspector />);
    typeIn("X (m)", "-15");
    expect(outside(hall)).toEqual([]);
    const west = Math.min(...usePlacementStore.getState().placedItems.map((piece) => {
      const item = getCatalogueItem(piece.catalogueItemId);
      return item === undefined ? Infinity : piece.x - computeRotatedFootprint(item, piece.rotationY, piece.scale).halfW;
    }));
    // Flush against the west wall, as the planner draws it: 21.135 m across.
    expect(west + 21.135 / 2).toBeLessThan(0.05);
    typeIn("Z (m)", "9");
    expect(outside(hall)).toEqual([]);
    typeIn("X (m)", "-3.25");
    typeIn("Z (m)", "0.5");
    const placed = usePlacementStore.getState().placedItems.find((piece) => piece.id === table.id);
    expect(placed?.x).toBeCloseTo(-3.25, 9);
    expect(placed?.z).toBeCloseTo(0.5, 9);
  });

  /** What the field says now. */
  function fieldSays(label: string): string {
    const control = screen.getByRole("spinbutton", { name: label });
    if (!(control instanceof HTMLInputElement)) throw new Error("The field is no input");
    return control.value;
  }

  it("past a wall the piece already stands against: the field says where it stands, and the line says the number was changed", () => {
    openRoom(HALL);
    const round = createPlacedItem(catalogueId("round-table-6ft"), 0, 0);
    usePlacementStore.setState({ placedItems: [round], snapEnabled: false });
    useSelectionStore.getState().select(round.id);
    render(<SelectedFurnitureInspector />);
    typeIn("X (m)", "-15");
    const atWall = usePlacementStore.getState().placedItems[0]?.x ?? Number.NaN;
    expect(fieldSays("X (m)")).toBe(String(Number(atWall.toFixed(3))));
    usePlacementNoticeStore.getState().dismiss();
    // A second number past the wall: the table cannot go further, and the field must not keep the typed number.
    typeIn("X (m)", "-12");
    const after = usePlacementStore.getState().placedItems[0]?.x ?? Number.NaN;
    expect(after).toBeCloseTo(atWall, 6);
    expect(fieldSays("X (m)")).toBe(String(Number(after.toFixed(3))));
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(`Stopped at the room's wall: X is ${Number(after.toFixed(3)).toFixed(3).replace("-", "\u2212")} m.`);
  });

  it("refused for a piece standing outside the room: the field says where it still stands", () => {
    openRoom(HALL);
    // Stored before the hall's outline was what it is: its centre past the west wall.
    const chair = createPlacedItem(catalogueId("banquet-chair"), -10.8, 0);
    usePlacementStore.setState({ placedItems: [chair], snapEnabled: false });
    useSelectionStore.getState().select(chair.id);
    render(<SelectedFurnitureInspector />);
    typeIn("X (m)", "-11.5");
    expect(usePlacementStore.getState().placedItems[0]?.x).toBeCloseTo(-10.8, 9);
    expect(fieldSays("X (m)")).toBe("-10.8");
    expect(usePlacementNoticeStore.getState().notice?.text).toBe("Not moved: it would still stand outside the room's walls.");
  });
});

describe("a turn of a table with its chairs beside a wall", () => {
  it("that would swing a chair out of the room is not made, and the line says why; one that keeps them in is made", () => {
    const hall = HALL;
    openRoom(hall);
    const trestle = catalogueId("trestle-6ft");
    let swings = 0;
    for (const side of [-1, 1]) {
      for (const along of ["x", "z"] as const) {
        // A trestle with its chairs, set as near the wall as it stands wholly in the room.
        let placed: readonly PlacedItem[] = [];
        for (let gap = 0; gap < 3; gap += 0.005) {
          const line = along === "x" ? 21.135 / 2 : 10.59 / 2;
          const centre = side * (line - gap);
          const group = createTableGroup(trestle, along === "x" ? centre : 0, along === "x" ? 0 : centre, 0, 8);
          usePlacementStore.setState({ placedItems: group, snapEnabled: false });
          if (outside(hall).length === 0) {
            placed = group;
            break;
          }
        }
        const [table] = placed;
        if (table === undefined) throw new Error("No spot by the wall holds the trestle");
        useSelectionStore.getState().select(table.id);
        usePlacementNoticeStore.getState().dismiss();
        const turned = turnedAboutTheirTables(placed, new Set([table.id]), Math.PI / 2);
        const wouldLeave = placementsOutsideFloor([...turned.values()].map((pose) => ({ positionX: pose.x, positionZ: pose.z })), hall.space.floorPlanOutline).length > 0;
        turnSelection(Math.PI / 2);
        const refused = placementsOutsideFloor(usePlacementStore.getState().placedItems.map((piece) => ({ positionX: piece.x, positionZ: piece.z })), hall.space.floorPlanOutline);
        expect(refused).toEqual([]);
        if (wouldLeave) {
          swings += 1;
          expect(usePlacementStore.getState().placedItems).toEqual(placed);
          expect(usePlacementNoticeStore.getState().notice?.text).toBe("Not turned: a piece would stand outside the room's walls.");
        } else {
          expect(usePlacementStore.getState().placedItems.find((piece) => piece.id === table.id)?.rotationY).toBeCloseTo(Math.PI / 2, 9);
        }
      }
    }
    // The fixture holds a turn that would swing a chair out: otherwise this case shows nothing.
    expect(swings).toBeGreaterThan(0);
  });
});

describe("the + and - keys and the chair dialog beside a wall", () => {
  const NOT_SEATED = "Seats not changed at Table 4: a chair would stand outside the room's walls.";

  /** The table of a group, named, so the line that names it is the same whatever the numbering switch says. */
  function named(group: readonly PlacedItem[], label: string): readonly PlacedItem[] {
    return group.map((piece, index) => (index === 0 ? { ...piece, label } : piece));
  }

  /** The pieces a save would refuse for standing outside the room: the API's own rule, on each piece's centre. */
  function refusedBySave(room: Room): readonly string[] {
    const placed = usePlacementStore.getState().placedItems;
    return placementsOutsideFloor(placed.map((piece) => ({ positionX: piece.x, positionZ: piece.z })), room.space.floorPlanOutline)
      .map(({ index }) => placed[index]?.id ?? "unknown");
  }

  /** A 6 ft round with one chair, selected, and walked west by the keys until the wall stops it. */
  function roundAtTheWestWall(): PlacedItem {
    openRoom(HALL);
    const group = named(createTableGroup(catalogueId("round-table-6ft"), -3, 0, 0, 1), "Table 4");
    const [table] = group;
    if (table === undefined) throw new Error("Missing the table");
    usePlacementStore.setState({ placedItems: group, snapEnabled: false });
    useSelectionStore.getState().select(table.id);
    for (let press = 0; press < 6; press += 1) nudgeSelection({ x: -1, z: 0 }, 2.5);
    usePlacementNoticeStore.getState().dismiss();
    const stopped = usePlacementStore.getState().placedItems.find((piece) => piece.id === table.id);
    // Its west edge a millimetre inside the wall the planner draws: 21.135 m across, the table 1.83 m.
    expect(stopped?.x).toBeCloseTo(-21.135 / 2 + 0.001 + 1.83 / 2, 3);
    return table;
  }

  it("never add a chair where a save would refuse it, and say why; a chair that stays inside is added, and one fewer is taken away", () => {
    const table = roundAtTheWestWall();
    // One chair more: its two chairs stand north and south of the table, in the room.
    expect(changeSeatsAtSelectedTables(1)).toBe(true);
    expect(usePlacementStore.getState().placedItems).toHaveLength(3);
    expect(refusedBySave(HALL)).toEqual([]);
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
    // A third would stand round the table at a third of the way: one of its chairs about 0.17 m past the stored wall.
    const before = usePlacementStore.getState().placedItems;
    expect(changeSeatsAtSelectedTables(1)).toBe(true);
    expect(refusedBySave(HALL)).toEqual([]);
    expect(usePlacementStore.getState().placedItems).toBe(before);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(NOT_SEATED);
    // One fewer is made at the wall.
    usePlacementNoticeStore.getState().dismiss();
    expect(changeSeatsAtSelectedTables(-1)).toBe(true);
    expect(usePlacementStore.getState().placedItems).toHaveLength(2);
    expect(refusedBySave(HALL)).toEqual([]);
    // Taken away from the wall, the same press is made.
    for (let press = 0; press < 3; press += 1) nudgeSelection({ x: 1, z: 0 }, 2.5);
    expect(changeSeatsAtSelectedTables(1)).toBe(true);
    expect(usePlacementStore.getState().placedItems.filter((piece) => piece.id !== table.id)).toHaveLength(2);
    expect(changeSeatsAtSelectedTables(1)).toBe(true);
    expect(usePlacementStore.getState().placedItems.filter((piece) => piece.id !== table.id)).toHaveLength(3);
    expect(refusedBySave(HALL)).toEqual([]);
  });

  it("with two tables selected, one at the wall and one free: the free one takes its chair, and the line names the table left as it was and says the other changed", () => {
    const atTheWall = roundAtTheWestWall();
    const free = named(createTableGroup(catalogueId("round-table-6ft"), 3, 2, 0, 1), "Table 7");
    const [freeTable] = free;
    if (freeTable === undefined) throw new Error("Missing the free table");
    usePlacementStore.setState({ placedItems: [...usePlacementStore.getState().placedItems, ...free], snapEnabled: false });
    useSelectionStore.getState().selectMultiple([atTheWall.id, freeTable.id]);
    const chairsAt = (table: PlacedItem): number => usePlacementStore.getState().placedItems.filter((piece) => piece.groupId === table.groupId && piece.id !== table.id).length;
    // One chair more at both: the wall's table takes its second, as it does alone.
    expect(changeSeatsAtSelectedTables(1)).toBe(true);
    expect(chairsAt(atTheWall)).toBe(2);
    expect(chairsAt(freeTable)).toBe(2);
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
    // A third: the wall's table would put one past the stored wall and is left as it is; the free table takes it.
    expect(changeSeatsAtSelectedTables(1)).toBe(true);
    expect(chairsAt(atTheWall)).toBe(2);
    expect(chairsAt(freeTable)).toBe(3);
    expect(refusedBySave(HALL)).toEqual([]);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe("Seats changed at Table 7. Seats not changed at Table 4: a chair would stand outside the room's walls.");
  });

  describe("and the store's stock", () => {
    let unregister: () => void = () => undefined;
    afterEach(() => {
      unregister();
      unregister = () => undefined;
    });

    /** The chair the tables are seated with, and the stock identity the store counts it under. */
    function chairKind(): { readonly identity: string; readonly name: string } {
      const chair = usePlacementStore.getState().placedItems.find((piece) => getCatalogueItem(piece.catalogueItemId)?.category === "chair");
      if (chair === undefined) throw new Error("No chair on the floor");
      const identity = stockIdentity(chair.catalogueItemId);
      return { identity, name: getCatalogueItem(identity)?.name ?? "This piece" };
    }

    /** Table 4 at the west wall with two chairs, which a third would put past the wall, and a free table beside it for each name given. */
    function wallTableAndFreeTables(frees: readonly { readonly label: string; readonly z: number }[]): readonly PlacedItem[] {
      const atTheWall = roundAtTheWestWall();
      // One chair more, in the room: the next press is the one the wall refuses.
      expect(changeSeatsAtSelectedTables(1)).toBe(true);
      expect(usePlacementNoticeStore.getState().notice).toBeNull();
      const tables = [atTheWall];
      for (const free of frees) {
        const group = named(createTableGroup(catalogueId("round-table-6ft"), 3, free.z, 0, 1), free.label);
        usePlacementStore.setState({ placedItems: [...usePlacementStore.getState().placedItems, ...group], snapEnabled: false });
        const [table] = group;
        if (table === undefined) throw new Error("Missing the free table");
        tables.push(table);
      }
      useSelectionStore.getState().selectMultiple(tables.map((table) => table.id));
      usePlacementNoticeStore.getState().dismiss();
      return tables;
    }

    it("with one table held by the walls and another by the stock, the line names the table that changed, the one the walls held and the one the stock held", () => {
      wallTableAndFreeTables([{ label: "Table 7", z: 2 }, { label: "Table 9", z: -2 }]);
      const { identity, name } = chairKind();
      // Four chairs stand (two at Table 4, one at each of the others): the store has one more than that.
      const stock = new Map([[identity, 5]]);
      unregister = registerStoreStock(() => stock);
      expect(changeSeatsAtSelectedTables(1)).toBe(true);
      // Table 7 takes the fifth chair; Table 9 would need a sixth; Table 4 is held by the wall before the stock is asked.
      expect(usePlacementNoticeStore.getState().notice?.text).toBe(
        `Seats changed at Table 7. Seats not changed at Table 4: a chair would stand outside the room's walls. Seats not changed at Table 9. ${name}: 5 in store, this needs 6.`,
      );
    });

    it("with no table changed, the line still names the one the walls held and the one the stock held", () => {
      wallTableAndFreeTables([{ label: "Table 9", z: -2 }]);
      const { identity, name } = chairKind();
      // Three chairs stand (two at Table 4, one at Table 9): the store has no more.
      const stock = new Map([[identity, 3]]);
      unregister = registerStoreStock(() => stock);
      expect(changeSeatsAtSelectedTables(1)).toBe(true);
      expect(usePlacementNoticeStore.getState().notice?.text).toBe(
        `Seats not changed at Table 4: a chair would stand outside the room's walls. Seats not changed at Table 9. ${name}: 3 in store, this needs 4.`,
      );
    });
  });

  it("the chair dialog, asked for seats that would stand past the wall, changes nothing and says why", () => {
    const table = roundAtTheWestWall();
    const standing = usePlacementStore.getState().placedItems.find((piece) => piece.id === table.id);
    if (standing === undefined) throw new Error("The table is gone");
    const before = usePlacementStore.getState().placedItems;
    useChairDialogStore.getState().showDialog({ catalogueItemId: standing.catalogueItemId, x: standing.x, z: standing.z, rotationY: 0, tableShape: "round" }, table.id);
    answerChairQuestion(3);
    expect(refusedBySave(HALL)).toEqual([]);
    expect(usePlacementStore.getState().placedItems).toBe(before);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(NOT_SEATED);
    expect(useChairDialogStore.getState().pending).toBeNull();
  });
});

describe("a door's \"Move it clear\"", () => {
  it("counts a door clear only when the piece is out of it, and says so when the room's walls stop it short", () => {
    // The hall's walls at the door cases' 21 x 10.5 m, with its doors' surveyed clear spaces, and a chair in front
    // of the end door, as those cases set it; no grid, so the slide is the least that clears the door.
    useRoomDimensionsStore.getState().setDimensions({ width: 21, length: 10.5, height: 7 });
    useDoorClearSpaceStore.getState().setRoomSpaces(GRAND_HALL_DOOR_CLEAR_SPACES);
    const chair = createPlacedItem(catalogueId("burgess-turini-18-3"), 8.8, 4.8, 0);
    usePlacementStore.setState({ placedItems: [chair], snapEnabled: false });
    const slide = doorSlideForPieces([chair], [chair], { spaces: GRAND_HALL_DOOR_CLEAR_SPACES, roomWidthM: 21, roomLengthM: 10.5 }, null, {
      avoidOthers: "require", maxDistanceM: MOVE_CLEAR_REACH_M,
    });
    if (slide.kind !== "slide") throw new Error("The chair before the end door has nowhere to go");
    // A stored outline whose edge stands a tenth of the way from where the chair is to where the slide would set
    // it: the room as the API holds it is less than the walls the slide is planned in, and stops the chair while
    // it is still in front of the door.
    const alongX = Math.abs(slide.dx) >= Math.abs(slide.dz);
    const edge = alongX ? chair.x + slide.dx / 10 : chair.z + slide.dz / 10;
    const minX = alongX && slide.dx < 0 ? edge : -10.5;
    const maxX = alongX && slide.dx > 0 ? edge : 10.5;
    const minZ = !alongX && slide.dz < 0 ? edge : -5.25;
    const maxZ = !alongX && slide.dz > 0 ? edge : 5.25;
    const outline = [{ x: minX, y: minZ }, { x: maxX, y: minZ }, { x: maxX, y: maxZ }, { x: minX, y: maxZ }];
    useEditorStore.setState({ space: { ...HALL.space, floorPlanOutline: outline } });
    const before = usePlacementStore.getState().placedItems;
    let writes = 0;
    const stopListening = usePlacementStore.subscribe(() => { writes += 1; });
    expect(moveDoorBlockersClear()).toBe(0);
    stopListening();
    // A move that clears no door is no move: the layout is not written at all, so the chair keeps its numbers to the
    // last bit and no step is left for undo, nor a change for the next save.
    expect(writes).toBe(0);
    expect(usePlacementStore.getState().placedItems).toBe(before);
    const [stood] = usePlacementStore.getState().placedItems;
    if (stood === undefined) throw new Error("The chair is gone");
    expect(stood).toBe(chair);
    expect(placementsOutsideFloor([{ positionX: stood.x, positionZ: stood.z }], outline)).toEqual([]);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe("The room's walls stop a piece short of clearing the end door.");
  });
});

describe("a piece turned beside a wall", () => {
  /** Where a save's answer puts it back: the millimetre the API stores, read back. */
  function asStored(value: number): number {
    const millimetres = storedMillimetres(value);
    if (millimetres === null) throw new Error("A position no save could store");
    return millimetres / 1000;
  }

  it("stops a millimetre inside the wall at every turn, so the save's rounded answer is never marked through it", () => {
    const hall = HALL;
    openRoom(hall);
    const trestle = getCatalogueItemBySlug("trestle-6ft");
    if (trestle === undefined) throw new Error("Missing the trestle");
    const through: string[] = [];
    for (let degrees = 1; degrees <= 89; degrees += 1) {
      useSelectionStore.getState().clearSelection();
      const piece = createPlacedItem(trestle.id, -5, 0, (degrees * Math.PI) / 180);
      usePlacementStore.setState({ placedItems: [piece], snapEnabled: false });
      useSelectionStore.getState().select(piece.id);
      for (let press = 0; press < 4; press += 1) nudgeSelection({ x: -1, z: 0 }, 2.5);
      const [stood] = usePlacementStore.getState().placedItems;
      if (stood === undefined) throw new Error("The trestle is gone");
      const x = asStored(stood.x);
      const z = asStored(stood.z);
      if (!isWithinRoomBounds(x, z, trestle, stood.rotationY, hall.walls, stood.scale)) through.push(`${String(degrees)} degrees at ${stood.x.toFixed(4)}`);
    }
    expect(through).toEqual([]);
  });
});
