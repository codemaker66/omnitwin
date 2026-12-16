import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, VENUE, stubPlannerBootstrap, waitForCurtainGone } from "./support/plan-bootstrap.js";

// ---------------------------------------------------------------------------
// Lab probe, never committed: the real planner in the modelled Grand Hall, at its opening view outside the door
// wall (a long wall, cut through its dado), with Measure taken up. Floor points deep in the hall are clicked one by
// one, and the first point each click takes (the store's pendingPoint) is written down: a height well above 0
// is a face the cutaway has taken away taking the click. The notes go to $LAB_OUT/notes/grand-hall-tape-<label>.
// ---------------------------------------------------------------------------

type Point3 = readonly [number, number, number];
interface MeasureModule {
  readonly useMeasurementStore: {
    getState(): { readonly active: boolean; readonly pendingPoint: Point3 | null };
    setState(partial: { readonly pendingPoint: null }): void;
  };
}
interface ToolModule { readonly useToolStore: { getState(): { setTool(tool: string): void } } }
interface HallViewModule {
  readonly useHallViewStore: { getState(): { readonly surfaces: { readonly total: number; readonly loaded: number; readonly failed: number } | null } };
}

/** The door wall's plane in the planner's frame (hall-spec: the hall is 10.59 m across, centred on the origin). */
const DOOR_WALL_Z = 10.59 / 2;

