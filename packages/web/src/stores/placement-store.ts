import { create } from "zustand";
import type { PlacedItem, TableClothStyle, TableSettingStyle } from "../lib/placement.js";
import { cutToLength } from "../lib/whole-characters.js";
import {
  createPlacedItem,
  generatePlacedId,
  snapPositionToGrid,
  getGroupMemberIds,
  expandIdsToGroupMembers,
  snapToPlatformEdge,
  computeSurfaceHeight,
  snapToWallEdge,
  getPlacementViolations,
  withTableNumbers,
  computeRotatedFootprint,
} from "../lib/placement.js";
import { plannerFeatureEnabled } from "../lib/planner-features.js";
import { DANCE_FLOOR_PANELS, cardIsWholeSet, placesAsCard, resizeDanceFloor, type ResizeAnchor } from "../lib/setup-cards.js";
import { getCatalogueItem, isAtMaxCount, type CatalogueItem } from "../lib/catalogue.js";
import { createTableGroup, diningTablesAmong, rearrangeTableGroup, tableGroupChairFootprint, ungroupedKeepingTables } from "../lib/table-group.js";
import {
  FILL_AISLE_RULE,
  fillOverReceipt,
  planBanquetFill,
  planRoomFill,
  planTheatreFill,
  plannerChairSupply,
  refillPieces,
  type BanquetFillPlan,
  type RoomExit,
  type TheatreFillPlan,
} from "../lib/auto-fill.js";
import { applySeatShortfallFix, type SeatShortfallFixResult } from "../lib/seat-shortfall.js";
import { capReachedFor, capReachedLine } from "../lib/placement-cap.js";
import {
  currentCarriedNoteIds,
  currentHeldNoteIds,
  danceFloorNotResizedLine,
  heldNotePieceNamed,
  heldNotePieceToName,
  namesNoPiece,
  noSeatRemovedLine,
  nothingClearedLine,
  nothingFilledLine,
  noteStillSavingLine,
  nothingRemovedLine,
  nothingReplacedLine,
  stayedForNotesLine,
} from "../lib/guest-plan-notes.js";
import { describePieces } from "../lib/editor-save-status.js";
import type { ChangedPiece } from "../lib/layout-change-summary.js";
import { postPlacementNotice } from "./placement-notice-store.js";
import { currentStoreStock, storeShortfallBetween, storeShortfallWords } from "../lib/card-stock.js";
import { toRealWorld, toRenderSpace } from "../constants/scale.js";
import { useRoomDimensionsStore } from "./room-dimensions-store.js";
import { useCatalogueStore } from "./catalogue-store.js";
import { createGhostWorld, judgeGhost, refusalChip } from "../lib/ghost-truth.js";
import { snapToFurnitureAlignment } from "../lib/snap-guide.js";
import { chairBrushOnFloor, computeChairBrushSummary, type ChairBrushOnFloor, type ChairBrushPoint } from "../lib/chair-brush.js";
import {
  canApplyTableLinenToItem,
  isDiningTableItem,
} from "../lib/furniture-semantics.js";
import {
  isSceneFurniturePlacement,
  isTableDressingApplicator,
} from "../lib/table-dressing.js";
import { isLayoutTimelineMutationLocked } from "../lib/layout-timeline-preview-lock.js";
import { doorKeepOuts, keptClearLine, type DoorClearSpace } from "../lib/door-clear-spaces.js";
import { doorsBlockedBy } from "../lib/keep-doors-clear.js";
import type { LayoutRect } from "../lib/auto-layout.js";
import { useDoorClearSpaceStore } from "./door-clear-space-store.js";
import { piecesLabel } from "../lib/pieces-label.js";
import { keepInRoom, roomEdgeOf, saveKeeps, type RoomEdge, type RoomMove } from "../lib/room-edge.js";
import { useEditorStore } from "./editor-store.js";

/**
 * The open room's edge (lib/room-edge): the floor the room store holds, and
 * the outline the open space's saves are judged on.
 */
export function currentRoomEdge(): RoomEdge {
  return roomEdgeOf(useRoomDimensionsStore.getState().dimensions, useEditorStore.getState().space?.floorPlanOutline ?? null);
}

/** No move, nothing held: a move that cannot be made now (the layout held still, nothing chosen). */
const NO_MOVE: RoomMove = { dx: 0, dz: 0, held: false };

/** A table whose seats the store's stock would not stretch to, with the store's own words for the piece it is short of. */
export interface SeatsHeldByStock {
  readonly table: ChangedPiece;
  readonly words: string;
}

/**
 * Said when a change of seats leaves a table as it was: a chair would stand where a save would refuse it, or the store
 * has no more of the chair. The tables are named as the planner names a piece anywhere ("Table 4", "Tables 3 and 9",
 * "a table"), and one line says all of it, which tables changed and which were left, and why each was:
 * "Seats changed at Table 7. Seats not changed at Table 4: a chair would stand outside the room's walls. Seats not
 * changed at Table 9. Velvet Banquet Chair: 40 in store, this needs 41." The store's words are its own, said as
 * they are said alone, after the tables they hold; tables held for the same words are named together.
 */
export function seatsNotChangedLine(
  heldByWalls: readonly ChangedPiece[],
  changed: readonly ChangedPiece[],
  heldByStock: readonly SeatsHeldByStock[] = [],
): string {
  const sentences: string[] = [];
  if (changed.length > 0) sentences.push(`Seats changed at ${describePieces(changed)}.`);
  if (heldByWalls.length > 0) sentences.push(`Seats not changed at ${describePieces(heldByWalls)}: a chair would stand outside the room's walls.`);
  const wordsInTheOrderTold = [...new Set(heldByStock.map((held) => held.words))];
  for (const words of wordsInTheOrderTold) {
    const tables = heldByStock.filter((held) => held.words === words).map((held) => held.table);
    sentences.push(`Seats not changed at ${describePieces(tables)}. ${words}.`);
  }
  return sentences.join(" ");
}

/**
 * Whether re-seating a table would put a piece where a save refuses it (lib/room-edge saveKeeps): a chair new to the
 * layout, or one that moves, with its centre off the room's stored outline. The chairs are set round the table afresh,
 * so one can come to stand past a wall that the table was set beside. A piece that stays where it stands is not
 * judged, as a save does not judge it.
 */
function seatsLeaveRoom(edge: RoomEdge, before: readonly PlacedItem[], after: readonly PlacedItem[]): boolean {
  const standing = new Map(before.map((piece) => [piece.id, piece]));
  return after.some((piece) => {
    const was = standing.get(piece.id);
    if (was !== undefined && was.x === piece.x && was.z === piece.z) return false;
    return !saveKeeps(edge, piece.x, piece.z);
  });
}

// ---------------------------------------------------------------------------
// Placement store — manages placed furniture and ghost state. Undo/redo for
// placement changes lives on the editor-store history timeline; EditorBridge
// mirrors placedItems into editor objects (and back on undo).
//
// Doors (Blake, 28 Oct 2026, revising 27 Oct's "Keep them clear
// automatically": "keep firedoors clean. let people place tables within the
// red zone but have a warning on it (an aesthetic warning of some kind, not
// something annoying or makes it look bad)"): the automatic layouts (Fill,
// the seat shortfall, the chair brush) keep the open room's door clear
// spaces; a piece placed by hand stands where it was put, and the floor and
// DoorClearNotice say quietly that it is in front of a door.
// ---------------------------------------------------------------------------

/** The open room's door clear spaces as the layout engines' keep-outs; none when its doors are not recorded. */
function roomDoorKeepOuts(): readonly LayoutRect[] {
  return doorKeepOuts(useDoorClearSpaceStore.getState().spaces);
}

function candidateSurfaceHeight(
  catalogueItemId: string,
  x: number,
  z: number,
  placedItems: readonly PlacedItem[],
  excludeIds: ReadonlySet<string>,
): number {
  const candidate = getCatalogueItem(catalogueItemId);
  if (candidate === undefined) return 0;
  return computeSurfaceHeight(x, z, candidate, placedItems, excludeIds);
}

/** A table's chairs to be set to `seats`. */
export interface SeatChange {
  readonly tableId: string;
  readonly seats: number;
}

