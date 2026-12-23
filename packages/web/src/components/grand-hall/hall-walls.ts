// ---------------------------------------------------------------------------
// The hall's walls, as scanned
//
// Each wall is its measured relief (hall-relief.ts) coloured by its
// orthophoto in the wall atlas, so everything on the walls — the panelled
// dado, the pilasters and their capitals, the doorcases and the clock, the
// portraits in their frames, the deacons' boards, the chimneypiece, the
// curtains in the windows and the glazing behind them — stands where the scan
// found it. Faces take their colour from the atlas by projection along the
// wall's normal, which is how the orthophotos were made. The varnished dado
// and attic panelling are glossy; the plaster and the frieze between them are
// matte.
//
// The doors' leaves are modelled (hall-doors.ts), so they can swing open in
// the cutaway: the relief inside each doorway (the closed leaves the atlas
// photographed, and the main door's recess, closed where the scan saw it
// open) is never drawn (drawnRelief), only the reveals at its jambs. Until
// the relief arrives each wall is a flat photograph, open at its doors.
// ---------------------------------------------------------------------------

import { vec, type MeshBuilder, type V3 } from "./mesh-builder.js";
import type { HallBuilders, HallMaterialKey } from "./hall-builders.js";
import type { WallRelief, WallReliefMesh } from "./hall-relief.js";
import { drain, type Steps } from "./hall-slices.js";
import { doorRevealDepth } from "./hall-wall-body.js";
import { HALL_DOORS, HALL_ELEVATION, HALL_OPENINGS, HALL_WALLS, wallPoint, type HallWall, type HallWallId } from "./hall-spec.js";

const E = HALL_ELEVATION;

/**
 * The relief a door's modelled leaves replace, cut away along the doorway's
 * own lines (drawnRelief) rather than by whole triangles, which left slots
 * beside the jambs where a walk saw the night through the wall:
 *
 *   - The shut leaves: every triangle reaching into the leaves' column (the
 *     doorway's clear outline up to LEAF_COLUMN_RISE over the leaves' top,
 *     no more than LEAF_RELIEF_PROUD in front of their face) but the
 *     reveal's sides (faces turned into the doorway, n.u over 0.7 from their
 *     jamb, within REVEAL_SIDE of it) loses what it holds there; the
 *     modelled leaves stand there. The leaves' hardware stands at most
 *     5.3 cm proud of them (the end door's closers; knobs 3.4 cm, the fire
 *     exit's bar 4.8 cm); the doorcases' heads hang 8 cm and more proud over
 *     the leaves' tops, and the fire exit's sign 13 cm, and stay.
 *   - Every triangle reaching into the doorway (between its jambs, under its
 *     head) loses what lies there behind where its reveal stops
 *     (doorRevealDepth, less REVEAL_SIDE_DEPTH): the joint between a shut
 *     leaf's edge and its frame, which the scan saw 9.5 cm deep a centimetre
 *     inside the jamb's line, and the main door's recess, so nothing stands
 *     where an open leaf turns or the body's lining runs. Beyond the jambs
 *     and over the head the relief stays whole: there the body has no face
 *     of its own (the relief is its face), so a hole would see through it.
 *
 * What stays is the photograph in front of those lines: the architrave, the
 * reveal's first centimetres and the doorcase's head, as the walk saw them.
 */
export const DOOR_RELIEF_HEAD = 0.01;
export const REVEAL_SIDE = 0.02;
export const REVEAL_SIDE_DEPTH = 0.005;
export const LEAF_COLUMN_RISE = 0.002;
export const LEAF_RELIEF_PROUD = 0.06;

/** A doorway's clear outline on its wall, up to where its leaves' relief stops, and where its reveal stops. */
export interface DoorOutline {
  readonly opening: string;
  readonly wall: HallWallId;
  readonly u0: number;
  readonly u1: number;
  readonly sill: number;
  readonly top: number;
  readonly head: number;
  readonly reveal: number;
}

