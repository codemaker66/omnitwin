import { describe, expect, it } from "vitest";
import { Matrix4 } from "three";
import type { PlacedItem } from "../../../lib/placement.js";
import { computeRotatedFootprint, snapToWallEdge } from "../../../lib/placement.js";
import { CATALOGUE_ITEMS, getCatalogueItemBySlug, type CatalogueItem } from "../../../lib/catalogue.js";
import { computeChairPositions } from "../../../lib/table-group.js";
import { DEFAULT_PLANNER_ROUND_TABLE_SLUG, UNASKED_PLANNER_CHAIR_SLUG } from "../../../lib/furniture-defaults.js";
import { HALL_OPENINGS, HALL_WALLS, wallPoint, type HallWall } from "../../../components/grand-hall/hall-spec.js";
import { ASSEMBLY_TICK_RATE, createAssemblyPlayback, emptyPose } from "../engine.js";
import { accioGrowthLimit, accioModel, type AccioModel } from "../accio.js";
import type { AssemblyPiece } from "../choreography.js";
import { assemblyPieces, assemblySeed, createAssemblyShow, describePiece } from "../show.js";
import { composePieceMatrix, savedPieceMatrix } from "../pose-matrix.js";
import { grandHallDinner180 } from "../fixture.js";

// ---------------------------------------------------------------------------
// The show ends by itself, whatever stands where. A piece comes out of the
// light in a window, held no wider than the window's opening while it is in
// it. A piece that stands beside the window wall, along from the opening, or
// that is too large for the opening it stands before, once never grew to its
// size: the camera stayed held and frames kept drawing until someone pressed
// Skip twice or Escape. Every piece of the catalogue is tried here, set against
// every wall of the hall (at each end, before each opening and between them)
// at four turns, as wall snapping sets it; each show must come to rest within
// its clip, every piece exactly where it was placed.
// ---------------------------------------------------------------------------

const SEED = assemblySeed(null);
const TURNS = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2] as const;

function placed(item: CatalogueItem, x: number, z: number, rotationY: number, id = "piece", groupId: string | null = null): PlacedItem {
  return { id, catalogueItemId: item.id, label: "", x, y: 0, z, rotationY, clothed: false, clothStyle: null, tableSetting: null, groupId };
}

/** Along a wall: each end, before each opening on it, and halfway between each of those and the next. */
function spotsAlong(wall: HallWall, halfAlong: number): number[] {
  if (2 * halfAlong > wall.length) return [];
  const first = halfAlong;
  const last = wall.length - halfAlong;
  const marks = [first, last, ...HALL_OPENINGS.filter((opening) => opening.wall === wall.id)
    .map((opening) => Math.min(last, Math.max(first, opening.centre)))].sort((a, b) => a - b);
  const distinct = marks.filter((u, index) => index === 0 || u - (marks[index - 1] ?? Number.NEGATIVE_INFINITY) > 0.01);
  const spots = [...distinct];
  for (let index = 1; index < distinct.length; index += 1) spots.push(((distinct[index - 1] ?? 0) + (distinct[index] ?? 0)) / 2);
  return spots;
}

/** The pieces the reveal's limit would keep short of their own size where they stand, in the window they come through. */
function heldWhereTheyStand(pieces: readonly AssemblyPiece[], model: AccioModel): string[] {
  return pieces.filter((piece) => {
    const flight = model.flight(piece.id);
    return flight === null || accioGrowthLimit(flight, piece.x, piece.z) < 1;
  }).map((piece) => piece.id);
}

/** The catalogue's drawn pieces, one of each size and kind: two of one size and kind fly the same way. */
const SHAPES: readonly { readonly names: string; readonly item: CatalogueItem }[] = (() => {
  const byShape = new Map<string, { names: string[]; item: CatalogueItem }>();
  for (const item of CATALOGUE_ITEMS) {
    const piece = describePiece(placed(item, 0, 0, 0));
    if (piece === null) continue;
    const key = `${piece.role}|${String(item.width)}|${String(item.depth)}|${String(item.height)}`;
    const entry = byShape.get(key);
    if (entry === undefined) byShape.set(key, { names: [item.slug], item });
    else entry.names.push(item.slug);
  }
  return [...byShape.values()].map(({ names, item }) => ({ names: names.join(", "), item }));
})();

