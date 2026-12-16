import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { TRADES_HALL_ROOMS } from "@omnitwin/types";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, VENUE, stubPlannerBootstrap, waitForCurtainGone } from "./support/plan-bootstrap.js";

// ---------------------------------------------------------------------------
// Lab probe, never committed: the tape as it is seen, in the real planner, from each room's opening view at
// 1680 x 1000. In the modelled Grand Hall: on its floor, a 4 m and a 0.90 m Measure tape and a 4 m and a 0.90 m
// stretch of the T wall tape; over a white and a black cloth on two round tables, a 0.90 m tape on each and a
// 4 m tape across both, with a T tape on the floor behind them. In the Saloon, as surveyed and as the plain room
// staff see by default: the floor group again. Every tape's contrast is read from the still itself, along the
// tape, against the ground a few pixels either side. PROBE_LOOK names the look planted for the run.
// Notes: $LAB_OUT/notes/tape-<look>.jsonl. Stills: $LAB_OUT/stills/tape-<look>-<room>[-<group>].png.
// The T wall tape always runs wall to wall; its 4 m and 0.90 m stretches are written into its store, to show the
// look at those lengths.
// ---------------------------------------------------------------------------

test.describe.configure({ retries: 0 });

type Point3 = readonly [number, number, number];
interface Tape { readonly name: string; readonly kind: "measure" | "wall"; readonly start: Point3; readonly end: Point3 }
interface Disc { readonly name: string; readonly x: number; readonly z: number; readonly top: number; readonly radius: number }

const LOOK = process.env["PROBE_LOOK"] ?? "today";
const ROOT = process.env["LAB_OUT"];
const WIDTH = 1680;
const HEIGHT = 1000;
/** The colours each look draws its tape in, to find the tape's own pixels across it. */
const LOOK_COLOURS: Readonly<Record<string, { readonly core: string; readonly edge: string | null }>> = {
  "today": { core: "#5080b0", edge: null },
  "blue-with-dark-edge": { core: "#5080b0", edge: "#131110" },
  "ivory-with-dark-edge": { core: "#f4efe6", edge: "#131110" },
  "copper-with-dark-edge": { core: "#c98a5b", edge: "#131110" },
};
const SALOON = TRADES_HALL_ROOMS.find((room) => room.slug === "saloon");
const SALOON_SPACE = {
  id: "e2e-space-saloon",
  venueId: VENUE.id,
  name: "Saloon",
  slug: "saloon",
  widthM: "12",
  lengthM: "7",
  heightM: "5.4",
  floorPlanOutline: SALOON?.floorPlanOutline ?? [],
} as const;

function out(kind: "notes" | "stills"): string {
  const dir = ROOT === undefined ? path.join(process.cwd(), `lab-${kind}`) : path.join(ROOT, kind);
  mkdirSync(dir, { recursive: true });
  return dir;
}
function note(entry: Record<string, unknown>): void {
  appendFileSync(path.join(out("notes"), `tape-${LOOK}.jsonl`), `${JSON.stringify({ look: LOOK, ...entry })}\n`);
}

async function openRoom(page: Page, space: typeof GRAND_HALL_SPACE | typeof SALOON_SPACE, query: string): Promise<void> {
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stubPlannerBootstrap(page);
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({ json: { data: { ...PLAN_CONFIG, spaceId: space.id } } });
  });
  await page.route(`${API}/venues/${VENUE.id}/spaces/${space.id}`, (route) => {
    void route.fulfill({ json: { data: space } });
  });
  await page.route(`${API}/venues/${VENUE.id}/spaces`, (route) => {
    void route.fulfill({ json: { data: [GRAND_HALL_SPACE, SALOON_SPACE] } });
  });
  await page.route(`${API}/venues/${VENUE.id}`, (route) => {
    void route.fulfill({ json: { data: { ...VENUE, spaces: [GRAND_HALL_SPACE, SALOON_SPACE] } } });
  });
  await page.goto(`/plan/${CONFIG_ID}${query}`);
  await expect(page.getByTestId("cockpit-shell")).toBeVisible({ timeout: 60_000 });
  await page.waitForSelector("canvas", { timeout: 60_000 });
  await waitForCurtainGone(page);
}