export const DOOR_OUTLINES: readonly DoorOutline[] = HALL_DOORS.flatMap((door) => {
  const opening = HALL_OPENINGS.find((candidate) => candidate.id === door.opening);
  if (opening === undefined) return [];
  return [{
    opening: door.opening, wall: opening.wall, u0: opening.centre - opening.width / 2, u1: opening.centre + opening.width / 2,
    sill: opening.sill, top: door.leafTop - DOOR_RELIEF_HEAD, head: opening.head, reveal: doorRevealDepth(door),
  }];
});

/** A wall-local (u, v, depth) point. */
type Corner = readonly [number, number, number];

/** A half-space of wall-local space: sign x (p[axis] - at) > 0. */
export interface ReliefHalfSpace {
  readonly axis: 0 | 1 | 2;
  readonly at: number;
  readonly sign: 1 | -1;
}

/** A box of wall-local space (the intersection of its half-spaces) that the drawn relief keeps nothing of. */
export type ReliefCut = readonly ReliefHalfSpace[];

/** What a doorway takes from a relief triangle near it: the leaves' column (shut leaves only) and the doorway behind its reveal. */
export interface DoorReliefFate {
  readonly door: DoorOutline;
  /** The triangle reaches into the leaves' column and is not a reveal's side: it loses what it holds there. */
  readonly leaf: boolean;
  readonly cuts: readonly ReliefCut[];
}

/** The leaves' column: their whole width and height, from behind them to LEAF_RELIEF_PROUD in front. */
export function leafColumn(door: DoorOutline): ReliefCut {
  return [
    { axis: 0, at: door.u0, sign: 1 }, { axis: 0, at: door.u1, sign: -1 },
    { axis: 1, at: door.top + DOOR_RELIEF_HEAD + LEAF_COLUMN_RISE, sign: -1 },
    { axis: 2, at: door.reveal + LEAF_RELIEF_PROUD, sign: -1 },
  ];
}

/** The doorway (between its jambs, under its head) behind where its reveal stops. */
export function doorwayBehind(door: DoorOutline): ReliefCut {
  return [
    { axis: 0, at: door.u0, sign: 1 }, { axis: 0, at: door.u1, sign: -1 },
    { axis: 1, at: door.head, sign: -1 }, { axis: 2, at: door.reveal - REVEAL_SIDE_DEPTH, sign: -1 },
  ];
}

/** Whether a wall-local point lies inside a cut (strictly, by `slack`). */
export function insideReliefCut(p: Corner, cut: ReliefCut, slack = 0): boolean {
  return cut.every((h) => h.sign * (p[h.axis] - h.at) > slack);
}

/**
 * What the doorway near a relief triangle (wall-local corners) takes from it,
 * or null: none near it, or it misses both of the doorway's cuts.
 */
export function doorReliefFate(wall: HallWallId, corners: readonly Corner[]): DoorReliefFate | null {
  const [a, b, c] = corners;
  if (a === undefined || b === undefined || c === undefined) return null;
  const door = DOOR_OUTLINES.find((outline) => outline.wall === wall
    && corners.some((p) => p[0] > outline.u0 - REVEAL_SIDE && p[0] < outline.u1 + REVEAL_SIDE && p[1] < outline.head + REVEAL_SIDE));
  if (door === undefined) return null;
  const column = leafColumn(door);
  let leaf = touchesCut(corners, column);
  if (leaf) {
    // A reveal's side faces into the doorway, away from its own jamb (a shut
    // leaf's edge, turned to the frame, faces the other way); it keeps what
    // it holds in the leaves' column. Whatever else reaches into the column
    // (the leaves' faces, the architrave's edge) loses it there.
    const u = (a[0] + b[0] + c[0]) / 3;
    const n = vec.cross(vec.sub(b, a), vec.sub(c, a));
    const length = Math.hypot(n[0], n[1], n[2]);
    const fromLow = Math.abs(u - door.u0) < Math.abs(door.u1 - u);
    const intoDoorway = length > 1e-12 && (fromLow ? n[0] : -n[0]) / length > 0.7;
    const nearJamb = Math.min(Math.abs(u - door.u0), Math.abs(door.u1 - u)) < REVEAL_SIDE;
    leaf = !(intoDoorway && nearJamb);
  }
  const cuts = [...(leaf ? [column] : []), doorwayBehind(door)].filter((cut) => touchesCut(corners, cut));
  return cuts.length === 0 ? null : { door, leaf, cuts };
}

