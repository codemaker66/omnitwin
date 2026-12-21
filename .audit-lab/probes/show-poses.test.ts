import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, it } from "vitest";
import type { PlacedItem } from "../../../lib/placement.js";
import { snapToWallEdge } from "../../../lib/placement.js";
import { getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import { computeChairPositions } from "../../../lib/table-group.js";
import { DEFAULT_PLANNER_ROUND_TABLE_SLUG, UNASKED_PLANNER_CHAIR_SLUG } from "../../../lib/furniture-defaults.js";
import { ASSEMBLY_TICK_RATE, REST, createAssemblyPlayback, emptyPose } from "../engine.js";
import { ACCIO_REVEAL_MARGIN, accioModel, accioWindows } from "../accio.js";
import { assemblyPieces, assemblySeed } from "../show.js";
import { grandHallDinner180 } from "../fixture.js";

// Lab probe: every pose, light, candle and camera value of a show, at every tick, as one digest per show, with
// whether the show came to rest within 20 s. Run on the candidate and on the sources before the change: a show that
// came to rest before must have the same digest; one that never did must now come to rest. For each show it also
// records how many starts the plan found no clear moment for (null where the sources do not say).

function piece(id: string, catalogueItemId: string, x: number, z: number, rotationY: number, groupId: string | null): PlacedItem {
  return { id, catalogueItemId, label: "", x, y: 0, z, rotationY, clothed: false, clothStyle: null, tableSetting: null, groupId };
}

function slug(name: string): { readonly id: string; readonly width: number; readonly depth: number } {
  const item = getCatalogueItemBySlug(name);
  if (item === undefined) throw new Error(`${name} is missing from the catalogue`);
  return item;
}

function roundAgainstTheWindowWall(): PlacedItem[] {
  const round = getCatalogueItemBySlug(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
  const chair = getCatalogueItemBySlug(UNASKED_PLANNER_CHAIR_SLUG);
  if (round === undefined || chair === undefined) throw new Error("the planner's round or chair is missing");
  const at = snapToWallEdge(2.5, -3.5, round, 0, undefined, undefined, chair);
  return [
    piece("round", round.id, at.x, at.z, 0, "group"),
    ...computeChairPositions(at.x, at.z, round, 0, 12, undefined, chair)
      .map((seat, index) => piece(`round-seat-${String(index + 1)}`, chair.id, seat.x, seat.z, seat.rotationY, "group")),
  ];
}

const arches = accioWindows().filter((window) => window.arched);
const trestle = slug("trestle-6ft-white");
const lectern = slug("lectern");
const trestleReach = Math.max(trestle.width, trestle.depth) / 2;

/** A 6 ft trestle flush before an arch, as far along as leaves the limit at its place 1 - REST.scale / 2 of its size. */
function trestleAtTheEdgeOfRest(arch: (typeof arches)[number], side: number): PlacedItem[] {
  const along = arch.width / 2 - ACCIO_REVEAL_MARGIN - trestleReach * (1 - REST.scale / 2);
  return [piece("trestle", trestle.id, arch.x + side * along, arch.faceZ + trestle.depth / 2, 0, null)];
}

/** A trestle flush and centred before each arch, and a lectern flush beside it, each fitting its own opening. */
function flushBeforeTheArches(): PlacedItem[] {
  return arches.flatMap((arch, index) => [
    piece(`arch-trestle-${String(index + 1)}`, trestle.id, arch.x, arch.faceZ + trestle.depth / 2, 0, null),
    piece(`arch-lectern-${String(index + 1)}`, lectern.id, arch.x + 0.9, arch.faceZ + lectern.depth / 2, 0, null),
  ]);
}

const middleArch = arches.find((arch) => arch.id === "arch-centre");
if (middleArch === undefined) throw new Error("the hall's middle arch is missing");

/** Trestles flush against the window wall, end to end, at these offsets (in trestle lengths) from the middle arch. */
function trestlesByTheMiddleArch(prefix: string, offsets: readonly number[]): PlacedItem[] {
  return offsets.map((offset, index) => piece(`${prefix}-${String(index + 1)}`, trestle.id, (middleArch?.x ?? 0) + offset * trestle.width, middleArch?.faceZ ?? 0, 0, null))
    .map((item) => ({ ...item, z: item.z + trestle.depth / 2 }));
}

const dinner = grandHallDinner180();
const SHOWS: readonly { readonly name: string; readonly items: readonly PlacedItem[]; readonly seed: number; readonly portrait: boolean }[] = [
  { name: "dinner-180-seed-20261026", items: dinner, seed: 20261026, portrait: false },
  { name: "dinner-180-seed-7", items: dinner, seed: 7, portrait: false },
  { name: "dinner-180-portrait", items: dinner, seed: assemblySeed("config-grand-hall-dinner"), portrait: true },
  {
    name: "three-rounds-as-the-browser-case-opens-them",
    items: dinner.filter((item) => item.groupId !== null && ["ga-group-01", "ga-group-02", "ga-group-03"].includes(item.groupId)),
    seed: assemblySeed("config-a"),
    portrait: false,
  },
  { name: "round-of-twelve-against-the-window-wall", items: roundAgainstTheWindowWall(), seed: assemblySeed(null), portrait: false },
  ...arches.flatMap((arch) => [-1, 1].flatMap((side) => [assemblySeed(null), 7].map((seed) => ({
    name: `trestle-at-the-edge-of-rest-${arch.id}-${side < 0 ? "left" : "right"}-seed-${String(seed)}`,
    items: trestleAtTheEdgeOfRest(arch, side),
    seed,
    portrait: false,
  })))),
  { name: "trestles-and-lecterns-before-the-arches", items: flushBeforeTheArches(), seed: assemblySeed(null), portrait: false },
  { name: "dinner-180-with-trestles-and-lecterns-before-the-arches", items: [...dinner, ...flushBeforeTheArches()], seed: 20261026, portrait: false },
  { name: "dinner-180-with-trestles-and-lecterns-seed-7", items: [...dinner, ...flushBeforeTheArches()], seed: 7, portrait: false },
  ...[assemblySeed(null), 7].flatMap((seed) => [
    { name: `buffet-line-passing-the-middle-arch-seed-${String(seed)}`, items: trestlesByTheMiddleArch("line", [-2, -1, 0, 1, 2]), seed, portrait: false },
    { name: `two-trestles-joined-before-the-middle-arch-seed-${String(seed)}`, items: trestlesByTheMiddleArch("pair", [-0.5, 0.5]), seed, portrait: false },
  ]),
];

it("records the digest of every show", () => {
  const out = process.env["LAB_POSES"];
  expect(out).toBeDefined();
  const digests: Record<string, { readonly digest: string; readonly ticks: number; readonly ended: boolean; readonly windows: Record<string, string>; readonly fallbacks: number | null }> = {};
  const windows = accioWindows();
  for (const show of SHOWS) {
    const model = accioModel({ portrait: show.portrait });
    const run = createAssemblyPlayback(assemblyPieces(show.items), model, show.seed);
    const hash = createHash("sha256");
    const pose = emptyPose();
    const dressing = { wax: 0, flame: 0, glow: 0 };
    const values = new Float64Array(17);
    let tick = 0;
    while (!run.done() && tick < 20 * ASSEMBLY_TICK_RATE) {
      tick += 1;
      run.advanceTo(tick / ASSEMBLY_TICK_RATE);
      for (const one of run.pieces) {
        run.pose(one.id, pose);
        values.set([pose.visible ? 1 : 0, pose.x, pose.y, pose.z, pose.yaw, pose.leanX, pose.leanZ, pose.tiltX, pose.tiltZ,
          pose.pivot, pose.grow, pose.squash, pose.shadow, pose.shadowSpread, 0, 0, 0]);
        if (run.dressing(one.id, dressing)) values.set([dressing.wax, dressing.flame, dressing.glow], 14);
        hash.update(Buffer.from(values.buffer));
      }
      hash.update(JSON.stringify([run.camera(), windows.map((window) => run.light(window.id))]));
    }
    // The window each piece by the arches came through, and when it left: the plan's own choices.
    const chosen: Record<string, string> = {};
    for (const one of run.pieces) {
      if (!["arch-", "trestle", "line-", "pair-"].some((prefix) => one.id.startsWith(prefix))) continue;
      chosen[one.id] = `${model.flight(one.id)?.window.id ?? "none"} at ${String(run.graph.byPiece.get(one.id)?.start ?? Number.NaN)}`;
    }
    const record: unknown = model;
    const told = typeof record === "object" && record !== null && "fallbacks" in record && typeof record.fallbacks === "function"
      ? (record.fallbacks as () => unknown)() : null;
    const fallbacks = typeof told === "number" ? told : null;
    digests[show.name] = { digest: hash.digest("hex"), ticks: tick, ended: run.done(), windows: chosen, fallbacks };
  }
  console.log(`starts the plan found no clear moment for, and the show's length: ${Object.entries(digests).map(([name, entry]) => `${name} ${String(entry.fallbacks)}, ${entry.ended ? `at rest at ${(entry.ticks / ASSEMBLY_TICK_RATE).toFixed(3)} s` : "not at rest in 20 s"}`).join("; ")}`);
  if (out === undefined) return;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(digests, null, 2)}\n`);
});