async function cameraAtRest(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(async () => {
    const camera = window.__venPerf?.camera;
    if (camera === undefined) return Number.POSITIVE_INFINITY;
    const before = [...camera.matrixWorld.elements];
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    return Math.max(...camera.matrixWorld.elements.map((value, index) => Math.abs(value - (before[index] ?? 0))));
  }), { timeout: 60_000, message: "waiting for the camera to come to rest" }).toBeLessThan(0.0001);
  await page.waitForTimeout(1_200);
}

async function floorAtCentre(page: Page): Promise<Point3> {
  const point = await page.evaluate(() => {
    const eye = window.__venPerf?.camera;
    if (eye === undefined) return null;
    const near = eye.position.clone().set(0, 0, -1).unproject(eye);
    const far = eye.position.clone().set(0, 0, 1).unproject(eye);
    if (near.y <= far.y) return null;
    const t = near.y / (near.y - far.y);
    return [near.x + (far.x - near.x) * t, 0, near.z + (far.z - near.z) * t] as const;
  });
  return point ?? [0, 0, 0];
}

/** Four tapes on the floor about a point: a 4 m and a 0.90 m of each kind. */
function floorGroup(origin: Point3, prefix: string): Tape[] {
  const [x, , z] = origin;
  return [
    { name: `${prefix} measure 4 m`, kind: "measure", start: [x - 2, 0.002, z - 1.2], end: [x + 2, 0.002, z - 1.2] },
    { name: `${prefix} measure 0.90 m`, kind: "measure", start: [x - 2, 0.002, z - 0.4], end: [x - 1.1, 0.002, z - 0.4] },
    { name: `${prefix} wall tape 4 m`, kind: "wall", start: [x - 2, 0.005, z + 0.4], end: [x + 2, 0.005, z + 0.4] },
    { name: `${prefix} wall tape 0.90 m`, kind: "wall", start: [x - 2, 0.005, z + 1.2], end: [x - 1.1, 0.005, z + 1.2] },
  ];
}

/** Writes the tapes into the planner's own stores, as the tools leave them. */
async function layTapes(page: Page, tapes: readonly Tape[]): Promise<void> {
  await page.evaluate(async (all) => {
    const measure = (await import("/src/stores/measurement-store.ts")) as { useMeasurementStore: { setState(partial: object): void } };
    const wall = (await import("/src/stores/guideline-store.ts")) as { useGuidelineStore: { setState(partial: object): void } };
    const length = (a: readonly number[], b: readonly number[]): number => Math.hypot((b[0] ?? 0) - (a[0] ?? 0), (b[1] ?? 0) - (a[1] ?? 0), (b[2] ?? 0) - (a[2] ?? 0));
    const measures = all.filter((tape) => tape.kind === "measure").map((tape, index) => ({ id: index + 1, pointA: tape.start, pointB: tape.end, distance: length(tape.start, tape.end) }));
    const walls = all.filter((tape) => tape.kind === "wall").map((tape, index) => ({
      id: index + 1, axis: "x", fixedCoord: tape.start[2], realDistance: length(tape.start, tape.end), start: tape.start, end: tape.end,
    }));
    measure.useMeasurementStore.setState({ measurements: measures, nextId: measures.length + 1, pendingPoint: null });
    wall.useGuidelineStore.setState({ guidelines: walls, nextId: walls.length + 1 });
  }, tapes);
  await page.waitForTimeout(1_200);
}

/** Two round tables, one in a white cloth and one in a black, about a point; their tops as discs. */
async function clothedTables(page: Page, origin: Point3): Promise<Disc[]> {
  const discs = await page.evaluate(async (at) => {
    const catalogue = (await import("/src/lib/catalogue.ts")) as { CATALOGUE_ITEMS: readonly { readonly id: string; readonly slug: string; readonly width: number; readonly height: number }[] };
    const placement = (await import("/src/stores/placement-store.ts")) as {
      usePlacementStore: { getState(): {
        placeItem(id: string, x: number, z: number): void;
        applyTableCloth(ids: ReadonlySet<string>, style: "white" | "black"): void;
        readonly placedItems: readonly { readonly id: string; readonly x: number; readonly y: number; readonly z: number }[];
      } };
    };
    const table = catalogue.CATALOGUE_ITEMS.find((item) => item.slug === "round-table-6ft");
    if (table === undefined) return [];
    const placed: { name: string; x: number; z: number; top: number; radius: number }[] = [];
    for (const [style, dx] of [["white", 3], ["black", 5.4]] as const) {
      const store = placement.usePlacementStore.getState();
      store.placeItem(table.id, at[0] + dx, at[2]);
      const item = placement.usePlacementStore.getState().placedItems.at(-1);
      if (item === undefined) continue;
      placement.usePlacementStore.getState().applyTableCloth(new Set([item.id]), style);
      placed.push({ name: `${style} cloth`, x: item.x, z: item.z, top: item.y + table.height, radius: table.width / 2 });
    }
    return placed;
  }, origin);
  await page.waitForTimeout(2_500);
  return discs;
}

