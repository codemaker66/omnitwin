import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Matrix4, PerspectiveCamera, Vector3 } from "three";
import { TRADES_HALL_ROOM_CAPACITIES } from "@omnitwin/types";
import type { PlacedItem } from "../../../lib/placement.js";
import { HALL_CHANDELIERS, HALL_HALF_LENGTH, HALL_HALF_WIDTH } from "../../../components/grand-hall/hall-spec.js";
import { MAX_POLAR_ANGLE, computeDistanceLimits } from "../../../lib/camera-rig.js";
import { diffLayouts, type AssemblyPiece } from "../choreography.js";
import { ASSEMBLY_TICK_RATE, createAssemblyPlayback, emptyPose, type AssemblyPlayback, type PieceMotion, type PiecePose } from "../engine.js";
import {
  ACCIO_BEATS,
  ACCIO_BIRTH_SIZE,
  ACCIO_CAMERA_LANDSCAPE,
  ACCIO_CAMERA_PORTRAIT,
  ACCIO_REVEAL_MARGIN,
  accioModel,
  accioWindows,
  planOutline,
  type AccioModel,
} from "../accio.js";
import { composePieceMatrix, savedPieceMatrix } from "../pose-matrix.js";
import { assemblyPieces, describePiece } from "../show.js";
import { getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import { DINNER_ANCHOR, DINNER_SEATS_PER_TABLE, dinnerTableId, grandHallDinner180 } from "../fixture.js";

const layout: readonly PlacedItem[] = grandHallDinner180();
const pieces: readonly AssemblyPiece[] = diffLayouts([], layout, describePiece).arriving;

function accio(seed: number, reducedMotion = false, flown: readonly AssemblyPiece[] = pieces): { readonly run: AssemblyPlayback; readonly model: AccioModel } {
  const model = accioModel();
  return { run: createAssemblyPlayback(flown, model, seed, { reducedMotion }), model };
}

function snapshot(run: AssemblyPlayback): PiecePose[] {
  return pieces.map((piece) => {
    const pose = emptyPose();
    run.pose(piece.id, pose);
    return { ...pose };
  });
}

/** Runs to the end of the clip, or further if anything still moves. */
function runToRest(run: AssemblyPlayback): void {
  run.advanceTo(run.clipSeconds);
  let guard = 0;
  while (!run.done() && guard < 40) {
    run.advanceTo(run.time() + 0.5);
    guard += 1;
  }
}

interface Trace {
  /** When each piece is first drawn, and when it has come down at its place. */
  readonly start: Map<string, number>;
  readonly landed: Map<string, number>;
  /** The most pieces in the air at once, and when. */
  readonly peak: number;
  readonly peakAt: number;
  /** How squarely the worst-turned round's top faces the camera while it is more than 1.4 m up (cosine). */
  readonly leastFacing: number;
  readonly worstFacing: string;
  /** Breaches of the glass or of a reveal, described. */
  readonly breaches: string[];
  /** Chairs below a table top's height over their own round, described. */
  readonly acrossTable: string[];
  /** The nearest any grown piece came to the camera, metres, and which. */
  readonly nearestLens: number;
  readonly nearestLensPiece: string;
}

/** Flies the whole show at the tick rate and records what a viewer would see. */
function trace(seed: number): Trace {
  const { run, model } = accio(seed);
  const start = new Map<string, number>();
  const landed = new Map<string, number>();
  const breaches: string[] = [];
  const acrossTable: string[] = [];
  const places = new Map(pieces.map((piece) => [piece.id, piece]));
  const pose = emptyPose();
  let peak = 0;
  let peakAt = 0;
  let leastFacing = Number.POSITIVE_INFINITY;
  let worstFacing = "";
  let nearestLens = Number.POSITIVE_INFINITY;
  let nearestLensPiece = "";
  const viewer = new PerspectiveCamera(55, 16 / 9, 0.1, 200);
  const normal = new Vector3();
  const axis = new Vector3();
  const toViewer = new Vector3();
  const seen = new Vector3();
  for (let tick = 1; tick <= 10 * ASSEMBLY_TICK_RATE; tick++) {
    const seconds = tick / ASSEMBLY_TICK_RATE;
    run.advanceTo(seconds);
    // The camera at this moment, to judge what the viewer actually sees.
    const shot = run.camera() ?? run.finalCamera();
    if (shot !== null) {
      viewer.position.set(...shot.position);
      viewer.lookAt(...shot.target);
      viewer.updateMatrixWorld();
    }
    let aloft = 0;
    for (const piece of pieces) {
      run.pose(piece.id, pose);
      if (!pose.visible) continue;
      if (!start.has(piece.id)) start.set(piece.id, seconds);
      const down = pose.y - piece.y < 0.01 && Math.hypot(pose.x - piece.x, pose.z - piece.z) < 0.05;
      if (down && !landed.has(piece.id)) landed.set(piece.id, seconds);
      if (!down) aloft += 1;
      const lens = viewer.position.distanceTo(seen.set(pose.x, pose.y + pose.pivot, pose.z));
      seen.project(viewer);
      // Only what is in (or at the edge of) the frame can cross the lens.
      const nearFrame = Math.abs(seen.x) < 1.2 && Math.abs(seen.y) < 1.2 && seen.z < 1;
      if (pose.grow > 0.3 && nearFrame && lens < nearestLens) {
        nearestLens = lens;
        nearestLensPiece = `${piece.id} at ${seconds.toFixed(3)} s`;
      }
      const inFrame = Math.abs(seen.x) < 1 && Math.abs(seen.y) < 1 && seen.z < 1;
      // A round grown to at least half its size (a point of light is neither a table nor a drum).
      if (piece.role === "table" && pose.y - piece.y > 1.4 && inFrame && pose.grow > 0.5) {
        // Its top, tipped by its tilt, against the way to the camera.
        const angle = Math.hypot(pose.tiltX, pose.tiltZ);
        normal.set(0, 1, 0);
        if (angle > 1e-9) normal.applyAxisAngle(axis.set(pose.tiltX / angle, 0, pose.tiltZ / angle), angle);
        toViewer.set(viewer.position.x - pose.x, viewer.position.y - (pose.y + pose.pivot), viewer.position.z - pose.z).normalize();
        const facing = normal.dot(toViewer);
        if (facing < leastFacing) {
          leastFacing = facing;
          worstFacing = `${piece.id} at ${seconds.toFixed(3)} s: (${pose.x.toFixed(2)}, ${pose.y.toFixed(2)}, ${pose.z.toFixed(2)}) tilt (${pose.tiltX.toFixed(3)}, ${pose.tiltZ.toFixed(3)}) grow ${pose.grow.toFixed(2)} ndc (${seen.x.toFixed(2)}, ${seen.y.toFixed(2)})`;
        }
      }
      const table = piece.tableId === null ? undefined : places.get(piece.tableId);
      // A chair low enough to meet a table top is clear of its own round.
      if (piece.role === "chair" && table !== undefined && pose.y - piece.y < 0.85 && !down) {
        const fromTable = Math.hypot(pose.x - table.x, pose.z - table.z);
        if (fromTable < 1.1) acrossTable.push(`${piece.id} ${fromTable.toFixed(2)} m from its table at ${pose.y.toFixed(2)} m, ${seconds.toFixed(3)} s`);
      }
      const flight = model.flight(piece.id);
      if (flight === null || run.isDone(piece.id)) continue;
      // How far the piece reaches across at its present size.
      const reach = flight.reach * pose.grow;
      if (pose.z < flight.window.glassZ + 0.1) breaches.push(`${piece.id} at the glass (${pose.z.toFixed(3)}) at ${seconds.toFixed(3)} s`);
      if (pose.z - reach < flight.window.faceZ) {
        const across = Math.abs(pose.x - flight.window.x) + reach;
        if (across > flight.window.width / 2 + 1e-6) breaches.push(`${piece.id} wider than its reveal (${across.toFixed(3)}) at ${seconds.toFixed(3)} s`);
      }
    }
    if (aloft > peak) { peak = aloft; peakAt = seconds; }
    if (run.done()) break;
  }
  return { start, landed, peak, peakAt, leastFacing, worstFacing, breaches, acrossTable, nearestLens, nearestLensPiece };
}

const SEED = 20261026;
const flown = trace(SEED);

/**
 * The longest a show is watched, seconds: far past any these layouts make (six trestles end to end take just over
 * 10 s), so that every show is watched to its own end and the bound never cuts one short.
 */
const WATCH_LIMIT = 40;

/** Sample points of a piece in its own frame, base at y = 0: a round's rim and top, a chair's box. */
function bodyPoints(piece: AssemblyPiece): Vector3[] {
  const points: Vector3[] = [];
  if (piece.role === "table") {
    for (let step = 0; step < 16; step++) {
      const angle = (step / 16) * Math.PI * 2;
      for (const y of [0.05, piece.height / 2, piece.height]) points.push(new Vector3(Math.cos(angle) * piece.radius, y, Math.sin(angle) * piece.radius));
    }
    points.push(new Vector3(0, piece.height, 0));
    return points;
  }
  const half = piece.radius * 0.8;
  for (const x of [-half, 0, half]) for (const z of [-half, 0, half]) for (const y of [0.05, piece.height * 0.45, piece.height]) points.push(new Vector3(x, y, z));
  return points;
}

/**
 * Flies the show at the tick rate, to its own end, and lists every time one piece passes into
 * another: two in the air (each an upright cylinder, tipped as it is), or one
 * in the air into a piece already down (its body's points inside the other).
 */
function collisions(seed: number, flown: readonly AssemblyPiece[] = pieces): string[] {
  const pieces = flown;
  const { run } = accio(seed, false, flown);
  const found = new Map<string, string>();
  const note = (key: string, text: string): void => { if (!found.has(key)) found.set(key, text); };
  const bodies = new Map(pieces.map((piece) => [piece.id, bodyPoints(piece)]));
  const down = new Set<string>();
  const pose = emptyPose();
  const matrix = new Matrix4();
  const point = new Vector3();
  for (let tick = 1; tick <= WATCH_LIMIT * ASSEMBLY_TICK_RATE && !run.done(); tick++) {
    const seconds = tick / ASSEMBLY_TICK_RATE;
    run.advanceTo(seconds);
    const aloft: { readonly id: string; readonly x: number; readonly y: number; readonly z: number; readonly reach: number; readonly rise: number }[] = [];
    for (const piece of pieces) {
      run.pose(piece.id, pose);
      if (!pose.visible) continue;
      const atRest = pose.y - piece.y < 0.005 && Math.hypot(pose.x - piece.x, pose.z - piece.z) < 0.01 && Math.abs(pose.grow - 1) < 0.01;
      if (atRest || run.isDone(piece.id)) { down.add(piece.id); continue; }
      if (pose.grow < 0.3) continue;
      const tilt = Math.min(Math.hypot(pose.tiltX, pose.tiltZ), Math.PI / 2);
      const across = piece.radius * pose.grow;
      const up = (piece.height / 2) * pose.grow;
      aloft.push({ id: piece.id, x: pose.x, y: pose.y + pose.pivot, z: pose.z, reach: across * Math.cos(tilt) + up * Math.sin(tilt), rise: up * Math.cos(tilt) + across * Math.sin(tilt) });
      composePieceMatrix(pose, 1, matrix);
      for (const other of pieces) {
        if (!down.has(other.id)) continue;
        const reach = other.role === "table" ? other.radius : other.radius * 0.8;
        if (Math.hypot(pose.x - other.x, pose.z - other.z) > reach + piece.radius * 1.5 + 0.2) continue;
        for (const body of bodies.get(piece.id) ?? []) {
          point.copy(body).applyMatrix4(matrix);
          const inside = Math.hypot(point.x - other.x, point.z - other.z) < reach - 0.02 && point.y > other.y && point.y < other.y + other.height - 0.02;
          if (inside) { note(`${piece.id}|${other.id}`, `${piece.id} into ${other.id} (down) at ${seconds.toFixed(3)} s`); break; }
        }
      }
    }
    for (let i = 0; i < aloft.length; i++) {
      for (let j = i + 1; j < aloft.length; j++) {
        const a = aloft[i];
        const b = aloft[j];
        if (a === undefined || b === undefined) continue;
        const across = a.reach + b.reach - Math.hypot(a.x - b.x, a.z - b.z);
        const upward = a.rise + b.rise - Math.abs(a.y - b.y);
        if (across > 0.01 && upward > 0.01) note(`${a.id}|${b.id}`, `${a.id} through ${b.id} at ${seconds.toFixed(3)} s, ${Math.min(across, upward).toFixed(2)} m`);
      }
    }
  }
  expect(run.done(), "the show was watched to its end").toBe(true);
  return [...found.values()];
}

const drawnMoving = new Matrix4();
const intoMoving = new Matrix4();
const pointOf = new Vector3();

/** How far `point` (world) is inside a piece standing at rest at its place: 0 outside. */
function insideAtRest(piece: AssemblyPiece, point: Vector3): number {
  if (point.y < piece.y || point.y > piece.y + piece.height) return 0;
  const dx = point.x - piece.x;
  const dz = point.z - piece.z;
  const across = Math.cos(piece.rotationY) * dx - Math.sin(piece.rotationY) * dz;
  const along = Math.sin(piece.rotationY) * dx + Math.cos(piece.rotationY) * dz;
  if (piece.roundPlan) return Math.max(0, piece.halfWidth - Math.hypot(across, along));
  return Math.max(0, Math.min(piece.halfWidth - Math.abs(across), piece.halfDepth - Math.abs(along)));
}

/**
 * Flies the show at the tick rate, to its own end, and finds the deepest a piece coming down goes into a neighbour already down: the
 * outline of its plan at its foot, its middle and its top, as drawn, inside the other's at its place, or the other's
 * inside it as drawn.
 */
function contactWithLanded(seed: number, flown: readonly AssemblyPiece[]): { readonly deepest: number; readonly what: string } {
  const { run } = accio(seed, false, flown);
  const pose = emptyPose();
  let deepest = 0;
  let what = "";
  for (let tick = 1; tick <= WATCH_LIMIT * ASSEMBLY_TICK_RATE && !run.done(); tick++) {
    run.advanceTo(tick / ASSEMBLY_TICK_RATE);
    for (const moving of flown) {
      if (run.isDone(moving.id) || !run.pose(moving.id, pose) || !pose.visible) continue;
      composePieceMatrix(pose, 1, drawnMoving);
      intoMoving.copy(drawnMoving).invert();
      for (const other of flown) {
        if (other.id === moving.id || !run.isDone(other.id)) continue;
        if (Math.hypot(pose.x - other.x, pose.z - other.z) > moving.radius + other.radius + 0.5) continue;
        for (const [across, along] of planOutline(moving)) {
          for (const up of [0, moving.height / 2, moving.height]) {
            const depth = insideAtRest(other, pointOf.set(across, up, along).applyMatrix4(drawnMoving));
            if (depth > deepest) { deepest = depth; what = `${other.id} (down) by ${moving.id} at ${(tick / ASSEMBLY_TICK_RATE).toFixed(3)} s`; }
          }
        }
        for (const [across, along] of planOutline(other)) {
          for (const up of [0, other.height / 2, other.height]) {
            const sin = Math.sin(other.rotationY);
            const cos = Math.cos(other.rotationY);
            pointOf.set(other.x + cos * across + sin * along, other.y + up, other.z - sin * across + cos * along).applyMatrix4(intoMoving);
            const depth = insideAtRest({ ...moving, x: 0, y: 0, z: 0, rotationY: 0 }, pointOf);
            if (depth > deepest) { deepest = depth; what = `${other.id} (down) by ${moving.id} at ${(tick / ASSEMBLY_TICK_RATE).toFixed(3)} s`; }
          }
        }
      }
    }
  }
  expect(run.done(), "the show was watched to its end").toBe(true);
  return { deepest, what };
}

/** One flight of the plan: a piece flown alone through one window, as a trial or as the show flies it. */
interface PlanFlight {
  readonly pieceId: string;
  /** Steps it took after it had landed: the settling tail it was followed on through, if it was. */
  afterLanding: number;
}

/** What planning a layout costs, counted in the model's own steps. */
interface PlanWork {
  /** Steps taken by a piece after it had landed: a settling tail followed on at its place. */
  readonly afterLanding: number;
  /** Flights begun: each piece flown alone through each window tried. */
  readonly flights: number;
  /** Every flight the plan flew, in the order it began them, each with the steps it took after landing. */
  readonly byFlight: readonly PlanFlight[];
  readonly model: AccioModel;
}

function planWork(flown: readonly AssemblyPiece[], seed: number): PlanWork {
  const model = accioModel();
  const step = model.step.bind(model);
  const init = model.init.bind(model);
  const work = { afterLanding: 0, inits: 0 };
  // Each flight is a motion of its own, stepped as it flies: the first step of a motion begins its flight.
  const byFlight = new Map<PieceMotion, PlanFlight>();
  model.step = (motion, dt) => {
    let flight = byFlight.get(motion);
    if (flight === undefined) {
      flight = { pieceId: motion.piece.id, afterLanding: 0 };
      byFlight.set(motion, flight);
    }
    if (motion.landed) {
      work.afterLanding += 1;
      flight.afterLanding += 1;
    }
    step(motion, dt);
  };
  model.init = (motion, graph) => {
    work.inits += 1;
    init(motion, graph);
  };
  createAssemblyPlayback(flown, model, seed);
  // The playback readies each piece once more itself, after the plan: those are not flights.
  return { afterLanding: work.afterLanding, flights: work.inits - flown.length, byFlight: [...byFlight.values()], model };
}

describe("the 180-seat Grand Hall dinner", () => {
  it("is 15 rounds of 12 with stable ids, Table 1 at the fireplace end", () => {
    const tables = pieces.filter((piece) => piece.role === "table");
    const chairs = pieces.filter((piece) => piece.role === "chair");
    expect(tables).toHaveLength(15);
    expect(chairs).toHaveLength(15 * DINNER_SEATS_PER_TABLE);
    // The venue's published dinner capacity for the hall, seated in full.
    expect(chairs).toHaveLength(TRADES_HALL_ROOM_CAPACITIES["grand-hall"].dinner);
    const first = layout[0];
    expect(first?.id).toBe(dinnerTableId(1));
    expect(first?.label).toBe("Table 1");
    expect(first?.x).toBe(DINNER_ANCHOR.x);
    expect(first?.z).toBe(DINNER_ANCHOR.z);
    for (const chair of chairs) {
      expect(Math.abs(chair.x) + 0.29).toBeLessThan(HALL_HALF_LENGTH);
      expect(Math.abs(chair.z) + 0.29).toBeLessThan(HALL_HALF_WIDTH);
    }
  });

  it("diffs the empty room to every piece arriving, and a layout to itself as unchanged", () => {
    expect(pieces).toHaveLength(195);
    const same = diffLayouts(layout, layout, describePiece);
    expect(same.arriving).toHaveLength(0);
    expect(same.unchanged).toHaveLength(195);
    const moved = layout.map((item, index) => (index === 3 ? { ...item, x: item.x + 0.1 } : item));
    expect(diffLayouts(layout, moved, describePiece).moving).toEqual([layout[3]?.id]);
  });
});

describe("Accio, second pass", () => {
  // Development: `ASSEMBLY_NUMBERS=<file>` records the show's numbers for the ledger.
  it.runIf(process.env["ASSEMBLY_NUMBERS"] !== undefined)("records its numbers", () => {
    const { run, model } = accio(SEED);
    runToRest(run);
    const flightOf = (piece: AssemblyPiece): number => (flown.landed.get(piece.id) ?? 0) - (flown.start.get(piece.id) ?? 0);
    const streams: Record<string, { pieces: number; first: number; last: number }> = {};
    for (const piece of pieces) {
      const window = model.flight(piece.id)?.window.id ?? "none";
      const start = run.graph.byPiece.get(piece.id)?.start ?? 0;
      const stream = streams[window] ?? { pieces: 0, first: Number.POSITIVE_INFINITY, last: 0 };
      streams[window] = { pieces: stream.pieces + 1, first: Math.min(stream.first, start), last: Math.max(stream.last, start) };
    }
    // When each part of the show comes to rest.
    const parts = accio(SEED).run;
    let piecesAt = 0;
    let lightsAt = 0;
    let cameraAt = 0;
    let lastCamera = "";
    for (let tick = 1; tick <= 12 * ASSEMBLY_TICK_RATE && !parts.done(); tick++) {
      parts.advanceTo(tick / ASSEMBLY_TICK_RATE);
      if (parts.live().length > 0 || pieces.some((piece) => !parts.isDone(piece.id))) piecesAt = parts.time();
      if (parts.lights.some((light) => parts.light(light.id) > 0)) lightsAt = parts.time();
      const camera = JSON.stringify(parts.camera());
      if (camera !== lastCamera) cameraAt = parts.time();
      lastCamera = camera;
    }
    writeFileSync(process.env["ASSEMBLY_NUMBERS"] ?? "", JSON.stringify({
      seed: SEED,
      restOf: { pieces: piecesAt, lights: lightsAt, camera: cameraAt, all: parts.settledAt() },
      settledAt: run.settledAt(),
      peakInFlight: flown.peak,
      peakAt: flown.peakAt,
      lastStart: Math.max(...flown.start.values()),
      lastLanding: Math.max(...flown.landed.values()),
      leastFacing: flown.leastFacing,
      worstFacing: flown.worstFacing,
      nearestLens: flown.nearestLens,
      nearestLensPiece: flown.nearestLensPiece,
      tableFlights: pieces.filter((piece) => piece.role === "table").map((piece) => Number(flightOf(piece).toFixed(2))),
      chairFlightMax: Math.max(...pieces.filter((piece) => piece.role === "chair").map(flightOf)),
      streams,
      dressing: [...run.graph.dressing.values()].map((value) => Number(value.toFixed(2))),
      breaches: flown.breaches.slice(0, 10),
    }, null, 2));
  });

  it("starts with the top table and sends the rounds out in waves from it", () => {
    const { run } = accio(SEED);
    expect(run.graph.anchorId).toBe(dinnerTableId(1));
    const tables = pieces.filter((piece) => piece.role === "table");
    const anchorStart = flown.start.get(dinnerTableId(1)) ?? Number.NaN;
    for (const table of tables) expect(flown.start.get(table.id) ?? Number.NaN).toBeGreaterThanOrEqual(anchorStart);
    const distance = (piece: AssemblyPiece): number => Math.hypot(piece.x - DINNER_ANCHOR.x, piece.z - DINNER_ANCHOR.z);
    // A round a whole ring further out never leaves before a nearer one.
    for (const near of tables) {
      for (const far of tables) {
        if (distance(far) - distance(near) < 3.4) continue;
        expect(flown.start.get(far.id) ?? 0).toBeGreaterThan(flown.start.get(near.id) ?? 0);
      }
    }
  });

  it("sends each table's chairs only after that table has landed", () => {
    for (const piece of pieces) {
      if (piece.role !== "chair" || piece.tableId === null) continue;
      const tableDown = flown.landed.get(piece.tableId);
      expect(tableDown).toBeDefined();
      expect(flown.start.get(piece.id) ?? 0).toBeGreaterThan(tableDown ?? Number.POSITIVE_INFINITY);
    }
  });

  it("spaces the pieces along each window's stream", () => {
    const { run, model } = accio(SEED);
    const streams = new Map<string, { readonly start: number; readonly round: boolean }[]>();
    for (const piece of pieces) {
      const flight = model.flight(piece.id);
      const start = run.graph.byPiece.get(piece.id)?.start;
      expect(flight).not.toBeNull();
      if (flight === null || start === undefined) continue;
      const list = streams.get(flight.window.id) ?? [];
      list.push({ start, round: piece.role !== "chair" });
      streams.set(flight.window.id, list);
    }
    expect(streams.size).toBe(5);
    for (const list of streams.values()) {
      list.sort((a, b) => a.start - b.start);
      for (let index = 1; index < list.length; index++) {
        const gap = (list[index]?.start ?? 0) - (list[index - 1]?.start ?? 0);
        expect(gap).toBeGreaterThanOrEqual(ACCIO_BEATS.chairGap - 1e-9);
      }
      const rounds = list.filter((entry) => entry.round);
      for (let index = 1; index < rounds.length; index++) {
        expect((rounds[index]?.start ?? 0) - (rounds[index - 1]?.start ?? 0)).toBeGreaterThanOrEqual(ACCIO_BEATS.tableGap - 1e-9);
      }
    }
  });

  it("never has the busy middle the first pass had: far fewer pieces in the air at once", () => {
    // The first pass had 191 of 198 in flight at 3.2 s.
    expect(flown.peak).toBeLessThan(80);
  });

  it("brings every piece out of its window's light, never through the glass or wider than its reveal", () => {
    expect(flown.breaches).toEqual([]);
    const { run, model } = accio(SEED);
    run.advanceTo(0);
    for (const piece of pieces) {
      const flight = model.flight(piece.id);
      expect(flight).not.toBeNull();
      if (flight === null) continue;
      expect(flight.sz).toBeGreaterThan(flight.window.glassZ);
      expect(flight.sz).toBeLessThan(flight.window.faceZ);
      expect(Math.abs(flight.sx - flight.window.x) + flight.reach * ACCIO_BIRTH_SIZE)
        .toBeLessThan(flight.window.width / 2 - ACCIO_REVEAL_MARGIN + 1e-9);
    }
  });

  it("keeps every piece in frame clear of the lens", () => {
    expect(flown.nearestLens, flown.nearestLensPiece).toBeGreaterThan(1.6);
  });

  it("sets every chair down into its seat from outside its round, never across the table", () => {
    expect(flown.acrossTable).toEqual([]);
  });

  it("shows the camera every round's top while it is aloft in frame, so it reads as a table and never as a drum", () => {
    // The top faces the camera within 70 degrees throughout: never its skirt edge on.
    expect(flown.leastFacing).toBeGreaterThan(Math.cos((70 * Math.PI) / 180));
  });

  it("never flies one piece through another, in the air or into one already down", () => {
    for (const seed of [SEED, 7]) expect(collisions(seed), `seed ${String(seed)}`).toEqual([]);
  });

  it("never flies one piece through another, in the air or into one already down, where pieces let out of the window's limit stand by the window wall", () => {
    const trestle = getCatalogueItemBySlug("trestle-6ft-white");
    if (trestle === undefined) throw new Error("trestle-6ft-white is missing from the catalogue");
    const flush = -HALL_HALF_WIDTH + trestle.depth / 2;
    const centreArch = accioWindows().find((window) => window.id === "arch-centre")?.x;
    if (centreArch === undefined) throw new Error("the hall's middle arch is missing");
    const placedTrestle = (id: string, x: number): PlacedItem => ({
      id, catalogueItemId: trestle.id, label: "", x, y: 0, z: flush, rotationY: 0, clothed: false, clothStyle: null, tableSetting: null, groupId: null,
    });
    const layouts = {
      // Six white 6 ft trestles end to end along the window wall, a buffet's length, passing before and between windows.
      "a row of trestles end to end": Array.from({ length: 6 }, (_, index) => placedTrestle(`row-${String(index + 1)}`, 2.5 + (index - 2.5) * trestle.width)),
      "a trestle before each arch": accioWindows().filter((window) => window.arched).map((window) => placedTrestle(`arch-${window.id}`, window.x)),
      // A buffet line passing the middle arch: a trestle centred before it, and two more end to end on either side.
      "a buffet line passing an arch": [-2, -1, 0, 1, 2].map((offset) => placedTrestle(`line-${String(offset + 3)}`, centreArch + offset * trestle.width)),
      // Two trestles end to end, joined before the middle arch: each half before it, so they come through it.
      "two trestles joined before an arch": [-0.5, 0.5].map((offset, index) => placedTrestle(`pair-${String(index + 1)}`, centreArch + offset * trestle.width)),
    };
    const contacts: string[] = [];
    const inTheAir: Record<string, string[]> = {};
    const intoLanded: Record<string, number> = {};
    for (const [name, layout] of Object.entries(layouts)) {
      const flown = assemblyPieces(layout);
      for (const seed of [SEED, 7]) {
        // In the air the plan keeps them apart, as it flies them.
        inTheAir[`${name}, seed ${String(seed)}`] = collisions(seed, flown).filter((line) => line.includes(" through "));
        const landed = contactWithLanded(seed, flown);
        intoLanded[`${name}, seed ${String(seed)}`] = landed.deepest;
        const { model } = accio(seed, false, flown);
        const letOut = flown.filter((piece) => model.flight(piece.id)?.limitedAtItsPlace === true)
          .map((piece) => `${piece.id} through ${model.flight(piece.id)?.window.id ?? "none"}`);
        contacts.push(`${name}, seed ${String(seed)}: ${landed.deepest > 0 ? `${(landed.deepest * 1000).toFixed(1)} mm into ${landed.what}` : "no contact"}`
          + `; let out: ${letOut.length > 0 ? letOut.join(", ") : "none"}; ${String(model.fallbacks())} start(s) the plan found no clear moment for`);
      }
    }
    console.log(`contact with a landed neighbour by the window wall: ${contacts.join("; ")}`);
    console.log(`met in the air: ${JSON.stringify(inTheAir)}`);
    const record = process.env["ASSEMBLY_WALL_DEPTHS"];
    if (record !== undefined) {
      mkdirSync(record, { recursive: true });
      writeFileSync(join(record, "contact-with-landed-neighbours.json"), `${JSON.stringify({ contacts, inTheAir }, null, 2)}\n`);
    }
    for (const [which, met] of Object.entries(inTheAir)) expect(met, which).toEqual([]);
    // These stand end to end, touching. One coming down beside another already down meets it by no more than the 1 cm
    // allowed two in the air: it comes straight down, and broadens by a few millimetres as it sets its weight down.
    for (const [which, deepest] of Object.entries(intoLanded)) expect(deepest, which).toBeLessThanOrEqual(0.01);
  });

  it("flies no settling tail while it plans a layout with no piece let out of the window's limit: it takes the steps it always took", () => {
    for (const seed of [SEED, 7]) {
      const work = planWork(pieces, seed);
      expect(work.flights, `seed ${String(seed)}: pieces flown through more than one window`).toBeGreaterThan(pieces.length);
      expect(work.afterLanding, `seed ${String(seed)}: steps taken by a piece already landed`).toBe(0);
    }
  });

  it("flies a settling tail only where a piece let out of the window's limit is concerned", () => {
    const trestle = getCatalogueItemBySlug("trestle-6ft-white");
    if (trestle === undefined) throw new Error("trestle-6ft-white is missing from the catalogue");
    const byTheWall = (id: string, x: number): PlacedItem => ({
      id, catalogueItemId: trestle.id, label: "", x, y: 0, z: -HALL_HALF_WIDTH + trestle.depth / 2, rotationY: 0, clothed: false, clothStyle: null, tableSetting: null, groupId: null,
    });
    const followed = (flights: readonly PlanFlight[]): readonly PlanFlight[] => flights.filter((flight) => flight.afterLanding > 0);
    // One trestle between two windows, let out of the limit, alone. It is flown through a window as a trial, which the
    // show never flies, and again as the show flies it. Only that second flight is followed on after it lands: a trial
    // flight is compared with nothing let out.
    const alone = planWork(assemblyPieces([byTheWall("alone", 2.5)]), SEED);
    expect(alone.model.flight("alone")?.limitedAtItsPlace).toBe(true);
    expect(alone.byFlight.length, "a trial flight, and the flight as the show flies it").toBeGreaterThan(1);
    expect(followed(alone.byFlight), `of ${String(alone.byFlight.length)} flights, those followed on after landing`).toHaveLength(1);
    const tail = alone.afterLanding;
    expect(tail, "a tail of about 0.66 s at 240 Hz").toBeGreaterThan(100);
    // The same trestle with the dinner. Its own trial flights are compared with no piece let out, as before, so only the
    // flight let out is followed on, and each flight followed on takes one whole tail, not more and not less.
    const dinner = assemblyPieces([...layout, byTheWall("alone", 2.5)]);
    const busy = planWork(dinner, SEED);
    expect(busy.model.flight("alone")?.limitedAtItsPlace).toBe(true);
    const own = busy.byFlight.filter((flight) => flight.pieceId === "alone");
    expect(own.length, "a trial flight, and the flight as the show flies it").toBeGreaterThan(1);
    expect(followed(own), `of ${String(own.length)} flights of the trestle, those followed on after landing`).toHaveLength(1);
    for (const flight of followed(busy.byFlight)) {
      expect(flight.afterLanding, `${flight.pieceId}: steps after landing, a tail of ${String(tail)} steps`).toBeGreaterThanOrEqual(tail - 2);
      expect(flight.afterLanding, `${flight.pieceId}: steps after landing, a tail of ${String(tail)} steps`).toBeLessThanOrEqual(tail + 2);
    }
    // A piece planned before the trestle was is compared with the trestle only through the flight it was planned with,
    // never through the other windows it was tried through: at most one of its flights is followed on.
    const before = busy.byFlight.slice(0, busy.byFlight.findIndex((flight) => flight.pieceId === "alone"));
    const perPiece = new Map<string, number>();
    for (const flight of followed(before)) perPiece.set(flight.pieceId, (perPiece.get(flight.pieceId) ?? 0) + 1);
    for (const [pieceId, count] of perPiece) expect(count, `${pieceId}: flights followed on, of those flown before the trestle's`).toBeLessThanOrEqual(1);
    console.log(`plan work with one piece let out: ${String(followed(busy.byFlight).length)} of ${String(busy.byFlight.length)} flights followed on after landing, ${String(followed(before).length)} of ${String(before.length)} flown before the trestle's, a tail of ${String(tail)} steps`);
  });

  it("settles every piece exactly at its saved transform within the 8 s clip", () => {
    const { run } = accio(SEED);
    runToRest(run);
    expect(run.done()).toBe(true);
    // At rest a moment before the clip ends.
    expect(run.settledAt() ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(run.clipSeconds - 0.15);
    const drawn = new Matrix4();
    const saved = new Matrix4();
    for (const [index, pose] of snapshot(run).entries()) {
      const piece = pieces[index];
      if (piece === undefined) continue;
      expect(pose.visible).toBe(true);
      composePieceMatrix(pose, piece.scale, drawn);
      savedPieceMatrix(piece.x, piece.y, piece.z, piece.rotationY, piece.scale, saved);
      drawn.elements.forEach((value, element) => { expect(value).toBeCloseTo(saved.elements[element] ?? Number.NaN, 6); });
    }
    expect(run.camera()).toEqual(run.finalCamera());
  });

  it("gives the same transforms at the same time for the same seed, however time is stepped", () => {
    const a = accio(1234).run;
    const b = accio(1234).run;
    const c = accio(1234).run;
    for (const seconds of [0.6, 1.4, 2.6, 3.9, 5.2, 6.4]) {
      a.advanceTo(seconds);
      for (let frame = Math.round(b.time() * 30) + 1; frame <= Math.round(seconds * 30); frame++) b.advanceTo(frame / 30);
      c.advanceTo(seconds);
      expect(snapshot(b)).toEqual(snapshot(a));
      expect(snapshot(c)).toEqual(snapshot(a));
      expect(b.camera()).toEqual(a.camera());
    }
    // Back to an earlier time replays from the start: the same poses again.
    const first = accio(1234).run;
    first.advanceTo(2.6);
    const replayed = accio(1234).run;
    replayed.advanceTo(5.2);
    replayed.advanceTo(2.6);
    expect(snapshot(replayed)).toEqual(snapshot(first));
  });

  it("plays differently for another seed", () => {
    const a = accio(1).run;
    const b = accio(2).run;
    a.advanceTo(2.5);
    b.advanceTo(2.5);
    expect(snapshot(b)).not.toEqual(snapshot(a));
  });

  it("hides a piece before it starts, then draws it", () => {
    const { run } = accio(SEED);
    run.advanceTo(0.1);
    const pose = emptyPose();
    for (const piece of pieces) {
      run.pose(piece.id, pose);
      expect(pose.visible).toBe(false);
    }
    run.advanceTo(2);
    run.pose(dinnerTableId(1), pose);
    expect(pose.visible).toBe(true);
  });

  it("completes at once under reduced motion, the camera left where it is", () => {
    const { run } = accio(SEED, true);
    expect(run.done()).toBe(true);
    expect(run.settledAt()).toBe(0);
    expect(run.camera()).toBeNull();
    const pose = emptyPose();
    for (const piece of pieces) {
      run.pose(piece.id, pose);
      expect(pose).toMatchObject({ visible: true, x: piece.x, z: piece.z, yaw: piece.rotationY, grow: 1 });
    }
  });

  it("skips to the true state with the camera at its final framing, and cancels leaving the camera alone", () => {
    const skipped = accio(SEED).run;
    skipped.advanceTo(2.2);
    skipped.skip();
    expect(skipped.done()).toBe(true);
    expect(skipped.camera()).toEqual(skipped.finalCamera());
    const pose = emptyPose();
    for (const piece of pieces) {
      skipped.pose(piece.id, pose);
      expect(pose).toMatchObject({ visible: true, x: piece.x, y: piece.y, z: piece.z, yaw: piece.rotationY, grow: 1, squash: 0 });
    }
    expect(skipped.light("arch-centre")).toBe(0);
    const cancelled = accio(SEED).run;
    cancelled.advanceTo(2.2);
    cancelled.cancel();
    expect(cancelled.done()).toBe(true);
    expect(cancelled.camera()).toBeNull();
  });

  it("raises each window's light before its first piece and lets it fall after its last", () => {
    const { run, model } = accio(SEED);
    expect(run.lights.map((light) => light.id).sort()).toEqual(accioWindows().map((window) => window.id).sort());
    for (const light of run.lights) {
      const own = pieces.filter((piece) => model.flight(piece.id)?.window.id === light.id);
      const first = Math.min(...own.map((piece) => run.graph.byPiece.get(piece.id)?.start ?? Number.POSITIVE_INFINITY));
      const last = Math.max(...own.map((piece) => run.graph.byPiece.get(piece.id)?.start ?? 0));
      expect(light.on).toBeLessThan(first);
      expect(light.off).toBeGreaterThan(last);
    }
  });

  it("steps on a fixed 240 Hz clock", () => {
    const { run } = accio(SEED);
    run.advanceTo(1 / 60);
    expect(run.time() * ASSEMBLY_TICK_RATE).toBe(4);
  });

  it("ends on a framing of the set room inside the orbit's limits, no chandelier in the middle of it", () => {
    const limits = computeDistanceLimits({ width: 21.135, length: 10.59, height: 6.7 });
    for (const [keys, aspect] of [[ACCIO_CAMERA_LANDSCAPE, 16 / 9], [ACCIO_CAMERA_PORTRAIT, 393 / 852]] as const) {
      const last = keys[keys.length - 1];
      expect(last).toBeDefined();
      if (last === undefined) continue;
      const position = new Vector3(...last.position);
      const target = new Vector3(...last.target);
      const offset = position.clone().sub(target);
      expect(offset.length()).toBeGreaterThan(limits.minDistance);
      expect(offset.length()).toBeLessThan(limits.maxDistance);
      expect(Math.acos(offset.y / offset.length())).toBeLessThan(MAX_POLAR_ANGLE);
      const camera = new PerspectiveCamera(55, aspect, 0.1, 200);
      camera.position.copy(position);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      for (const chandelier of HALL_CHANDELIERS) {
        const middle = new Vector3(chandelier.position[0], (chandelier.bottom + chandelier.position[1]) / 2, chandelier.position[2]).project(camera);
        if (middle.z > 1 || middle.z < -1) continue;
        // Not in the middle half of the frame.
        expect(Math.abs(middle.x) > 0.5 || Math.abs(middle.y) > 0.4, chandelier.id).toBe(true);
      }
      if (aspect > 1) {
        // The top table and all but the two rounds at the camera's own end are in frame.
        const framed = pieces.filter((piece) => {
          if (piece.role !== "table") return false;
          const seen = new Vector3(piece.x, 0.76, piece.z).project(camera);
          return Math.abs(seen.x) < 1 && Math.abs(seen.y) < 1;
        }).map((piece) => piece.id);
        expect(framed).toContain(dinnerTableId(1));
        const rounds = pieces.filter((piece) => piece.role === "table").length;
        expect(framed.length).toBeGreaterThanOrEqual(rounds - 2);
      }
    }
  });
});
