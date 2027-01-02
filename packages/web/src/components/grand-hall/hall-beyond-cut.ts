// ---------------------------------------------------------------------------
// What stands past the hall's walls goes with their cuts (hall-beyond.ts)
//
// The rule is written once, over an arithmetic its caller hands it: the GPU's
// node graph builds it from shader nodes (NODE_CUTS) and the tests run the same
// code on numbers (NUMBER_CUTS), rounded to 32-bit floats as the GPU computes,
// so the cases the tests pass are the rule the GPU draws, to the last bit at a
// boundary. A point is past a wall when it lies on the far side of that wall's
// plane (BEYOND_WALL_SIDES); past two walls, at a corner outside the hall, it
// takes the lower cut, as the hall's own bodies do at their corners.
//
// The beyond's volumes, the first floor's card and the joinery, are cut by
// clamping, not by discarding: each vertex comes no higher than its piece's
// cut, so a cut wall keeps a closed lid, and a piece is not drawn when the cut
// lies at most BEYOND_JOINT over its foot, or under it (hall-section.ts clamps
// the walls' bodies the same way).
// A piece takes its cut at one anchor all its vertices share, so the volumes
// are split at the four walls' planes as they are built (the plan's nine
// cells): a piece across a plane would slope from one cut down to the other.
// The flat floors and pools are cut per fragment instead (hall-beyond.ts
// beyondKept): a flat surface has nothing hollow to show at its edge.
// ---------------------------------------------------------------------------

import { float, min } from "three/tsl";
import type { Node } from "three/webgpu";
import { HALL_HALF_LENGTH, HALL_HALF_WIDTH } from "./hall-spec.js";

/** A plan point, (x, z). */
export type PlanXZ = readonly [number, number];

/** The plan's axes: x along the hall, z across it. */
export type PlanAxis = "x" | "z";

/** A wall's index in HALL_WALLS order. */
export type WallIndex = 0 | 1 | 2 | 3;

/** A wall's far side: a point is past `wall` when `sign` times its `axis` coordinate exceeds `edge`. */
export interface BeyondWallSide {
  readonly wall: WallIndex;
  readonly axis: PlanAxis;
  readonly sign: 1 | -1;
  readonly edge: number;
}

/** The four walls' far sides, in HALL_WALLS order: the window wall (z = -W), the end (x = +L), the door wall (z = +W), the fireplace (x = -L). */
export const BEYOND_WALL_SIDES: readonly BeyondWallSide[] = [
  { wall: 0, axis: "z", sign: -1, edge: HALL_HALF_WIDTH },
  { wall: 1, axis: "x", sign: 1, edge: HALL_HALF_LENGTH },
  { wall: 2, axis: "z", sign: 1, edge: HALL_HALF_WIDTH },
  { wall: 3, axis: "x", sign: -1, edge: HALL_HALF_LENGTH },
];

/** The cut of what lies past no wall: above anything drawn, and above a walk's 100 m. */
export const BEYOND_UNCUT = 1000;

/**
 * How far over a piece's foot a cut must pass for the piece to be drawn: a cut
 * at most this far over the foot takes the piece. Cut closer to its foot, a
 * piece would be a sliver lying on the piece under it, its lid within the depth
 * buffer's reach of that piece's top, the two flickering (a turning's bands, a
 * cap on its post, the rail on its balusters' heads: #512's fourth review). So
 * the piece under it shows whole instead, its top at most 2 mm under the cut.
 * 2 mm is twice the depth buffer's step where the orbit can stand farthest from
 * what it cuts (a case holds it so).
 */
export const BEYOND_JOINT = 0.002;

/** The four walls' cuts, in HALL_WALLS order. */
export type WallCuts<F> = readonly [F, F, F, F];

/** The arithmetic the rule is written in: numbers on the CPU, shader nodes on the GPU. */
export interface CutArithmetic<F, B> {
  readonly constant: (value: number) => F;
  readonly min: (a: F, b: F) => F;
  readonly scale: (a: F, by: number) => F;
  readonly shift: (a: F, by: number) => F;
  readonly greaterThan: (a: F, b: F) => B;
  readonly lessThan: (a: F, b: F) => B;
  readonly atMost: (a: F, b: F) => B;
  readonly select: (condition: B, whenTrue: F, whenFalse: F) => F;
}