export interface PlacementState {
  /** All placed furniture items. */
  readonly placedItems: readonly PlacedItem[];
  /** Render-space position of the ghost cursor. Null when not placing. */
  readonly ghostPosition: readonly [number, number, number] | null;
  /** Ghost rotation around Y axis in radians. */
  readonly ghostRotation: number;
  /** Whether the current ghost position is valid for placement. */
  readonly ghostValid: boolean;
  /** Human-readable reason the ghost position is invalid, or null if valid. */
  readonly ghostInvalidReason: string | null;
  /** Snap-to-grid enabled (default true). */
  readonly snapEnabled: boolean;

  /**
   * Place the currently selected catalogue item at the ghost position. In a centred rectangle the
   * spot is taken through the grid and the snaps again; on a room's own floor (lib/room-floor) the
   * piece stands exactly where it is handed.
   */
  readonly placeItem: (catalogueItemId: string, x: number, z: number, rotationY?: number) => void;
  /** Place a row or block of chairs from a drag brush. Returns newly placed IDs. */
  readonly placeChairBrush: (
    catalogueItemId: string,
    startX: number,
    startZ: number,
    endX: number,
    endZ: number,
    rotationY?: number,
  ) => readonly string[];
  /** Remove a placed item by ID. */
  readonly removeItem: (id: string) => void;
  /** Remove multiple placed items by ID. */
  readonly removeItems: (ids: ReadonlySet<string>) => void;
  /** Update a placed item's position (for drag-move). */
  readonly moveItem: (id: string, x: number, z: number) => void;
  /** Update a placed item's rotation. */
  readonly rotateItem: (id: string, rotationY: number) => void;
  /** Set several items' rotations in one batch (rotate tool, scrub). */
  readonly rotateItemsTo: (rotations: ReadonlyMap<string, number>) => void;
  /** Set several items' uniform scales in one batch (scale tool, scrub). */
  readonly scaleItemsTo: (scales: ReadonlyMap<string, number>) => void;
  /** Update ghost position and validity. */
  readonly updateGhost: (x: number, z: number, catalogueItemId: string) => void;
  /** Rotate ghost by a delta (radians). */
  readonly rotateGhost: (delta: number) => void;
  /** Clear ghost (stop placing). */
  readonly clearGhost: () => void;
  /** Toggle cloth on/off for a placed item (tables only). */
  readonly toggleCloth: (id: string) => void;
  /** Apply a table cloth style to one or more placed tables. */
  readonly applyTableCloth: (ids: ReadonlySet<string>, style: TableClothStyle) => void;
  /** Apply dinner tableware to one or more placed tables. */
  readonly applyTableSetting: (ids: ReadonlySet<string>, setting: TableSettingStyle) => void;
  /** Remove the tableware from a placed dining table. */
  readonly clearTableSetting: (id: string) => void;
  /** Set the hallkeeper-visible label for a placed chair/table. Empty clears. */
  readonly setItemLabel: (id: string, label: string) => void;
  /** Toggle grid snap. */
  readonly toggleSnap: () => void;
  /** Clear all placed items. */
  readonly clearAll: () => void;
  /** Place a table with auto-arranged chairs as a group, the table where placeItem would set it. */
  readonly placeTableGroup:(catalogueItemId: string, x: number, z: number, rotationY: number, chairCount: number) => void;
  /**
   * Sets a card's stamped set down exactly as it stands (the ghost's
   * resolved pose; no snapping), as one undo step: every piece settled on
   * the surface under it, new tables numbered (tableNumbers). Refused, with
   * a notice, when any piece is at the venue's cap. The ids placed.
   */
  readonly placeSetup: (pieces: readonly PlacedItem[]) => readonly string[];
  /**
   * An edit set down as one write, so one undo step (Line up, Move, Replace;
   * lib/placement-edit, lib/replace): the pieces in `removeIds` go, each
   * piece of `add` already placed changes in place (keeping its id), and the
   * rest join, exactly as they stand. Tables that join are numbered, and a
   * table changed in place is numbered on its first edit (tableNumbers).
   * Refused, with a notice, when it would take any kind of piece past the
   * venue's cap. The ids of the pieces that changed or joined.
   */
  readonly applyEdit: (edit: { readonly removeIds?: ReadonlySet<string>; readonly add: readonly PlacedItem[] }) => readonly string[];
  /**
   * A placed dance floor set to `cols` × `rows` whole panels (2 to 12 a
   * side), the anchored edge holding still, as one undo step (Q-08a): the
   * panels in place keep their ids, new ones join the floor's group. False
   * when the group is not one floor's grid, the size is unchanged, or the
   * venue's cap refuses the panels it adds.
   */
  readonly resizeArea: (groupId: string, cols: number, rows: number, anchor?: ResizeAnchor) => boolean;
  /** Re-arrange chairs for an existing table group. */
  readonly rearrangeGroup: (tableId: string, newChairCount: number) => void;
  /**
   * Re-arrange chairs for several table groups as one change. A table whose
   * chair that would go holds a note this browser is not shown keeps its
   * seats while the others change, and one line says so: "No seat was
   * removed" only when no table lost one.
   */
  readonly rearrangeGroups: (changes: readonly SeatChange[]) => void;
  /**
   * Auto-fill the room with an even, circulation-safe arrangement of table
   * groups for a target guest count, at the banquet spacing (lib/auto-fill).
   * Replaces the current layout. A target of 0 fills the whole room. Returns
   * what it placed, including the seats the room takes at this spacing, or
   * null when it placed nothing.
   */
  readonly autoArrangeBanquet: (
    catalogueItemId: string,
    targetGuests: number,
    chairsPerTable: number,
    /** The room's ways out (lib/auto-fill roomExits), for Fill's gangways behind fillKeepOuts; null when not recorded. */
    exits?: readonly RoomExit[] | null,
  ) => BanquetFillPlan | null;
  /**
   * Auto-fill the room with theatre-style rows of chairs facing a stage at one
   * end. A target of 0 fills the room. Replaces the current layout. Returns
   * what it placed, or null when it placed nothing.
   */
  readonly autoArrangeTheatre: (chairItemId: string, targetGuests: number) => TheatreFillPlan | null;
  /**
   * Add the seats the floor is short of the guest count, in one step: chairs
   * at the tables while they have room, otherwise tables like those placed
   * (lib/seat-shortfall). Returns what it added, or null when nothing could be.
   */
  readonly fillSeatShortfall: (guests: number) => SeatShortfallFixResult | null;
  /** Break a single item out of its group (set groupId to null). */
  readonly breakFromGroup: (id: string) => void;
  /** Move all items in the same group as the given item by a delta. */
  readonly moveGroup: (itemId: string, dx: number, dz: number) => void;
  /** Move a set of items by a uniform delta (no per-item snapping). Recomputes surface height. */
  readonly moveItemsByDelta: (ids: ReadonlySet<string>, dx: number, dz: number) => void;
  /**
   * A person's move of a set of items by a uniform delta, held to the room's
   * edge (lib/room-edge keepInRoom): the delta nearest the one asked for at
   * which every piece is still in the room, stopped at the edge and slid along
   * it. The move made, or null when a piece already stands where a save
   * would refuse it and this move does not bring every piece back, in which
   * case nothing moves.
   */
  readonly moveItemsInRoom: (ids: ReadonlySet<string>, dx: number, dz: number) => RoomMove | null;
  /** Group selected items and any existing group members under a new shared groupId. */
  readonly groupItems: (ids: ReadonlySet<string>) => void;
  /** Ungroup selected item groups as whole sets (set groupId to null). */
  readonly ungroupItems: (ids: ReadonlySet<string>) => void;
}

/**
 * Furniture a person has just placed — a piece, a table with its chairs, a
 * row of chairs, an arranged room — as distinct from furniture loaded,
 * restored or undone. The planner's motion layer lands these gently.
 */
type FurniturePlacedListener = (ids: readonly string[]) => void;

const furniturePlacedListeners = new Set<FurniturePlacedListener>();

