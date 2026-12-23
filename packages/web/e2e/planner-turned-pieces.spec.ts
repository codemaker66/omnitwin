import { expect, test } from "@playwright/test";
import { CANONICAL_ASSETS } from "@omnitwin/types";
import {
  API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, RECEPTION_ROOM_SPACE, VENUE, settleCockpit, stubPlannerBootstrap, waitForCurtainGone,
} from "./support/plan-bootstrap.js";

// ---------------------------------------------------------------------------
// A piece that stands at a slant (T-1027).
//
// The room turns a piece as three.js does. A row of chairs drawn with the
// chair turned by Q ran 30 degrees off the pointer, and the 2D plan drew a
// slanted table as its mirror image: both turned it the other way. Real keys
// and a real drag here; every right answer is three.js's own.
//
// The same drag holds two more things (T-1028): the row shown while the hand is
// down is the row that letting go sets down, and none of its chairs, side by
// side and clear of each other, is then crossed out as being in the way.
//
// GPU e2e law: one file, serial with the others via the shared config.
// ---------------------------------------------------------------------------

const TURN = Math.PI / 6;
const DRAG_M = 4;

const TRESTLE = CANONICAL_ASSETS.find((asset) => asset.slug === "trestle-6ft");

test.use({ viewport: { width: 1440, height: 900 } });

