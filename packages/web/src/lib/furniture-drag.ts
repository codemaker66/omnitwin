import type { PlacedItem } from "./placement.js";
import { computeSnapGuides } from "./snap-guide.js";
import type { SnapGuide } from "./snap-guide.js";

export interface FurnitureDragPoint {
  readonly x: number;
  readonly z: number;
}

/**
 * The highest a carried piece is held, as a share of the camera's height
 * above the floor.
 *
 * A drag holds a piece on the level plane at the height it was grabbed, so
 * the point grabbed stays under the pointer. That is exact, and calm while
 * the camera stands well above the point: a table top or a chair seat under
 * any camera 1.6 m up or more. Near the camera's own height it is not. The
 * plane's travel for a pointer move is (h - g) / h of the floor's, and a
 * point near eye level is seen near the horizon: a 1.65 m grab under a 1.7 m
 * eye ran 3.7 m for 100 px down, and could not be pushed away at all; above
 * the eye the plane is met only by rays going up, so the piece went away as
 * the pointer came down, or did not move. So the plane is held no higher than
 * half the camera's height, and a piece grabbed higher is held by the point
 * on its own vertical at that height, kept where it shows against the pointer
 * (holdHeight, and SelectionSystem). Its travel is then never null below the
 * horizon, never turned round, and that of a piece grabbed at half the
 * camera's height: 1.6 m for 100 px down for a piece 4 m before a 1.7 m eye.
 * Lowering the plane under the pointer itself, without that shift, made it
 * worse: the press ray meets the lower plane far behind the piece, and the
 * same grab ran 62 m away for 100 px down.
 */
export const HOLD_SHARE_OF_CAMERA_HEIGHT = 0.5;

/**
 * The height of the level plane a piece grabbed `grabY` metres up is carried
 * on under a camera `cameraY` metres up: the grab height, no higher than
 * HOLD_SHARE_OF_CAMERA_HEIGHT of the camera's, never below the floor.
 */
export function holdHeight(grabY: number, cameraY: number): number {
  return Math.min(Math.max(0, grabY), Math.max(0, HOLD_SHARE_OF_CAMERA_HEIGHT * cameraY));
}

export interface FurnitureDragFrame {
  readonly targetX: number;
  readonly targetZ: number;
  readonly dx: number;
  readonly dz: number;
  readonly guides: readonly SnapGuide[];
}

/**
 * Computes one active furniture-drag frame.
 *
 * Active dragging is deliberately continuous: the object follows the
 * pointer/grab point exactly and smart alignment stays visual-only. Hard
 * snapping during pointer-move feels like wall/object magnetism and makes
 * tables jump away from the user's hand.
 */
export function computeFluidFurnitureDragFrame(
  primary: PlacedItem,
  floorHit: FurnitureDragPoint,
  grabOffset: FurnitureDragPoint,
  placedItems: readonly PlacedItem[],
  movingIds: ReadonlySet<string>,
): FurnitureDragFrame {
  const targetX = floorHit.x - grabOffset.x;
  const targetZ = floorHit.z - grabOffset.z;
  return {
    targetX,
    targetZ,
    dx: targetX - primary.x,
    dz: targetZ - primary.z,
    guides: computeSnapGuides(
      targetX,
      targetZ,
      primary.catalogueItemId,
      primary.rotationY,
      placedItems,
      movingIds,
      primary.scale,
    ),
  };
}