/** Hear each placement's new ids. Returns the unsubscribe. */
export function subscribeFurniturePlaced(listener: FurniturePlacedListener): () => void {
  furniturePlacedListeners.add(listener);
  return () => { furniturePlacedListeners.delete(listener); };
}

function announcePlaced(ids: readonly string[]): void {
  if (ids.length === 0) return;
  for (const listener of furniturePlacedListeners) listener(ids);
}

/** The venue's cap a change would pass, counting every kind of piece before and after it: its notice, or null. */
function capPassedBy(before: readonly PlacedItem[], after: readonly PlacedItem[]): string | null {
  const count = (items: readonly PlacedItem[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const item of items) counts.set(item.catalogueItemId, (counts.get(item.catalogueItemId) ?? 0) + 1);
    return counts;
  };
  const was = count(before);
  for (const [catalogueItemId, now] of count(after)) {
    if (now <= (was.get(catalogueItemId) ?? 0)) continue;
    // One fewer than there would be is already at the cap: the last one passes it.
    const atCap = capReachedFor(catalogueItemId, Array.from({ length: now - 1 }, () => catalogueItemId));
    if (atCap !== null) return atCap;
  }
  return null;
}

/**
 * Furniture the person removed (Delete, the caption's Remove), as distinct
 * from a layout replaced, restored or undone: the removed ids, what they
 * were in a receipt's words (lib/pieces-label) and the pieces themselves, for
 * planner-qol's receipt host: "Removed Table 3 and 10 chairs · Undo".
 */
type FurnitureRemovedListener = (ids: readonly string[], label: string, pieces: readonly PlacedItem[]) => void;

const furnitureRemovedListeners = new Set<FurnitureRemovedListener>();

/** Hear each removal's ids and words. Returns the unsubscribe. */
export function subscribeFurnitureRemoved(listener: FurnitureRemovedListener): () => void {
  furnitureRemovedListeners.add(listener);
  return () => { furnitureRemovedListeners.delete(listener); };
}

/** How far past a just-placed piece's footprint the pointer must go before the hand's ghost returns, metres. */
export const JUST_PLACED_MARGIN_M = 0.2;

/**
 * The floor the hand just set pieces down on, render units, and those pieces
 * (planner-qol's craft backlog, items 1 and 2): the ghost stands aside there
 * until the pointer leaves it, so a success is never followed by a red ghost
 * on the piece just placed, and a double-click never sets a second piece down
 * on the first. Each piece's rotated footprint, grown by JUST_PLACED_MARGIN_M,
 * so a row of chairs still places chair by chair.
 */
let justPlaced: {
  readonly ids: ReadonlySet<string>;
  readonly rects: readonly { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number }[];
} | null = null;

/** The ghost stands aside from `pieces` until the pointer leaves their floor (updateGhost). */
export function markJustPlaced(pieces: readonly PlacedItem[]): void {
  const margin = toRenderSpace(JUST_PLACED_MARGIN_M);
  const rects = [];
  for (const piece of pieces) {
    const item = isSceneFurniturePlacement(piece) ? getCatalogueItem(piece.catalogueItemId) : undefined;
    if (item === undefined) continue;
    const { halfW, halfD } = computeRotatedFootprint(item, piece.rotationY, piece.scale);
    rects.push({ minX: piece.x - halfW - margin, maxX: piece.x + halfW + margin, minZ: piece.z - halfD - margin, maxZ: piece.z + halfD + margin });
  }
  justPlaced = rects.length === 0 ? null : { ids: new Set(pieces.map((piece) => piece.id)), rects };
}

/** Whether the pointer at (x, z), render units, is still on the floor just set; once it leaves, or the pieces are gone, the ghost is back for good. */
function ghostStandsAside(x: number, z: number, placedItems: readonly PlacedItem[]): boolean {
  if (justPlaced === null) return false;
  const { ids, rects } = justPlaced;
  if (placedItems.some((piece) => ids.has(piece.id)) && rects.some((rect) => x >= rect.minX && x <= rect.maxX && z >= rect.minZ && z <= rect.maxZ)) return true;
  justPlaced = null;
  return false;
}

function announceRemoved(removed: readonly PlacedItem[]): void {
  if (removed.length === 0 || furnitureRemovedListeners.size === 0) return;
  const ids = removed.map((piece) => piece.id);
  const label = piecesLabel(removed);
  for (const listener of furnitureRemovedListeners) listener(ids, label, removed);
}

/**
 * Blake's B2, hard: whether writing `after` over `before` would take a piece
 * past the store's stock (lib/card-stock currentStoreStock, registered for
 * staff); when it would, the refusal is posted in the store's words and the
 * caller writes nothing. Unknown stock never refuses.
 */
function refusedByStore(before: readonly PlacedItem[], after: readonly PlacedItem[]): boolean {
  const words = storeShortfallLine(before, after);
  if (words === null) return false;
  postPlacementNotice(words);
  return true;
}

/** The store's words for what writing `after` over `before` would take past its stock, or null when nothing would go past it. */
function storeShortfallLine(before: readonly PlacedItem[], after: readonly PlacedItem[]): string | null {
  const shortfall = storeShortfallBetween(currentStoreStock(), before, after);
  return shortfall === null ? null : storeShortfallWords(shortfall);
}

/** A table, as a line about it names it ("Table 4", or what it is when it has no number). */
function tableNamed(tableId: string, placed: readonly PlacedItem[]): ChangedPiece {
  const table = placed.find((piece) => piece.id === tableId);
  return table === undefined ? { label: null, noun: "table" } : heldNotePieceNamed(table, placed);
}

/**
 * Someone who cannot see a note never destroys it. A piece holding a note this
 * browser is not shown does not leave the floor: its note would go with it
 * unseen, and Undo cannot bring a note back (lib/guest-plan-notes). Whether
 * writing `after` over `before` would drop such a piece: when it would, the
 * reason is posted in `words`, given the piece's name, and the caller writes
 * nothing. No piece is held in a plan read with its notes, in a layout that is
 * not a guest plan, or from an API that marks none.
 */
function refusedForHeldNote(before: readonly PlacedItem[], after: readonly PlacedItem[], words: (name: string) => string): boolean {
  const going = heldPieceGoing(before, after);
  if (going === undefined) return false;
  const named = heldNotePieceNamed(going, before);
  postPlacementNotice(words(describePieces([named])), { namesNoPiece: namesNoPiece([named]) });
  return true;
}

/** The piece a line names when writing `after` over `before` would drop a piece holding such a note; undefined when none would go. */
function heldPieceGoing(before: readonly PlacedItem[], after: readonly PlacedItem[]): PlacedItem | undefined {
  const held = currentHeldNoteIds();
  if (held.size === 0) return undefined;
  const staying = new Set(after.map((piece) => piece.id));
  return heldNotePieceToName(before.filter((piece) => held.has(piece.id) && !staying.has(piece.id)));
}

/**
 * Of the pieces a person asked to remove, those that stay: each piece holding
 * a note this browser is not shown, with the rest of its group, since a table
 * keeps its chairs. `names` has one entry for each such piece or group.
 * `saving` says every note in the way is the person's own, carried and not
 * yet confirmed by a save (lib/guest-plan-notes carriedNoteIds): they can read
 * it, so a refusal says it is still being saved.
 */
function keptForHeldNotes(removing: readonly PlacedItem[], placedItems: readonly PlacedItem[]): {
  readonly ids: ReadonlySet<string>;
  readonly names: readonly ChangedPiece[];
  readonly saving: boolean;
} {
  const held = currentHeldNoteIds();
  const ids = new Set<string>();
  const names: ChangedPiece[] = [];
  if (held.size === 0) return { ids, names, saving: false };
  const carried = currentCarriedNoteIds();
  let saving = true;
  const units = new Map<string, PlacedItem[]>();
  for (const piece of removing) {
    const key = piece.groupId ?? `piece:${piece.id}`;
    const unit = units.get(key);
    if (unit === undefined) units.set(key, [piece]);
    else unit.push(piece);
  }
  for (const unit of units.values()) {
    const holders = unit.filter((piece) => held.has(piece.id));
    const holder = heldNotePieceToName(holders);
    if (holder === undefined) continue;
    if (!holders.every((piece) => carried.has(piece.id))) saving = false;
    for (const piece of unit) ids.add(piece.id);
    names.push(heldNotePieceNamed(holder, placedItems));
  }
  return { ids, names, saving: saving && names.length > 0 };
}

