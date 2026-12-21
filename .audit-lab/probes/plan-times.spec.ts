import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname } from "node:path";
import { expect, test } from "@playwright/test";
import type { PlacedItem } from "../src/lib/placement.js";
import { getCatalogueItemBySlug } from "../src/lib/catalogue.js";
import { HALL_HALF_LENGTH, HALL_HALF_WIDTH } from "../src/components/grand-hall/hall-spec.js";
import { accioWindows } from "../src/floor/assembly/accio.js";
import { grandHallDinner180 } from "../src/floor/assembly/fixture.js";

// Lab probe, not one of the repository's own cases, and no check on time: it times what the opening show does in the
// frame it starts on (it makes the show over the furniture as placed, which includes its whole plan), in Chromium,
// with the CPU as it is and throttled four times (the browser's own CPU throttling, the stand-in for a phone), on the
// heaviest layouts there are by the window wall. Each layout is made once to warm the code, then timed again and
// again; the median, the 95th percentile and the slowest of the timed runs are printed for each layout and rate, with
// the runner's CPU, and written to LAB_OUT/notes. The show is made by the sources the step runs on, so the same probe
// run on the sources of an earlier head, or of the default branch, times theirs. Each show's plan is also given as a
// digest of every piece's start, so that two runs can be told to have planned the same show.
//
// The layouts are the repository's own: the 180-seat dinner of the show's fixture; the catalogue's 6 ft trestle,
// set flush against the window wall as wall snapping sets it, in a buffet's length of eleven end to end; the two
// together; and the dinner with a trestle and a lectern flush before each arched window.

const WARM_UP_RUNS = 3;
const TIMED_RUNS = 15;
const RATES = [1, 4] as const;
const SEED = 20261026;

function piece(id: string, catalogueItemId: string, x: number, z: number): PlacedItem {
  return { id, catalogueItemId, label: "", x, y: 0, z, rotationY: 0, clothed: false, clothStyle: null, tableSetting: null, groupId: null };
}

const trestle = getCatalogueItemBySlug("trestle-6ft-white");
const lectern = getCatalogueItemBySlug("lectern");
if (trestle === undefined || lectern === undefined) throw new Error("the trestle or the lectern is missing from the catalogue");
const flush = -HALL_HALF_WIDTH + trestle.depth / 2;
const buffet: readonly PlacedItem[] = Array.from({ length: 11 }, (_, index) =>
  piece(`buffet-${String(index + 1)}`, trestle.id, -HALL_HALF_LENGTH + 0.2 + trestle.width / 2 + index * trestle.width, flush));
const dinner: readonly PlacedItem[] = grandHallDinner180();
const arches = accioWindows().filter((window) => window.arched);
const beforeTheArches: readonly PlacedItem[] = arches.flatMap((arch, index) => [
  piece(`arch-trestle-${String(index + 1)}`, trestle.id, arch.x, arch.faceZ + trestle.depth / 2),
  piece(`arch-lectern-${String(index + 1)}`, lectern.id, arch.x + 0.9, arch.faceZ + lectern.depth / 2),
]);

const LAYOUTS: readonly { readonly name: string; readonly items: readonly PlacedItem[] }[] = [
  { name: "the full dinner, 180 seats", items: dinner },
  { name: "a buffet along the window wall, eleven trestles end to end", items: buffet },
  { name: "the full dinner with the buffet along the window wall", items: [...dinner, ...buffet] },
  { name: "the full dinner with a trestle and a lectern before each arch", items: [...dinner, ...beforeTheArches] },
];

interface Timed {
  readonly pieces: number;
  readonly plan: string;
  readonly ms: readonly number[];
}

function stats(ms: readonly number[]): { readonly median: number; readonly p95: number; readonly slowest: number } {
  const sorted = [...ms].sort((a, b) => a - b);
  const at = (share: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))] ?? Number.NaN;
  const middle = sorted.length % 2 === 1
    ? sorted[(sorted.length - 1) / 2] ?? Number.NaN
    : ((sorted[sorted.length / 2 - 1] ?? Number.NaN) + (sorted[sorted.length / 2] ?? Number.NaN)) / 2;
  return { median: middle, p95: at(0.95), slowest: sorted[sorted.length - 1] ?? Number.NaN };
}

