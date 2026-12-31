import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Matrix4, Vector3 } from "three";
import type { PlacedItem } from "../../../lib/placement.js";
import { computeRotatedFootprint, snapToWallEdge } from "../../../lib/placement.js";
import { CATALOGUE_ITEMS, getCatalogueItemBySlug, type CatalogueItem } from "../../../lib/catalogue.js";
import { computeChairPositions } from "../../../lib/table-group.js";
import { DEFAULT_PLANNER_ROUND_TABLE_SLUG, UNASKED_PLANNER_CHAIR_SLUG } from "../../../lib/furniture-defaults.js";
import { GRAND_HALL_RENDER_DIMENSIONS } from "../../../constants/scale.js";
import { HALL_OPENINGS, HALL_WALLS, wallPoint, type HallWall } from "../../../components/grand-hall/hall-spec.js";
import { ASSEMBLY_TICK_RATE, REST, createAssemblyPlayback, emptyPose, type PiecePose } from "../engine.js";
import { ACCIO_REVEAL_MARGIN, accioGrowthLimit, accioModel, accioWindows, planOutline, type AccioModel } from "../accio.js";
import type { AssemblyPiece } from "../choreography.js";
import { assemblyPieces, assemblySeed, createAssemblyShow, describePiece } from "../show.js";
import { composePieceMatrix } from "../pose-matrix.js";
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
// its clip, its last frame in motion within 3 mm of where the piece was placed
// (the show's final snap, which draws it exactly there, then moves it no more
// than that). A piece the limit held short where it stands is let out of it,
// and comes down onto its place in front of the walls, never into the plaster
// of any of them; how far any piece goes into a wall is measured and reported
// for each piece, those let out apart from the rest: a piece never let out
// flies as it always has, tall ones tipping and swinging into the walls as they
// did. A piece the limit left within REST.scale of its size at its place came
// to rest before, and flies as it did.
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

const cornerOf = new Vector3();
const drawnPiece = new Matrix4();

/**
 * How far the piece as drawn in this pose goes into the hall's walls beside their openings, metres: into the window
 * wall, and the deepest into any other. Its plan's corners at its foot and its top are read, turned, tipped, grown and
 * squashed as drawn; a corner within an opening (between its sill and its head) is in the opening, not the wall.
 */
