import { useEditorStore } from "../stores/editor-store.js";
import { useToolStore } from "../stores/tool-store.js";
import { useCatalogueStore } from "../stores/catalogue-store.js";
import { currentRoomEdge, usePlacementStore, type SeatChange } from "../stores/placement-store.js";
import { saveKeeps, type RoomMove } from "./room-edge.js";
import { useSelectionStore } from "../stores/selection-store.js";
import { useMeasurementStore } from "../stores/measurement-store.js";
import { useMarkupStore } from "../stores/markup-store.js";
import { useLayoutTimelinePreviewStore } from "../stores/layout-timeline-preview-store.js";
import { useCockpitStore } from "../stores/cockpit-store.js";
import { postPlacementNotice, usePlacementNoticeStore, type PlacementNotice } from "../stores/placement-notice-store.js";
import { useRoomDimensionsStore } from "../stores/room-dimensions-store.js";
import { toRenderSpace } from "../constants/scale.js";
import { getCatalogueItem } from "./catalogue.js";
import { isDiningTableItem } from "./furniture-semantics.js";
import { createGhostWorld, type GhostWorld } from "./ghost-truth.js";
import { expandIdsToGroupMembers, type PlacedItem } from "./placement.js";
import {
  allPieceIds,
  copyPieces,
  piecesOfKindIds,
  planDuplicate,
  planPaste,
  type EditPlan,
  type FloorOffset,
  type PlannerClipboard,
} from "./placement-edit.js";
import { plannerFeatureEnabled } from "./planner-features.js";
import { ROTATION_SNAP_RAD, snapRotation } from "./selection.js";
import { isSceneFurniturePlacement } from "./table-dressing.js";
import { diningTablesAmong, tableGroupSeatCapacity, tableOwnChairs, ungroupedKeepingTables } from "./table-group.js";
import {
  KEY_PRIORITY,
  letter,
  shiftedLetter,
  useEscapeLayer,
  usePlannerKeyBindings,
  type KeyBinding,
  type KeyChord,
} from "./planner-keys.js";

// ---------------------------------------------------------------------------
// The planner's keymap (spec 11; T-671 slice 5), on lib/planner-keys.ts.
//
// The tool keys and the tools' Escapes live here, mounted once by the editor
// page, so they hold whichever chrome is on screen. The keys that need the
// scene (the camera's facing for a nudge, a drag to cancel) are built here
// and registered by the scene's own components. KEY_PRIORITY orders them.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Turning (spec 11: Q and E opposite ways, the same whether placing or
// selected, F-06; R a quarter turn, Shift R back). Angles are three.js
// rotationY, positive anticlockwise seen from above: Q turns anticlockwise,
// as it always did for the piece in hand, and E clockwise.
// ---------------------------------------------------------------------------

export const QUARTER_TURN_RAD = Math.PI / 2;

/**
 * How far a key turns a piece, or null for a key that does not turn. Q and E
 * are a pair by where they sit (left and right of W); R is a letter.
 */
export function turnForKey(press: Pick<KeyboardEvent, "code" | "key" | "shiftKey">): number | null {
  if (press.code === "KeyQ") return ROTATION_SNAP_RAD;
  if (press.code === "KeyE") return -ROTATION_SNAP_RAD;
  if (press.key.toLowerCase() === "r") return press.shiftKey ? QUARTER_TURN_RAD : -QUARTER_TURN_RAD;
  return null;
}

const TURN_CHORDS: readonly KeyChord[] = [{ code: "KeyQ" }, { code: "KeyE" }, ...letter("r"), ...shiftedLetter("r")];

// ---------------------------------------------------------------------------
// Nudging (spec 11: arrows nudge 10 cm, Shift 1 m, Alt 1 cm).
// ---------------------------------------------------------------------------

export const NUDGE_METRES = { fine: 0.01, step: 0.1, coarse: 1 } as const;

export function nudgeMetres(modifiers: { readonly shiftKey: boolean; readonly altKey: boolean }): number {
  if (modifiers.altKey) return NUDGE_METRES.fine;
  if (modifiers.shiftKey) return NUDGE_METRES.coarse;
  return NUDGE_METRES.step;
}

