import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, it } from "vitest";
import type { PlacedItem } from "../../../lib/placement.js";
import { snapToWallEdge } from "../../../lib/placement.js";
import { getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import { computeChairPositions } from "../../../lib/table-group.js";
import { DEFAULT_PLANNER_ROUND_TABLE_SLUG, UNASKED_PLANNER_CHAIR_SLUG } from "../../../lib/furniture-defaults.js";
import { ASSEMBLY_TICK_RATE, createAssemblyPlayback, emptyPose } from "../engine.js";
import { accioModel, accioWindows } from "../accio.js";
import { assemblyPieces, assemblySeed } from "../show.js";
import { grandHallDinner180 } from "../fixture.js";

// Lab probe: every pose, light, candle and camera value of shows that already came to rest, at every tick, as one
// digest per show. Run on the candidate and on the sources before the change, the digests must be the same: the
// change of the reveal's limit leaves the look of every such show exactly as it was.

function roundAgainstTheWindowWall(): PlacedItem[] {
  const round = getCatalogueItemBySlug(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
  const chair = getCatalogueItemBySlug(UNASKED_PLANNER_CHAIR_SLUG);
  if (round === undefined || chair === undefined) throw new Error("the planner's round or chair is missing");
  const at = snapToWallEdge(2.5, -3.5, round, 0, undefined, undefined, chair);
  const piece = (id: string, catalogueItemId: string, x: number, z: number, rotationY: number): PlacedItem => ({
    id, catalogueItemId, label: "", x, y: 0, z, rotationY, clothed: false, clothStyle: null, tableSetting: null, groupId: "group",
  });
  return [
    piece("round", round.id, at.x, at.z, 0),
    ...computeChairPositions(at.x, at.z, round, 0, 12, undefined, chair)
      .map((seat, index) => piece(`round-seat-${String(index + 1)}`, chair.id, seat.x, seat.z, seat.rotationY)),
  ];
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
];

it("records the digest of every show that comes to rest", () => {
  const out = process.env["LAB_POSES"];
  expect(out).toBeDefined();
  const digests: Record<string, { readonly digest: string; readonly ticks: number; readonly settledAt: number | null }> = {};
  const windows = accioWindows();
  for (const show of SHOWS) {
    const run = createAssemblyPlayback(assemblyPieces(show.items), accioModel({ portrait: show.portrait }), show.seed);
    const hash = createHash("sha256");
    const pose = emptyPose();
    const dressing = { wax: 0, flame: 0, glow: 0 };
    const values = new Float64Array(17);
    let tick = 0;
    while (!run.done() && tick < 20 * ASSEMBLY_TICK_RATE) {
      tick += 1;
      run.advanceTo(tick / ASSEMBLY_TICK_RATE);
      for (const piece of run.pieces) {
        run.pose(piece.id, pose);
        values.set([pose.visible ? 1 : 0, pose.x, pose.y, pose.z, pose.yaw, pose.leanX, pose.leanZ, pose.tiltX, pose.tiltZ,
          pose.pivot, pose.grow, pose.squash, pose.shadow, pose.shadowSpread, 0, 0, 0]);
        if (run.dressing(piece.id, dressing)) values.set([dressing.wax, dressing.flame, dressing.glow], 14);
        hash.update(Buffer.from(values.buffer));
      }
      const camera = run.camera();
      hash.update(JSON.stringify([camera, windows.map((window) => run.light(window.id))]));
    }
    expect(run.done(), show.name).toBe(true);
    digests[show.name] = { digest: hash.digest("hex"), ticks: tick, settledAt: run.settledAt() };
  }
  if (out === undefined) return;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(digests, null, 2)}\n`);
});