test.describe.configure({ mode: "default" });

test("times the opening show's plan on the heaviest layouts by the window wall, with the CPU as it is and throttled four times", async ({ page, browser }) => {
  test.setTimeout(20 * 60_000);
  const label = process.env["PLAN_TIMES_LABEL"] ?? "unlabelled";
  // A blank page on the development server's own address, so that the show's modules can be imported from it and
  // nothing of the planner runs beside the timing.
  await page.route("**/blank-for-plan-times", (route) => {
    void route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>plan times</title><p>plan times</p>" });
  });
  await page.goto("/blank-for-plan-times");
  const client = await page.context().newCDPSession(page);
  const hardware = await page.evaluate(() => navigator.hardwareConcurrency);
  const processors = cpus();
  const runner = `${String(processors.length)} cores, ${processors[0]?.model ?? "unknown CPU"}; the page sees ${String(hardware)}; Chromium ${browser.version()}`;
  console.log(`plan times, ${label}: runner: ${runner}`);

  const rows: Record<string, Record<string, Timed>> = {};
  for (const rate of RATES) {
    await client.send("Emulation.setCPUThrottlingRate", { rate });
    for (const layout of LAYOUTS) {
      const timed = await page.evaluate(async ({ items, seed, warm, runs }) => {
        const show = await import("/src/floor/assembly/show.ts") as {
          createAssemblyShow: (placed: readonly unknown[], options: { readonly seed: number; readonly portrait?: boolean }) => {
            readonly pieces: readonly unknown[];
            readonly playback: { readonly graph: { readonly nodes: readonly { readonly pieceId: string; readonly start: number }[] } };
          };
        };
        const digestOf = (made: ReturnType<typeof show.createAssemblyShow>): string => {
          let hash = 0x811c9dc5;
          for (const node of made.playback.graph.nodes) {
            const text = `${node.pieceId}:${node.start.toFixed(6)}|`;
            for (let index = 0; index < text.length; index += 1) {
              hash ^= text.charCodeAt(index);
              hash = Math.imul(hash, 0x01000193) >>> 0;
            }
          }
          return hash.toString(16).padStart(8, "0");
        };
        const ms: number[] = [];
        let plan = "";
        let pieces = 0;
        for (let run = 0; run < warm + runs; run += 1) {
          const began = performance.now();
          const made = show.createAssemblyShow(items, { seed, portrait: false });
          const took = performance.now() - began;
          if (run === 0) {
            plan = digestOf(made);
            pieces = made.pieces.length;
          }
          if (run >= warm) ms.push(took);
        }
        return { pieces, plan, ms };
      }, { items: layout.items, seed: SEED, warm: WARM_UP_RUNS, runs: TIMED_RUNS });
      const row = rows[layout.name] ?? {};
      row[`${String(rate)}x`] = timed;
      rows[layout.name] = row;
      const figures = stats(timed.ms);
      console.log(`plan times, ${label}, ${layout.name}, CPU ${String(rate)}x: median ${figures.median.toFixed(1)} ms, 95th percentile ${figures.p95.toFixed(1)} ms,`
        + ` slowest ${figures.slowest.toFixed(1)} ms (${String(timed.ms.length)} timed runs after ${String(WARM_UP_RUNS)} to warm the code; ${String(timed.pieces)} pieces; plan ${timed.plan})`);
    }
  }
  await client.send("Emulation.setCPUThrottlingRate", { rate: 1 });

  const out = process.env["LAB_OUT"];
  if (out !== undefined) {
    const file = `${out}/notes/plan-times-${label}.json`;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ label, runner, rows }, null, 2)}\n`);
  }
  expect(Object.keys(rows).length).toBe(LAYOUTS.length);
});
