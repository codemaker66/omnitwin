import { seatsFor } from "@omnitwin/types";
import { itemsMatch } from "../../components/editor/EditorBridge.js";
import { toRenderSpace } from "../../constants/scale.js";
import { isEditorGestureActive, useEditorStore } from "../../stores/editor-store.js";
import { useLayoutLiveStore } from "../../stores/layout-live-store.js";
import { usePlacementNoticeStore } from "../../stores/placement-notice-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useRoomDimensionsStore } from "../../stores/room-dimensions-store.js";
import { getCatalogueItemBySlug } from "../catalogue.js";
import { plannerChairSlug } from "../furniture-defaults.js";
import { createGhostWorld, obstacleAt, refusalChip } from "../ghost-truth.js";
import { composeWithOverlay } from "../layout-live/live-document.js";
import { isLayoutTimelineMutationLocked } from "../layout-timeline-preview-lock.js";
import { createPlacedItem } from "../placement.js";
import { standing } from "../placement-edit.js";
import type { PlannerRoomDimensions } from "../room-floor.js";
import { createTableGroup } from "../table-group.js";
import { blueprintPointToEditorPosition } from "./adapt.js";
import type { Point, RoomDimensions } from "./types.js";

const shelf = ["round-table-6ft", "trestle-6ft", "banquet-chair", "poseur-table", "bar-counter"] as const;
export type DeskPiece = (typeof shelf)[number];
type Placement = { ok: true; id: string } | { ok: false; message: string };

function sameFrame(plan: RoomDimensions, room: PlannerRoomDimensions): boolean {
  const { positionX, positionZ } = blueprintPointToEditorPosition({ x: 0, y: 0 }, plan);
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-8;
  return near(toRenderSpace(plan.widthM), room.width) && near(toRenderSpace(plan.lengthM), room.length)
    && near(positionX, room.floor?.minX ?? -room.width / 2) && near(positionZ, room.floor?.minZ ?? -room.length / 2);
}

/** Place at the chosen point, in metres from the top-left of the drawn plan.
 * As in 3D, a hand placement can enter a door's clear space. DoorClearNotice
 * names the affected door and offers to move the set clear. */
export function addDeskFurniture(
  piece: DeskPiece, center: Point, room: RoomDimensions, chairs = piece === "round-table-6ft" ? 8 : 0,
): Placement {
  const editor = useEditorStore.getState();
  const placement = usePlacementStore.getState();
  const dimensions = useRoomDimensionsStore.getState().dimensions;
  if (isLayoutTimelineMutationLocked()) return { ok: false, message: "Exit the timeline preview to add furniture." };
  if (editor.lockReason !== null || editor.reviewLockRefused) return { ok: false, message: "This layout is read-only." };
  if (editor.saveConflict !== null) return { ok: false, message: "Resolve the layout changes before adding furniture." };
  if (isEditorGestureActive()) return { ok: false, message: "Finish the current edit before adding furniture." };
  if (editor.configId === null || editor.isLoading || !editor.space || editor.spaceId !== editor.space.id
    || !sameFrame(room, dimensions)) {
    return { ok: false, message: "Open a room plan before adding furniture." };
  }

  // EditorBridge syncs a direct editor change on the following React commit.
  // Adding to the old floor before that would replay stale objects into the plan.
  const shown = composeWithOverlay(editor.objects, useLayoutLiveStore.getState().overlay);
  if (!itemsMatch(placement.placedItems, shown)) {
    return { ok: false, message: "The layout changed. Choose the spot again." };
  }
  // A loose chair should match the ones the event puts around a table.
  const item = getCatalogueItemBySlug(piece === "banquet-chair" ? plannerChairSlug() : piece);
  if (!shelf.includes(piece) || item === undefined) return { ok: false, message: "Choose a piece from the shelf." };
  if (!Number.isInteger(chairs) || chairs < 0 || chairs > (seatsFor(item)?.max ?? 0)) {
    return { ok: false, message: "Choose a valid number of chairs for this piece." };
  }
  const { positionX: x, positionZ: z } = blueprintPointToEditorPosition(center, room);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { ok: false, message: "Choose a spot inside the room." };
  const pieces = chairs === 0 ? [createPlacedItem(item.id, x, z)] : createTableGroup(item.id, x, z, 0, chairs);
  if (pieces.length !== chairs + 1) return { ok: false, message: "Try fewer chairs at this table." };
  const world = createGhostWorld(placement.placedItems, dimensions);
  const settled = standing(pieces, world);
  const obstacle = obstacleAt(settled, world);
  if (obstacle !== null) return { ok: false, message: refusalChip(obstacle) };

  // One store write enforces venue caps and available stock for every piece.
  // EditorBridge records this as one history entry and schedules the save.
  const previous = usePlacementNoticeStore.getState().notice;
  editor.bumpHistoryEpoch();
  const [id] = placement.placeSetup(settled);
  if (id === undefined) {
    const notice = usePlacementNoticeStore.getState().notice;
    return { ok: false, message: notice !== null && notice !== previous ? notice.text : "Could not add this furniture." };
  }
  return { ok: true, id };
}