/** New tables take the lowest free numbers (Q-46), behind tableNumbers. */
function numberNew(placedItems: readonly PlacedItem[], pieces: readonly PlacedItem[]): readonly PlacedItem[] {
  return plannerFeatureEnabled("tableNumbers") ? withTableNumbers(placedItems, pieces) : pieces;
}

/** A table placed before numbering is numbered the first time it is moved or its seats change (Q-46). */
function numberEdited(items: readonly PlacedItem[], editedIds: ReadonlySet<string>): readonly PlacedItem[] {
  if (!plannerFeatureEnabled("tableNumbers")) return items;
  const edited = items.filter((item) => editedIds.has(item.id));
  const numbered = withTableNumbers(items.filter((item) => !editedIds.has(item.id)), edited);
  if (numbered === edited) return items;
  const byId = new Map(numbered.map((item) => [item.id, item]));
  return items.map((item) => byId.get(item.id) ?? item);
}

/**
 * Whether placeItem and placeTableGroup set a piece down exactly where they are handed it.
 *
 * Both are handed the spot its ghost stood on (lib/place-in-hand, lib/chair-question), which
 * updateGhost has already taken through the grid, the platform edges, the walls and the furniture
 * lines. In a room that is the centred rectangle of its size they take it through those steps a
 * second time, as they always have. On an empty floor there the second pass gives the same answer.
 * With furniture already down it does not always: in the Grand Hall with 72 chairs placed, the second
 * review's probe had a chair set up to 1.16 m off its valid ghost, and a trestle that had been pushed
 * clear of a wall set back through it. That is the main room's behaviour on master, and it is left
 * alone here. On a room's own floor (lib/room-floor) the second pass went wrong on an empty floor
 * too, because a piece pulled against one wall then faces walls it did not face before: it set the
 * piece down up to 1.44 m from its valid ghost, on a spot nothing had judged against the other
 * furniture. There the piece stands where it is handed.
 */
function standsWhereHanded(): boolean {
  return useRoomDimensionsStore.getState().dimensions.floor !== undefined;
}

/**
 * The chairs a brush between two floor points sets in the open room when it
 * carries its own floor (lib/chair-brush chairBrushOnFloor): its ends on the
 * grid while the grid is on, and only the chairs that stand wholly on the
 * floor. Null in a room with no floor, where the brush is filled and shown as
 * it always was. placeChairBrush sets exactly these and the brush's preview
 * draws exactly these (components/PlacementGhost), so the two cannot differ.
 * No room with a floor of its own has a door's clear space recorded; were one
 * to, the set-down would still leave it empty, as in the Grand Hall.
 */
export function chairBrushOnRoomFloor(
  chair: CatalogueItem,
  startX: number,
  startZ: number,
  endX: number,
  endZ: number,
  rotationY: number,
): ChairBrushOnFloor | null {
  const floor = useRoomDimensionsStore.getState().dimensions.floor;
  if (floor === undefined) return null;
  return chairBrushOnFloor(chair, startX, startZ, endX, endZ, rotationY, floor, usePlacementStore.getState().snapEnabled);
}