test("a row drawn with a turned chair runs under the pointer, and the 2D plan shows a slanted table as it stands", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  if (TRESTLE === undefined) throw new Error("The catalogue has no 6ft trestle");
  await stubPlannerBootstrap(page, true);
  // The uncaptured room, its walls centred on the point the planner opens on (registered later, so these answers win).
  const room = {
    ...RECEPTION_ROOM_SPACE, name: "Uncaptured room", slug: "uncaptured-room",
    floorPlanOutline: [{ x: -6.7, y: -5.6 }, { x: 6.7, y: -5.6 }, { x: 6.7, y: 5.6 }, { x: -6.7, y: 5.6 }],
  };
  await page.route(`${API}/venues/${VENUE.id}`, (route) => route.fulfill({ json: { data: { ...VENUE, spaces: [GRAND_HALL_SPACE, room] } } }));
  await page.route(`${API}/venues/${VENUE.id}/spaces`, (route) => route.fulfill({ json: { data: [GRAND_HALL_SPACE, room] } }));
  await page.route(`${API}/venues/${VENUE.id}/spaces/${RECEPTION_ROOM_SPACE.id}`, (route) => route.fulfill({ json: { data: room } }));
  // One long table stands in the layout already, turned 30 degrees.
  const table = {
    id: "e2e-turned-table", configurationId: CONFIG_ID, assetDefinitionId: TRESTLE.id,
    positionX: "-4.5", positionY: "0", positionZ: "-3.5", rotationX: "0", rotationY: String(TURN), rotationZ: "0",
    scale: "1", sortOrder: 0, metadata: null,
  };
  const layout = { ...PLAN_CONFIG, objects: [table] };
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => route.fulfill({ json: { data: layout } }));
  await page.route("**/splats/**", (route) => route.fulfill({ status: 404, body: "not in this spec" }));

  await page.goto(`/plan/${CONFIG_ID}`);
  await settleCockpit(page);
  await waitForCurtainGone(page);
  await expect.poll(() => page.evaluate(() => window.__plannerTouch?.placed().length ?? -1), { timeout: 30_000 }).toBe(1);

  // A chair in hand, turned 30 degrees by two presses of Q.
  expect(await page.evaluate(() => window.__plannerTouch?.arm("banquet-chair") ?? false)).toBe(true);
  // The points below are worked out once: the camera has come to rest first.
  await expect.poll(() => page.evaluate(async () => {
    const camera = window.__venPerf?.camera;
    if (camera === undefined) return Number.POSITIVE_INFINITY;
    const before = [...camera.matrixWorld.elements];
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    return Math.max(...camera.matrixWorld.elements.map((value, index) => Math.abs(value - (before[index] ?? 0))));
  }), { timeout: 30_000, message: "waiting for the camera to come to rest" }).toBeLessThan(0.0001);

  // Where to press and where to let go: 4 m apart on the floor, along the turned chair's own side as three.js turns it.
  const drag = await page.evaluate(([turn, length]) => {
    const runtime = window.__venPerf;
    if (runtime === undefined) return null;
    const { camera } = runtime;
    const canvas = runtime.gl.domElement;
    const bounds = canvas.getBoundingClientRect();
    const side = camera.position.clone().set(1, 0, 0).applyAxisAngle(camera.position.clone().set(0, 1, 0), turn);
    const screen = (x: number, z: number): { x: number; y: number } => {
      const p = camera.position.clone().set(x, 0, z).project(camera);
      return { x: bounds.x + (p.x + 1) * bounds.width / 2, y: bounds.y + (1 - p.y) * bounds.height / 2 };
    };
    const open = (point: { x: number; y: number }): boolean => document.elementFromPoint(point.x, point.y) === canvas;
    let best: { from: { x: number; y: number }; to: { x: number; y: number }; floor: { x: number; z: number }; side: { x: number; z: number }; off: number } | null = null;
    // Rows that lie wholly on the floor, clear of the table.
    for (let x = -2; x <= 2; x += 0.5) {
      for (let z = -1.5; z <= 4; z += 0.5) {
        const from = screen(x, z);
        const to = screen(x + side.x * length, z + side.z * length);
        const middle = screen(x + side.x * length / 2, z + side.z * length / 2);
        if (!open(from) || !open(to) || !open(middle)) continue;
        const off = Math.hypot(middle.x - bounds.x - bounds.width / 2, middle.y - bounds.y - bounds.height / 2);
        if (best === null || off < best.off) best = { from, to, floor: { x, z }, side: { x: side.x, z: side.z }, off };
      }
    }
    return best;
  }, [TURN, DRAG_M] as const);
  expect(drag, "no clear floor for a 4 m row").not.toBeNull();
  if (drag === null) return;

  await page.mouse.move(drag.from.x, drag.from.y);
  await page.keyboard.press("KeyQ");
  await page.keyboard.press("KeyQ");
  await page.mouse.down();
  await page.mouse.move(drag.to.x, drag.to.y, { steps: 3 });
  // Where the room stands the chairs of the row it shows: read once the row has followed the last move.
  const shownRow = (): Promise<readonly string[]> => page.evaluate(() => {
    const preview = window.__venPerf?.scene.getObjectByName("chair-brush-preview");
    return (preview?.children ?? []).map((chair) => `${chair.position.x.toFixed(3)}, ${chair.position.z.toFixed(3)}`);
  });
  await expect.poll(async () => {
    const before = await shownRow();
    await page.waitForTimeout(300);
    const after = await shownRow();
    return after.length > 6 && after.join("; ") === before.join("; ");
  }, { timeout: 15_000, message: "waiting for the shown row to come to rest" }).toBe(true);
  const shown = await shownRow();
  await testInfo.attach("row-under-the-pointer", { body: await page.screenshot({ path: testInfo.outputPath("row-under-the-pointer.png") }), contentType: "image/png" });
  await page.mouse.up();

  await expect.poll(() => page.evaluate(() => window.__plannerTouch?.placed().length ?? -1), { timeout: 15_000 }).toBeGreaterThan(6);
  const chairs = await page.evaluate(() => (window.__plannerTouch?.placed() ?? []).filter((piece) => piece.slug === "banquet-chair"));
  // Each chair stands on the line that was drawn (the grid may move its ends by under half a step), and the last by the pointer.
  const along = chairs.map((chair) => (chair.x - drag.floor.x) * drag.side.x + (chair.z - drag.floor.z) * drag.side.z);
  const beside = chairs.map((chair) => Math.abs((chair.x - drag.floor.x) * drag.side.z - (chair.z - drag.floor.z) * drag.side.x));
  expect(Math.max(...beside)).toBeLessThan(0.5);
  expect(Math.max(...along)).toBeGreaterThan(DRAG_M - 1);
  expect(Math.max(...along)).toBeLessThan(DRAG_M + 0.5);
  // The row that was shown is the row that stands, chair by chair.
  expect(chairs.map((chair) => `${chair.x.toFixed(3)}, ${chair.z.toFixed(3)}`)).toEqual(shown);
  // The room has drawn those chairs, and crosses none of them out.
  const drawnAndCrossed = (): Promise<{ readonly drawn: number; readonly crossed: number }> => page.evaluate((ids) => {
    let drawn = 0;
    let crossed = 0;
    window.__venPerf?.scene.traverse((object) => {
      if (ids.includes(object.name.replace(/^furniture-/u, ""))) drawn += 1;
      if (object.name === "constraint-violation-skin") crossed += 1;
    });
    return { drawn, crossed };
  }, chairs.map((chair) => chair.id));
  await expect.poll(async () => (await drawnAndCrossed()).drawn, { timeout: 15_000 }).toBeGreaterThanOrEqual(chairs.length);
  await testInfo.attach("the-row-as-it-stands", { body: await page.screenshot({ path: testInfo.outputPath("the-row-as-it-stands.png") }), contentType: "image/png" });
  expect((await drawnAndCrossed()).crossed).toBe(0);

  // The same layout as a flat plan: the long side of the table on the page against its long side in the room.
  await page.getByRole("group", { name: "View mode", exact: true }).getByRole("button", { name: "2D", exact: true }).click();
  const drawn = page.locator(".bp-furn > rect").first();
  await expect(drawn).toBeVisible();
  const slope = await drawn.evaluate((rect) => {
    if (!(rect instanceof SVGRectElement)) return null;
    const matrix = rect.getScreenCTM();
    if (matrix === null) return null;
    const x = rect.x.baseVal.value;
    const y = rect.y.baseVal.value;
    const left = new DOMPoint(x, y).matrixTransform(matrix);
    const right = new DOMPoint(x + rect.width.baseVal.value, y).matrixTransform(matrix);
    return { x: right.x - left.x, y: right.y - left.y, long: rect.width.baseVal.value > rect.height.baseVal.value };
  });
  await testInfo.attach("slanted-table-on-the-2d-plan", { body: await page.screenshot({ path: testInfo.outputPath("slanted-table-on-the-2d-plan.png") }), contentType: "image/png" });
  if (slope === null) throw new Error("The table's box could not be read");
  expect(slope.long).toBe(true);
  // Down the page is +Z, away from the wall at the top: the same way the chairs' own side runs in the room.
  expect(Math.atan2(slope.y, slope.x)).toBeCloseTo(Math.atan2(drag.side.z, drag.side.x), 3);
});
