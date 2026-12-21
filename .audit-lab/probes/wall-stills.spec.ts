import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Lab probe, not one of the repository's own cases, and no check: it draws, in the real planner's Grand Hall with the
// catalogue's own models, the moments by the walls worth a person's look, as the lab's unit probe found them
// (LAB_OUT/notes/wall-frames/frames.json), each from the show's own camera (what a person sees then) and from close by,
// through the development capture handle (window.__assembly) with the frame loop frozen. A hosted runner draws a frame of
// the hall in software, in seconds: so the window is small, a still is held for four frames, and nothing new is drawn
// once the time for drawing is up. What was drawn, how long each took and what was left out go to
// LAB_OUT/notes/wall-stills/stills.json. The case fails only where nothing could be drawn.

/** The moments drawn, the one most worth a look first. */
const WANTED = [
  "buffet-line-last-trestle-coming-down",
  "projector-screen-let-out-speed-jump",
  "projector-screen-into-the-window-wall",
  "mic-stand-into-the-window-wall",
] as const;
/** No still is begun after this long drawing. */
const DRAWING_MS = 420_000;

interface Moment {
  readonly name: string;
  readonly item: Record<string, unknown>;
  readonly items?: readonly Record<string, unknown>[];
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

test("draws the moments by the hall's walls in the real planner", async ({ page }) => {
  test.setTimeout(600_000);
  const out = process.env["LAB_OUT"];
  expect(out).toBeDefined();
  if (out === undefined) return;
  const notes = join(out, "notes", "wall-stills");
  mkdirSync(notes, { recursive: true });
  const source = join(out, "notes", "wall-frames", "frames.json");
  expect(existsSync(source), `${source} (the unit probe's moments)`).toBe(true);
  const frames = JSON.parse(readFileSync(source, "utf8")) as Frames;
  const report: Record<string, unknown>[] = [];
  const left: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => { errors.push(error.message); });
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text().slice(0, 300)); });
  const write = (): void => { writeFileSync(join(notes, "stills.json"), `${JSON.stringify({ seed: frames.seed, report, left, errors: errors.slice(0, 40) }, null, 2)}\n`); };

  const opened = Date.now();
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto("/dev/planner-lab?guests=0&assembly=accio&governor=off", { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(() => window.__plannerLab?.ready() === true && window.__assembly !== undefined, undefined, { timeout: 90_000, polling: 500 });
  const drawnBy = await page.evaluate(() => JSON.stringify(window.__plannerLab?.drawnBy() ?? null));
  report.push({ opened: true, openedMs: Date.now() - opened, drawnBy, holding: await holdTheView(page) });
  write();

  const began = Date.now();
  let drawnStills = 0;
  for (const name of WANTED) {
    const moment = frames.moments.find((candidate) => candidate.name === name);
    if (moment === undefined || Date.now() - began > DRAWING_MS) {
      left.push(`${name}: ${moment === undefined ? "the unit probe found none" : "no time left"}`);
      write();
      continue;
    }
    const stills: unknown[] = [];
    const entry: Record<string, unknown> = { name, measure: moment.measure, where: moment.where, letOut: moment.letOut, stills };
    report.push(entry);
    try {
      const setUp = Date.now();
      // The pieces standing where the unit probe placed them; the show over them, as the planner plays it.
      await page.evaluate(async (items) => {
        window.__assembly?.cancel();
        const placement = await (import("/src/stores/placement-store.ts") as Promise<{ usePlacementStore: { setState: (state: { placedItems: unknown[] }) => void } }>);
        placement.usePlacementStore.setState({ placedItems: [...items] });
        window.__assembly?.freeze(false);
      }, moment.items ?? [moment.item]);
      // Their models fetched and drawn, as the planner draws them.
      for (let wait = 0; wait < 3; wait++) {
        await page.evaluate(async () => { await window.__plannerLab?.advance(2); });
        await page.waitForTimeout(2_000);
      }
      entry["prepared"] = await page.evaluate((seed) => {
        const state = window.__assembly?.prepare(seed, { portrait: false }) ?? null;
        window.__assembly?.freeze(true);
        return state;
      }, frames.seed);
      entry["setUpMs"] = Date.now() - setUp;
      const seconds = moment.seconds[Math.floor(moment.seconds.length / 2)] ?? 0;
      const views: { readonly name: string; readonly view: { readonly position: Vec; readonly target: Vec } | null }[] = [
        { name: "show-camera", view: null },
        // Inside the hall, a step out from the wall and along it, at eye height, looking at the corner or the piece.
        { name: "close", view: { position: add(add(add(moment.focus, moment.normal, 2.4), moment.tangent, 1.6), [0, 1, 0], 1.6 - moment.focus[1]), target: moment.focus } },
      ];
      for (const { name: viewName, view } of views) {
        if (Date.now() - began > DRAWING_MS) { left.push(`${name}, ${viewName}: no time left`); continue; }
        const started = Date.now();
        await page.evaluate(async ({ view: wanted, at }) => {
          window.__labView = wanted;
          for (let warm = 0; warm < 4; warm++) await window.__assembly?.frame(at, 1, 0);
        }, { view, at: seconds });
        const file = `${name}-${seconds.toFixed(4)}s-${viewName}.png`;
        await page.screenshot({ path: join(notes, file) });
        stills.push({ file, seconds, view: viewName, ms: Date.now() - started, state: await page.evaluate(() => window.__assembly?.state() ?? null) });
        drawnStills += 1;
        write();
      }
    } catch (error) {
      entry["error"] = error instanceof Error ? error.message.slice(0, 600) : String(error);
      write();
    }
  }
  write();
  expect(drawnStills).toBeGreaterThan(0);
});