function intoTheWalls(piece: AssemblyPiece, pose: PiecePose): { readonly window: number; readonly others: number } {
  // Its half width and depth are as drawn (its scale in them), so the pose is composed at a scale of 1.
  composePieceMatrix(pose, 1, drawnPiece);
  let window = 0;
  let others = 0;
  for (const [across, along] of planOutline(piece)) {
    for (const up of [0, piece.height]) {
      cornerOf.set(across, up, along).applyMatrix4(drawnPiece);
      for (const wall of HALL_WALLS) {
        const fromX = cornerOf.x - wall.origin[0];
        const fromZ = cornerOf.z - wall.origin[2];
        const depth = -(fromX * wall.normal[0] + fromZ * wall.normal[2]);
        if (depth <= 0) continue;
        const u = fromX * wall.tangent[0] + fromZ * wall.tangent[2];
        const inOpening = HALL_OPENINGS.some((opening) => opening.wall === wall.id && Math.abs(u - opening.centre) < opening.width / 2
          && cornerOf.y >= opening.sill - 1e-6 && cornerOf.y <= opening.head + (opening.kind === "arched-window" ? opening.width / 2 : 0));
        if (inOpening) continue;
        if (wall.id === "window") window = Math.max(window, depth);
        else others = Math.max(others, depth);
      }
    }
  }
  return { window, others };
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
    const at = snapToWallEdge(2.5, -4.6, trestle, 0, GRAND_HALL_RENDER_DIMENSIONS);
    expect(at.z).toBeCloseTo(-4.915, 9);
    const show = createAssemblyShow([placed(trestle, at.x, at.z, 0)], { seed: 7 });
    show.advanceTo(show.playback.clipSeconds);
    expect(show.done()).toBe(true);
    expect(show.playback.settledAt() ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(show.playback.clipSeconds - 0.15);
    expect(show.frame()).toBeNull();
  });

  it("settles a piece stored partly in the window wall exactly where it stands, with no jump as the show ends", () => {
    // A trestle by the wall between two windows, stored 2 cm into the wall (a nudge, a typed number, imported data).
    const trestle = getCatalogueItemBySlug("trestle-6ft-white");
    if (trestle === undefined) throw new Error("trestle-6ft-white is missing from the catalogue");
    const faceZ = accioWindows()[0]?.faceZ ?? Number.NaN;
    const stored = { x: 2.5, z: faceZ + trestle.depth / 2 - 0.02 };
    const model = accioModel();
    const run = createAssemblyPlayback(assemblyPieces([placed(trestle, stored.x, stored.z, 0)]), model, SEED);
    expect(model.flight("piece")?.limitedAtItsPlace).toBe(true);
    const pose = emptyPose();
    let lastDrawn: { readonly x: number; readonly z: number } | null = null;
    for (let tick = 1; tick <= run.clipSeconds * ASSEMBLY_TICK_RATE && !run.done(); tick += 1) {
      run.advanceTo(tick / ASSEMBLY_TICK_RATE);
      if (!run.isDone("piece") && run.pose("piece", pose) && pose.visible) lastDrawn = { x: pose.x, z: pose.z };
    }
    expect(run.done()).toBe(true);
    // Its last frame in the show is where it then stands: within the show's own rest tolerance, not 2 cm out.
    expect(lastDrawn).not.toBeNull();
    expect(Math.abs((lastDrawn?.z ?? Number.NaN) - stored.z)).toBeLessThan(0.003);
    expect(Math.abs((lastDrawn?.x ?? Number.NaN) - stored.x)).toBeLessThan(0.003);
  });

  it("lets a piece out of the limit once it is let go, though it never comes out from the wall by its own reach", () => {
    // A 4.2 m room divider along the window wall between two windows: its route turns back to its place before its
    // middle is ever its reach (2.1 m) from the wall, so only being let go above its place lets it grow.
    const divider = getCatalogueItemBySlug("room-divider");
    if (divider === undefined) throw new Error("room-divider is missing from the catalogue");
    const at = snapToWallEdge(2.5, -4.6, divider, 0, GRAND_HALL_RENDER_DIMENSIONS);
    const model = accioModel();
    const run = createAssemblyPlayback(assemblyPieces([placed(divider, at.x, at.z, 0)]), model, SEED);
    const flight = model.flight("piece");
    if (flight === null) throw new Error("the divider has no flight");
    expect(flight.limitedAtItsPlace).toBe(true);
    const pose = emptyPose();
    let furthest = Number.NEGATIVE_INFINITY;
    for (let tick = 1; tick <= run.clipSeconds * ASSEMBLY_TICK_RATE && !run.done(); tick += 1) {
      run.advanceTo(tick / ASSEMBLY_TICK_RATE);
      if (run.pose("piece", pose) && pose.visible && !run.isDone("piece")) furthest = Math.max(furthest, pose.z - flight.window.faceZ);
    }
    expect(furthest).toBeGreaterThan(0);
    expect(furthest).toBeLessThan(flight.reach);
    expect(run.done()).toBe(true);
  });

  it("flies a piece the limit left within REST.scale of its size at its place exactly as before: it came to rest then", () => {
    // A 6 ft trestle flush against the window wall before an arched window, its middle as far along from the
    // window's middle as leaves the limit at its place 1 - REST.scale / 2 of its size: the show ended before, the
    // trestle dipping a little as its swing carried it along the wall. It must fly as it did.
    const trestle = getCatalogueItemBySlug("trestle-6ft-white");
    if (trestle === undefined) throw new Error("trestle-6ft-white is missing from the catalogue");
    const reach = Math.max(trestle.width, trestle.depth) / 2;
    const over: string[] = [];
    let dips = 0;
    let shows = 0;
    for (const window of accioWindows().filter((candidate) => candidate.arched)) {
      const along = window.width / 2 - ACCIO_REVEAL_MARGIN - reach * (1 - REST.scale / 2);
      for (const side of [-1, 1]) {
        for (const seed of [SEED, 7]) {
          // Flush against the wall, as wall snapping sets it (its long side along the wall).
          const at = { x: window.x + side * along, z: window.faceZ + trestle.depth / 2 };
          const model = accioModel();
          const run = createAssemblyPlayback(assemblyPieces([placed(trestle, at.x, at.z, 0)]), model, seed);
          const flight = model.flight("piece");
          if (flight === null) throw new Error("the trestle has no flight");
          shows += 1;
          const atItsPlace = accioGrowthLimit(flight, at.x, at.z);
          expect(flight.window.id).toBe(window.id);
          expect(atItsPlace).toBeGreaterThan(1 - REST.scale);
          expect(atItsPlace).toBeLessThan(1);
          expect(flight.limitedAtItsPlace).toBe(false);
          const pose = emptyPose();
          let highest = Number.NEGATIVE_INFINITY;
          for (let tick = 1; tick <= run.clipSeconds * ASSEMBLY_TICK_RATE && !run.done(); tick += 1) {
            run.advanceTo(tick / ASSEMBLY_TICK_RATE);
            if (run.isDone("piece") || !run.pose("piece", pose) || !pose.visible) continue;
            highest = Math.max(highest, pose.y);
            const limit = accioGrowthLimit(flight, pose.x, pose.z);
            // Coming down onto its place, beside the opening.
            if (pose.y < highest - 0.05 && limit < 0.99) dips += 1;
            if (pose.grow > limit + 1e-12) over.push(`${window.id} ${String(side)} seed ${String(seed)} at ${(tick / ASSEMBLY_TICK_RATE).toFixed(3)} s`);
          }
          expect(run.done(), `${window.id} ${String(side)} seed ${String(seed)}`).toBe(true);
        }
      }
    }
    expect(shows).toBe(12);
    // Coming down, it does pass along the wall where the limit holds it a little short, as it always did.
    expect(dips).toBeGreaterThan(0);
    expect(over).toEqual([]);
  });

  it("keeps a piece that stands clear of the reveal's limit to it wherever it flies, as the show always has", () => {
    // A round of twelve set against the window wall between two windows, as wall snapping sets one with its chairs.
    // Every piece of it stands clear of the limit (the window-side chair's middle is 0.30 m from the wall, more than
    // half its 0.58 m depth), so each flies exactly as before: its window-side chairs, routed in from outside the
    // round, pass close by the wall on their way and keep to the limit there.
    const round = getCatalogueItemBySlug(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
    const chair = getCatalogueItemBySlug(UNASKED_PLANNER_CHAIR_SLUG);
    if (round === undefined || chair === undefined) throw new Error("the planner's round or chair is missing from the catalogue");
    const at = snapToWallEdge(2.5, -3.5, round, 0, GRAND_HALL_RENDER_DIMENSIONS, undefined, chair);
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

  it.each(SHAPES)("comes to rest within its clip with $names set against every wall at four turns", ({ names, item }) => {
    const unfinished: string[] = [];
    const pose = emptyPose();
    const depths = {
      landingLimited: 0, flightLimited: 0, flightOthers: 0, otherWallsLetOut: 0, otherWallsNeverLetOut: 0, worst: "", worstOther: "",
      speedJumpLimited: 0, speedJumpOthers: 0, lastFrameGap: 0,
    };
    let shows = 0;
    let limitedPlaces = 0;
    for (const wall of HALL_WALLS) {
      const acrossZ = Math.abs(wall.normal[2]) > 0.5;
      for (const turn of TURNS) {
        const { halfW, halfD } = computeRotatedFootprint(item, turn);
        for (const u of spotsAlong(wall, acrossZ ? halfW : halfD)) {
          // Flush against the wall, as wall snapping sets it.
          const [x, , z] = wallPoint(wall, u, 0, acrossZ ? halfD : halfW);
          const model = accioModel();
          const run = createAssemblyPlayback(assemblyPieces([placed(item, x, z, turn)]), model, SEED);
          const piece = run.pieces[0];
          const flight = piece === undefined ? null : model.flight(piece.id);
          shows += 1;
          const where = `${item.slug} against the ${wall.id} wall ${u.toFixed(2)} m along, turned ${String(Math.round((turn * 180) / Math.PI))} degrees`;
          if (piece === undefined || flight === null) {
            unfinished.push(`${where}: no piece`);
            continue;
          }
          if (flight.limitedAtItsPlace) limitedPlaces += 1;
          // How far into a wall, beside its openings, the piece as drawn goes: through the whole show, and for a piece
          // let out of the limit, once it is coming down onto its place.
          let highest = Number.NEGATIVE_INFINITY;
          let lastInMotion: { readonly x: number; readonly y: number; readonly z: number } | null = null;
          // The drawn speed along the floor, and how much it changes from one sample to the next while coming down.
          let last: { readonly x: number; readonly z: number; readonly vx: number; readonly vz: number } | null = null;
          const step = 2 / ASSEMBLY_TICK_RATE;
          for (let tick = 2; tick <= run.clipSeconds * ASSEMBLY_TICK_RATE && !run.done(); tick += 2) {
            run.advanceTo(tick / ASSEMBLY_TICK_RATE);
            if (run.isDone(piece.id) || !run.pose(piece.id, pose) || !pose.visible) { last = null; continue; }
            highest = Math.max(highest, pose.y);
            lastInMotion = { x: pose.x, y: pose.y, z: pose.z };
            const vx: number = last === null ? Number.NaN : (pose.x - last.x) / step;
            const vz: number = last === null ? Number.NaN : (pose.z - last.z) / step;
            if (last !== null && !Number.isNaN(last.vx) && pose.y < highest - 0.05) {
              const jump = Math.hypot(vx - last.vx, vz - last.vz);
              if (flight.limitedAtItsPlace) depths.speedJumpLimited = Math.max(depths.speedJumpLimited, jump);
              else depths.speedJumpOthers = Math.max(depths.speedJumpOthers, jump);
            }
            last = { x: pose.x, z: pose.z, vx, vz };
            const depth = intoTheWalls(piece, pose);
            if (flight.limitedAtItsPlace) {
              depths.flightLimited = Math.max(depths.flightLimited, depth.window);
              if (pose.y < highest - 0.05 && depth.window > depths.landingLimited) {
                depths.landingLimited = depth.window;
                depths.worst = `${where}, at ${(tick / ASSEMBLY_TICK_RATE).toFixed(3)} s`;
              }
            } else {
              depths.flightOthers = Math.max(depths.flightOthers, depth.window);
            }
            if (flight.limitedAtItsPlace) {
              if (depth.others > depths.otherWallsLetOut) {
                depths.otherWallsLetOut = depth.others;
                depths.worstOther = `${where}, at ${(tick / ASSEMBLY_TICK_RATE).toFixed(3)} s`;
              }
            } else {
              depths.otherWallsNeverLetOut = Math.max(depths.otherWallsNeverLetOut, depth.others);
            }
          }
          if (!run.done()) {
            unfinished.push(`${where}: still under way at ${String(run.clipSeconds)} s (${run.live().join(", ") || "camera or lights"})`);
            continue;
          }
          // Once done a piece is drawn at its stored place by the engine itself, so only the last frame in motion says
          // whether the show brought it there: the final snap moves it no more than this.
          const gap = lastInMotion === null
            ? Number.NaN
            : Math.max(Math.abs(lastInMotion.x - piece.x), Math.abs(lastInMotion.y - piece.y), Math.abs(lastInMotion.z - piece.z));
          depths.lastFrameGap = Math.max(depths.lastFrameGap, gap);
          if (!(gap <= 0.003)) unfinished.push(`${where}: its last frame in motion is ${(gap * 1000).toFixed(1)} mm from where it was placed`);
        }
      }
    }
    const metres = (value: number): string => `${(value * 1000).toFixed(1)} mm`;
    console.log(`wall depths for ${names}: ${String(shows)} shows, ${String(limitedPlaces)} where the limit held it before;`
      + ` into the window wall coming down ${metres(depths.landingLimited)} (${depths.worst || "none"}), through the show`
      + ` ${metres(depths.flightLimited)}; every other piece ${metres(depths.flightOthers)}; into the other walls, let out`
      + ` ${metres(depths.otherWallsLetOut)} (${depths.worstOther || "none"}), never let out ${metres(depths.otherWallsNeverLetOut)};`
      + ` the last frame in motion at most ${metres(depths.lastFrameGap)} from the place;`
      + ` the largest change of speed along the floor between samples 1/120 s apart coming down, let out`
      + ` ${depths.speedJumpLimited.toFixed(3)} m/s, every other piece ${depths.speedJumpOthers.toFixed(3)} m/s`);
    const record = process.env["ASSEMBLY_WALL_DEPTHS"];
    if (record !== undefined) {
      mkdirSync(record, { recursive: true });
      writeFileSync(join(record, `${item.slug}.json`), `${JSON.stringify({ names, shows, limitedPlaces, ...depths }, null, 2)}\n`);
    }
    expect(shows).toBeGreaterThan(40);
    expect(unfinished).toEqual([]);
    // A piece let out of the limit comes down onto its place in front of the window wall, never into its plaster, and
    // the same at every other wall of the hall, through the whole of its flight.
    expect(depths.landingLimited, depths.worst).toBeLessThanOrEqual(0.001);
    expect(depths.otherWallsLetOut, depths.worstOther).toBeLessThanOrEqual(0.001);
  });
});