/** The floor point seen behind a point in the air, from the camera: where a floor tape must lie to pass behind it. */
async function floorBehind(page: Page, point: Point3): Promise<Point3> {
  const floor = await page.evaluate((at) => {
    const eye = window.__venPerf?.camera;
    if (eye === undefined) return null;
    const from = eye.position;
    const t = from.y / (from.y - at[1]);
    return [from.x + (at[0] - from.x) * t, 0, from.z + (at[2] - from.z) * t] as const;
  }, point);
  return floor ?? [point[0], 0, point[2]];
}

/** The tapes over the cloths: 0.90 m on each, 4 m across both, and the T tape on the floor seen behind them. */
async function clothGroup(page: Page, discs: readonly Disc[]): Promise<Tape[]> {
  const white = discs.find((disc) => disc.name === "white cloth");
  const black = discs.find((disc) => disc.name === "black cloth");
  if (white === undefined || black === undefined) return [];
  const top = Math.max(white.top, black.top) + 0.01;
  const behindWhite = await floorBehind(page, [white.x, top, white.z + 0.25]);
  const behindBlack = await floorBehind(page, [black.x, top, black.z + 0.25]);
  return [
    { name: "white cloth measure 0.90 m", kind: "measure", start: [white.x - 0.45, top, white.z - 0.3], end: [white.x + 0.45, top, white.z - 0.3] },
    { name: "black cloth measure 0.90 m", kind: "measure", start: [black.x - 0.45, top, black.z - 0.3], end: [black.x + 0.45, top, black.z - 0.3] },
    { name: "both cloths measure 4 m", kind: "measure", start: [white.x - 0.8, top, white.z + 0.3], end: [white.x + 3.2, top, white.z + 0.3] },
    { name: "white cloth wall tape 0.90 m", kind: "wall", start: [behindWhite[0] - 0.45, 0.005, behindWhite[2]], end: [behindWhite[0] + 0.45, 0.005, behindWhite[2]] },
    { name: "both cloths wall tape 4 m", kind: "wall", start: [behindWhite[0] - 0.8, 0.005, behindBlack[2]], end: [behindWhite[0] + 3.2, 0.005, behindBlack[2]] },
  ];
}

