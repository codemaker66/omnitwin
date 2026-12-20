import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Matrix4, Vector3 } from "three";
import type { PlacedItem } from "../../../lib/placement.js";
import { computeRotatedFootprint } from "../../../lib/placement.js";
import { getCatalogueItemBySlug, type CatalogueItem } from "../../../lib/catalogue.js";
import { HALL_OPENINGS, HALL_WALLS, wallPoint, type HallWall } from "../../../components/grand-hall/hall-spec.js";
import { ASSEMBLY_TICK_RATE, createAssemblyPlayback, emptyPose, type PiecePose } from "../engine.js";
import { accioModel, accioWindows, planOutline } from "../accio.js";
import type { AssemblyPiece } from "../choreography.js";
import { assemblyPieces, assemblySeed } from "../show.js";
import { composePieceMatrix } from "../pose-matrix.js";

// Lab probe: the moments the every-wall case measures worst for the projector screen and the mic stand, found the same
// way (each wall, four turns, the same spots, the same seed, a piece with the id "piece", samples 1/120 s apart), with
// where the piece stands, the tick, the corner that goes deepest into a wall and the wall's directions, so a browser
// probe can draw each moment in the real planner; and the last trestle of a buffet line along the window wall, past the
// middle arch, as it comes down beside its standing neighbour. Written to LAB_OUT/notes/wall-frames/frames.json.

const SEED = assemblySeed(null);
const TURNS = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2] as const;

function placed(item: CatalogueItem, x: number, z: number, rotationY: number): PlacedItem {
  return { id: "piece", catalogueItemId: item.id, label: "", x, y: 0, z, rotationY, clothed: false, clothStyle: null, tableSetting: null, groupId: null };
}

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

const drawn = new Matrix4();
const corner = new Vector3();

interface Into {
  readonly depth: number;
  readonly wall: string;
  readonly corner: readonly [number, number, number];
}

/** As the every-wall case reads it: the deepest corner of the drawn outline (foot and top) into a wall beside its openings. */
function deepest(piece: AssemblyPiece, pose: PiecePose, window: boolean): Into {
  composePieceMatrix(pose, 1, drawn);
  let best: Into = { depth: 0, wall: "", corner: [0, 0, 0] };
  for (const [across, along] of planOutline(piece)) {
    for (const up of [0, piece.height]) {
      corner.set(across, up, along).applyMatrix4(drawn);
      for (const wall of HALL_WALLS) {
        if ((wall.id === "window") !== window) continue;
        const fromX = corner.x - wall.origin[0];
        const fromZ = corner.z - wall.origin[2];
        const depth = -(fromX * wall.normal[0] + fromZ * wall.normal[2]);
        if (depth <= best.depth) continue;
        const u = fromX * wall.tangent[0] + fromZ * wall.tangent[2];
        const inOpening = HALL_OPENINGS.some((opening) => opening.wall === wall.id && Math.abs(u - opening.centre) < opening.width / 2
          && corner.y >= opening.sill - 1e-6 && corner.y <= opening.head + (opening.kind === "arched-window" ? opening.width / 2 : 0));
        if (inOpening) continue;
        best = { depth, wall: wall.id, corner: [corner.x, corner.y, corner.z] };
      }
    }
  }
  return best;
}

interface Moment {
  readonly name: string;
  readonly slug: string;
  readonly catalogueItemId: string;
  readonly item: PlacedItem;
  /** The whole layout, where it is more than the one piece. */
  readonly items?: readonly PlacedItem[];
  readonly where: string;
  readonly letOut: boolean;
  readonly measure: string;
  readonly value: number;
  /** Seconds from the show's start to draw. */
  readonly seconds: readonly number[];
  /** What to look at, and the wall's way into the hall and along it there. */
  readonly focus: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
  readonly tangent: readonly [number, number, number];
  readonly poses: readonly { readonly seconds: number; readonly x: number; readonly y: number; readonly z: number; readonly yaw: number; readonly grow: number }[];
}

