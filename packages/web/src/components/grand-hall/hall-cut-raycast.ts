import { Mesh, type Intersection, type Raycaster } from "three";
import { HALL_WALLS } from "./hall-spec.js";
import { DOOR_SLOTS, LINTEL_RELEASE, inClearedBay } from "./hall-wall-body.js";
import type { HallMaterialKey } from "./hall-builders.js";

// ---------------------------------------------------------------------------
// The room under a raycast as the cutaway draws it
//
// The hall's materials drop every fragment above its wall's cut in the shader
// (hall-materials.ts sectionMask): above a near wall's cut in the overview,
// the whole ceiling there, the relief over a doorway once its lintel has gone,
// and the photographed relief in a window's bay the cut has cleared. Three's
// own raycast reads the geometry, not the shader, so a tape measure clicked on
// the floor met whatever front face stood there unseen: a ledge, a moulding's
// top, a cornice. These are the shader's rules on a hit point, and a raycast
// that keeps only the hits the hall draws, as the doors' leaves have
// (raycastDoorLeaves).
// ---------------------------------------------------------------------------

/** The cut of what belongs to no wall: none. */
const UNCUT = 1000;

/**
 * The cut a vertex of `wall` takes in `cuts` (HALL_WALLS order, then the
 * ceiling's), as the shader's cutOf reads its aWall: below -0.5 no wall, past
 * the four walls the ceiling (hall-ceiling.ts CEILING_CUT_ID).
 */
function cutOf(wall: number, cuts: readonly number[]): number {
  if (wall < -0.5) return UNCUT;
  const index = wall < 0.5 ? 0 : wall < 1.5 ? 1 : wall < 2.5 ? 2 : wall < 3.5 ? 3 : 4;
  return cuts[index] ?? UNCUT;
}

/** Whether the photographed relief of this material clears from a window's bay the cut has cleared (sectionMask's `clearsBays`). */
export function sectionMaskClearsBays(key: HallMaterialKey): boolean {
  return key === "wallPhoto" || key === "wallPhotoGloss";
}

/**
 * Whether the hall draws a fragment at world (x, y, z) of `wall` (its aWall),
 * standing in a corner against `neighbour` (its aWallB, -1 for none), for
 * these cuts: under the cut (the lower of the two walls' in a corner), not
 * over a doorway once the cut has taken the lintel there, and, for a material
 * that `clearsBays`, not in a window's bay the cut has cleared.
 */
export function drawnUnderTheCuts(
  x: number, y: number, z: number, wall: number, neighbour: number, cuts: readonly number[], clearsBays: boolean,
): boolean {
  const own = cutOf(wall, cuts);
  if (!(y < Math.min(own, cutOf(neighbour, cuts)))) return false;
  const index = Math.round(wall);
  if (own < LINTEL_RELEASE) {
    for (const slot of DOOR_SLOTS) {
      if (slot.wall !== index || y <= slot.head) continue;
      const u = (x - slot.origin[0]) * slot.tangent[0] + (z - slot.origin[1]) * slot.tangent[1];
      if (u > slot.u0 && u < slot.u1) return false;
    }
  }
  const frame = HALL_WALLS[index];
  if (clearsBays && frame !== undefined) {
    const dx = x - frame.origin[0];
    const dz = z - frame.origin[2];
    const u = dx * frame.tangent[0] + dz * frame.tangent[2];
    const behind = -(dx * frame.normal[0] + dz * frame.normal[2]);
    if (inClearedBay(index, u, y, behind, own)) return false;
  }
  return true;
}

/**
 * Three's raycast for a mesh of the hall, keeping only the hits the hall
 * draws for `cuts` (drawnUnderTheCuts, read at each hit's face). A geometry
 * without its walls (no aWall) keeps every hit. Assign it as the mesh's
 * `raycast` (GrandHallModel).
 */
export function raycastUnderTheCuts(
  mesh: Mesh, raycaster: Raycaster, intersects: Intersection[], cuts: readonly number[], clearsBays: boolean,
): void {
  const from = intersects.length;
  Mesh.prototype.raycast.call(mesh, raycaster, intersects);
  const wall = mesh.geometry.attributes["aWall"];
  if (wall === undefined) return;
  const neighbour = mesh.geometry.attributes["aWallB"];
  let kept = from;
  for (let index = from; index < intersects.length; index++) {
    const hit = intersects[index];
    if (hit === undefined) continue;
    const vertex = hit.face?.a;
    const drawn = vertex === undefined || drawnUnderTheCuts(
      hit.point.x, hit.point.y, hit.point.z, wall.getX(vertex), neighbour?.getX(vertex) ?? -1, cuts, clearsBays,
    );
    if (drawn) {
      intersects[kept] = hit;
      kept += 1;
    }
  }
  intersects.length = kept;
}

/** A mesh's `raycast` as three calls it, on the mesh. */
export type HallMeshRaycast = (this: Mesh, raycaster: Raycaster, intersects: Intersection[]) => void;

/**
 * The raycast each of the hall's meshes takes, by its material: under the
 * cuts `cuts` gives at the moment of the cast (the frame's eased cuts), and
 * clearing a cut bay only for the materials whose mask does. GrandHallModel
 * gives every room, wall and threshold mesh the one for its material.
 */
export function hallMeshRaycasts(cuts: () => readonly number[]): (key: HallMaterialKey) => HallMeshRaycast {
  const underTheCuts = (clearsBays: boolean): HallMeshRaycast => function raycast(this: Mesh, raycaster: Raycaster, intersects: Intersection[]): void {
    raycastUnderTheCuts(this, raycaster, intersects, cuts(), clearsBays);
  };
  const clearing = underTheCuts(true);
  const keeping = underTheCuts(false);
  return (key) => (sectionMaskClearsBays(key) ? clearing : keeping);
}