interface Reading {
  readonly tape: string;
  readonly samples: number;
  readonly ground: Record<string, number>;
  readonly core: number | null;
  readonly edge: number | null;
  readonly line: number | null;
  readonly groundLuminance: number | null;
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

/**
 * Reads each tape's contrast from a still of the page. Along each tape (clear of its label and its end dots), the
 * pixels across it: the tape's own core and edge are the pixels nearest the look's colours within 3 px of its line;
 * the ground is the median of the pixels 7 to 12 px either side. What the ground is, is found by casting the
 * camera's ray through the ground pixel onto the cloth discs and the floor.
 */
async function readContrast(page: Page, tapes: readonly Tape[], discs: readonly Disc[]): Promise<Reading[]> {
  const shot = (await page.screenshot()).toString("base64");
  const colours = LOOK_COLOURS[LOOK] ?? LOOK_COLOURS["today"];
  return page.evaluate(async ({ png, all, tops, core, edge }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) return [];
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const channel = (value: number): number => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const luminance = (r: number, g: number, b: number): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const ratio = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    const at = (x: number, y: number): [number, number, number] | null => {
      const px = Math.round(x); const py = Math.round(y);
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return null;
      const i = (py * canvas.width + px) * 4;
      return [pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0];
    };
    const near = (pixel: [number, number, number], target: [number, number, number]): number => Math.hypot(pixel[0] - target[0], pixel[1] - target[1], pixel[2] - target[2]);
    const eye = window.__venPerf?.camera;
    const runtime = window.__venPerf;
    if (eye === undefined || runtime === undefined) return [];
    const bounds = runtime.gl.domElement.getBoundingClientRect();
    const toScreen = (p: readonly number[]): [number, number] => {
      const v = eye.position.clone().set(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0).project(eye);
      return [bounds.x + ((v.x + 1) * bounds.width) / 2, bounds.y + ((1 - v.y) * bounds.height) / 2];
    };
    const groundAt = (x: number, y: number): string => {
      const ndcX = ((x - bounds.left) / bounds.width) * 2 - 1;
      const ndcY = -((y - bounds.top) / bounds.height) * 2 + 1;
      const a = eye.position.clone().set(ndcX, ndcY, -1).unproject(eye);
      const b = eye.position.clone().set(ndcX, ndcY, 1).unproject(eye);
      for (const disc of tops) {
        const t = (a.y - disc.top) / (a.y - b.y);
        const hx = a.x + (b.x - a.x) * t; const hz = a.z + (b.z - a.z) * t;
        if (t > 0 && Math.hypot(hx - disc.x, hz - disc.z) <= disc.radius) return disc.name;
      }
      return "floor";
    };
    const median = (values: number[]): number | null => { if (values.length === 0) return null; const s = [...values].sort((p, q) => p - q); return s[Math.floor(s.length / 2)] ?? null; };
    const coreRgb = rgb(core);
    const edgeRgb = edge === null ? null : rgb(edge);
    const readings = [];
    for (const tape of all) {
      const [ax, ay] = toScreen(tape.start);
      const [bx, by] = toScreen(tape.end);
      const length = Math.hypot(bx - ax, by - ay);
      if (length < 8) { readings.push({ tape: tape.name, samples: 0, ground: {}, core: null, edge: null, line: null, groundLuminance: null, box: { x: 0, y: 0, w: 0, h: 0 } }); continue; }
      const dx = (bx - ax) / length; const dy = (by - ay) / length;
      const nx = -dy; const ny = dx;
      const cores: number[] = []; const edges: number[] = []; const lines: number[] = []; const grounds: number[] = [];
      const kinds: Record<string, number> = {};
      for (const t of [0.1, 0.16, 0.22, 0.28, 0.34, 0.66, 0.72, 0.78, 0.84, 0.9]) {
        const cx = ax + (bx - ax) * t; const cy = ay + (by - ay) * t;
        const side: number[] = [];
        for (const offset of [-12, -11, -10, -9, -8, -7, 7, 8, 9, 10, 11, 12]) {
          const pixel = at(cx + nx * offset, cy + ny * offset);
          if (pixel !== null) side.push(luminance(...pixel));
        }
        const ground = median(side);
        if (ground === null) continue;
        const kind = groundAt(cx + nx * 9, cy + ny * 9);
        kinds[kind] = (kinds[kind] ?? 0) + 1;
        let bestCore: [number, number, number] | null = null; let bestEdge: [number, number, number] | null = null; let farthest = 0;
        for (let offset = -3; offset <= 3; offset += 1) {
          const pixel = at(cx + nx * offset, cy + ny * offset);
          if (pixel === null) continue;
          if (bestCore === null || near(pixel, coreRgb) < near(bestCore, coreRgb)) bestCore = pixel;
          if (edgeRgb !== null && (bestEdge === null || near(pixel, edgeRgb) < near(bestEdge, edgeRgb))) bestEdge = pixel;
          farthest = Math.max(farthest, ratio(luminance(...pixel), ground));
        }
        grounds.push(ground);
        if (bestCore !== null) cores.push(ratio(luminance(...bestCore), ground));
        if (bestEdge !== null) edges.push(ratio(luminance(...bestEdge), ground));
        lines.push(farthest);
      }
      const xs = [ax, bx]; const ys = [ay, by];
      readings.push({
        tape: tape.name, samples: grounds.length, ground: kinds,
        core: median(cores), edge: median(edges), line: median(lines), groundLuminance: median(grounds),
        box: { x: Math.round(Math.min(...xs)), y: Math.round(Math.min(...ys)), w: Math.round(Math.abs(bx - ax)), h: Math.round(Math.abs(by - ay)) },
      });
    }
    return readings;
  }, { png: shot, all: tapes, tops: discs, core: colours?.core ?? "#5080b0", edge: colours?.edge ?? null });
}