/** Whether a convex polygon reaches inside a cut: no one of its half-spaces has the polygon wholly outside. */
function touchesCut(polygon: readonly Corner[], cut: ReliefCut): boolean {
  return cut.every((h) => polygon.some((p) => h.sign * (p[h.axis] - h.at) > 1e-9));
}

/** A convex polygon split by a half-space: its part inside and its part outside (points on the plane go to both). */
function splitPolygon(polygon: readonly Corner[], h: ReliefHalfSpace): { inside: Corner[]; outside: Corner[] } {
  const inside: Corner[] = [];
  const outside: Corner[] = [];
  const side = (p: Corner): number => h.sign * (p[h.axis] - h.at);
  polygon.forEach((p, i) => {
    const q = polygon[(i + 1) % polygon.length] ?? p;
    const fp = side(p);
    const fq = side(q);
    if (fp >= 0) inside.push(p);
    if (fp <= 0) outside.push(p);
    if ((fp > 0 && fq < 0) || (fp < 0 && fq > 0)) {
      const t = fp / (fp - fq);
      const x: Corner = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
      inside.push(x);
      outside.push(x);
    }
  });
  return { inside, outside };
}

/** Twice a polygon's area. */
function doubleArea(polygon: readonly Corner[]): number {
  const first = polygon[0];
  if (first === undefined) return 0;
  let sum: Corner = [0, 0, 0];
  for (let i = 1; i + 1 < polygon.length; i++) {
    const b = polygon[i] ?? first;
    const c = polygon[i + 1] ?? first;
    sum = vec.add(sum, vec.cross(vec.sub(b, first), vec.sub(c, first)));
  }
  return Math.hypot(sum[0], sum[1], sum[2]);
}

/** The pieces of a convex polygon outside a cut (each convex). */
export function subtractReliefCut(polygon: readonly Corner[], cut: ReliefCut): Corner[][] {
  const kept: Corner[][] = [];
  let inside: Corner[] = [...polygon];
  for (const h of cut) {
    if (inside.length < 3) break;
    const split = splitPolygon(inside, h);
    if (split.outside.length >= 3 && doubleArea(split.outside) > 1e-10) kept.push(split.outside);
    inside = split.inside;
  }
  return kept;
}

const drawnCache = new WeakMap<WallRelief, WallRelief>();
const drawnReliefs = new WeakSet<WallRelief>();

/**
 * The relief as the hall draws it: without what the doors' modelled leaves
 * replace and what an open leaf turns through (doorReliefFate), so a leaf
 * never shares a surface with its photographed twin and an open doorway is
 * clear. A triangle a doorway cuts is clipped along the cut's planes (its
 * pieces keep their shared corners and add the points the planes make), so
 * the photograph in front of them stays whole. The walls, the section's
 * slicer and its cap all take this; built once per relief.
 */
export function drawnRelief(relief: WallRelief): WallRelief {
  return drain(drawnReliefSteps(relief));
}

/** Triangles drawnRelief looks at between yields (hall-slices.ts). */
const DRAWN_STEP_TRIANGLES = 1024;