export const usePlacementStore = create<PlacementState>()((set, get) => ({
  placedItems: [],
  ghostPosition: null,
  ghostRotation: 0,
  ghostValid: false,
  ghostInvalidReason: null,
  snapEnabled: true,

  placeItem: (catalogueItemId: string, x: number, z: number, rotationY: number = 0) => {
    if (isLayoutTimelineMutationLocked()) return;
    // Cloths and place settings are contextual tools applied by
    // PlacementGhost. They are not physical catalogue objects and must never
    // be persisted as standalone PlacedItems through this lower-level API.
    if (isTableDressingApplicator(catalogueItemId)) return;
    const state = get();
    // Enforce inventory limits, and say why nothing was placed.
    const atCap = capReachedFor(catalogueItemId, state.placedItems.map((p) => p.catalogueItemId));
    if (atCap !== null) {
      postPlacementNotice(atCap);
      return;
    }
    // On a room's own floor the piece stands exactly where its ghost stood (standsWhereHanded).
    const asHanded = standsWhereHanded();
    const pos = state.snapEnabled && !asHanded ? snapPositionToGrid(x, z) : [x, 0, z] as const;
    // Apply platform edge snapping (fixes bug where placeItem lost edge snap)
    const catItem = getCatalogueItem(catalogueItemId);
    let finalX = pos[0];
    let finalZ = pos[2];
    if (catItem !== undefined && !asHanded) {
      const roomDims = useRoomDimensionsStore.getState().dimensions;
      const edgeSnap = snapToPlatformEdge(finalX, finalZ, catItem, rotationY, state.placedItems, new Set());
      finalX = edgeSnap.x;
      finalZ = edgeSnap.z;
      const wallSnap = snapToWallEdge(finalX, finalZ, catItem, rotationY, roomDims);
      finalX = wallSnap.x;
      finalZ = wallSnap.z;
      const alignmentSnap = snapToFurnitureAlignment(finalX, finalZ, catalogueItemId, rotationY, state.placedItems, new Set());
      finalX = alignmentSnap.x;
      finalZ = alignmentSnap.z;
    }
    const surfaceY = candidateSurfaceHeight(
      catalogueItemId,
      finalX,
      finalZ,
      state.placedItems,
      new Set(),
    );
    const [item] = numberNew(state.placedItems, [createPlacedItem(catalogueItemId, finalX, finalZ, rotationY, null, surfaceY)]);
    if (item === undefined) return;
    const next = [...state.placedItems, item];
    if (refusedByStore(state.placedItems, next)) return;
    set({ placedItems: next });
    announcePlaced([item.id]);
  },

  placeChairBrush: (
    catalogueItemId: string,
    startX: number,
    startZ: number,
    endX: number,
    endZ: number,
    rotationY: number = 0,
  ) => {
    if (isLayoutTimelineMutationLocked()) return [];
    const state = get();
    const catalogueItem = getCatalogueItem(catalogueItemId);
    if (catalogueItem === undefined || catalogueItem.category !== "chair") return [];

    // On a room's own floor: the chairs of the brush that stand wholly on it, as its preview showed them.
    const onFloor = chairBrushOnRoomFloor(catalogueItem, startX, startZ, endX, endZ, rotationY);
    let points: readonly ChairBrushPoint[];
    if (onFloor !== null) {
      if (!onFloor.brushing) return [];
      points = onFloor.chairs;
    } else {
      const start = state.snapEnabled ? snapPositionToGrid(startX, startZ) : [startX, 0, startZ] as const;
      const end = state.snapEnabled ? snapPositionToGrid(endX, endZ) : [endX, 0, endZ] as const;
      const summary = computeChairBrushSummary(
        catalogueItem,
        start[0],
        start[2],
        end[0],
        end[2],
        rotationY,
      );
      if (summary.points.length <= 1) return [];
      points = summary.points;
    }

    const newItems = points.map((point) => {
      const surfaceY = candidateSurfaceHeight(
        catalogueItemId,
        point.x,
        point.z,
        state.placedItems,
        new Set(),
      );
      return createPlacedItem(catalogueItemId, point.x, point.z, point.rotationY, null, surfaceY);
    });
    // A row brushed across a doorway leaves the door's clear space empty.
    const spaces = useDoorClearSpaceStore.getState().spaces;
    const doorsKept = new Set<DoorClearSpace>();
    const clearItems = newItems.filter((item) => {
      const doors = doorsBlockedBy(item, spaces);
      for (const door of doors) doorsKept.add(door);
      return doors.length === 0;
    });
    if (clearItems.length === 0) {
      if (doorsKept.size > 0) postPlacementNotice(keptClearLine(spaces.filter((space) => doorsKept.has(space))));
      return [];
    }
    const next = [...state.placedItems, ...clearItems];
    if (refusedByStore(state.placedItems, next)) return [];
    set({ placedItems: next });
    if (doorsKept.size > 0) postPlacementNotice(keptClearLine(spaces.filter((space) => doorsKept.has(space))));
    const ids = clearItems.map((item) => item.id);
    announcePlaced(ids);
    return ids;
  },

  removeItem: (id: string) => {
    if (isLayoutTimelineMutationLocked()) return;
    const state = get();
    const next = state.placedItems.filter((item) => item.id !== id);
    // The piece stays if it holds such a note, and so does a piece whose group holds one: a table keeps its chairs.
    const going = state.placedItems.find((item) => item.id === id);
    const unit = going === undefined ? [] : state.placedItems.filter((item) => item.id === id || (going.groupId !== null && item.groupId === going.groupId));
    const kept = keptForHeldNotes(unit, state.placedItems);
    const [name] = kept.names;
    if (name !== undefined) {
      postPlacementNotice(kept.saving ? noteStillSavingLine([name]) : nothingRemovedLine(describePieces([name])), { namesNoPiece: namesNoPiece([name]) });
      return;
    }
    set({ placedItems: next });
    announceRemoved(state.placedItems.filter((item) => item.id === id));
  },

  removeItems: (ids: ReadonlySet<string>) => {
    if (isLayoutTimelineMutationLocked()) return;
    if (ids.size === 0) return;
    const state = get();
    const allIds = expandIdsToGroupMembers(ids, state.placedItems);
    const removing = state.placedItems.filter((item) => allIds.has(item.id));
    const kept = keptForHeldNotes(removing, state.placedItems);
    if (kept.names.length === 0) {
      set({ placedItems: state.placedItems.filter((item) => !allIds.has(item.id)) });
      announceRemoved(removing);
      return;
    }
    // Someone who cannot see a note never destroys it: those pieces stay, and whatever else was selected goes.
    const going = removing.filter((item) => !kept.ids.has(item.id));
    // Nothing goes, and every note in the way is their own, still on its way to the server: say that, not "cannot be shown".
    if (going.length === 0 && kept.saving) {
      postPlacementNotice(noteStillSavingLine(kept.names), { namesNoPiece: namesNoPiece(kept.names) });
      return;
    }
    const [only] = kept.names;
    if (going.length === 0 && kept.names.length === 1 && only !== undefined) {
      postPlacementNotice(nothingRemovedLine(describePieces([only])), { namesNoPiece: namesNoPiece([only]) });
      return;
    }
    if (going.length > 0) {
      const goingIds = new Set(going.map((item) => item.id));
      set({ placedItems: state.placedItems.filter((item) => !goingIds.has(item.id)) });
      announceRemoved(going);
    }
    const stayed = stayedForNotesLine(kept.names);
    if (stayed !== null) postPlacementNotice(stayed, { namesNoPiece: namesNoPiece(kept.names) });
  },

  moveItem: (id: string, x: number, z: number) => {
    if (isLayoutTimelineMutationLocked()) return;
    const state = get();
    const gridPos = state.snapEnabled ? snapPositionToGrid(x, z) : [x, 0, z] as const;
    // Apply platform edge snapping when moving stage items
    const movingItem = state.placedItems.find((p) => p.id === id);
    let finalX = gridPos[0];
    let finalZ = gridPos[2];
    if (movingItem !== undefined) {
      const catItem = getCatalogueItem(movingItem.catalogueItemId);
      if (catItem !== undefined) {
        const roomDims = useRoomDimensionsStore.getState().dimensions;
        const edgeSnap = snapToPlatformEdge(
          finalX,
          finalZ,
          catItem,
          movingItem.rotationY,
          state.placedItems,
          new Set([id]),
          movingItem.scale,
        );
        finalX = edgeSnap.x;
        finalZ = edgeSnap.z;
        const wallSnap = snapToWallEdge(
          finalX,
          finalZ,
          catItem,
          movingItem.rotationY,
          roomDims,
          movingItem.scale,
          movingItem.groupId === null ? undefined : tableGroupChairFootprint(movingItem, state.placedItems, false),
        );
        finalX = wallSnap.x;
        finalZ = wallSnap.z;
      }
    }
    const surfaceY = movingItem === undefined
      ? 0
      : candidateSurfaceHeight(
          movingItem.catalogueItemId,
          finalX,
          finalZ,
          state.placedItems,
          new Set([id]),
        );
    set({
      placedItems: numberEdited(state.placedItems.map((item) =>
        item.id === id ? { ...item, x: finalX, z: finalZ, y: surfaceY } : item,
      ), new Set([id])),
    });
  },

  rotateItem: (id: string, rotationY: number) => {
    if (isLayoutTimelineMutationLocked()) return;
    const state = get();
    set({
      placedItems: numberEdited(state.placedItems.map((item) =>
        item.id === id ? { ...item, rotationY } : item,
      ), new Set([id])),
    });
  },

  // One set() per gesture frame for the whole selection — N items must never
  // cost N React batches (the lesson the Q/E rotation path already encodes).
  rotateItemsTo: (rotations: ReadonlyMap<string, number>) => {
    if (rotations.size === 0) return;
    const state = get();
    set({
      placedItems: numberEdited(state.placedItems.map((item) => {
        const rotationY = rotations.get(item.id);
        return rotationY === undefined ? item : { ...item, rotationY };
      }), new Set(rotations.keys())),
    });
  },

  scaleItemsTo: (scales: ReadonlyMap<string, number>) => {
    if (scales.size === 0) return;
    const state = get();
    set({
      placedItems: numberEdited(state.placedItems.map((item) => {
        const scale = scales.get(item.id);
        return scale === undefined ? item : { ...item, scale };
      }), new Set(scales.keys())),
    });
  },

  updateGhost: (x: number, z: number, catalogueItemId: string) => {
    if (isLayoutTimelineMutationLocked()) return;
    const state = get();
    // Over the piece just set down, no ghost: no red on a success, and nothing for a second click to set down.
    if (ghostStandsAside(x, z, state.placedItems)) {
      if (state.ghostPosition !== null) set({ ghostPosition: null, ghostValid: false, ghostInvalidReason: null });
      return;
    }
    const rot = state.ghostRotation;
    const gridPos = state.snapEnabled ? snapPositionToGrid(x, z) : [x, 0, z] as const;
    const catalogueItem = getCatalogueItem(catalogueItemId);
    // Edge snap + wall snap first (XZ only), then compute surface height
    let finalX = gridPos[0];
    let finalZ = gridPos[2];
    const roomDims = useRoomDimensionsStore.getState().dimensions;
    // A card's whole set (placesAsCard) takes the grid only: the edge, wall and line snaps are one
    // piece's, and would pull the set's chairs through a wall. The truthful ghost pushes the set clear.
    const card = useCatalogueStore.getState().cardParams;
    const wholeSet = card !== null && placesAsCard(card) && cardIsWholeSet(card);
    if (catalogueItem !== undefined && !wholeSet) {
      const edgeSnap = snapToPlatformEdge(finalX, finalZ, catalogueItem, rot, state.placedItems, new Set());
      finalX = edgeSnap.x;
      finalZ = edgeSnap.z;
      const wallSnap = snapToWallEdge(finalX, finalZ, catalogueItem, rot, roomDims);
      finalX = wallSnap.x;
      finalZ = wallSnap.z;
      const alignmentSnap = snapToFurnitureAlignment(finalX, finalZ, catalogueItemId, rot, state.placedItems, new Set());
      finalX = alignmentSnap.x;
      finalZ = alignmentSnap.z;
    }
    const surfaceY = catalogueItem === undefined
      ? 0
      : computeSurfaceHeight(finalX, finalZ, catalogueItem, state.placedItems, new Set());
    const pos = [finalX, surfaceY, finalZ] as const;
    let valid = true;
    let reason: string | null = null;
    if (catalogueItem === undefined) {
      valid = false;
      reason = "Unknown catalogue item";
    } else if (isAtMaxCount(catalogueItemId, state.placedItems.map((p) => p.catalogueItemId))) {
      valid = false;
      reason = capReachedLine(catalogueItem.maxCount ?? 0);
    } else {
      const violations = getPlacementViolations(pos[0], pos[2], catalogueItem, rot, state.placedItems, new Set(), surfaceY, roomDims);
      if (violations.length > 0) {
        valid = false;
        reason = violations[0]?.message ?? "Constraint warning";
      }
    }
    // A pointer moving within a grid cell snaps to the ghost's own spot: no write, no frame of work for its readers.
    const current = state.ghostPosition;
    if (current !== null && current[0] === pos[0] && current[1] === pos[1] && current[2] === pos[2]
      && state.ghostValid === valid && state.ghostInvalidReason === reason) return;
    set({ ghostPosition: pos, ghostValid: valid, ghostInvalidReason: reason });
  },

  rotateGhost: (delta: number) => {
    if (isLayoutTimelineMutationLocked()) return;
    set((state) => ({ ghostRotation: state.ghostRotation + delta }));
  },

  clearGhost: () => {
    if (isLayoutTimelineMutationLocked()) return;
    set({ ghostPosition: null, ghostRotation: 0, ghostValid: false, ghostInvalidReason: null });
  },

  toggleCloth: (id: string) => {
    if (isLayoutTimelineMutationLocked()) return;
    const state = get();
    const target = state.placedItems.find((item) => item.id === id);
    if (target === undefined) return;
    const catalogueItem = getCatalogueItem(target.catalogueItemId);
    if (catalogueItem === undefined || !canApplyTableLinenToItem(catalogueItem)) return;
    set({
      placedItems: numberEdited(state.placedItems.map((item) =>
        item.id === id
          ? {
              ...item,
              clothed: !item.clothed,
              clothStyle: item.clothed ? null : "black",
            }
          : item,
      ), new Set([id])),
    });
  },

  applyTableCloth: (ids, style) => {
    if (isLayoutTimelineMutationLocked()) return;
    if (ids.size === 0) return;
    const state = get();
    const targetIds = new Set<string>();
    for (const item of state.placedItems) {
      if (!ids.has(item.id)) continue;
      const catalogueItem = getCatalogueItem(item.catalogueItemId);
      if (catalogueItem === undefined || !canApplyTableLinenToItem(catalogueItem)) continue;
      if (item.clothed && item.clothStyle === style) continue;
      targetIds.add(item.id);
    }
    if (targetIds.size === 0) return;
    const placedItems = state.placedItems.map((item) => {
      if (!targetIds.has(item.id)) return item;
      return { ...item, clothed: true, clothStyle: style };
    });
    set({ placedItems: numberEdited(placedItems, targetIds) });
  },

  applyTableSetting: (ids, setting) => {
    if (isLayoutTimelineMutationLocked()) return;
    if (ids.size === 0) return;
    const state = get();
    const targetIds = new Set<string>();
    for (const item of state.placedItems) {
      if (!ids.has(item.id)) continue;
      const catalogueItem = getCatalogueItem(item.catalogueItemId);
      if (catalogueItem === undefined || !isDiningTableItem(catalogueItem)) continue;
      if (item.tableSetting === setting) continue;
      targetIds.add(item.id);
    }
    if (targetIds.size === 0) return;
    const placedItems = state.placedItems.map((item) => {
      if (!targetIds.has(item.id)) return item;
      return { ...item, tableSetting: setting };
    });
    set({ placedItems: numberEdited(placedItems, targetIds) });
  },

  clearTableSetting: (id: string) => {
    if (isLayoutTimelineMutationLocked()) return;
    const state = get();
    const target = state.placedItems.find((item) => item.id === id);
    if (target === undefined || target.tableSetting === null) return;
    set({
      placedItems: state.placedItems.map((item) =>
        item.id === id ? { ...item, tableSetting: null } : item,
      ),
    });
  },

  setItemLabel: (id: string, label: string) => {
    if (isLayoutTimelineMutationLocked()) return;
    const normalized = cutToLength(label.trim(), 80);
    const state = get();
    const current = state.placedItems.find((item) => item.id === id);
    if (current === undefined) return;
    if ((current.label ?? "") === normalized) return;
    set({
      placedItems: state.placedItems.map((item) =>
        item.id === id ? { ...item, label: normalized } : item,
      ),
    });
  },

  toggleSnap: () => {
    if (isLayoutTimelineMutationLocked()) return;
    set({ snapEnabled: !get().snapEnabled });
  },

  clearAll: () => {
    if (isLayoutTimelineMutationLocked()) return;
    const state = get();
    if (state.placedItems.length === 0) return;
    if (refusedForHeldNote(state.placedItems, [], nothingClearedLine)) return;
    set({ placedItems: [], ghostPosition: null, ghostValid: false, ghostInvalidReason: null });
  },

  placeTableGroup: (catalogueItemId: string, x: number, z: number, rotationY: number, chairCount: number) => {
    if (isLayoutTimelineMutationLocked()) return;
    if (isTableDressingApplicator(catalogueItemId)) return;
    const state = get();
    const atCap = capReachedFor(catalogueItemId, state.placedItems.map((p) => p.catalogueItemId));
    if (atCap !== null) {
      postPlacementNotice(atCap);
      return;
    }
    // On a room's own floor the table stands exactly where its ghost stood (standsWhereHanded).
    const asHanded = standsWhereHanded();
    const pos = state.snapEnabled && !asHanded ? snapPositionToGrid(x, z) : [x, 0, z] as const;
    // Apply edge + wall snap (same as placeItem) so position matches the ghost
    const catItem = getCatalogueItem(catalogueItemId);
    let finalX = pos[0];
    let finalZ = pos[2];
    if (catItem !== undefined && !asHanded) {
      const roomDims = useRoomDimensionsStore.getState().dimensions;
      const edgeSnap = snapToPlatformEdge(finalX, finalZ, catItem, rotationY, state.placedItems, new Set());
      finalX = edgeSnap.x;
      finalZ = edgeSnap.z;
      const wallSnap = snapToWallEdge(finalX, finalZ, catItem, rotationY, roomDims);
      finalX = wallSnap.x;
      finalZ = wallSnap.z;
      const alignmentSnap = snapToFurnitureAlignment(finalX, finalZ, catalogueItemId, rotationY, state.placedItems, new Set());
      finalX = alignmentSnap.x;
      finalZ = alignmentSnap.z;
    }
    const surfaceY = candidateSurfaceHeight(
      catalogueItemId,
      finalX,
      finalZ,
      state.placedItems,
      new Set(),
    );
    const group = createTableGroup(catalogueItemId, finalX, finalZ, rotationY, chairCount, surfaceY);
    if (group.length === 0) return;
    // Recompute individual surface heights for each chair — chairs off the
    // platform edge should sit at floor level, not float at platform height.
    const adjusted = group.map((item) => {
      const chairY = candidateSurfaceHeight(
        item.catalogueItemId,
        item.x,
        item.z,
        state.placedItems,
        new Set(),
      );
      return chairY !== item.y ? { ...item, y: chairY } : item;
    });
    const numbered = numberNew(state.placedItems, adjusted);
    const next = [...state.placedItems, ...numbered];
    if (refusedByStore(state.placedItems, next)) return;
    set({ placedItems: next });
    announcePlaced(numbered.map((item) => item.id));
  },

  placeSetup: (pieces: readonly PlacedItem[]) => {
    if (isLayoutTimelineMutationLocked() || pieces.length === 0) return [];
    const state = get();
    // The venue's caps, for every kind of piece the set holds.
    const counted = state.placedItems.map((p) => p.catalogueItemId);
    for (const piece of pieces) {
      const atCap = capReachedFor(piece.catalogueItemId, counted);
      if (atCap !== null) {
        postPlacementNotice(atCap);
        return [];
      }
      counted.push(piece.catalogueItemId);
    }
    // As they stand: a card's set comes settled where it was judged (lib/place-in-hand), a copy at its original's heights.
    const numbered = numberNew(state.placedItems, pieces);
    const next = [...state.placedItems, ...numbered];
    if (refusedByStore(state.placedItems, next)) return [];
    set({ placedItems: next });
    const ids = numbered.map((piece) => piece.id);
    announcePlaced(ids);
    return ids;
  },

  applyEdit: ({ removeIds = new Set<string>(), add }) => {
    if (isLayoutTimelineMutationLocked() || (removeIds.size === 0 && add.length === 0)) return [];
    const state = get();
    const kept = state.placedItems.filter((piece) => !removeIds.has(piece.id));
    const keptIds = new Set(kept.map((piece) => piece.id));
    const changes = new Map(add.filter((piece) => keptIds.has(piece.id)).map((piece) => [piece.id, piece]));
    const joining = add.filter((piece) => !keptIds.has(piece.id));
    const changed = kept.map((piece) => changes.get(piece.id) ?? piece);
    // Replace is the one edit that takes pieces away, and its plan refuses a held note first (lib/replace).
    if (refusedForHeldNote(state.placedItems, [...changed, ...joining], nothingReplacedLine)) return [];
    const atCap = capPassedBy(state.placedItems, [...changed, ...joining]);
    if (atCap !== null) {
      postPlacementNotice(atCap);
      return [];
    }
    if (refusedByStore(state.placedItems, [...changed, ...joining])) return [];
    const edited = numberEdited(changed, new Set(changes.keys()));
    const numbered = numberNew(edited, joining);
    set({ placedItems: [...edited, ...numbered] });
    announcePlaced(numbered.map((piece) => piece.id));
    return [...changes.keys(), ...numbered.map((piece) => piece.id)];
  },

  resizeArea: (groupId: string, cols: number, rows: number, anchor?: ResizeAnchor) => {
    if (isLayoutTimelineMutationLocked()) return false;
    const state = get();
    const panels = state.placedItems.filter((piece) => piece.groupId === groupId);
    const side = (n: number): number => Math.min(DANCE_FLOOR_PANELS.max, Math.max(DANCE_FLOOR_PANELS.min, Math.round(n)));
    const resized = resizeDanceFloor(panels, side(cols), side(rows), anchor);
    if (resized === null) return false;
    if (resized.length === panels.length && resized.every((piece) => panels.includes(piece))) return false;
    const kept = new Set(panels.map((piece) => piece.id));
    const added = resized.filter((piece) => !kept.has(piece.id));
    // The venue's cap for each panel added, counted against everything that stays.
    const counted = [
      ...state.placedItems.filter((piece) => piece.groupId !== groupId),
      ...resized.filter((piece) => kept.has(piece.id)),
    ].map((piece) => piece.catalogueItemId);
    for (const piece of added) {
      const atCap = capReachedFor(piece.catalogueItemId, counted);
      if (atCap !== null) {
        postPlacementNotice(atCap);
        return false;
      }
      counted.push(piece.catalogueItemId);
    }
    // A floor grown through a wall or into a piece is refused with the ghost's reason, never moved (Q-05).
    const others = state.placedItems.filter((piece) => piece.groupId !== groupId);
    const verdict = judgeGhost(resized, createGhostWorld(others, useRoomDimensionsStore.getState().dimensions));
    if (verdict.state !== "fits") {
      postPlacementNotice(refusalChip(verdict.obstacle));
      return false;
    }
    const next = [...state.placedItems.filter((piece) => piece.groupId !== groupId), ...resized];
    if (refusedForHeldNote(state.placedItems, next, danceFloorNotResizedLine)) return false;
    if (refusedByStore(state.placedItems, next)) return false;
    set({ placedItems: next });
    announcePlaced(added.map((piece) => piece.id));
    return true;
  },

  rearrangeGroup: (tableId: string, newChairCount: number) => {
    get().rearrangeGroups([{ tableId, seats: newChairCount }]);
  },

  rearrangeGroups: (changes: readonly SeatChange[]) => {
    if (isLayoutTimelineMutationLocked()) return;
    let placed = get().placedItems;
    let changed = false;
    // The tables that keep their seats for a held note, said once at the end (review of #388, D2).
    const kept: ChangedPiece[] = [];
    // The tables whose seats were left as they are for the room's walls or the store's stock, and those that changed,
    // said once at the end.
    const heldByWalls: ChangedPiece[] = [];
    const heldByStock: SeatsHeldByStock[] = [];
    const reseated: ChangedPiece[] = [];
    const edge = currentRoomEdge();
    for (const change of changes) {
      const newItems = rearrangeTableGroup(change.tableId, change.seats, placed);
      // Recompute individual surface heights for rearranged chairs
      const adjusted = newItems.map((item) => {
        if (!isSceneFurniturePlacement(item)) return item;
        const surfaceY = candidateSurfaceHeight(
          item.catalogueItemId,
          item.x,
          item.z,
          newItems,
          new Set([item.id]),
        );
        return surfaceY !== item.y ? { ...item, y: surfaceY } : item;
      });
      // Fewer seats takes the table's last chairs away.
      const going = heldPieceGoing(placed, adjusted);
      if (going !== undefined) {
        kept.push(heldNotePieceNamed(going, placed));
        continue;
      }
      // A chair set where a save would refuse it is not set, as a turn of a table with its chairs is not made there.
      if (seatsLeaveRoom(edge, placed, adjusted)) {
        heldByWalls.push(tableNamed(change.tableId, placed));
        continue;
      }
      // Said as it was when it stood alone; the closing line below says it again beside the walls' where both held tables.
      const words = storeShortfallLine(placed, adjusted);
      if (words !== null) {
        postPlacementNotice(words);
        heldByStock.push({ table: tableNamed(change.tableId, placed), words });
        continue;
      }
      placed = numberEdited(adjusted, new Set([change.tableId]));
      reseated.push(tableNamed(change.tableId, placed));
      changed = true;
    }
    if (changed) set({ placedItems: placed });
    const [only] = kept;
    if (!changed && kept.length === 1 && only !== undefined) {
      postPlacementNotice(noSeatRemovedLine(describePieces([only])), { namesNoPiece: namesNoPiece([only]) });
      return;
    }
    // Another table lost a seat, or several kept theirs: say which stayed, as a removal of several does.
    const stayed = stayedForNotesLine(kept);
    if (stayed !== null) postPlacementNotice(stayed, { namesNoPiece: namesNoPiece(kept) });
    else if (heldByWalls.length > 0) {
      postPlacementNotice(seatsNotChangedLine(heldByWalls, reseated, heldByStock), { namesNoPiece: namesNoPiece([...heldByWalls, ...reseated, ...heldByStock.map((held) => held.table)]) });
    }
  },

  autoArrangeBanquet: (catalogueItemId: string, targetGuests: number, chairsPerTable: number, exits: readonly RoomExit[] | null = null) => {
    if (isLayoutTimelineMutationLocked()) return null;
    const tableItem = getCatalogueItem(catalogueItemId);
    if (tableItem === undefined || !isDiningTableItem(tableItem)) return null;
    const state = get();

    const dims = useRoomDimensionsStore.getState().dimensions;
    // Fill over the layout (Q-10): only round groups of this kind are set anew, at the gangways' design;
    // every other piece stays exactly where it is, ids and all, and keeps the aisle rule round it.
    if (plannerFeatureEnabled("fillKeepOuts")) {
      const doorSpaces = roomDoorKeepOuts();
      // A round with a note this browser is not shown stays where it stands (planRoomFill), as the prompt's preview said.
      const heldNotes = currentHeldNoteIds();
      const fill = planRoomFill({
        table: tableItem,
        seatsPerTable: chairsPerTable,
        guests: targetGuests,
        roomWidthM: toRealWorld(dims.width),
        roomLengthM: toRealWorld(dims.length),
        exits,
        rule: FILL_AISLE_RULE,
        // The same doors the prompt's preview kept clear (AutoFillPrompt), so what it said is what lands.
        doorSpaces,
        floor: dims.floor,
      }, state.placedItems, (id) => heldNotes.has(id));
      if (fill.plan === null) return null;
      // A kept chair the planner never sets takes the plan's chair where it would reach a door.
      const refilled = refillPieces(state.placedItems, fill.refillIds, fill.plan, undefined, { doorSpaces });
      if (refilled.length === 0) return null;
      const kept = state.placedItems.filter((item) => !fill.refillIds.has(item.id));
      // The new tables take the lowest numbers the kept ones leave free (Q-46).
      const numbered = numberNew(kept, refilled);
      if (refusedForHeldNote(state.placedItems, [...kept, ...numbered], nothingFilledLine)) return null;
      // The store's limit holds here too (B2): a fill that needs more than the store has sets down nothing.
      if (refusedByStore(state.placedItems, [...kept, ...numbered])) return null;
      set({ placedItems: [...kept, ...numbered] });
      announcePlaced(numbered.map((item) => item.id));
      // A receipt one Undo takes back (planner-qol C-02): it may have moved and taken away rounds.
      postPlacementNotice(fillOverReceipt(fill.plan), { undo: true });
      return fill.plan;
    }
    // Room dimensions are render-space; the plan works in metres. Spacing runs
    // between the backs of the chairs (lib/auto-fill). A room whose walls are
    // not the centred rectangle of its size hands over its floor, and no group
    // is planned outside its walls.
    const plan = planBanquetFill(tableItem, targetGuests, chairsPerTable, toRealWorld(dims.width), toRealWorld(dims.length), { doorSpaces: roomDoorKeepOuts(), floor: dims.floor });
    if (plan === null) return null;

    // Map each planned table (metres, in the room) back to render space and
    // build a full table+chairs group at floor level.
    const placedItems: PlacedItem[] = [];
    for (const t of plan.tables) {
      const group = createTableGroup(
        catalogueItemId,
        toRenderSpace(t.xM),
        toRenderSpace(t.zM),
        t.rotationY,
        plan.seatsPerTable,
      );
      placedItems.push(...group);
    }
    if (placedItems.length === 0) return null;

    const retainedApplicators = state.placedItems.filter(
      (item) => !isSceneFurniturePlacement(item),
    );
    const numbered = numberNew(retainedApplicators, placedItems);
    // This fill clears the floor first. The planner offers it on an empty floor only (lib/auto-fill canLayOut); the rule holds here whoever calls.
    if (refusedForHeldNote(state.placedItems, [...retainedApplicators, ...numbered], nothingFilledLine)) return null;
    if (refusedByStore(state.placedItems, [...retainedApplicators, ...numbered])) return null;
    set({ placedItems: [...retainedApplicators, ...numbered] });
    announcePlaced(numbered.map((item) => item.id));
    return plan;
  },

  autoArrangeTheatre: (chairItemId: string, targetGuests: number) => {
    if (isLayoutTimelineMutationLocked()) return null;
    const chairItem = getCatalogueItem(chairItemId);
    if (chairItem === undefined || chairItem.category !== "chair") return null;

    const dims = useRoomDimensionsStore.getState().dimensions;
    // Room dimensions are render-space; the plan works in metres. The rows start with this chair and
    // go on in the hall's order as each kind runs out (Blake, 28 Oct 2026), as the prompt previewed.
    const plan = planTheatreFill(chairItem, targetGuests, toRealWorld(dims.width), toRealWorld(dims.length), {
      doorSpaces: roomDoorKeepOuts(),
      chairSupply: plannerChairSupply(chairItem.slug),
      floor: dims.floor,
    });
    if (plan === null) return null;

    // Each planned seat (metres, in the room, facing the stage) → a floor-level
    // chair of its row's kind in render space. No groups — theatre chairs stand alone.
    const placedItems = plan.seats.map((s) =>
      createPlacedItem(s.chairItemId, toRenderSpace(s.xM), toRenderSpace(s.zM), s.rotationY, null, 0),
    );
    const retainedApplicators = get().placedItems.filter(
      (item) => !isSceneFurniturePlacement(item),
    );
    // Theatre rows replace the whole floor (canLayOut offers them on an empty one): never a piece with a held note.
    if (refusedForHeldNote(get().placedItems, [...retainedApplicators, ...placedItems], nothingFilledLine)) return null;
    if (refusedByStore(get().placedItems, [...retainedApplicators, ...placedItems])) return null;
    set({ placedItems: [...retainedApplicators, ...placedItems] });
    announcePlaced(placedItems.map((item) => item.id));
    return plan;
  },

  fillSeatShortfall: (guests: number) => {
    if (isLayoutTimelineMutationLocked()) return null;
    const dims = useRoomDimensionsStore.getState().dimensions;
    const fix = applySeatShortfallFix({
      placedItems: get().placedItems,
      guests,
      roomWidthM: toRealWorld(dims.width),
      roomLengthM: toRealWorld(dims.length),
      doorSpaces: roomDoorKeepOuts(),
      floor: dims.floor,
    });
    if (fix === null) return null;
    // One write, so the editor history records one step and one undo takes it back.
    if (refusedByStore(get().placedItems, fix.placedItems)) return null;
    set({ placedItems: [...fix.placedItems] });
    announcePlaced(fix.addedIds);
    return fix;
  },

  breakFromGroup: (id: string) => {
    if (isLayoutTimelineMutationLocked()) return;
    const state = get();
    set({
      placedItems: state.placedItems.map((item) =>
        item.id === id ? { ...item, groupId: null } : item,
      ),
    });
  },

  moveGroup: (itemId: string, dx: number, dz: number) => {
    if (isLayoutTimelineMutationLocked()) return;
    const state = get();
    const memberIds = getGroupMemberIds(itemId, state.placedItems);
    set({
      placedItems: numberEdited(state.placedItems.map((item) => {
        if (!memberIds.has(item.id)) return item;
        const newX = item.x + dx;
        const newZ = item.z + dz;
        const surfaceY = candidateSurfaceHeight(
          item.catalogueItemId,
          newX,
          newZ,
          state.placedItems,
          memberIds,
        );
        return { ...item, x: newX, z: newZ, y: surfaceY };
      }), memberIds),
    });
  },

  moveItemsByDelta: (ids: ReadonlySet<string>, dx: number, dz: number) => {
    if (isLayoutTimelineMutationLocked()) return;
    if (ids.size === 0) return;
    const state = get();
    // Moving items can only land on items that stay put. Filtering those once
    // keeps a large multi-item drag linear instead of rescanning the whole
    // layout for every moving item (30 ms per pointer move at 1,287 items).
    const stationary = state.placedItems.filter((item) => !ids.has(item.id));
    set({
      placedItems: numberEdited(state.placedItems.map((item) => {
        if (!ids.has(item.id)) return item;
        const newX = item.x + dx;
        const newZ = item.z + dz;
        const surfaceY = candidateSurfaceHeight(
          item.catalogueItemId,
          newX,
          newZ,
          stationary,
          ids,
        );
        return { ...item, x: newX, z: newZ, y: surfaceY };
      }), ids),
    });
  },

  moveItemsInRoom: (ids: ReadonlySet<string>, dx: number, dz: number) => {
    if (isLayoutTimelineMutationLocked() || ids.size === 0) return NO_MOVE;
    const moving = get().placedItems.filter((item) => ids.has(item.id));
    const move = keepInRoom(currentRoomEdge(), moving, dx, dz);
    if (move !== null && (move.dx !== 0 || move.dz !== 0)) get().moveItemsByDelta(ids, move.dx, move.dz);
    return move;
  },

  groupItems: (ids: ReadonlySet<string>) => {
    if (isLayoutTimelineMutationLocked()) return;
    if (ids.size < 2) return;
    const state = get();
    const expandedIds = expandIdsToGroupMembers(ids, state.placedItems);
    if (expandedIds.size < 2) return;
    // Tables keep their own chairs: Group never joins two dining tables (QoL B-03; a table with a lectern or a floor may group).
    if (diningTablesAmong(state.placedItems.filter((item) => expandedIds.has(item.id))).length > 1) return;
    const newGroupId = generatePlacedId();
    set({
      placedItems: state.placedItems.map((item) =>
        expandedIds.has(item.id) ? { ...item, groupId: newGroupId } : item,
      ),
    });
  },

  ungroupItems: (ids: ReadonlySet<string>) => {
    if (isLayoutTimelineMutationLocked()) return;
    if (ids.size === 0) return;
    const state = get();
    // Each table keeps its own chairs; everything else leaves the group (lib/table-group ungroupedKeepingTables).
    const ungrouped = ungroupedKeepingTables(expandIdsToGroupMembers(ids, state.placedItems), state.placedItems);
    if (ungrouped === state.placedItems) return;
    set({ placedItems: ungrouped });
  },
}));