export interface FloorDirection {
  readonly x: number;
  readonly z: number;
}

/**
 * The way an arrow moves a piece across the floor: Up is away from the viewer
 * along the room axis nearest the view, Right is square to it. Moves keep to
 * the room's axes, so a row stays a row however the camera is turned.
 * `screenUp` is the floor direction that runs up the screen.
 */
export function arrowFloorDirection(code: string, screenUp: FloorDirection): FloorDirection | null {
  const alongX = Math.abs(screenUp.x) > Math.abs(screenUp.z);
  const up: FloorDirection = alongX
    ? { x: Math.sign(screenUp.x), z: 0 }
    : { x: 0, z: screenUp.z > 0 ? 1 : -1 };
  // Screen right is the floor direction a quarter turn clockwise from up, seen from above.
  const right: FloorDirection = { x: 0 - up.z, z: up.x };
  switch (code) {
    case "ArrowUp": return up;
    case "ArrowDown": return opposite(up);
    case "ArrowRight": return right;
    case "ArrowLeft": return opposite(right);
    default: return null;
  }
}

/** The reverse direction (written so a zero stays +0). */
function opposite(direction: FloorDirection): FloorDirection {
  return { x: 0 - direction.x, z: 0 - direction.z };
}

const ARROW_CHORDS: readonly KeyChord[] = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]
  .map((code) => ({ code, shift: "any", alt: "any" }));

// ---------------------------------------------------------------------------
// Edits, each one undo step.
// ---------------------------------------------------------------------------

/** Runs an edit as exactly one undo step; nothing runs while an act's layout is previewed. */
export function asOneUndoStep(action: () => void): void {
  if (useLayoutTimelinePreviewStore.getState().mode !== "inactive") return;
  useEditorStore.getState().bumpHistoryEpoch();
  try { action(); } finally { useEditorStore.getState().bumpHistoryEpoch(); }
}

/** The selection now. */
export function selectedIds(): ReadonlySet<string> {
  return useSelectionStore.getState().selectedIds;
}

function hasSelection(): boolean {
  return selectedIds().size > 0;
}

function placing(): boolean {
  return useCatalogueStore.getState().selectedItemId !== null;
}

export interface TurnedPiece {
  readonly x: number;
  readonly z: number;
  readonly rotationY: number;
}

/**
 * Where a turn leaves each piece. A table turns with its chairs: the group
 * turns about the table, the table's angle comes to the 15° step and every
 * chair moves round by the same amount, so each still faces the table. A lone
 * piece turns in place. Angles follow three.js rotationY (anticlockwise seen
 * from above is positive).
 */
export function turnedAboutTheirTables(
  placed: readonly PlacedItem[],
  ids: ReadonlySet<string>,
  delta: number,
): Map<string, TurnedPiece> {
  const expanded = expandIdsToGroupMembers(ids, placed);
  const units = new Map<string, PlacedItem[]>();
  for (const item of placed) {
    if (!expanded.has(item.id) || !isSceneFurniturePlacement(item)) continue;
    const key = item.groupId ?? `piece:${item.id}`;
    units.set(key, [...(units.get(key) ?? []), item]);
  }
  const turned = new Map<string, TurnedPiece>();
  for (const members of units.values()) {
    const pivot = members.find((item) => {
      const catalogue = getCatalogueItem(item.catalogueItemId);
      return catalogue !== undefined && isDiningTableItem(catalogue);
    }) ?? members[0];
    if (pivot === undefined) continue;
    const step = snapRotation(pivot.rotationY + delta) - pivot.rotationY;
    const cos = Math.cos(step);
    const sin = Math.sin(step);
    for (const item of members) {
      const dx = item.x - pivot.x;
      const dz = item.z - pivot.z;
      turned.set(item.id, {
        x: pivot.x + dx * cos + dz * sin,
        z: pivot.z - dx * sin + dz * cos,
        rotationY: item.rotationY + step,
      });
    }
  }
  return turned;
}