/** drawnRelief as a sliced build (hall-slices.ts): it yields every DRAWN_STEP_TRIANGLES triangles. */
export function* drawnReliefSteps(relief: WallRelief): Steps<WallRelief> {
  if (drawnReliefs.has(relief)) return relief;
  const cached = drawnCache.get(relief);
  if (cached !== undefined) return cached;
  const out = new Map<HallWallId, WallReliefMesh>();
  for (const [id, mesh] of relief) {
    const { positions, indices } = mesh;
    const corner = (i: number): Corner => [positions[i * 3] ?? 0, positions[i * 3 + 1] ?? 0, positions[i * 3 + 2] ?? 0];
    // doorReliefFate's first test, without building the corners: most of a
    // wall's triangles are nowhere near a doorway and are kept as they are.
    const doors = DOOR_OUTLINES.filter((outline) => outline.wall === id);
    const nearDoor = (i: number): boolean => {
      const u = positions[i * 3] ?? 0;
      const v = positions[i * 3 + 1] ?? 0;
      for (const door of doors) if (u > door.u0 - REVEAL_SIDE && u < door.u1 + REVEAL_SIDE && v < door.head + REVEAL_SIDE) return true;
      return false;
    };
    const kept: number[] = [];
    const added: number[] = [];
    let next = positions.length / 3;
    for (let t = 0; t < indices.length; t += 3) {
      if (t > 0 && t % (DRAWN_STEP_TRIANGLES * 3) === 0) yield;
      const i0 = indices[t] ?? 0;
      const i1 = indices[t + 1] ?? 0;
      const i2 = indices[t + 2] ?? 0;
      if (!nearDoor(i0) && !nearDoor(i1) && !nearDoor(i2)) {
        kept.push(i0, i1, i2);
        continue;
      }
      const ids = [i0, i1, i2];
      const corners = ids.map(corner);
      const fate = doorReliefFate(id, corners);
      if (fate === null) {
        kept.push(i0, i1, i2);
        continue;
      }
      // The original corners keep their indices; the planes' new points are added.
      const known = new Map<Corner, number>(corners.map((p, k) => [p, ids[k] ?? 0]));
      let pieces: Corner[][] = [corners];
      for (const cut of fate.cuts) pieces = pieces.flatMap((piece) => subtractReliefCut(piece, cut));
      for (const piece of pieces) {
        const index = piece.map((p) => {
          const existing = known.get(p);
          if (existing !== undefined) return existing;
          added.push(p[0], p[1], p[2]);
          known.set(p, next);
          next += 1;
          return next - 1;
        });
        for (let k = 1; k + 1 < piece.length; k++) {
          // A fan over points the planes made on one line has empty triangles: they are left out.
          if (doubleArea([piece[0] ?? corners[0] ?? [0, 0, 0], piece[k] ?? [0, 0, 0], piece[k + 1] ?? [0, 0, 0]]) <= 1e-12) continue;
          kept.push(index[0] ?? 0, index[k] ?? 0, index[k + 1] ?? 0);
        }
      }
    }
    const all = new Float32Array(positions.length + added.length);
    all.set(positions);
    all.set(added, positions.length);
    out.set(id, { wall: id, positions: added.length === 0 ? positions : all, indices: Uint32Array.from(kept) });
    yield;
  }
  drawnCache.set(relief, out);
  drawnReliefs.add(out);
  return out;
}

/**
 * Relief that stands out from its wall in a corner, against the neighbouring
 * wall, belongs to that wall as much as to its own: each wall's depth map saw
 * the side of whatever stands in the corner (at the door wall's two corners,
 * the doorcases' sides and the radiator case, up to 0.79 m proud). A triangle
 * reaching further from its own wall than SHARED_REACH_MARGIN beyond its
 * nearest point's distance from the neighbour's plane, and more than
 * SHARED_MIN_PROUD in all, takes the lower of the two walls' cuts, so it
 * never stands above a neighbour cut lower than its own wall (Blake's
 * overview, 19 October: a doorcase's side left standing over the cut door
 * wall). Panelling and boards near a corner (under 0.2 m proud, further from
 * the neighbour than that) keep their own wall's cut.
 */
export const SHARED_MIN_PROUD = 0.1;
export const SHARED_REACH_MARGIN = 0.05;

/**
 * The end and fireplace walls' radiator cases run along those walls into
 * their corners with the door wall, up to 0.79 m proud and 0.81 m high. By the
 * rule above they would be the door wall's as well: every triangle of a case
 * within its own depth of the corner, and each long triangle of its top and
 * front that touches there (some reach 3.5 m along the wall). Lowered with the
 * door wall, they left the cases torn open over two metres and more wherever
 * that wall is cut below them: where the hall is shown as a stage
 * (hall-stage-cuts.ts), and for a low camera behind the door wall.
 *
 * They are their own walls'. Nothing of the door wall's stands in those two
 * corners under this height: the shipped relief holds the cases' own profile
 * there, the same from the corner to three metres along (and above the cases
 * nothing proud of the panelling until past this height). So a triangle of
 * either wall wholly under it is not shared with the door wall. The door
 * wall's own depth map saw the fireplace wall's case end-on; that copy stays
 * the fireplace wall's too.
 */