/** Along the wall toward its middle from `focus`, so a camera stepped that way stays in the hall. */
function towardTheMiddle(wall: HallWall, focus: readonly [number, number, number]): [number, number, number] {
  const u = (focus[0] - wall.origin[0]) * wall.tangent[0] + (focus[2] - wall.origin[2]) * wall.tangent[2];
  const sign = u < wall.length / 2 ? 1 : -1;
  return [wall.tangent[0] * sign, 0, wall.tangent[2] * sign];
}

function pick(slug: string): CatalogueItem {
  const item = getCatalogueItemBySlug(slug);
  if (item === undefined) throw new Error(`${slug} is missing from the catalogue`);
  return item;
}

/** Every show of the every-wall case for one piece, and its worst moments of each kind. */
function worst(slug: string): Moment[] {
  const item = pick(slug);
  const found: { jump: Moment | null; window: Moment | null; others: Moment | null } = { jump: null, window: null, others: null };
  for (const wall of HALL_WALLS) {
    const acrossZ = Math.abs(wall.normal[2]) > 0.5;
    for (const turn of TURNS) {
      const { halfW, halfD } = computeRotatedFootprint(item, turn);
      for (const u of spotsAlong(wall, acrossZ ? halfW : halfD)) {
        const [x, , z] = wallPoint(wall, u, 0, acrossZ ? halfD : halfW);
        const layout = placed(item, x, z, turn);
        const model = accioModel();
        const run = createAssemblyPlayback(assemblyPieces([layout]), model, SEED);
        const piece = run.pieces[0];
        const flight = piece === undefined ? null : model.flight(piece.id);
        if (piece === undefined || flight === null) continue;
        const letOut = flight.limitedAtItsPlace;
        const where = `${slug} against the ${wall.id} wall ${u.toFixed(2)} m along, turned ${String(Math.round((turn * 180) / Math.PI))} degrees`;
        const pose = emptyPose();
        const trail: { seconds: number; x: number; y: number; z: number; yaw: number; grow: number }[] = [];
        let highest = Number.NEGATIVE_INFINITY;
        let last: { readonly x: number; readonly z: number; readonly vx: number; readonly vz: number } | null = null;
        const step = 2 / ASSEMBLY_TICK_RATE;
        for (let tick = 2; tick <= run.clipSeconds * ASSEMBLY_TICK_RATE && !run.done(); tick += 2) {
          const seconds = tick / ASSEMBLY_TICK_RATE;
          run.advanceTo(seconds);
          if (run.isDone(piece.id) || !run.pose(piece.id, pose) || !pose.visible) { last = null; continue; }
          trail.push({ seconds, x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, grow: pose.grow });
          highest = Math.max(highest, pose.y);
          const vx: number = last === null ? Number.NaN : (pose.x - last.x) / step;
          const vz: number = last === null ? Number.NaN : (pose.z - last.z) / step;
          const base = { slug, catalogueItemId: item.id, item: layout, where, letOut, normal: wall.normal, tangent: towardTheMiddle(wall, [pose.x, pose.y, pose.z]) };
          if (last !== null && !Number.isNaN(last.vx) && pose.y < highest - 0.05 && letOut) {
            const jump = Math.hypot(vx - last.vx, vz - last.vz);
            if (found.jump === null || jump > found.jump.value) {
              found.jump = {
                ...base, name: `${slug}-let-out-speed-jump`, measure: `${jump.toFixed(3)} m/s change of speed between samples 1/120 s apart`,
                value: jump, seconds: [seconds - 2 * step, seconds - step, seconds], focus: [pose.x, pose.y + piece.height / 2, pose.z], poses: trail.slice(-3),
              };
            }
          }
          last = { x: pose.x, z: pose.z, vx, vz };
          if (!letOut) {
            const into = deepest(piece, pose, true);
            if (into.depth > 0 && (found.window === null || into.depth > found.window.value)) {
              found.window = {
                ...base, name: `${slug}-into-the-window-wall`, measure: `${(into.depth * 1000).toFixed(1)} mm into the window wall (a corner of its box)`,
                value: into.depth, seconds: [seconds], focus: into.corner, poses: trail.slice(-1),
              };
            }
          }
          const other = deepest(piece, pose, false);
          if (other.depth > 0 && (found.others === null || other.depth > found.others.value)) {
            const wallOf = HALL_WALLS.find((candidate) => candidate.id === other.wall) ?? wall;
            found.others = {
              ...base, name: `${slug}-into-the-${other.wall}-wall`, measure: `${(other.depth * 1000).toFixed(1)} mm into the ${other.wall} wall (a corner of its box)`,
              value: other.depth, seconds: [seconds], focus: other.corner, normal: wallOf.normal, tangent: towardTheMiddle(wallOf, other.corner), poses: trail.slice(-1),
            };
          }
        }
      }
    }
  }
  return [found.jump, found.window, found.others].filter((moment): moment is Moment => moment !== null);
}