/**
 * The rule on numbers, rounded as the GPU rounds: each constant and each sum or
 * product a 32-bit float, as are the inputs beyondKeptAt and beyondPieceAt take
 * (a vertex's attributes and a uniform are 32-bit floats there). A minimum or a
 * comparison of 32-bit floats is exact. It is the tests' copy: nothing at run
 * time calls it.
 */
export const NUMBER_CUTS: CutArithmetic<number, boolean> = {
  constant: (value) => Math.fround(value),
  min: (a, b) => Math.min(a, b),
  scale: (a, by) => Math.fround(a * Math.fround(by)),
  shift: (a, by) => Math.fround(a + Math.fround(by)),
  greaterThan: (a, b) => a > b,
  lessThan: (a, b) => a < b,
  atMost: (a, b) => a <= b,
  select: (condition, whenTrue, whenFalse) => (condition ? whenTrue : whenFalse),
};

/** The rule in shader nodes: what the GPU draws. */
export const NODE_CUTS: CutArithmetic<Node<"float">, Node<"bool">> = {
  constant: (value) => float(value),
  min: (a, b) => min(a, b),
  scale: (a, by) => a.mul(by),
  shift: (a, by) => a.add(by),
  greaterThan: (a, b) => a.greaterThan(b),
  lessThan: (a, b) => a.lessThan(b),
  atMost: (a, b) => a.lessThanEqual(b),
  select: (condition, whenTrue, whenFalse) => condition.select(whenTrue, whenFalse),
};

/** The lowest cut of the walls a plan point (x, z) lies past; BEYOND_UNCUT when it lies past none. */
export function beyondCut<F, B>(ops: CutArithmetic<F, B>, x: F, z: F, walls: WallCuts<F>): F {
  let cut = ops.constant(BEYOND_UNCUT);
  for (const side of BEYOND_WALL_SIDES) {
    const past = ops.greaterThan(ops.scale(side.axis === "x" ? x : z, side.sign), ops.constant(side.edge));
    cut = ops.select(past, ops.min(cut, walls[side.wall]), cut);
  }
  return cut;
}

/** Whether a height stands under a cut: what a flat floor keeps, fragment by fragment. */
export function beyondUnder<F, B>(ops: CutArithmetic<F, B>, y: F, cut: F): B {
  return ops.lessThan(y, cut);
}

/**
 * A vertex of a piece of the beyond's volumes: its height no higher than the
 * cut, and the piece gone when the cut lies at most BEYOND_JOINT over its foot
 * (so where a cut meets the joint between two bands of a turned piece, only the
 * lower band's lid lies in the cut's plane, and no sliver lies on it).
 */
export function beyondPieceY<F, B>(ops: CutArithmetic<F, B>, y: F, foot: F, cut: F): { readonly y: F; readonly gone: B } {
  return { y: ops.min(y, cut), gone: ops.atMost(cut, ops.shift(foot, BEYOND_JOINT)) };
}

/** aPiece's components: the piece's anchor x, its foot, its anchor z (beyondPiece writes them so, beyondPlace reads them so). */
export const PIECE_COMPONENTS = { anchorX: 0, foot: 1, anchorZ: 2 } as const;

/** One of aPiece's components, by its index there. */
export type PieceComponent = 0 | 1 | 2;

/** The walls' cuts in HALL_WALLS order, asked for wall by wall: the one order both copies take them in. */
function cutsInOrder<F>(cutOf: (wall: WallIndex) => F): WallCuts<F> {
  return [cutOf(0), cutOf(1), cutOf(2), cutOf(3)];
}

/**
 * Where a vertex of a piece of the beyond's volumes is drawn: the one
 * placement both copies run (hall-beyond.ts beyondPiecePosition on the GPU,
 * beyondPieceAt on the CPU). `component(k)` reads aPiece's k-th component and
 * `cutOf(wall)` a wall's cut, each in its own copy's terms.
 */