export const CORNER_CASE_TOP = 1.48;

/** Whether `wallIndex`'s radiator case runs into its corner with `neighbour` (CORNER_CASE_TOP). */
function ownsCaseAgainst(wallIndex: number, neighbour: number): boolean {
  const own = HALL_WALLS[wallIndex]?.id;
  return (own === "end" || own === "fireplace") && HALL_WALLS[neighbour]?.id === "door";
}

/**
 * The neighbouring wall a relief triangle shares (its index in HALL_WALLS), or
 * -1. `corners` are its wall-local (u, v, depth) points.
 */
export function sharedNeighbour(wallIndex: number, wallLength: number, corners: readonly (readonly [number, number, number])[]): number {
  let proud = -Infinity;
  let low = Infinity;
  let high = -Infinity;
  let top = -Infinity;
  for (const c of corners) {
    proud = Math.max(proud, c[2]);
    low = Math.min(low, c[0]);
    high = Math.max(high, c[0]);
    top = Math.max(top, c[1]);
  }
  return sharedNeighbourOf(wallIndex, wallLength, proud, low, high, top);
}

/** sharedNeighbour from a triangle's furthest proud, its u extent and its highest point. */
function sharedNeighbourOf(wallIndex: number, wallLength: number, proud: number, low: number, high: number, top: number): number {
  if (proud <= SHARED_MIN_PROUD) return -1;
  // The wall before this one meets its start (u = 0), the next its end.
  const fromStart = low;
  const fromEnd = wallLength - high;
  const count = HALL_WALLS.length;
  let neighbour = -1;
  if (fromStart <= fromEnd && proud > fromStart + SHARED_REACH_MARGIN) neighbour = (wallIndex + count - 1) % count;
  else if (fromEnd < fromStart && proud > fromEnd + SHARED_REACH_MARGIN) neighbour = (wallIndex + 1) % count;
  // A wall's own radiator case in the door wall's corner keeps its own wall's cut.
  if (neighbour >= 0 && top < CORNER_CASE_TOP && ownsCaseAgainst(wallIndex, neighbour)) return -1;
  return neighbour;
}

/**
 * The window or door (its index in HALL_OPENINGS) whose clear outline holds
 * wall-local (u, v) on `wall`, or -1: the rectangle from its sill to its head,
 * with an arched window's semicircular head above (radius half its width).
 * Each relief triangle is tagged by its centroid (`aOpening`), so the cutaway
 * can treat what stands in an opening (curtains, glass, a door's leaves)
 * differently from the walling round it.
 */
export function openingAt(wall: HallWallId, u: number, v: number): number {
  return HALL_OPENINGS.findIndex((opening) => {
    if (opening.wall !== wall) return false;
    const half = opening.width / 2;
    const across = u - opening.centre;
    if (Math.abs(across) > half || v < opening.sill) return false;
    const rise = opening.kind === "arched-window" ? Math.sqrt(Math.max(0, half * half - across * across)) : 0;
    return v <= opening.head + rise;
  });
}

/** Whether wall-local height `v` is in the varnished panelling (dado or attic). */
export function isPanelling(v: number): boolean {
  return v < E.dadoTop + 0.02 || v > E.corniceTop - 0.02;
}

/** The material for a wall face centred at height `v` (the doors' photographed leaves take it too, hall-doors.ts). */
export function wallMaterial(v: number): HallMaterialKey {
  return isPanelling(v) ? "wallPhotoGloss" : "wallPhoto";
}

export function buildHallWalls(hb: HallBuilders, relief: WallRelief | null): void {
  drain(buildHallWallsSteps(hb, relief));
}

/** buildHallWalls as a sliced build (hall-slices.ts): it yields every few hundred triangles of relief. */
export function* buildHallWallsSteps(hb: HallBuilders, relief: WallRelief | null): Steps<void> {
  const drawn = relief === null ? null : yield* drawnReliefSteps(relief);
  for (let index = 0; index < HALL_WALLS.length; index++) {
    const wall = HALL_WALLS[index];
    if (wall === undefined) continue;
    const mesh = drawn?.get(wall.id);
    const previousWall = hb.wall;
    const previousRole = hb.role;
    hb.wall = index;
    hb.role = "wall";
    try {
      if (mesh === undefined) yield* flatWallSteps(hb, wall);
      else yield* reliefWall(hb, wall, index, mesh);
    } finally {
      hb.wall = previousWall;
      hb.role = previousRole;
    }
  }
}