/** Said when a turn would swing a piece out of the room, where a save would refuse it. */
export const NOT_TURNED_OUTSIDE_ROOM = "Not turned: a piece would stand outside the room's walls.";
/** Said when a nudge would leave a piece standing outside the room, where a save would refuse it. */
export const NOT_MOVED_OUTSIDE_ROOM = "Not moved: it would still stand outside the room's walls.";

/**
 * Turns the selection, each table with its chairs. False when nothing turnable is selected. A turn that would
 * swing a piece (a chair round its table) to where a save refuses it is not made, and the notice says so
 * (lib/room-edge); a piece turned where it stands keeps its centre, so it saves wherever it saved.
 */
export function turnSelection(delta: number): boolean {
  const placed = usePlacementStore.getState().placedItems;
  const turned = turnedAboutTheirTables(placed, selectedIds(), delta);
  if (turned.size === 0) return false;
  const edge = currentRoomEdge();
  const leavesRoom = placed.some((item) => {
    const next = turned.get(item.id);
    return next !== undefined && (next.x !== item.x || next.z !== item.z) && !saveKeeps(edge, next.x, next.z);
  });
  if (leavesRoom) {
    postPlacementNotice(NOT_TURNED_OUTSIDE_ROOM);
    return true;
  }
  asOneUndoStep(() => {
    usePlacementStore.setState({
      placedItems: usePlacementStore.getState().placedItems.map((item) => {
        const next = turned.get(item.id);
        return next === undefined ? item : { ...item, ...next };
      }),
    });
  });
  return true;
}

/**
 * Moves the selection, with each table's chairs, across the floor: stopped at the room's edge, where it slides
 * along it (lib/room-edge). A selection standing outside the room where a save refuses it moves only by a nudge
 * that brings it back in; any other stays where it is, and the notice says why.
 */
export function nudgeSelection(direction: FloorDirection, metres: number): boolean {
  const ids = selectedIds();
  if (ids.size === 0) return false;
  const moving = expandIdsToGroupMembers(ids, usePlacementStore.getState().placedItems);
  // Undefined while a preview holds the layout still: then nothing was asked of the room.
  const nudged: { move: RoomMove | null | undefined } = { move: undefined };
  asOneUndoStep(() => {
    nudged.move = usePlacementStore.getState().moveItemsInRoom(moving, toRenderSpace(direction.x * metres), toRenderSpace(direction.z * metres));
  });
  if (nudged.move === null) postPlacementNotice(NOT_MOVED_OUTSIDE_ROOM);
  return true;
}

/** The chairs round one table: its own, not those of another table grouped with it. */
function seatsAt(table: PlacedItem, placedItems: readonly PlacedItem[]): number {
  return tableOwnChairs(table, placedItems).length;
}

/** One chair more or fewer round each selected table, within what fits. */
export function changeSeatsAtSelectedTables(delta: 1 | -1): boolean {
  const ids = selectedIds();
  const placed = usePlacementStore.getState().placedItems;
  const changes: SeatChange[] = [];
  for (const item of placed) {
    if (!ids.has(item.id) || item.groupId === null) continue;
    const catalogue = getCatalogueItem(item.catalogueItemId);
    if (catalogue === undefined || !isDiningTableItem(catalogue)) continue;
    const seats = seatsAt(item, placed);
    const next = Math.min(Math.max(seats + delta, 1), tableGroupSeatCapacity(item, placed));
    if (next !== seats) changes.push({ tableId: item.id, seats: next });
  }
  if (changes.length === 0) return false;
  // One change, so a table kept for a held note is said once, beside the tables that did change.
  asOneUndoStep(() => { usePlacementStore.getState().rearrangeGroups(changes); });
  return true;
}

export function removeSelection(): boolean {
  const ids = selectedIds();
  if (ids.size === 0) return false;
  asOneUndoStep(() => {
    usePlacementStore.getState().removeItems(ids);
    useSelectionStore.getState().clearSelection();
  });
  return true;
}

