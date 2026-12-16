import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Lab probe, not one of the repository's own cases: draws, in the real planner's Grand Hall with the catalogue's own
// models, the moments the lab's unit probe found worst (LAB_OUT/notes/wall-frames/frames.json): the projector screen
// let out of the window's limit at its sharpest change of speed, and the projector screen and the mic stand where a
// corner of their boxes goes deepest into a wall in the show as it plays today. Each moment is drawn from the show's
// own camera (what a person sees then), from inside the hall close to the wall, and from above, through the
// development capture handle (window.__assembly) with the frame loop frozen. A still is held for eight frames, so it is
// sharper than the moving frame a person sees; a change of speed shows only in motion, so for the piece let out there
// are also fifteen frames 1/60 s apart around its sharpest moment from the show's camera, each drawn once in order
// ("-sequence-NN-"). The stills and what the page reported are written under LAB_OUT/notes/wall-stills. The case
// fails only where nothing could be drawn.

interface Moment {
  readonly name: string;
  readonly item: Record<string, unknown>;
  readonly where: string;
  readonly letOut: boolean;
  readonly measure: string;
  readonly seconds: readonly number[];
  readonly focus: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
  readonly tangent: readonly [number, number, number];
}

interface Frames {
  readonly seed: number;
  readonly moments: readonly Moment[];
}

type Vec = readonly [number, number, number];

interface Capture {
  prepare(seed: number, options?: { readonly reducedMotion?: boolean; readonly portrait?: boolean }): { readonly pieces: number; readonly placed: number; readonly done: boolean };
  state(): { readonly pieces: number; readonly placed: number; readonly done: boolean; readonly time: number };
  freeze(on: boolean): void;
  frame(seconds: number, subframes?: number, gapMs?: number): Promise<unknown>;
  alignTemporal(): Promise<unknown>;
  camera(): { readonly position: number[]; readonly target: number[] | null };
  release(): void;
  cancel(): void;
}

interface LabHandle {
  ready(): boolean;
  advance(frames?: number): Promise<void>;
  drawnBy(): unknown;
}

declare global {
  interface Window {
    __assembly?: Capture;
    __plannerLab?: LabHandle;
    /** The probe's own view: while set, the camera is put here just before each draw. */
    __labView?: { readonly position: Vec; readonly target: Vec } | null;
  }
}

const add = (a: Vec, b: Vec, k = 1): [number, number, number] => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

/** Holds the camera at the probe's own view, when one is set, at every draw: the show places it at each frame. */
async function holdTheView(page: Page): Promise<string> {
  return page.evaluate(() => {
    const perf = (window as unknown as { __venPerf?: { camera: { position: { set: (x: number, y: number, z: number) => void }; up: { set: (x: number, y: number, z: number) => void }; lookAt: (x: number, y: number, z: number) => void; updateMatrixWorld: (force?: boolean) => void } } }).__venPerf;
    if (perf === undefined) return "no camera to hold";
    const camera = perf.camera;
    const own = camera.updateMatrixWorld.bind(camera);
    window.__labView = null;
    camera.updateMatrixWorld = (force?: boolean) => {
      const view = window.__labView;
      if (view !== null && view !== undefined) {
        camera.position.set(view.position[0], view.position[1], view.position[2]);
        camera.up.set(0, 1, 0);
        camera.lookAt(view.target[0], view.target[1], view.target[2]);
      }
      own(force);
    };
    return "held";
  });
}

test.describe.configure({ mode: "default" });