test("lab probe: Measure on the floor deep in the modelled Grand Hall, from outside a long wall", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1680, height: 1000 });
  const label = process.env["PROBE_LABEL"] ?? "candidate";
  const notes = process.env["LAB_OUT"] === undefined ? testInfo.outputPath("notes") : path.join(process.env["LAB_OUT"], "notes");
  mkdirSync(notes, { recursive: true });
  const file = path.join(notes, `grand-hall-tape-${label}.jsonl`);
  const note = (entry: Record<string, unknown>): void => { appendFileSync(file, `${JSON.stringify({ label, ...entry })}\n`); };

  await stubPlannerBootstrap(page);
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({ json: { data: { ...PLAN_CONFIG, spaceId: GRAND_HALL_SPACE.id } } });
  });
  await page.route(`${API}/venues/${VENUE.id}/spaces/${GRAND_HALL_SPACE.id}`, (route) => {
    void route.fulfill({ json: { data: GRAND_HALL_SPACE } });
  });
  await page.route(`${API}/venues/${VENUE.id}`, (route) => {
    void route.fulfill({ json: { data: { ...VENUE, spaces: [GRAND_HALL_SPACE] } } });
  });
  await page.goto(`/plan/${CONFIG_ID}`);
  await expect(page.getByTestId("cockpit-shell")).toBeVisible({ timeout: 60_000 });
  await page.waitForSelector("canvas", { timeout: 60_000 });
  await waitForCurtainGone(page);

  // The hall is drawn, its photographs and its walls' relief settled.
  await expect.poll(() => page.evaluate(async () => {
    const hall = (await import("/src/stores/hall-view-store.ts")) as HallViewModule;
    const surfaces = hall.useHallViewStore.getState().surfaces;
    return surfaces === null ? "no hall" : `${String(surfaces.loaded + surfaces.failed)}/${String(surfaces.total)}`;
  }), { timeout: 150_000, message: "waiting for the modelled hall's surfaces to settle" }).toMatch(/^(\d+)\/\1$/u);
  const hall = await page.evaluate(async () => {
    const view = (await import("/src/stores/hall-view-store.ts")) as HallViewModule;
    const runtime = window.__venPerf;
    const room = runtime?.scene.getObjectByName("grand-hall");
    const meshes: string[] = [];
    room?.traverse((object) => { if (object.name.startsWith("grand-hall-walls-")) meshes.push(object.name); });
    return { surfaces: view.useHallViewStore.getState().surfaces, drawn: room !== undefined, wallMeshes: meshes };
  });
  note({ what: "hall", ...hall });
  expect(hall.drawn, "the modelled Grand Hall is in the scene").toBe(true);

  // The camera at rest, and the cuts eased to it.
  await expect.poll(() => page.evaluate(async () => {
    const camera = window.__venPerf?.camera;
    if (camera === undefined) return Number.POSITIVE_INFINITY;
    const before = [...camera.matrixWorld.elements];
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    return Math.max(...camera.matrixWorld.elements.map((value, index) => Math.abs(value - (before[index] ?? 0))));
  }), { timeout: 60_000, message: "waiting for the camera to come to rest" }).toBeLessThan(0.0001);
  await page.waitForTimeout(2_000);
  const camera = await page.evaluate(() => window.__venPerf?.camera.position.toArray() ?? null);
  note({ what: "camera", position: camera, outsideTheDoorWall: camera !== null && (camera[2] ?? 0) > DOOR_WALL_Z });
  // The probe means something only from outside the door wall, looking down over its cut: from inside the hall, or
  // straight down in plan, every click would meet the floor on either head.
  expect(camera, "the planner's camera").not.toBeNull();
  expect(camera?.[2] ?? 0, "the camera stands outside the door wall, a metre or more beyond its plane").toBeGreaterThan(DOOR_WALL_Z + 1);
  expect(camera?.[1] ?? 0, "the camera looks down from above the hall's 6.7 m walls").toBeGreaterThan(6.7);

  // Measure, as a person takes it up: the M key on the planner.
  await page.locator("canvas").first().focus();
  await page.keyboard.press("KeyM");
  const active = async (): Promise<boolean> => page.evaluate(async () => {
    const measure = (await import("/src/stores/measurement-store.ts")) as MeasureModule;
    return measure.useMeasurementStore.getState().active;
  });
  let byKey = true;
  try {
    await expect.poll(active, { timeout: 10_000 }).toBe(true);
  } catch {
    byKey = false;
    await page.evaluate(async () => {
      const tools = (await import("/src/stores/tool-store.ts")) as ToolModule;
      tools.useToolStore.getState().setTool("measure");
    });
    await expect.poll(active, { timeout: 10_000 }).toBe(true);
  }
  note({ what: "measure", takenUpByTheKey: byKey });

  const targets: Point3[] = [];
  for (let x = -8; x <= 8; x += 2) for (let z = -3; z <= 3; z += 1) targets.push([x, 0, z]);
  const results: { target: Point3; taken: Point3 | null; height: number; off: number }[] = [];
  let screenless = 0;
  for (const target of targets) {
    // The whole pixel nearest the aim, and the floor point the camera's ray through that very pixel meets: what a
    // tape that lands on the floor must take, to within a couple of centimetres.
    const at = await page.evaluate((point) => {
      const runtime = window.__venPerf;
      if (runtime === undefined) return null;
      const { camera: eye } = runtime;
      const canvas = runtime.gl.domElement;
      const bounds = canvas.getBoundingClientRect();
      const p = eye.position.clone().set(point[0], point[1], point[2]).project(eye);
      const x = Math.round(bounds.x + (p.x + 1) * bounds.width / 2);
      const y = Math.round(bounds.y + (1 - p.y) * bounds.height / 2);
      if (document.elementFromPoint(x, y) !== canvas) return null;
      const ndcX = ((x - bounds.left) / bounds.width) * 2 - 1;
      const ndcY = -((y - bounds.top) / bounds.height) * 2 + 1;
      const near = eye.position.clone().set(ndcX, ndcY, -1).unproject(eye);
      const far = eye.position.clone().set(ndcX, ndcY, 1).unproject(eye);
      const t = near.y / (near.y - far.y);
      return { x, y, floor: [near.x + (far.x - near.x) * t, 0, near.z + (far.z - near.z) * t] as const };
    }, target);
    if (at === null) { screenless += 1; continue; }
    await page.mouse.click(at.x, at.y);
    const taken = await page.evaluate(async () => {
      const measure = (await import("/src/stores/measurement-store.ts")) as MeasureModule;
      for (let wait = 0; wait < 40; wait += 1) {
        const point = measure.useMeasurementStore.getState().pendingPoint;
        if (point !== null) {
          measure.useMeasurementStore.setState({ pendingPoint: null });
          return [point[0], point[1], point[2]] as const;
        }
        await new Promise((resolve) => { setTimeout(resolve, 50); });
      }
      return null;
    });
    const height = taken === null ? Number.NaN : taken[1];
    // From the floor point under the clicked pixel; the aim itself is within half a pixel of it.
    const off = taken === null ? Number.NaN : Math.hypot(taken[0] - at.floor[0], taken[2] - at.floor[2]);
    const offTheAim = taken === null ? Number.NaN : Math.hypot(taken[0] - target[0], taken[2] - target[2]);
    // Where the click's ray crosses the door wall's plane, for reading a height against the wall's relief.
    const crossing = camera === null ? null : (camera[1] ?? 0) * (DOOR_WALL_Z - target[2]) / ((camera[2] ?? 0) - target[2]);
    note({ what: "click", target, screen: { x: at.x, y: at.y }, floorUnderThePixel: at.floor, taken, height, off, offTheAim, doorWallCrossingHeight: crossing });
    results.push({ target, taken, height, off });
  }
  const above = results.filter((entry) => !(Math.abs(entry.height) < 0.02 && entry.off < 0.03));
  note({ what: "summary", clicked: results.length, notOnScreen: screenless, offTheFloor: above.length, heights: above.map((entry) => entry.height) });
  await page.screenshot({ path: path.join(notes, `grand-hall-tape-${label}.png`) });

  expect(results.length, "floor points clicked").toBeGreaterThanOrEqual(20);
  expect(above.map((entry) => `${entry.target.join(",")} -> ${entry.taken === null ? "nothing" : entry.taken.map((v) => v.toFixed(2)).join(",")}`), "every click lands on the floor where it was aimed").toEqual([]);
});