export function toggleClothOnSelection(): boolean {
  const ids = selectedIds();
  if (ids.size === 0) return false;
  asOneUndoStep(() => {
    for (const id of ids) usePlacementStore.getState().toggleCloth(id);
  });
  return true;
}

/** Whether the selection is exactly one whole group. */
function selectionIsOneGroup(ids: ReadonlySet<string>): boolean {
  const placed = usePlacementStore.getState().placedItems;
  const expanded = expandIdsToGroupMembers(ids, placed);
  const groups = new Set(placed.filter((item) => expanded.has(item.id)).map((item) => item.groupId));
  return expanded.size >= 2 && groups.size === 1 && !groups.has(null);
}

/** Group's refusal to join two dining tables (QoL B-03): each keeps its own chairs. */
export const TABLES_KEEP_THEIR_CHAIRS = "Tables keep their own chairs · select them together to move them";
/** Ungroup's refusal on a lone table's own group. */
export const A_TABLE_KEEPS_ITS_CHAIRS = "A table keeps its chairs";

/**
 * Ctrl G (and the deck's Group) groups the selection; a group breaks only on
 * Ctrl Shift G (F-24). Two dining tables are never joined, each keeps its
 * own chairs, so that is refused with the reason; a table with a lectern or
 * a dance floor may group. True when the planner handled it, grouped or
 * refused; false when there was nothing to group.
 */
export function groupSelection(): boolean {
  const ids = selectedIds();
  if (ids.size < 2 || selectionIsOneGroup(ids)) return false;
  const placed = usePlacementStore.getState().placedItems;
  const expanded = expandIdsToGroupMembers(ids, placed);
  if (diningTablesAmong(placed.filter((item) => expanded.has(item.id))).length > 1) {
    postPlacementNotice(TABLES_KEEP_THEIR_CHAIRS);
    return true;
  }
  asOneUndoStep(() => { usePlacementStore.getState().groupItems(expanded); });
  useSelectionStore.getState().selectMultiple([...expanded]);
  return true;
}

/**
 * Ctrl Shift G (and the deck's Ungroup) breaks the selected group, each
 * table keeping its own chairs; on a lone table's own group, where only its
 * chairs would leave it, it is refused with the reason. True when handled.
 */
export function ungroupSelection(): boolean {
  const ids = selectedIds();
  if (!selectionIsOneGroup(ids)) return false;
  const placed = usePlacementStore.getState().placedItems;
  const expanded = expandIdsToGroupMembers(ids, placed);
  if (ungroupedKeepingTables(expanded, placed) === placed) {
    postPlacementNotice(A_TABLE_KEEPS_ITS_CHAIRS);
    return true;
  }
  asOneUndoStep(() => { usePlacementStore.getState().ungroupItems(expanded); });
  useSelectionStore.getState().selectMultiple([...expanded]);
  return true;
}

// ---------------------------------------------------------------------------
// Duplicate, copy, paste and select all (card-dock Q-11, spec §18; behind
// editingKeys), each one undo step. The copies take new group, set and
// table ids (lib/placement-edit.ts) and are selected, so a second Ctrl D
// copies the copies one more pitch along.
// ---------------------------------------------------------------------------

/** Where pieces were copied: the layout, its room and its venue (QoL B-X10). */
interface CopiedFrom {
  readonly configId: string | null;
  readonly spaceId: string | null;
  readonly roomName: string | null;
  readonly venueId: string | null;
}

/** A paste into another venue's layout is refused with this. */
export const PASTE_OTHER_VENUE = "Copied in another venue · paste it there";

/** Where the last Ctrl D put its copies, in which layout: a repeat in the same layout goes the same way. */
let lastDuplicate: { readonly offset: FloorOffset; readonly configId: string | null } | null = null;
/** What Ctrl C holds this session, and where it was copied. */
let clipboard: { readonly copied: PlannerClipboard; readonly from: CopiedFrom } | null = null;

