import { Mesh, Vector3, type Intersection, type Object3D } from "three";
import type { Point3 } from "./measurement.js";
import { detectWallHit, type WallHit } from "./guideline.js";
import { PLANNER_INTERACTION_FLOOR_NAME } from "./planner-interaction-floor.js";
import { DRAWN_BY_STAND_IN, NOT_MEASURED, ROUND_FOOTPRINT } from "./raycast-gate.js";

// ---------------------------------------------------------------------------
// Where a tape lands: the surface under the pointer.
//
// three's Raycaster also returns lines, points and sprites, and picks a line
// anywhere within a metre of the ray (its default Line threshold), reporting
// the point on the line nearest the ray. The floor grid, an earlier tape, a
// guideline and the circulation lines are all lines, so a click on the floor
// landed on whichever of them lay nearest the camera, often most of a metre
// from the pointer, and the tape's length and its exit-width colour with it.
// Three also hits meshes that are not drawn: a wall's click plane, the pick
// box beside a piece's own drawn model, a wall faded away, a ceiling taken off.
//
// A tape ends on a mesh the scene draws, and never on one drawn over the room
// that is no surface in it, such as a piece's nameplate standing in mid-air
// over every other surface (NOT_MEASURED). Hidden things that still count: the
// planner's interaction floor, which is the floor in a captured room; the
// meshes behind an opaque stand-in, which are what the stand-in draws; and a
// placed piece's pick box while the instanced layer draws the piece, since the
// layer's meshes take no raycast (PlacedFurniture: the tape lands where a pick
// would, on the box, 2.5 cm above the piece and round its sides).
//
// A round piece's box stands about its circle, its corners 0.41 m clear of a
// 6 ft round's rim: a hit on it counts only over the circle, as far round it
// as the box stands round its sides (ROUND_FOOTPRINT), so the tape lands on
// the top and a floor click beside the rim goes on to the floor. A box with
// square corners (a trestle, a chair, a stage) is its piece's own footprint
// turned with it, so every hit on it counts.
// ---------------------------------------------------------------------------

const local = new Vector3();

/** Whether a hit on a pick box lies over its piece: for a round piece, over the circle the box stands about. */
function overThePiece(hit: Intersection): boolean {
  const object = hit.object;
  if (object.userData[ROUND_FOOTPRINT] !== true || !(object instanceof Mesh)) return true;
  const geometry = object.geometry;
  if (geometry.boundingBox === null) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (box === null) return true;
  object.worldToLocal(local.copy(hit.point));
  const radius = Math.min(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
  const dx = local.x - (box.max.x + box.min.x) / 2;
  const dz = local.z - (box.max.z + box.min.z) / 2;
  return dx * dx + dz * dz <= radius * radius + 1e-9;
}

/** Whether a tape may end on this object: a surface the scene draws. */
export function isMeasuredSurface(object: Object3D): boolean {
  if (!(object instanceof Mesh)) return false;
  if (object.name === PLANNER_INTERACTION_FLOOR_NAME) return true;
  for (let node: Object3D | null = object; node !== null; node = node.parent) {
    if (!node.visible && node.userData[DRAWN_BY_STAND_IN] !== true) return false;
    // Drawn over the room, never in it: a nameplate.
    if (node.userData[NOT_MEASURED] === true) return false;
  }
  return true;
}

/** The first drawn surface among a raycast's hits, nearest first: where Measure's point goes. */
export function measuredPoint(hits: readonly Intersection[]): Point3 | null {
  for (const hit of hits) {
    if (isMeasuredSurface(hit.object) && overThePiece(hit)) return [hit.point.x, hit.point.y, hit.point.z];
  }
  return null;
}

/** The first wall among a raycast's hits that is a drawn surface: where the T tape's guideline starts. */
export function measuredWallHit(hits: readonly Intersection[]): WallHit | null {
  for (const hit of hits) {
    if (!isMeasuredSurface(hit.object)) continue;
    const wallHit = detectWallHit([hit.point.x, hit.point.y, hit.point.z], hit.object.name);
    if (wallHit !== null) return wallHit;
  }
  return null;
}