/** A still of the whole frame, and one cropped to each group of tapes with a margin. */
async function stills(page: Page, room: string, groups: Readonly<Record<string, readonly Reading[]>>): Promise<void> {
  const dir = out("stills");
  writeFileSync(path.join(dir, `tape-${LOOK}-${room}.png`), await page.screenshot());
  for (const [group, readings] of Object.entries(groups)) {
    const boxes = readings.filter((reading) => reading.samples > 0).map((reading) => reading.box);
    if (boxes.length === 0) continue;
    const left = Math.max(0, Math.min(...boxes.map((box) => box.x)) - 48);
    const top = Math.max(0, Math.min(...boxes.map((box) => box.y)) - 48);
    const right = Math.min(WIDTH, Math.max(...boxes.map((box) => box.x + box.w)) + 48);
    const bottom = Math.min(HEIGHT, Math.max(...boxes.map((box) => box.y + box.h)) + 48);
    // One crop per group, the same box for every look (the tapes lie where the same camera sees them).
    note({ what: "crop", room, group, clip: { x: left, y: top, width: right - left, height: bottom - top } });
    await page.screenshot({ path: path.join(dir, `tape-${LOOK}-${room}-${group}.png`), clip: { x: left, y: top, width: right - left, height: bottom - top } });
  }
}

async function record(page: Page, room: string, groups: Readonly<Record<string, readonly Tape[]>>, discs: readonly Disc[]): Promise<void> {
  const camera = await page.evaluate(() => window.__venPerf?.camera.position.toArray() ?? null);
  const renderer = await page.evaluate(() => {
    const gl = window.__venPerf?.gl as { getPixelRatio?: () => number } | undefined;
    return gl?.getPixelRatio?.() ?? null;
  });
  note({ what: "frame", room, camera, rendererPixelRatio: renderer, discs });
  const readings: Record<string, readonly Reading[]> = {};
  for (const [group, tapes] of Object.entries(groups)) {
    readings[group] = await readContrast(page, tapes, discs);
    for (const reading of readings[group] ?? []) note({ what: "contrast", room, group, ...reading });
  }
  await stills(page, room, readings);
}

test("lab probe: the tape on the Grand Hall's floor and over a white and a black cloth", async ({ page }) => {
  test.setTimeout(600_000);
  await openRoom(page, GRAND_HALL_SPACE, "");
  await expect.poll(() => page.evaluate(async () => {
    const hall = (await import("/src/stores/hall-view-store.ts")) as { useHallViewStore: { getState(): { readonly surfaces: { readonly total: number; readonly loaded: number; readonly failed: number } | null } } };
    const surfaces = hall.useHallViewStore.getState().surfaces;
    return surfaces === null ? "no hall" : `${String(surfaces.loaded + surfaces.failed)}/${String(surfaces.total)}`;
  }), { timeout: 150_000, message: "waiting for the modelled hall's surfaces to settle" }).toMatch(/^(\d+)\/\1$/u);
  await cameraAtRest(page);
  const centre = await floorAtCentre(page);
  const discs = await clothedTables(page, centre);
  const floor = floorGroup([centre[0] - 2.5, 0, centre[2]], "floor");
  const cloths = await clothGroup(page, discs);
  await layTapes(page, [...floor, ...cloths]);
  await cameraAtRest(page);
  await record(page, "grand-hall", { floor, cloths }, discs);
});

test("lab probe: the tape on the Saloon's surveyed floor", async ({ page }) => {
  test.setTimeout(400_000);
  await openRoom(page, SALOON_SPACE, "?rooms=surveyed");
  await expect.poll(() => page.evaluate(async () => {
    const rooms = (await import("/src/stores/surveyed-room-store.ts")) as { useSurveyedRoomStore: { getState(): { readonly status: { readonly phase: string; readonly photos: { readonly expected: number; readonly settled: number } | null } | null } } };
    const status = rooms.useSurveyedRoomStore.getState().status;
    if (status === null) return "no survey";
    return status.phase === "ready" && status.photos !== null && status.photos.settled >= status.photos.expected ? "drawn" : status.phase;
  }), { timeout: 150_000, message: "waiting for the surveyed Saloon to be drawn" }).toBe("drawn");
  await cameraAtRest(page);
  const centre = await floorAtCentre(page);
  const floor = floorGroup(centre, "floor");
  await layTapes(page, floor);
  await cameraAtRest(page);
  await record(page, "saloon-surveyed", { floor }, []);
});

test("lab probe: the tape on the Saloon's plain floor, as staff see it by default", async ({ page }) => {
  test.setTimeout(300_000);
  await openRoom(page, SALOON_SPACE, "?rooms=plain");
  await cameraAtRest(page);
  const centre = await floorAtCentre(page);
  const floor = floorGroup(centre, "floor");
  await layTapes(page, floor);
  await cameraAtRest(page);
  await record(page, "saloon-plain", { floor }, []);
});
