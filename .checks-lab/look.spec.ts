import { expect, test } from "@playwright/test";
import { CANONICAL_ASSETS, CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE } from "@omnitwin/types";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, RECEPTION_ROOM_SPACE, VENUE, stubPlannerBootstrap } from "./support/plan-bootstrap.js";

// Pictures only, for the lab: three tables and a stage at a slant, on the 2D plan at two sizes and on the small plan.
const TURN = Math.PI / 6;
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
  test(`2D plan at ${name}`, async ({ page }, testInfo) => {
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
      piece("look-1", "trestle-6ft", -3.5, -2.5, TURN), piece("look-2", "trestle-6ft", -1, -1, TURN), piece("look-3", "trestle-6ft", 1.5, 0.5, TURN),
      piece("look-4", "trestle-6ft", 3.5, -3, -Math.PI / 4), piece("look-5", "round-table-6ft", -3.5, 3, 0),
    ];
    await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => route.fulfill({ json: { data: { ...PLAN_CONFIG, objects } } }));
    await page.route("**/splats/**", (route) => route.fulfill({ status: 404, body: "none" }));
    await page.goto(`/plan/${CONFIG_ID}`);
    await expect(page.getByTestId("planner-threshold")).toHaveCount(0, { timeout: 90_000 });
    await expect.poll(() => page.evaluate(() => window.__plannerTouch?.placed().length ?? -1), { timeout: 60_000 }).toBe(5);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: testInfo.outputPath(`room-${name}.png`) });
    await page.getByRole("button", { name: "2D", exact: true }).first().click();
    await expect(page.locator(".bp-furn > rect").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: testInfo.outputPath(`plan-2d-${name}.png`) });
  });
}
test("older setup sheet", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.goto("/legal/privacy", { waitUntil: "domcontentloaded" });
  const chair = (n: number, x: number, z: number, turn: number) => ({ objectId: `00000000-0000-4000-8000-00000000000${String(n)}`, x, z, rotationY: turn });
  // A ring of six chairs round a table, each turned to it as the planner turns them, and two turned by themselves.
  const ring = Array.from({ length: 6 }, (_, i) => { const a = (i * Math.PI) / 3; return chair(i + 1, Math.cos(a) * 1.3, Math.sin(a) * 1.3, Math.PI / 2 - a); });
  const row = (key: string, name: string, category: string, positions: unknown[]) => ({ key, name, category, qty: positions.length, afterDepth: 0, isAccessory: false, notes: "", positions });
  const phases = [{ phase: "furniture", zones: [{ zone: "Centre", rows: [row("t", "Round table", "table", [chair(9, 0, 0, 0)]), row("c", "Chair", "chair", ring)] }] }];
  await page.evaluate(async (given) => {
    const load = (path: string): Promise<Record<string, unknown>> => import(/* @vite-ignore */ path) as Promise<Record<string, unknown>>;
    const { InteractiveFloorPlan } = await load("/src/components/hallkeeper/InteractiveFloorPlan.tsx");
    const main = await (await fetch("/src/main.tsx")).text();
    const url = (name: string): string => { const hit = new RegExp(`"(/[^"]*deps/${name}\\.js[^"]*)"`).exec(main); if (hit?.[1] === undefined) throw new Error(name); return hit[1]; };
    const client = (await load(url("react-dom_client"))) as { default: { createRoot: (el: Element) => { render: (node: unknown) => void } } };
    const react = (await load(url("react"))) as { default: { createElement: (type: unknown, props: unknown) => unknown } };
    const holder = document.createElement("div");
    holder.id = "look"; holder.style.cssText = "position:fixed;inset:0 auto auto 0;z-index:99999;background:#fff;width:700px";
    document.body.append(holder);
    client.default.createRoot(holder).render(react.default.createElement(InteractiveFloorPlan, { room: { widthM: 6, lengthM: 5 }, phases: given, highlightedRowKey: null, onMarkerClick: () => undefined }));
    await new Promise((resolve) => { setTimeout(resolve, 500); });
  }, phases as unknown as Record<string, unknown>[]);
  await page.locator("#look").screenshot({ path: testInfo.outputPath("older-sheet.png") });
});
test("small plan of the layout strip", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.goto("/legal/privacy", { waitUntil: "domcontentloaded" });
  const source = CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.objects[0];
  if (source === undefined) throw new Error("no piece");
  const at = (id: string, x: number, z: number, turn: number) => ({
    ...source, objectId: id, position: { x, y: 0, z }, rotation: { x: 0, y: turn, z: 0 }, scale: 1,
    assetDefinition: { ...source.assetDefinition, category: "table", collisionType: "box", widthM: 1.83, depthM: 0.76 },
  });
  const snapshot = { ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE, objects: [at("a", 6, 3, TURN), at("b", 9, 4.5, TURN), at("c", 12, 6, TURN), at("d", 16, 3, -Math.PI / 4)] };
  await page.evaluate(async (given) => {
    const load = (path: string): Promise<Record<string, unknown>> => import(/* @vite-ignore */ path) as Promise<Record<string, unknown>>;
    const { LayoutPlanThumbnail } = await load("/src/components/editor/cockpit/LayoutPlanThumbnail.tsx");
    const main = await (await fetch("/src/main.tsx")).text();
    const url = (name: string): string => { const hit = new RegExp(`"(/[^"]*deps/${name}\\.js[^"]*)"`).exec(main); if (hit?.[1] === undefined) throw new Error(name); return hit[1]; };
    const client = (await load(url("react-dom_client"))) as { default: { createRoot: (el: Element) => { render: (node: unknown) => void } } };
    const react = (await load(url("react"))) as { default: { createElement: (type: unknown, props: unknown) => unknown } };
    const holder = document.createElement("div");
    holder.id = "look"; holder.style.cssText = "position:fixed;inset:0 auto auto 0;z-index:99999;background:#111;width:576px;height:224px";
    document.body.append(holder);
    client.default.createRoot(holder).render(react.default.createElement(LayoutPlanThumbnail, { snapshot: given, label: "Look" }));
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    const canvas = holder.querySelector("canvas");
    if (canvas !== null) canvas.style.cssText = "width:576px;height:224px;display:block";
  }, snapshot as unknown as Record<string, unknown>);
  await page.locator("#look").screenshot({ path: testInfo.outputPath("small-plan.png") });
});