test("draws the worst moments by the hall's walls in the real planner", async ({ page }) => {
  test.setTimeout(900_000);
  const out = process.env["LAB_OUT"];
  expect(out).toBeDefined();
  if (out === undefined) return;
  const notes = join(out, "notes", "wall-stills");
  mkdirSync(notes, { recursive: true });
  const source = join(out, "notes", "wall-frames", "frames.json");
  expect(existsSync(source), `${source} (the unit probe's moments)`).toBe(true);
  const frames = JSON.parse(readFileSync(source, "utf8")) as Frames;
  const report: Record<string, unknown>[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => { errors.push(error.message); });
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text().slice(0, 300)); });
  const write = (): void => { writeFileSync(join(notes, "stills.json"), `${JSON.stringify({ seed: frames.seed, report, errors: errors.slice(0, 40) }, null, 2)}\n`); };

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/dev/planner-lab?guests=0&assembly=accio&governor=off", { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.waitForFunction(() => window.__plannerLab?.ready() === true && window.__assembly !== undefined, undefined, { timeout: 300_000, polling: 500 });
  const drawnBy = await page.evaluate(() => JSON.stringify(window.__plannerLab?.drawnBy() ?? null));
  report.push({ opened: true, drawnBy, holding: await holdTheView(page) });
  write();

  let drawnStills = 0;
  for (const moment of frames.moments) {
    const entry: Record<string, unknown> = { name: moment.name, measure: moment.measure, where: moment.where, letOut: moment.letOut, stills: [] };
    report.push(entry);
    try {
      // The one piece, standing where the unit probe placed it; the show over it, as the planner plays it.
      await page.evaluate(async (item) => {
        window.__assembly?.cancel();
        const placement = await (import("/src/stores/placement-store.ts") as Promise<{ usePlacementStore: { setState: (state: { placedItems: unknown[] }) => void } }>);
        placement.usePlacementStore.setState({ placedItems: [item] });
      }, moment.item);
      // Its model fetched and drawn, as the planner draws it.
      await page.evaluate(() => { window.__assembly?.freeze(false); });
      for (let wait = 0; wait < 4; wait++) {
        await page.evaluate(async () => { await window.__plannerLab?.advance(20); });
        await page.waitForTimeout(1_500);
      }
      const state = await page.evaluate((seed) => window.__assembly?.prepare(seed, { portrait: false }) ?? null, frames.seed);
      entry["prepared"] = state;
      await page.evaluate(() => { window.__assembly?.freeze(true); });
      for (const seconds of moment.seconds) {
        const views: { readonly name: string; readonly view: { readonly position: Vec; readonly target: Vec } | null }[] = [
          { name: "show-camera", view: null },
          // Inside the hall, a step out from the wall and along it, at eye height, looking at the corner or the piece.
          { name: "close", view: { position: add(add(add(moment.focus, moment.normal, 2.2), moment.tangent, 1.4), [0, 1, 0], 1.6 - moment.focus[1]), target: moment.focus } },
          // From above, a little out from the wall: how far into it the piece is drawn.
          { name: "above", view: { position: add(add(moment.focus, moment.normal, 0.9), [0, 1, 0], 3.2 - moment.focus[1]), target: add(moment.focus, moment.normal, -0.15) } },
        ];
        for (const { name, view } of views) {
          // The show's camera once per moment; the other views at each of its seconds.
          if (name === "show-camera" && seconds !== moment.seconds[moment.seconds.length - 1]) continue;
          await page.evaluate(async ({ view: wanted, at }) => {
            window.__labView = wanted;
            try { await window.__assembly?.alignTemporal(); } catch { /* no temporal pass to restart on this renderer */ }
            for (let warm = 0; warm < 8; warm++) await window.__assembly?.frame(at, 1, 0);
          }, { view, at: seconds });
          const file = `${moment.name}-${seconds.toFixed(4)}s-${name}.png`;
          await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => resolve(null)); }); }));
          await page.screenshot({ path: join(notes, file) });
          const after = await page.evaluate(() => ({ state: window.__assembly?.state() ?? null, camera: window.__assembly?.camera() ?? null }));
          (entry["stills"] as unknown[]).push({ file, seconds, view: name, ...after });
          drawnStills += 1;
          write();
        }
      }
      if (moment.letOut) {
        // A change of speed shows only in motion: fifteen frames 1/60 s apart around the sharpest moment, from the
        // show's own camera, each drawn once in order as the show plays (no frame held still to sharpen it), after a
        // few frames before them so the temporal pass has the motion's own history.
        const middle = moment.seconds[Math.floor(moment.seconds.length / 2)] ?? moment.seconds[0] ?? 0;
        const sequence: unknown[] = [];
        entry["sequence"] = sequence;
        await page.evaluate(async ({ from }) => {
          window.__labView = null;
          try { await window.__assembly?.alignTemporal(); } catch { /* no temporal pass to restart on this renderer */ }
          for (let k = 0; k < 6; k++) await window.__assembly?.frame(from + k / 60, 1, 0);
        }, { from: middle - 13 / 60 });
        for (let k = 0; k < 15; k++) {
          const seconds = middle + (k - 7) / 60;
          await page.evaluate(async (at) => { await window.__assembly?.frame(at, 1, 0); }, seconds);
          await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => resolve(null)); }); }));
          const file = `${moment.name}-sequence-${String(k + 1).padStart(2, "0")}-${seconds.toFixed(4)}s.png`;
          await page.screenshot({ path: join(notes, file) });
          sequence.push({ file, seconds });
          drawnStills += 1;
        }
        write();
      }
    } catch (error) {
      entry["error"] = error instanceof Error ? error.message.slice(0, 600) : String(error);
      write();
    }
  }
  await page.evaluate(() => { window.__labView = null; window.__assembly?.release(); });
  write();
  expect(drawnStills).toBeGreaterThan(0);
});