describe("the Grand Assembly with any piece set against any wall", () => {
  it("plays a white 6 ft trestle set against the window wall between two windows to its end, at its full size", () => {
    const trestle = getCatalogueItemBySlug("trestle-6ft-white");
    if (trestle === undefined) throw new Error("trestle-6ft-white is missing from the catalogue");
    // Dropped near the window wall, wall snapping sets it flush against it, its long side along the wall.
    const at = snapToWallEdge(2.5, -4.6, trestle, 0);
    expect(at.z).toBeCloseTo(-4.915, 9);
    const show = createAssemblyShow([placed(trestle, at.x, at.z, 0)], { seed: 7 });
    show.advanceTo(show.playback.clipSeconds);
    expect(show.done()).toBe(true);
    expect(show.playback.settledAt() ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(show.playback.clipSeconds - 0.15);
    expect(show.frame()).toBeNull();
  });

  it("keeps a piece that stands clear of the reveal's limit to it wherever it flies, as the show always has", () => {
    // A round of twelve set against the window wall between two windows, as wall snapping sets one with its chairs.
    // Every piece of it stands clear of the limit (the window-side chair's middle is 0.30 m from the wall, more than
    // half its 0.58 m depth), so each flies exactly as before: its window-side chairs, routed in from outside the
    // round, pass close by the wall on their way and keep to the limit there.
    const round = getCatalogueItemBySlug(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
    const chair = getCatalogueItemBySlug(UNASKED_PLANNER_CHAIR_SLUG);
    if (round === undefined || chair === undefined) throw new Error("the planner's round or chair is missing from the catalogue");
    const at = snapToWallEdge(2.5, -3.5, round, 0, undefined, undefined, chair);
    const layout = [
      placed(round, at.x, at.z, 0, "round", "group"),
      ...computeChairPositions(at.x, at.z, round, 0, 12, undefined, chair)
        .map((seat, index) => placed(chair, seat.x, seat.z, seat.rotationY, `round-seat-${String(index + 1)}`, "group")),
    ];
    const model = accioModel();
    const run = createAssemblyPlayback(assemblyPieces(layout), model, SEED);
    expect(heldWhereTheyStand(run.pieces, model)).toEqual([]);
    const pose = emptyPose();
    const over: string[] = [];
    let besideTheWall = 0;
    for (let tick = 1; tick <= 10 * ASSEMBLY_TICK_RATE && !run.done(); tick += 1) {
      run.advanceTo(tick / ASSEMBLY_TICK_RATE);
      for (const piece of run.pieces) {
        const flight = model.flight(piece.id);
        if (flight === null || run.isDone(piece.id) || !run.pose(piece.id, pose) || !pose.visible) continue;
        const limit = accioGrowthLimit(flight, pose.x, pose.z);
        if (limit < 1 && Math.abs(pose.x - flight.window.x) > flight.window.width / 2) besideTheWall += 1;
        if (pose.grow > limit + 1e-12) over.push(`${piece.id} at ${(tick / ASSEMBLY_TICK_RATE).toFixed(3)} s: ${pose.grow.toFixed(3)} > ${limit.toFixed(3)}`);
      }
    }
    expect(run.done()).toBe(true);
    // The layout does take a piece by the wall, along from any opening, on its way.
    expect(besideTheWall).toBeGreaterThan(0);
    expect(over).toEqual([]);
  });

  it("leaves the 180-seat dinner as it was: none of its pieces stands where the limit would hold it", () => {
    const model = accioModel();
    const run = createAssemblyPlayback(assemblyPieces(grandHallDinner180()), model, SEED);
    expect(run.pieces.length).toBe(195);
    expect(heldWhereTheyStand(run.pieces, model)).toEqual([]);
  });

  it.each(SHAPES)("comes to rest within its clip with $names set against every wall at four turns", ({ item }) => {
    const unfinished: string[] = [];
    const drawn = new Matrix4();
    const saved = new Matrix4();
    const pose = emptyPose();
    let shows = 0;
    for (const wall of HALL_WALLS) {
      const acrossZ = Math.abs(wall.normal[2]) > 0.5;
      for (const turn of TURNS) {
        const { halfW, halfD } = computeRotatedFootprint(item, turn);
        for (const u of spotsAlong(wall, acrossZ ? halfW : halfD)) {
          // Flush against the wall, as wall snapping sets it.
          const [x, , z] = wallPoint(wall, u, 0, acrossZ ? halfD : halfW);
          const show = createAssemblyShow([placed(item, x, z, turn)], { seed: SEED });
          show.advanceTo(show.playback.clipSeconds);
          shows += 1;
          const where = `${item.slug} against the ${wall.id} wall ${u.toFixed(2)} m along, turned ${String(Math.round((turn * 180) / Math.PI))} degrees`;
          if (!show.done()) {
            unfinished.push(`${where}: still under way at ${String(show.playback.clipSeconds)} s (${show.playback.live().join(", ") || "camera or lights"})`);
            continue;
          }
          const piece = show.pieces[0];
          if (piece === undefined || !show.playback.pose(piece.id, pose)) {
            unfinished.push(`${where}: no piece`);
            continue;
          }
          composePieceMatrix(pose, piece.scale, drawn);
          savedPieceMatrix(piece.x, piece.y, piece.z, piece.rotationY, piece.scale, saved);
          if (drawn.elements.some((value, index) => Math.abs(value - (saved.elements[index] ?? Number.NaN)) > 1e-6)) {
            unfinished.push(`${where}: at rest away from where it was placed`);
          }
        }
      }
    }
    expect(shows).toBeGreaterThan(40);
    expect(unfinished).toEqual([]);
  });
});