/** A rectangle on the wall at `depth`, facing into the room. */
function wallRect(b: MeshBuilder, wall: HallWall, u0: number, u1: number, v0: number, v1: number, depth: number, cell = 0): void {
  if (u1 - u0 < 1e-5 || v1 - v0 < 1e-5) return;
  b.quadFacing(wallPoint(wall, u0, v0, depth), wallPoint(wall, u1, v0, depth), wallPoint(wall, u1, v1, depth), wallPoint(wall, u0, v1, depth),
    [u0, v0], [u1, v0], [u1, v1], [u0, v1], wall.normal, cell);
}

/** The wall as a flat photograph, shown until its relief arrives, open where its doors' leaves stand. */
function* flatWallSteps(hb: HallBuilders, wall: HallWall): Steps<void> {
  const doors = DOOR_OUTLINES.filter((door) => door.wall === wall.id);
  const bands: readonly (readonly [number, number])[] = [[0, E.dadoTop], [E.dadoTop, E.corniceTop], [E.corniceTop, E.ceiling]];
  for (const [v0, v1] of bands) {
    yield;
    const builder = hb.get(wallMaterial((v0 + v1) / 2));
    // Each band split at the leaves' tops, with the doorways left open below them.
    const splits = [v0, ...doors.map((door) => door.top).filter((top) => top > v0 && top < v1), v1].sort((p, q) => p - q);
    for (let k = 0; k + 1 < splits.length; k++) {
      const lo = splits[k] ?? v0;
      const hi = splits[k + 1] ?? v1;
      let u = 0;
      for (const door of doors.filter((entry) => entry.top >= hi - 1e-9).sort((p, q) => p.u0 - q.u0)) {
        wallRect(builder, wall, u, door.u0, lo, hi, 0, 0.35);
        u = door.u1;
      }
      wallRect(builder, wall, u, wall.length, lo, hi, 0, 0.35);
    }
  }
}

/** Triangles reliefWall builds between yields (hall-slices.ts): each vertex bakes its light, a few microseconds. */
const WALL_STEP_TRIANGLES = 256;

