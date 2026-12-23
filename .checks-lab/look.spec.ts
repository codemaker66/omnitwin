import { expect, test } from "@playwright/test";
import { CANONICAL_ASSETS } from "@omnitwin/types";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, RECEPTION_ROOM_SPACE, VENUE, stubPlannerBootstrap } from "./support/plan-bootstrap.js";

// Pictures only, for the lab: a tidy row of chairs at 30 degrees, a slanted table with chairs along it, and two chairs
// that really stand in each other, at two sizes.
const TURN = Math.PI / 6;
const [SIDE_X, SIDE_Z] = [Math.cos(TURN), -Math.sin(TURN)];
const [DOWN_X, DOWN_Z] = [Math.sin(TURN), Math.cos(TURN)];
const asset = (slug: string): string => {
  const found = CANONICAL_ASSETS.find((one) => one.slug === slug);
  if (found === undefined) throw new Error(slug);
  return found.id;
};
const piece = (id: string, slug: string, x: number, z: number, turn: number) => ({
  id, configurationId: CONFIG_ID, assetDefinitionId: asset(slug), positionX: String(x), positionY: "0", positionZ: String(z),
  rotationX: "0", rotationY: String(turn), rotationZ: "0", scale: "1", sortOrder: 0, metadata: null,
});
for (const [name, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]] as const) {
  test(`slanted pieces at ${name}`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height });
    await stubPlannerBootstrap(page, true);
    const room = {
      ...RECEPTION_ROOM_SPACE, name: "Uncaptured room", slug: "uncaptured-room",
      floorPlanOutline: [{ x: -6.7, y: -5.6 }, { x: 6.7, y: -5.6 }, { x: 6.7, y: 5.6 }, { x: -6.7, y: 5.6 }],
    };
    await page.route(`${API}/venues/${VENUE.id}`, (route) => route.fulfill({ json: { data: { ...VENUE, spaces: [GRAND_HALL_SPACE, room] } } }));
    await page.route(`${API}/venues/${VENUE.id}/spaces`, (route) => route.fulfill({ json: { data: [GRAND_HALL_SPACE, room] } }));
    await page.route(`${API}/venues/${VENUE.id}/spaces/${RECEPTION_ROOM_SPACE.id}`, (route) => route.fulfill({ json: { data: room } }));
    const objects = [
      ...Array.from({ length: 6 }, (_, i) => piece(`row-${String(i)}`, "banquet-chair", -1.5 + i * 0.57 * SIDE_X, 1.5 + i * 0.57 * SIDE_Z, TURN)),
      piece("table", "trestle-6ft", -1.2, -1.2, TURN),
      piece("by-table-1", "banquet-chair", -1.2 + 0.75 * DOWN_X - 0.4 * SIDE_X, -1.2 + 0.75 * DOWN_Z - 0.4 * SIDE_Z, TURN + Math.PI),
      piece("by-table-2", "banquet-chair", -1.2 + 0.75 * DOWN_X + 0.4 * SIDE_X, -1.2 + 0.75 * DOWN_Z + 0.4 * SIDE_Z, TURN + Math.PI),
      piece("in-the-way-1", "banquet-chair", 1.8, 2.2, TURN), piece("in-the-way-2", "banquet-chair", 1.8 + 0.2 * SIDE_X, 2.2 + 0.2 * SIDE_Z, TURN),
    ];
    await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => route.fulfill({ json: { data: { ...PLAN_CONFIG, objects } } }));
    await page.route("**/splats/**", (route) => route.fulfill({ status: 404, body: "none" }));
    await page.goto(`/plan/${CONFIG_ID}`);
    await expect(page.getByTestId("planner-threshold")).toHaveCount(0, { timeout: 90_000 });
    await expect.poll(() => page.evaluate(() => window.__plannerTouch?.placed().length ?? -1), { timeout: 60_000 }).toBe(objects.length);
    await page.waitForTimeout(2500);
    await page.screenshot({ path: testInfo.outputPath(`slanted-${name}.png`) });
    const crossed = await page.evaluate(() => { let n = 0; window.__venPerf?.scene.traverse((o) => { if (o.name === "constraint-violation-skin") n += 1; }); return n; });
    console.log(`LOOK ${name}: ${String(crossed)} of ${String(objects.length)} pieces crossed out`);
  });
}