export function beyondPlace<F, B>(ops: CutArithmetic<F, B>, y: F, component: (k: PieceComponent) => F, cutOf: (wall: WallIndex) => F): { readonly y: F; readonly gone: B } {
  const cut = beyondCut(ops, component(PIECE_COMPONENTS.anchorX), component(PIECE_COMPONENTS.anchorZ), cutsInOrder(cutOf));
  return beyondPieceY(ops, y, component(PIECE_COMPONENTS.foot), cut);
}

/** Whether a point of a flat floor is drawn: the one rule both copies run (hall-beyond.ts beyondKept on the GPU, beyondKeptAt on the CPU). */
export function beyondKeptBy<F, B>(ops: CutArithmetic<F, B>, x: F, y: F, z: F, cutOf: (wall: WallIndex) => F): B {
  return beyondUnder(ops, y, beyondCut(ops, x, z, cutsInOrder(cutOf)));
}

/** A wall's cut from a list in HALL_WALLS order, as a uniform carries it (a 32-bit float); a wall the list leaves out stands whole. */
function cutFrom(cuts: readonly number[]): (wall: WallIndex) => number {
  return (wall) => Math.fround(cuts[wall] ?? BEYOND_UNCUT);
}

/** hall-beyond.ts beyondKept on the CPU: whether a point of a flat floor is drawn under the walls' cuts. */
export function beyondKeptAt(point: readonly [number, number, number], cuts: readonly number[]): boolean {
  return beyondKeptBy(NUMBER_CUTS, Math.fround(point[0]), Math.fround(point[1]), Math.fround(point[2]), cutFrom(cuts));
}

/**
 * hall-beyond.ts beyondPiecePosition on the CPU: where a vertex of a piece is
 * drawn under the walls' cuts, or null when its piece is gone. `piece` is
 * aPiece as the geometry carries it (PIECE_COMPONENTS); the vertex's height and
 * aPiece are taken as the GPU takes them, as 32-bit floats.
 */
export function beyondPieceAt(position: readonly [number, number, number], piece: readonly [number, number, number], cuts: readonly number[]): [number, number, number] | null {
  const placed = beyondPlace(NUMBER_CUTS, Math.fround(position[1]), (k) => Math.fround(piece[k]), cutFrom(cuts));
  return placed.gone ? null : [position[0], placed.y, position[2]];
}

// ---------------------------------------------------------------------------
// The plan's nine cells, which the beyond's volumes are split into
// ---------------------------------------------------------------------------

/** A cell of the plan between the walls' planes: 0 short of the hall's span (-L, -W), 1 within it, 2 past it (+L, +W). */
export interface BeyondCell {
  readonly ix: 0 | 1 | 2;
  readonly iz: 0 | 1 | 2;
}

/** The nine cells. */
export const BEYOND_CELLS: readonly BeyondCell[] = ([0, 1, 2] as const).flatMap((ix) => ([0, 1, 2] as const).map((iz) => ({ ix, iz })));

/** The cell a plan point lies in; a point on a plane counts in the cell within the hall's span. */
export function beyondCellOf(x: number, z: number): BeyondCell {
  const ix = x < -HALL_HALF_LENGTH ? 0 : x > HALL_HALF_LENGTH ? 2 : 1;
  const iz = z < -HALL_HALF_WIDTH ? 0 : z > HALL_HALF_WIDTH ? 2 : 1;
  return { ix, iz };
}

/** A plan point a metre inside a cell: the anchor its pieces take their cut at. */
export function beyondCellAnchor(cell: BeyondCell): PlanXZ {
  const x = cell.ix === 0 ? -(HALL_HALF_LENGTH + 1) : cell.ix === 2 ? HALL_HALF_LENGTH + 1 : 0;
  const z = cell.iz === 0 ? -(HALL_HALF_WIDTH + 1) : cell.iz === 2 ? HALL_HALF_WIDTH + 1 : 0;
  return [x, z];
}