/** The open layout, its room and its venue. */
function hereNow(): CopiedFrom {
  const { configId, space } = useEditorStore.getState();
  return { configId, spaceId: space?.id ?? null, roomName: space?.name ?? null, venueId: space?.venueId ?? null };
}

/** "3 tables", "1 table", "4 pieces": what a paste set down, by its tables where it has any. */
function pastedWords(items: readonly PlacedItem[]): string {
  const tables = items.filter((item) => {
    const catalogue = getCatalogueItem(item.catalogueItemId);
    return catalogue !== undefined && isDiningTableItem(catalogue);
  }).length;
  const [count, noun] = tables > 0 ? [tables, "table"] : [items.length, "piece"];
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/** Forgets the session's last duplicate offset and clipboard, and the set-back line a held key said. */
export function resetEditingMemoryForTesting(): void {
  lastDuplicate = null;
  clipboard = null;
  setBackSaidByHeldKey = null;
}

function editingKeys(): boolean {
  return plannerFeatureEnabled("editingKeys");
}

/** The layout and its room as an edit's plan judges them. */
export function editWorld(): GhostWorld {
  return createGhostWorld(usePlacementStore.getState().placedItems, useRoomDimensionsStore.getState().dimensions);
}

/** Sets a plan's copies down as one undo step and selects them; a refusal says why where a placement notice would. */
function landEdit(plan: EditPlan): FloorOffset | null {
  if (!plan.ok) {
    postPlacementNotice(plan.reason);
    return null;
  }
  // The copies come settled where they land (lib/placement-edit): a copy on a dance floor stands on it.
  let placed: readonly string[] = [];
  asOneUndoStep(() => { placed = usePlacementStore.getState().placeSetup(plan.items); });
  if (placed.length === 0) return null;
  useSelectionStore.getState().selectMultiple(placed);
  return plan.offset;
}

/** Ctrl D: the selection, made whole, one pitch away (the last offset this session first). */
export function duplicateSelection(): boolean {
  const ids = selectedIds();
  if (ids.size === 0) return false;
  const { configId } = hereNow();
  // The last offset is the open layout's only: another layout starts afresh.
  const last = lastDuplicate !== null && lastDuplicate.configId === configId ? lastDuplicate.offset : null;
  const offset = landEdit(planDuplicate(ids, editWorld(), last));
  if (offset === null) return false;
  lastDuplicate = { offset, configId };
  return true;
}

/** Ctrl C: the selection, made whole, onto the session's clipboard. */
export function copySelection(): boolean {
  const copied = copyPieces(selectedIds(), usePlacementStore.getState().placedItems);
  if (copied === null) return false;
  clipboard = { copied, from: hereNow() };
  return true;
}

/**
 * Ctrl V: the clipboard set down centred on the floor point under the
 * pointer. Copied in another room, the receipt says where from ("Pasted 3
 * tables from the Grand Hall"); copied in another venue, it is refused.
 */
export function pasteAt(at: { readonly x: number; readonly z: number } | null): boolean {
  if (clipboard === null || at === null) return false;
  const here = hereNow();
  const { copied, from } = clipboard;
  if (from.venueId !== null && here.venueId !== null && from.venueId !== here.venueId) {
    postPlacementNotice(PASTE_OTHER_VENUE);
    return true;
  }
  const plan = planPaste(copied, at, editWorld());
  if (landEdit(plan) === null || !plan.ok) return false;
  // A receipt one Undo takes back: each chrome offers Undo beside it.
  if (from.spaceId !== here.spaceId && from.roomName !== null) postPlacementNotice(`Pasted ${pastedWords(plan.items)} from the ${from.roomName}`, { undo: true });
  return true;
}

// Line up, Move and Replace, which only the new chrome calls, are in lib/planner-edit-commands.ts (T-671).

/** Whether the page has text selected, which Ctrl C copies before any piece. */
function pageTextSelected(): boolean {
  const selection = typeof window === "undefined" ? null : window.getSelection();
  return selection !== null && !selection.isCollapsed && selection.toString().trim() !== "";
}

/** Ctrl A: every piece in the room. */
export function selectAllPieces(): boolean {
  const ids = allPieceIds(usePlacementStore.getState().placedItems);
  if (ids.length === 0) return false;
  useSelectionStore.getState().selectMultiple(ids);
  return true;
}

/** Ctrl Shift A: every piece of the selected pieces' kinds. */
export function selectAllOfKind(): boolean {
  const ids = piecesOfKindIds(usePlacementStore.getState().placedItems, selectedIds());
  if (ids.length === 0) return false;
  useSelectionStore.getState().selectMultiple(ids);
  return true;
}

/** Puts down the piece in hand without placing it. */
export function putDownPieceInHand(): void {
  useCatalogueStore.getState().clearSelection();
  usePlacementStore.getState().clearGhost();
}

// ---------------------------------------------------------------------------
// The scene's bindings (registered by SelectionSystem and PlacementGhost).
// ---------------------------------------------------------------------------

export interface SceneKeyDeps {
  /** Asks the demand-driven canvas for a frame. */
  readonly invalidate: () => void;
  /** Cancels a drag or box in progress before a key edits the selection. */
  readonly cancelGesture: () => void;
  /** The floor direction that runs up the screen, from the camera. */
  readonly screenUp: () => FloorDirection;
  /** The floor point under the pointer, render-space, for a paste; null off the floor. */
  readonly pointerFloor?: () => { readonly x: number; readonly z: number } | null;
}

/** Asks for a frame after an edit, or declines the key when there was nothing to edit. */
function afterEdit(deps: Pick<SceneKeyDeps, "invalidate">, done: boolean): false | undefined {
  if (!done) return false;
  deps.invalidate();
  return undefined;
}

/**
 * The set-back line that a key's press closed a carry with, and the line standing once that press had said all it had
 * to say. A key held down repeats, and a repeat has no carry left to close, so what it says of its own would take the
 * set-back's place: it says the set-back again beside its own line for as long as the line standing is the one that
 * press left (closingTheCarryFirst).
 */
let setBackSaidByHeldKey: { readonly said: PlacementNotice; readonly standing: PlacementNotice } | null = null;

/**
 * A key that edits the selection runs through here. A carry in the hand is closed first: the key's edit is a new undo
 * step, which would leave the carry's gesture stale, and a stale carry is closed by the next move of the pointer without
 * the set-back that a piece stored outside the room is owed (SelectionSystem setBackIfOutside).
 *
 * The planner says one line at a time. Where closing the carry said something (the set-back), what the edit then says
 * follows it in the same line, so the person is told both: the piece went back, and why the key did less than it was
 * asked. An edit that says nothing leaves the carry's line as it was.
 *
 * A repeat of a held key (`repeating`) closes no carry, and keeps the set-back its press said in the same way: while
 * the line standing is the one that press left, its own line follows the set-back again, and does not replace it.
 */
function closingTheCarryFirst<Result>(deps: Pick<SceneKeyDeps, "cancelGesture">, edit: () => Result, repeating = false): Result {
  const notices = usePlacementNoticeStore;
  const before = notices.getState().notice;
  deps.cancelGesture();
  const closing = notices.getState().notice;
  const closed = closing !== before ? closing : null;
  const kept = repeating && setBackSaidByHeldKey !== null && closing === setBackSaidByHeldKey.standing ? setBackSaidByHeldKey.said : null;
  const said = closed ?? kept;
  const result = edit();
  const now = notices.getState().notice;
  if (said !== null && now !== null && now !== closing) {
    postPlacementNotice(`${said.text} ${now.text}`, { undo: now.undo === true, namesNoPiece: now.namesNoPiece === true });
  }
  const standing = notices.getState().notice;
  setBackSaidByHeldKey = said !== null && standing !== null ? { said, standing } : null;
  return result;
}

/** Keys that edit the selection (spec 11). */
export function selectionKeyBindings(deps: SceneKeyDeps): KeyBinding[] {
  const priority = KEY_PRIORITY.selection;
  return [
    {
      keys: TURN_CHORDS, priority, when: hasSelection, mutates: true,
      run: (event) => {
        const delta = turnForKey(event);
        if (delta === null) return false;
        return closingTheCarryFirst(deps, () => afterEdit(deps, turnSelection(delta)));
      },
    },
    {
      keys: ARROW_CHORDS, priority, when: hasSelection, mutates: true, repeat: true,
      run: (event) => {
        const direction = arrowFloorDirection(event.code, deps.screenUp());
        if (direction === null) return false;
        return closingTheCarryFirst(deps, () => afterEdit(deps, nudgeSelection(direction, nudgeMetres(event))), event.repeat);
      },
    },
    {
      keys: [{ code: "Delete" }, { code: "Backspace" }], priority, when: hasSelection, mutates: true,
      run: () => closingTheCarryFirst(deps, () => afterEdit(deps, removeSelection())),
    },
    {
      keys: [{ key: "+" }, { key: "=" }, { code: "NumpadAdd" }], priority, when: hasSelection, mutates: true, repeat: true,
      run: (event) => closingTheCarryFirst(deps, () => afterEdit(deps, changeSeatsAtSelectedTables(1)), event.repeat),
    },
    {
      keys: [{ key: "-" }, { code: "NumpadSubtract" }], priority, when: hasSelection, mutates: true, repeat: true,
      run: (event) => closingTheCarryFirst(deps, () => afterEdit(deps, changeSeatsAtSelectedTables(-1)), event.repeat),
    },
    {
      keys: letter("c"), priority, when: hasSelection, mutates: true,
      run: () => closingTheCarryFirst(deps, () => afterEdit(deps, toggleClothOnSelection())),
    },
    {
      keys: letter("g", { mod: true }), priority, when: hasSelection, mutates: true,
      run: () => closingTheCarryFirst(deps, () => afterEdit(deps, groupSelection())),
    },
    {
      keys: shiftedLetter("g", { mod: true }), priority, when: hasSelection, mutates: true,
      run: () => closingTheCarryFirst(deps, () => afterEdit(deps, ungroupSelection())),
    },
    {
      keys: letter("g"), priority: KEY_PRIORITY.planner,
      run: () => { usePlacementStore.getState().toggleSnap(); },
    },
    {
      // Taken even when refused (the notice says why), so the browser never bookmarks the page instead.
      keys: letter("d", { mod: true }), priority, when: () => editingKeys() && hasSelection() && !placing(), mutates: true,
      run: () => {
        closingTheCarryFirst(deps, () => {
          if (duplicateSelection()) deps.invalidate();
        });
      },
    },
    {
      keys: letter("c", { mod: true }), priority, when: () => editingKeys() && hasSelection() && !pageTextSelected(),
      run: () => (copySelection() ? undefined : false),
    },
    {
      keys: letter("v", { mod: true }), priority, when: () => editingKeys() && !placing(), mutates: true,
      run: () => closingTheCarryFirst(deps, () => afterEdit(deps, pasteAt(deps.pointerFloor?.() ?? null))),
    },
    {
      keys: letter("a", { mod: true }), priority, when: () => editingKeys() && !placing(),
      run: () => afterEdit(deps, selectAllPieces()),
    },
    {
      keys: shiftedLetter("a", { mod: true }), priority, when: () => editingKeys() && hasSelection() && !placing(),
      run: () => afterEdit(deps, selectAllOfKind()),
    },
  ];
}

/** Keys for the piece in hand: Q, E and R turn it as they turn a selection. */
export function placingKeyBindings(deps: Pick<SceneKeyDeps, "invalidate">): KeyBinding[] {
  return [{
    keys: TURN_CHORDS, priority: KEY_PRIORITY.placing, when: placing,
    run: (event) => {
      const delta = turnForKey(event);
      if (delta === null) return false;
      usePlacementStore.getState().rotateGhost(delta);
      deps.invalidate();
    },
  }];
}

// ---------------------------------------------------------------------------
// The tools' keys and Escapes, mounted once by the editor page.
// ---------------------------------------------------------------------------

function inWalk(): boolean {
  return useCockpitStore.getState().walkMode;
}

function toggleTool(tool: "add" | "measure" | "draw"): void {
  const store = useToolStore.getState();
  store.setTool(store.activeTool === tool ? "select" : tool);
}

/** The tools (spec 4.2, 11): A Add (F for one release), M Measure, D Draw, V back to selecting. */
export function toolKeyBindings(): KeyBinding[] {
  const priority = KEY_PRIORITY.planner;
  return [
    {
      keys: [...letter("a"), ...letter("f")], priority, when: () => !inWalk() && !placing(), mutates: true,
      run: () => { toggleTool("add"); },
    },
    {
      keys: letter("m"), priority, when: () => !inWalk(),
      run: () => { toggleTool("measure"); },
    },
    {
      keys: letter("d"), priority, when: () => !inWalk() && !placing(), mutates: true,
      run: () => { toggleTool("draw"); },
    },
    {
      keys: letter("v"), priority,
      run: () => {
        putDownPieceInHand();
        useToolStore.getState().setTool("select");
      },
    },
  ];
}

/**
 * Undo and redo match the letter typed, not where it sits, so Ctrl Z is undo
 * on any keyboard layout. Caps Lock types a capital without Shift.
 */
const UNDO_CHORDS: readonly KeyChord[] = letter("z", { mod: true });
const REDO_CHORDS: readonly KeyChord[] = [...shiftedLetter("z", { mod: true }), ...letter("y", { mod: true })];

/** Undo and redo for the layout; while drawing, Ctrl Z takes back the last stroke. */
export function undoKeyBindings(): KeyBinding[] {
  const drawing = (): boolean => useMarkupStore.getState().active;
  return [
    {
      keys: UNDO_CHORDS, priority: KEY_PRIORITY.pen, when: drawing,
      run: () => { useMarkupStore.getState().undoStroke(); },
    },
    {
      keys: UNDO_CHORDS, priority: KEY_PRIORITY.planner, mutates: true, when: () => !drawing(),
      run: () => { useEditorStore.getState().undo(); },
    },
    {
      keys: REDO_CHORDS, priority: KEY_PRIORITY.planner, mutates: true, when: () => !drawing(),
      run: () => { useEditorStore.getState().redo(); },
    },
  ];
}

const TOOL_KEYS: readonly KeyBinding[] = [...toolKeyBindings(), ...undoKeyBindings()];

function holding(tool: string): () => boolean {
  return () => useToolStore.getState().activeTool === tool;
}

/**
 * The tools' keys, and the Escape layers for what a tool holds: the piece in
 * hand, the tape, the pen, the pill's hands and the selection, each stepping
 * back one press at a time.
 */
export function usePlannerToolKeys(): void {
  usePlannerKeyBindings(TOOL_KEYS);

  // The piece in hand: Esc puts it down and keeps the selection.
  useEscapeLayer("operation", { open: placing, onEscape: putDownPieceInHand });

  // Measure: Esc lets go of a first point, then puts the tape away.
  useEscapeLayer("operation", {
    open: holding("measure"),
    onEscape: () => {
      const measurement = useMeasurementStore.getState();
      if (measurement.pendingPoint !== null) measurement.cancelPending();
      else useToolStore.getState().setTool("select");
    },
  });

  // Draw: Esc lets go of a stroke being drawn, then puts the pen down.
  useEscapeLayer("operation", {
    open: holding("draw"),
    onEscape: () => {
      const markup = useMarkupStore.getState();
      if (markup.draftStroke !== null) markup.cancelStroke();
      else useToolStore.getState().setTool("select");
    },
  });

  // The pill's Move, Rotate and Scale: back to Select.
  useEscapeLayer("operation", {
    open: () => ["move", "rotate", "scale"].includes(useToolStore.getState().activeTool),
    onEscape: () => { useToolStore.getState().setTool("select"); },
  });

  // Last: the selection.
  useEscapeLayer("selection", {
    open: hasSelection,
    onEscape: () => { useSelectionStore.getState().clearSelection(); },
  });
}
