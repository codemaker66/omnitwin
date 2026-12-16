import { Matrix4, Mesh, Ray, Vector3, type Intersection, type Object3D } from "three";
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
// 6 ft round's rim. The tape meets it as the cylinder inside it, as far round
// the circle as the box stands round its sides (ROUND_FOOTPRINT): its top,
// and its side from the height the model draws one (a cloth or cover to the
// floor, a bare top only at its edge). So the tape lands on a top or a cloth,
// and a floor click beside the rim, or seen under a bare top, goes on to the
// floor. A box with square corners (a trestle, a chair, a stage) is its
// piece's own footprint turned with it, so every hit on it counts.
// ---------------------------------------------------------------------------

const local = new Vector3();
const toLocal = new Matrix4();
const localRay = new Ray();

/** Where a tape that meets this hit lands, and how far along the ray: null where it passes on. */
interface Landing {
  readonly point: Point3;
  readonly distance: number;
}

/**
 * Where the ray meets a round piece's cylinder (radius `radius` about (cx, cz)
 * in the proxy's frame, from `from` up to `top`): its top or its side, the
 * nearer, ahead of the ray's origin. Null where it misses.
 */
function cylinderEntry(ray: Ray, radius: number, cx: number, cz: number, from: number, top: number): number | null {
  const { origin: o, direction: d } = ray;
  let best: number | null = null;
  if (Math.abs(d.y) > 1e-12) {
    const t = (top - o.y) / d.y;
    const x = o.x + t * d.x - cx;
    const z = o.z + t * d.z - cz;
    if (t >= 0 && x * x + z * z <= radius * radius + 1e-9) best = t;
  }
  const a = d.x * d.x + d.z * d.z;
  if (a > 1e-12) {
    const ox = o.x - cx;
    const oz = o.z - cz;
    const b = 2 * (ox * d.x + oz * d.z);
    const c = ox * ox + oz * oz - radius * radius;
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      const y = o.y + t * d.y;
      if (t >= 0 && y >= from && y <= top && (best === null || t < best)) best = t;
    }
  }
  return best;
}

/**
 * Where the tape lands for a hit on a drawn surface. On a round piece's pick
 * box it lands where the ray meets the cylinder inside the box, or passes on.
 * Without the ray (a caller that has only the hits), a hit on the box's top
 * counts over the circle and one on its side from the drawn side's height up.
 */
function landing(hit: Intersection, ray: Ray | undefined): Landing | null {
  const object = hit.object;
  const drawnFrom: unknown = object.userData[ROUND_FOOTPRINT];
  const here = { point: [hit.point.x, hit.point.y, hit.point.z] as const, distance: hit.distance };
  if (typeof drawnFrom !== "number" || !(object instanceof Mesh)) return here;
  const geometry = object.geometry;
  if (geometry.boundingBox === null) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (box === null) return here;
  const radius = Math.min(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
  const cx = (box.max.x + box.min.x) / 2;
  const cz = (box.max.z + box.min.z) / 2;
  if (ray === undefined) {
    object.worldToLocal(local.copy(hit.point));
    const dx = local.x - cx;
    const dz = local.z - cz;
    const onTop = local.y >= box.max.y - 1e-6;
    return (onTop ? dx * dx + dz * dz <= radius * radius + 1e-9 : local.y >= drawnFrom) ? here : null;
  }
  localRay.copy(ray).applyMatrix4(toLocal.copy(object.matrixWorld).invert());
  const t = cylinderEntry(localRay, radius, cx, cz, drawnFrom, box.max.y);
  if (t === null) return null;
  localRay.at(t, local).applyMatrix4(object.matrixWorld);
  return { point: [local.x, local.y, local.z], distance: ray.origin.distanceTo(local) };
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

/**
 * The nearest drawn surface among a raycast's hits (nearest first) along
 * `ray`, the ray they were cast along: where Measure's point goes.
 */
export function measuredPoint(hits: readonly Intersection[], ray?: Ray): Point3 | null {
  let best: Landing | null = null;
  for (const hit of hits) {
    // A landing is never nearer than its hit, so no later hit can beat one already found.
    if (best !== null && hit.distance >= best.distance) break;
    if (!isMeasuredSurface(hit.object)) continue;
    const here = landing(hit, ray);
    if (here !== null && (best === null || here.distance < best.distance)) best = here;
  }
  return best === null ? null : [best.point[0], best.point[1], best.point[2]];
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