/** The aPiece of a piece in `cell` standing on `foot`, its components where PIECE_COMPONENTS puts them. */
export function beyondPiece(cell: BeyondCell, foot: number): readonly [number, number, number] {
  const [x, z] = beyondCellAnchor(cell);
  const piece: [number, number, number] = [0, 0, 0];
  piece[PIECE_COMPONENTS.anchorX] = x;
  piece[PIECE_COMPONENTS.foot] = foot;
  piece[PIECE_COMPONENTS.anchorZ] = z;
  return piece;
}

/** The planes' coordinates across one axis: x = -L and +L, or z = -W and +W. */
export function beyondPlanesOn(axis: PlanAxis): readonly [number, number] {
  return axis === "x" ? [-HALL_HALF_LENGTH, HALL_HALF_LENGTH] : [-HALL_HALF_WIDTH, HALL_HALF_WIDTH];
}

/** A plan polygon clipped to one side of a line: where value(point) >= 0 (Sutherland-Hodgman). */
function clipHalf(points: readonly PlanXZ[], value: (point: PlanXZ) => number): PlanXZ[] {
  const out: PlanXZ[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    if (p === undefined || q === undefined) continue;
    const vp = value(p);
    const vq = value(q);
    if (vp >= 0) out.push(p);
    if ((vp >= 0) !== (vq >= 0)) {
      const t = vp / (vp - vq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

/** A convex plan polygon clipped to a cell, its turn kept. */
export function clipToCell(polygon: readonly PlanXZ[], cell: BeyondCell): PlanXZ[] {
  const [xLow, xHigh] = beyondPlanesOn("x");
  const [zLow, zHigh] = beyondPlanesOn("z");
  let out: readonly PlanXZ[] = polygon;
  if (cell.ix === 0) out = clipHalf(out, (p) => xLow - p[0]);
  if (cell.ix === 1) out = clipHalf(clipHalf(out, (p) => p[0] - xLow), (p) => xHigh - p[0]);
  if (cell.ix === 2) out = clipHalf(out, (p) => p[0] - xHigh);
  if (cell.iz === 0) out = clipHalf(out, (p) => zLow - p[1]);
  if (cell.iz === 1) out = clipHalf(clipHalf(out, (p) => p[1] - zLow), (p) => zHigh - p[1]);
  if (cell.iz === 2) out = clipHalf(out, (p) => p[1] - zHigh);
  return [...out];
}

/** Where a plan segment p-q crosses the walls' planes: the parameters, 0 to 1, of its pieces' ends. */
export function splitAtPlanes(p: PlanXZ, q: PlanXZ): number[] {
  const at: number[] = [0, 1];
  for (const side of BEYOND_WALL_SIDES) {
    const plane = side.sign * side.edge;
    const a = side.axis === "x" ? p[0] : p[1];
    const b = side.axis === "x" ? q[0] : q[1];
    if ((a - plane) * (b - plane) < 0) at.push((plane - a) / (b - a));
  }
  return at.sort((m, n) => m - n);
}

/**
 * Where a plan region (an outline and its holes) is solid along the line
 * `axis` = `at`: intervals of the other axis, by the rings' crossings (even-odd),
 * each split where it crosses the other axis' planes, so each lies in one cell
 * on either side of the line.
 */
export function solidAlong(rings: readonly (readonly PlanXZ[])[], axis: PlanAxis, at: number): [number, number][] {
  const along = axis === "x" ? 1 : 0;
  const across = axis === "x" ? 0 : 1;
  const crossings: number[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      if (p === undefined || q === undefined) continue;
      if ((p[across] > at) === (q[across] > at)) continue;
      const t = (at - p[across]) / (q[across] - p[across]);
      crossings.push(p[along] + t * (q[along] - p[along]));
    }
  }
  crossings.sort((m, n) => m - n);
  const planes = beyondPlanesOn(axis === "x" ? "z" : "x");
  const intervals: [number, number][] = [];
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    const from = crossings[i];
    const to = crossings[i + 1];
    if (from === undefined || to === undefined) continue;
    const ends = [from, ...planes.filter((plane) => plane > from && plane < to), to];
    for (let j = 0; j + 1 < ends.length; j++) {
      const a = ends[j];
      const b = ends[j + 1];
      if (a !== undefined && b !== undefined && b - a > 1e-6) intervals.push([a, b]);
    }
  }
  return intervals;
}
