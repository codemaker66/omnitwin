import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, it } from "vitest";
import { Matrix4, Vector3 } from "three";
import type { PlacedItem } from "../../../lib/placement.js";
import { getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import { HALL_HALF_WIDTH } from "../../../components/grand-hall/hall-spec.js";
import { ASSEMBLY_TICK_RATE, createAssemblyPlayback, emptyPose } from "../engine.js";
import { accioModel, accioWindows, planOutline } from "../accio.js";
import type { AssemblyPiece } from "../choreography.js";
import { assemblyPieces, assemblySeed } from "../show.js";
import { composePieceMatrix } from "../pose-matrix.js";
import { grandHallDinner180 } from "../fixture.js";

// Lab probe: for each layout by the window wall and each seed, the figures the plan's settling rule is judged by: how
// many starts the plan found no clear moment for, how long the show runs until every piece is at rest (seconds), and
// how far a piece coming down goes into a neighbour already standing (millimetres, measured as the in-air case
// measures it: the outline of its plan at its foot, middle and top, as drawn, inside the other's at its place, or the
// other's inside it, every 1/240 s, here for 20 s). The plain dinners give their counts and lengths only. The layouts
// and ids are the in-air case's own, so the flights are the same. Pairs the layout stores one inside the other (a
// dinner chair and a trestle put there too) are left out of the contact. Written to FIGURES_OUT (JSON) and the log.

function piece(id: string, catalogueItemId: string, x: number, z: number): PlacedItem {
  return { id, catalogueItemId, label: "", x, y: 0, z, rotationY: 0, clothed: false, clothStyle: null, tableSetting: null, groupId: null };
}

const trestle = getCatalogueItemBySlug("trestle-6ft-white");
const lectern = getCatalogueItemBySlug("lectern");
if (trestle === undefined || lectern === undefined) throw new Error("the trestle or the lectern is missing from the catalogue");
const flush = -HALL_HALF_WIDTH + trestle.depth / 2;
const centreArch = accioWindows().find((window) => window.id === "arch-centre")?.x;
if (centreArch === undefined) throw new Error("the hall's middle arch is missing");
const arches = accioWindows().filter((window) => window.arched);
const placedTrestle = (id: string, x: number): PlacedItem => piece(id, trestle.id, x, flush);

const BY_THE_WALL: Record<string, readonly PlacedItem[]> = {
  "a row of trestles end to end": Array.from({ length: 6 }, (_, index) => placedTrestle(`row-${String(index + 1)}`, 2.5 + (index - 2.5) * trestle.width)),
  "a trestle before each arch": arches.map((window) => placedTrestle(`arch-${window.id}`, window.x)),
  "a buffet line passing an arch": [-2, -1, 0, 1, 2].map((offset) => placedTrestle(`line-${String(offset + 3)}`, centreArch + offset * trestle.width)),
  "two trestles joined before an arch": [-0.5, 0.5].map((offset, index) => placedTrestle(`pair-${String(index + 1)}`, centreArch + offset * trestle.width)),
};

const dinner = grandHallDinner180();
const trestlesAndLecterns = arches.flatMap((arch, index) => [
  piece(`arch-trestle-${String(index + 1)}`, trestle.id, arch.x, arch.faceZ + trestle.depth / 2),
  piece(`arch-lectern-${String(index + 1)}`, lectern.id, arch.x + 0.9, arch.faceZ + lectern.depth / 2),
]);

const drawnMoving = new Matrix4();
const intoMoving = new Matrix4();
const pointOf = new Vector3();

function insideAtRest(at: AssemblyPiece, point: Vector3): number {
  if (point.y < at.y || point.y > at.y + at.height) return 0;
  const dx = point.x - at.x;
  const dz = point.z - at.z;
  const across = Math.cos(at.rotationY) * dx - Math.sin(at.rotationY) * dz;
  const along = Math.sin(at.rotationY) * dx + Math.cos(at.rotationY) * dz;
  if (at.roundPlan) return Math.max(0, at.halfWidth - Math.hypot(across, along));
  return Math.max(0, Math.min(at.halfWidth - Math.abs(across), at.halfDepth - Math.abs(along)));
}

/** Whether the layout itself stores one of the two inside the other: no show could keep those apart. */
function storedInside(a: AssemblyPiece, b: AssemblyPiece): boolean {
  const point = new Vector3();
  return [[a, b], [b, a]].some(([one, other]) => one !== undefined && other !== undefined && planOutline(one).some(([across, along]) => {
    const sin = Math.sin(one.rotationY);
    const cos = Math.cos(one.rotationY);
    point.set(one.x + cos * across + sin * along, other.y + other.height / 2, one.z - sin * across + cos * along);
    return insideAtRest(other, point) > 0.001;
  }));
}

interface Figures {
  readonly fallbacks: number;
  readonly seconds: number | null;
  readonly contactMm: number | null;
  readonly contact: string;
  readonly letOut: readonly string[];
}

/** The show to its end (20 s at most); the contact only where `contact` says which pieces to watch. */
function figures(items: readonly PlacedItem[], seed: number, portrait: boolean, contact: ((piece: AssemblyPiece, letOut: ReadonlySet<string>) => boolean) | null): Figures {
  const flown = assemblyPieces(items);
  const model = accioModel({ portrait });
  const run = createAssemblyPlayback(flown, model, seed);
  const letOut = new Set(flown.filter((one) => model.flight(one.id)?.limitedAtItsPlace === true).map((one) => one.id));
  const watched = contact === null ? [] : flown.filter((one) => contact(one, letOut));
  const pose = emptyPose();
  const inside = new Set(watched.flatMap((one) => flown.filter((other) => other.id !== one.id && storedInside(one, other)).flatMap((other) => [`${one.id} ${other.id}`, `${other.id} ${one.id}`])));
  let deepest = 0;
  let what = "";
  let ended: number | null = null;
  for (let tick = 1; tick <= 20 * ASSEMBLY_TICK_RATE; tick++) {
    run.advanceTo(tick / ASSEMBLY_TICK_RATE);
    if (run.done()) { ended = tick / ASSEMBLY_TICK_RATE; break; }
    for (const moving of contact === null ? [] : flown) {
      if (run.isDone(moving.id) || !run.pose(moving.id, pose) || !pose.visible) continue;
      const movingWatched = watched.includes(moving);
      composePieceMatrix(pose, 1, drawnMoving);
      intoMoving.copy(drawnMoving).invert();
      for (const other of flown) {
        if (other.id === moving.id || !run.isDone(other.id)) continue;
        if (!movingWatched && !watched.includes(other)) continue;
        if (inside.has(`${moving.id} ${other.id}`)) continue;
        if (Math.hypot(pose.x - other.x, pose.z - other.z) > moving.radius + other.radius + 0.5) continue;
        const at = `${other.id} (standing) by ${moving.id} at ${(tick / ASSEMBLY_TICK_RATE).toFixed(3)} s`;
        for (const [across, along] of planOutline(moving)) {
          for (const up of [0, moving.height / 2, moving.height]) {
            const depth = insideAtRest(other, pointOf.set(across, up, along).applyMatrix4(drawnMoving));
            if (depth > deepest) { deepest = depth; what = at; }
          }
        }
        for (const [across, along] of planOutline(other)) {
          for (const up of [0, other.height / 2, other.height]) {
            const sin = Math.sin(other.rotationY);
            const cos = Math.cos(other.rotationY);
            pointOf.set(other.x + cos * across + sin * along, other.y + up, other.z - sin * across + cos * along).applyMatrix4(intoMoving);
            const depth = insideAtRest({ ...moving, x: 0, y: 0, z: 0, rotationY: 0 }, pointOf);
            if (depth > deepest) { deepest = depth; what = at; }
          }
        }
      }
    }
  }
  return {
    fallbacks: model.fallbacks(),
    seconds: ended ?? run.settledAt(),
    contactMm: contact === null ? null : Math.round(deepest * 10000) / 10,
    contact: contact === null ? "not measured" : (what || "no contact"),
    letOut: [...letOut],
  };
}

it("gives the figures of every layout by the window wall, and of the plain dinners", { timeout: 900_000 }, () => {
  const rows: Record<string, Figures> = {};
  for (const [name, items] of Object.entries(BY_THE_WALL)) {
    for (const seed of [20261026, 7]) rows[`${name}, seed ${String(seed)}`] = figures(items, seed, false, () => true);
  }
  for (const seed of [20261026, 7]) {
    // With the dinner, contact is watched where a piece let out is one of the pair.
    rows[`the dinner with trestles and lecterns before the arches, seed ${String(seed)}`] = figures([...dinner, ...trestlesAndLecterns], seed, false, (one, letOut) => letOut.has(one.id));
  }
  rows["the plain dinner, seed 20261026"] = figures(dinner, 20261026, false, null);
  rows["the plain dinner, seed 7"] = figures(dinner, 7, false, null);
  rows["the plain dinner on a tall screen"] = figures(dinner, assemblySeed("config-grand-hall-dinner"), true, null);
  for (const [name, row] of Object.entries(rows)) {
    console.log(`figures, ${name}: ${String(row.fallbacks)} start(s) the plan found no clear moment for; `
      + `${row.seconds === null ? "not at rest in 20 s" : `at rest at ${row.seconds.toFixed(3)} s`}; `
      + `${row.contactMm === null ? "contact not measured" : `${row.contactMm.toFixed(1)} mm into a neighbour already standing (${row.contact})`}; `
      + `let out: ${row.letOut.length > 0 ? row.letOut.join(", ") : "none"}`);
  }
  const out = process.env["FIGURES_OUT"];
  if (out !== undefined) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(rows, null, 2)}\n`);
  }
  expect(Object.keys(rows).length).toBeGreaterThan(0);
});