/** Five white 6 ft trestles end to end by the window wall, past the middle arch: the last of them to come down, half a metre up. */
function lastOfABuffetLine(): Moment {
  const trestle = pick("trestle-6ft-white");
  const arch = accioWindows().find((window) => window.id === "arch-centre");
  const wall = HALL_WALLS.find((candidate) => candidate.id === "window");
  if (arch === undefined || wall === undefined) throw new Error("the hall's window wall is missing");
  const items = [-2, -1, 0, 1, 2].map((offset) => ({ ...placed(trestle, arch.x + offset * trestle.width, arch.faceZ + trestle.depth / 2, 0), id: `line-${String(offset + 3)}` }));
  const model = accioModel();
  const run = createAssemblyPlayback(assemblyPieces(items), model, SEED);
  const last = [...run.graph.nodes].sort((a, b) => b.start - a.start)[0]?.pieceId ?? "line-5";
  const item = items.find((candidate) => candidate.id === last) ?? items[0];
  if (item === undefined) throw new Error("the line is empty");
  const pose = emptyPose();
  let highest = Number.NEGATIVE_INFINITY;
  for (let tick = 1; tick <= 20 * ASSEMBLY_TICK_RATE && !run.done(); tick += 1) {
    const seconds = tick / ASSEMBLY_TICK_RATE;
    run.advanceTo(seconds);
    if (!run.pose(last, pose) || !pose.visible) continue;
    highest = Math.max(highest, pose.y);
    if (highest < 1.5 || pose.y > 0.5) continue;
    const focus = [pose.x, pose.y + trestle.height / 2, pose.z] as const;
    return {
      name: "buffet-line-last-trestle-coming-down", slug: trestle.slug, catalogueItemId: trestle.id, item, items,
      where: `${last} of five trestles end to end by the window wall, past the middle arch`, letOut: model.flight(last)?.limitedAtItsPlace === true,
      measure: `its foot ${pose.y.toFixed(2)} m above the floor`, value: pose.y, seconds: [seconds], focus, normal: wall.normal, tangent: towardTheMiddle(wall, focus),
      poses: [{ seconds, x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, grow: pose.grow }],
    };
  }
  throw new Error("the last trestle never came down");
}

it("finds the worst moments of the projector screen and the mic stand by the hall's walls", () => {
  const moments = [lastOfABuffetLine(), ...worst("projector-screen"), ...worst("mic-stand")];
  for (const moment of moments) console.log(`${moment.name}: ${moment.measure}; ${moment.where}${moment.letOut ? " (let out)" : ""}, at ${moment.seconds.map((s) => s.toFixed(4)).join(", ")} s`);
  const out = process.env["LAB_OUT"];
  if (out !== undefined) {
    mkdirSync(join(out, "notes", "wall-frames"), { recursive: true });
    writeFileSync(join(out, "notes", "wall-frames", "frames.json"), `${JSON.stringify({ seed: SEED, moments }, null, 2)}\n`);
  }
  expect(moments.length).toBeGreaterThan(0);
});