/** The wall's measured relief, split between the glossy and matte photographs. */
function* reliefWall(hb: HallBuilders, wall: HallWall, wallIndex: number, mesh: WallReliefMesh): Steps<void> {
  const { positions, indices } = mesh;
  const count = positions.length / 3;
  const world: V3[] = [];
  for (let i = 0; i < count; i++) {
    if (i > 0 && i % 4096 === 0) yield;
    world.push(wallPoint(wall, positions[i * 3] ?? 0, positions[i * 3 + 1] ?? 0, positions[i * 3 + 2] ?? 0));
  }
  // Area-weighted vertex normals: every face of the relief looks into the room.
  const sums = new Float64Array(count * 3);
  for (let t = 0; t < indices.length; t += 3) {
    if (t > 0 && t % (4096 * 3) === 0) yield;
    const a = indices[t] ?? 0;
    const b = indices[t + 1] ?? 0;
    const c = indices[t + 2] ?? 0;
    const pa = world[a];
    const pb = world[b];
    const pc = world[c];
    if (pa === undefined || pb === undefined || pc === undefined) continue;
    const n = vec.cross(vec.sub(pb, pa), vec.sub(pc, pa));
    for (const k of [a, b, c]) {
      sums[k * 3] = (sums[k * 3] ?? 0) + n[0];
      sums[k * 3 + 1] = (sums[k * 3 + 1] ?? 0) + n[1];
      sums[k * 3 + 2] = (sums[k * 3 + 2] ?? 0) + n[2];
    }
  }
  yield;
  const normalOf = (i: number): V3 => {
    const n: V3 = [sums[i * 3] ?? 0, sums[i * 3 + 1] ?? 0, sums[i * 3 + 2] ?? 0];
    return Math.hypot(n[0], n[1], n[2]) > 1e-12 ? vec.normalize(n) : wall.normal;
  };
  // Each material's builder gets its own copy of the vertices it uses, and a
  // triangle shared with a neighbouring wall, or lying in an opening, its own
  // copies again (they carry that wall's cut, or the opening, too). The
  // copies are keyed by material, neighbour and opening as one number.
  const remaps = new Map<number, Int32Array>();
  const openings = HALL_OPENINGS.length + 1;
  const neighbours = HALL_WALLS.length + 1;
  const previousNeighbour = hb.wallB;
  const previousOpening = hb.opening;
  try {
    for (let t = 0; t < indices.length; t += 3) {
      if (t > 0 && t % (WALL_STEP_TRIANGLES * 3) === 0) yield;
      const i0 = indices[t] ?? 0;
      const i1 = indices[t + 1] ?? 0;
      const i2 = indices[t + 2] ?? 0;
      const u0 = positions[i0 * 3] ?? 0;
      const u1 = positions[i1 * 3] ?? 0;
      const u2 = positions[i2 * 3] ?? 0;
      const v0 = positions[i0 * 3 + 1] ?? 0;
      const v1 = positions[i1 * 3 + 1] ?? 0;
      const v2 = positions[i2 * 3 + 1] ?? 0;
      const proud = Math.max(positions[i0 * 3 + 2] ?? 0, positions[i1 * 3 + 2] ?? 0, positions[i2 * 3 + 2] ?? 0);
      const centreU = (u0 + u1 + u2) / 3;
      const centreV = (v0 + v1 + v2) / 3;
      const key = wallMaterial(centreV);
      const neighbour = sharedNeighbourOf(wallIndex, wall.length, proud, Math.min(u0, u1, u2), Math.max(u0, u1, u2), Math.max(v0, v1, v2));
      const opening = openingAt(wall.id, centreU, centreV);
      const builder = hb.get(key);
      const remapKey = ((key === "wallPhotoGloss" ? 1 : 0) * neighbours + neighbour + 1) * openings + opening + 1;
      let remap = remaps.get(remapKey);
      if (remap === undefined) {
        remap = new Int32Array(count).fill(-1);
        remaps.set(remapKey, remap);
      }
      const target = remap;
      hb.wallB = neighbour;
      hb.opening = opening;
      const vertexOf = (i: number): number => {
        const existing = target[i] ?? -1;
        if (existing >= 0) return existing;
        const u = positions[i * 3] ?? 0;
        const v = positions[i * 3 + 1] ?? 0;
        const created = builder.vertex(world[i] ?? wallPoint(wall, u, v), normalOf(i), [u, v]);
        target[i] = created;
        return created;
      };
      builder.triangle(vertexOf(i0), vertexOf(i1), vertexOf(i2));
    }
  } finally {
    hb.wallB = previousNeighbour;
    hb.opening = previousOpening;
  }
  closeCaseEnds(hb, wall, wallIndex, mesh);
}

/** How near a corner's plane a relief vertex stands to be of the relief's last column, metres (positions are quantised to 0.3 mm). */
const LAST_COLUMN = 1e-3;

type ReliefPoint = readonly [number, number, number];

/**
 * Closes the ends of the end and fireplace walls' relief in the door wall's
 * corners. A relief is a skin over its wall: where it stops at a corner,
 * nothing joins its last column to the wall's plane, and what hides the gap
 * is the neighbouring wall. With the door wall cut below a radiator case the
 * gap showed: a slit as high as the case and as wide as the relief stands in
 * its last column (0.12 m), open into the case's hollow. The stage frames
 * both of these corners at its picture's foot.
 *
 * So under CORNER_CASE_TOP, where the corner holds only its own wall's, every
 * edge of the last column that stands in front of the wall's plane is joined
 * to that plane by a face in the corner's own plane. The face looks where the
 * door wall stands and takes its own wall's cut alone. Above that height the
 * corner may hold the door wall's fittings, which go with that wall, and
 * nothing is closed. The shipped relief's last column stands proud there too:
 * up to 9.5 cm on the end wall (at about 2.1 m, its own wall's) and 11.5 cm on
 * the fireplace wall (at about 2 m, shared with the door wall). With the door
 * wall cut below them the stage shows a few pixels of background at those
 * heights at its picture's edges, as it did before the cases' ends were closed.
 */
