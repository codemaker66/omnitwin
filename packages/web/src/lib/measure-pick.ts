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
// A round piece's box stands about its circle, its corners 0.41 m clear of a
// 6 ft round's rim. The tape meets it as the surface its model draws all the
// way round (ROUND_FOOTPRINT, PlacedFurniture's roundTapeProfile): bands up
// its height, each a surface of revolution with a level face at its upper end,
// 2.5 cm out as the box stands. A cloth to the floor is a straight band; a
// poseur's cover draws in to its waist; a bare round is only its top. So the
// tape lands on a top, a cloth or a cover, and a floor click beside a rim,
// seen past a waist or past a bare round's legs, goes on to the floor. A box
// with square corners (a trestle, a chair, a stage) is its piece's own
// footprint turned with it, so every hit on it counts.
// ---------------------------------------------------------------------------

const local = new Vector3();
const toLocal = new Matrix4();
const localRay = new Ray();

/** Where a tape that meets this hit lands, and how far along the ray: null where it passes on. */
interface Landing {
  readonly point: Point3;
  readonly distance: number;
}

/** A round piece's profile in its proxy's frame: bands of [height, radius] points, bottom up. */
type TapeProfile = readonly (readonly (readonly [number, number])[])[];

function isTapeProfile(value: unknown): value is TapeProfile {
  return Array.isArray(value) && value.every((band: unknown) => Array.isArray(band) && band.every((point: unknown) => (
    Array.isArray(point) && point.length === 2 && typeof point[0] === "number" && typeof point[1] === "number"
  )));
}

/**
 * The nearest t ahead of the ray's origin where it meets the surface of
 * revolution about the y axis whose radius runs straight from r0 at y0 to r1
 * at y1, within those heights. Null where it misses.
 */
function frustumEntry(ray: Ray, y0: number, r0: number, y1: number, r1: number): number | null {
  if (y1 - y0 < 1e-9) return null;
  const { origin: o, direction: d } = ray;
  // radius(y) = a + b y
  const b = (r1 - r0) / (y1 - y0);
  const a = r0 - b * y0;
  const at = a + b * o.y;
  const qa = d.x * d.x + d.z * d.z - b * b * d.y * d.y;
  const qb = 2 * (o.x * d.x + o.z * d.z - b * d.y * at);
  const qc = o.x * o.x + o.z * o.z - at * at;
  const roots: number[] = [];
  if (Math.abs(qa) < 1e-12) {
    if (Math.abs(qb) > 1e-12) roots.push(-qc / qb);
  } else {
    const disc = qb * qb - 4 * qa * qc;
    if (disc < 0) return null;
    const root = Math.sqrt(disc);
    roots.push((-qb - root) / (2 * qa), (-qb + root) / (2 * qa));
  }
  let best: number | null = null;
  for (const t of roots) {
    const y = o.y + t * d.y;
    if (t < 0 || y < y0 || y > y1 || a + b * y < 0) continue;
    if (best === null || t < best) best = t;
  }
  return best;
}

/** The nearest t ahead of the ray's origin where it meets the level disc of radius r at height y. */
function discEntry(ray: Ray, y: number, r: number): number | null {
  const { origin: o, direction: d } = ray;
  if (Math.abs(d.y) < 1e-12) return null;
  const t = (y - o.y) / d.y;
  const x = o.x + t * d.x;
  const z = o.z + t * d.z;
  return t >= 0 && x * x + z * z <= r * r + 1e-9 ? t : null;
}

/** The nearest t at which the ray (in the proxy's frame) meets the profile's surfaces. */
function profileEntry(ray: Ray, profile: TapeProfile): number | null {
  const entries: number[] = [];
  for (const band of profile) {
    for (let index = 1; index < band.length; index++) {
      const from = band[index - 1];
      const to = band[index];
      if (from === undefined || to === undefined) continue;
      const side = frustumEntry(ray, from[0], from[1], to[0], to[1]);
      if (side !== null) entries.push(side);
    }
    const top = band[band.length - 1];
    const face = top === undefined ? null : discEntry(ray, top[0], top[1]);
    if (face !== null) entries.push(face);
  }
  return entries.length === 0 ? null : Math.min(...entries);
}

/**
 * Where the tape lands for a hit on a drawn surface. On a round piece's pick
 * box it lands where the ray meets the surface the piece draws all the way
 * round, or passes on.
 */
function landing(hit: Intersection, ray: Ray): Landing | null {
  const object = hit.object;
  const profile: unknown = object.userData[ROUND_FOOTPRINT];
  const here = { point: [hit.point.x, hit.point.y, hit.point.z] as const, distance: hit.distance };
  if (!isTapeProfile(profile)) return here;
  localRay.copy(ray).applyMatrix4(toLocal.copy(object.matrixWorld).invert());
  const t = profileEntry(localRay, profile);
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
export function measuredPoint(hits: readonly Intersection[], ray: Ray): Point3 | null {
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
