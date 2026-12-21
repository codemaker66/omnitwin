import { Mesh, type Intersection, type Object3D } from "three";
import type { Point3 } from "./measurement.js";
import { detectWallHit, type WallHit } from "./guideline.js";
import { PLANNER_INTERACTION_FLOOR_NAME } from "./planner-interaction-floor.js";
import { DRAWN_BY_STAND_IN, NOT_MEASURED } from "./raycast-gate.js";

// ---------------------------------------------------------------------------
// Where a tape lands: the surface under the pointer.
//
// three's Raycaster also returns lines, points and sprites, and picks a line
// anywhere within a metre of the ray (its default Line threshold), reporting
// the point on the line nearest the ray. The floor grid, an earlier tape, a
// guideline and the circulation lines are all lines, so a click on the floor
// landed on whichever of them lay nearest the camera, often most of a metre
// from the pointer, and the tape's length with it.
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
// A round crafted piece is met not on its box but on the geometry it is drawn
// with, hidden beside it (PlacedFurniture's tape surface): its box's corners
// stand 0.41 m clear of a 6 ft round's rim, and a cloth, a poseur's cover with
// its flares down the legs and a bare round's legs are nothing like a box.
// ---------------------------------------------------------------------------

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
    if (isMeasuredSurface(hit.object)) return [hit.point.x, hit.point.y, hit.point.z];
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