function closeCaseEnds(hb: HallBuilders, wall: HallWall, wallIndex: number, mesh: WallReliefMesh): void {
  const walls = HALL_WALLS.length;
  // The wall before this one meets its start (u = 0), the next its end.
  const ends = [{ u: 0, neighbour: (wallIndex + walls - 1) % walls }, { u: wall.length, neighbour: (wallIndex + 1) % walls }]
    .filter((end) => ownsCaseAgainst(wallIndex, end.neighbour));
  if (ends.length === 0) return;
  const { positions, indices } = mesh;
  const count = positions.length / 3;
  const point = (i: number): ReliefPoint => [positions[i * 3] ?? 0, positions[i * 3 + 1] ?? 0, positions[i * 3 + 2] ?? 0];
  /** Where the column's edge from `p` (in front of the wall's plane) to `q` (not) meets that plane. */
  const atPlane = (p: ReliefPoint, q: ReliefPoint): ReliefPoint => {
    const t = p[2] / (p[2] - q[2]);
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, 0];
  };
  const previousNeighbour = hb.wallB;
  const previousOpening = hb.opening;
  hb.wallB = -1;
  hb.opening = -1;
  try {
    for (const end of ends) {
      const beyond = HALL_WALLS[end.neighbour];
      if (beyond === undefined) continue;
      const facing: V3 = [-beyond.normal[0], -beyond.normal[1], -beyond.normal[2]];
      const inColumn = (i: number): boolean => Math.abs((positions[i * 3] ?? 0) - end.u) < LAST_COLUMN;
      // The column's own edges: those with both ends in it that one triangle alone holds.
      const edges = new Map<number, { readonly a: number; readonly b: number; uses: number }>();
      for (let t = 0; t < indices.length; t += 3) {
        for (let k = 0; k < 3; k++) {
          const a = indices[t + k] ?? 0;
          const b = indices[t + ((k + 1) % 3)] ?? 0;
          if (!inColumn(a) || !inColumn(b)) continue;
          const key = Math.min(a, b) * count + Math.max(a, b);
          const known = edges.get(key);
          if (known === undefined) edges.set(key, { a, b, uses: 1 });
          else known.uses += 1;
        }
      }
      for (const edge of edges.values()) {
        if (edge.uses !== 1) continue;
        const pa = point(edge.a);
        const pb = point(edge.b);
        if (Math.max(pa[1], pb[1]) >= CORNER_CASE_TOP || Math.max(pa[2], pb[2]) <= 0) continue;
        // From the wall's plane out to the edge, and no further back than the plane where the edge dips behind it.
        const outline: ReliefPoint[] = pa[2] > 0 && pb[2] > 0 ? [[pa[0], pa[1], 0], [pb[0], pb[1], 0], pb, pa]
          : pa[2] > 0 ? [[pa[0], pa[1], 0], atPlane(pa, pb), pa]
            : [[pb[0], pb[1], 0], atPlane(pb, pa), pb];
        const corners = outline.map((p): V3 => wallPoint(wall, p[0], p[1], p[2]));
        const [c0, c1, c2] = corners;
        if (c0 === undefined || c1 === undefined || c2 === undefined) continue;
        const winding = vec.cross(vec.sub(c1, c0), vec.sub(c2, c0));
        if (Math.hypot(winding[0], winding[1], winding[2]) < 1e-12) continue;
        // Wound so that its front is the side it looks from.
        const front = winding[0] * facing[0] + winding[1] * facing[1] + winding[2] * facing[2] > 0;
        const order = front ? outline : [...outline].reverse();
        hb.get(wallMaterial((pa[1] + pb[1]) / 2)).polygon(
          order.map((p): V3 => wallPoint(wall, p[0], p[1], p[2])), order.map((p): [number, number] => [p[0], p[1]]), facing,
        );
      }
    }
  } finally {
    hb.wallB = previousNeighbour;
    hb.opening = previousOpening;
  }
}
