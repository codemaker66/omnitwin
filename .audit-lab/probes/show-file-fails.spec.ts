import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, VENUE, stubPlannerBootstrap } from "./support/plan-bootstrap.js";
import { grandHallDinner180 } from "../src/floor/assembly/fixture.js";

// Lab probe, not one of the repository's own cases: the real planner opens a saved Grand Hall layout while every
// request for the opening show's own file is aborted, as a dropped download is. The 3D hall must stand, furnished and
// not held empty, with no "The 3D view stopped" card and no Skip; Present must do what it does in a hall without the
// show. What the page went through (its loads, the requests aborted, what Present offered) and a picture of the
// hall are written under LAB_OUT/notes. On the development server the show's file is a plain module request, so
// Vite's own preload helper, and with it the stale-chunk rule's one reload, is not in play here: a built page would
// reload once where its server answers, then show this same hall.

const SEATED = new Set(["ga-group-01", "ga-group-02", "ga-group-03"]);
const OBJECTS = grandHallDinner180()
  .filter((item) => item.groupId !== null && SEATED.has(item.groupId))
  .map((item, index) => ({
    id: `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
    configurationId: CONFIG_ID,
    assetDefinitionId: item.catalogueItemId,
    positionX: item.x.toFixed(3),
    positionY: item.y.toFixed(3),
    positionZ: item.z.toFixed(3),
    rotationX: "0",
    rotationY: item.rotationY.toFixed(6),
    rotationZ: "0",
    scale: "1",
    sortOrder: index,
    metadata: { groupId: item.groupId, ...(item.label === undefined || item.label === "" ? {} : { displayLabel: item.label }) },
  }));

interface HallState {
  readonly placed: number;
  readonly held: boolean;
  readonly onStage: boolean;
  readonly request: boolean;
  readonly walkMode: boolean;
  readonly layerMode: string;
}

test.describe.configure({ mode: "default" });

test("the 3D Grand Hall stands furnished when the opening show's file cannot be had", async ({ page }) => {
  test.setTimeout(210_000);
  const aborted: string[] = [];
  let loads = 0;
  page.on("load", () => { loads += 1; });
  await page.route("**/floor/assembly/GrandAssembly.tsx*", (route) => {
    aborted.push(new URL(route.request().url()).pathname);
    void route.abort("failed");
  });
  // A built page names the show's file by its hash: abort that too, should this run against one.
  await page.route(/\/assets\/GrandAssembly-[^/]*\.js$/u, (route) => {
    aborted.push(new URL(route.request().url()).pathname);
    void route.abort("failed");
  });
  const writes: string[] = [];
  await stubPlannerBootstrap(page);
  await page.route(`${API}/public/configurations/${CONFIG_ID}**`, (route) => {
    if (route.request().method() !== "GET") {
      writes.push(route.request().method());
      void route.fulfill({ status: 409, json: { error: "read-only in this probe" } });
      return;
    }
    void route.fulfill({ json: { data: { ...PLAN_CONFIG, spaceId: GRAND_HALL_SPACE.id, name: "Dinner for 30", objects: OBJECTS } } });
  });
  await page.route(`${API}/venues/${VENUE.id}/spaces/${GRAND_HALL_SPACE.id}`, (route) => {
    void route.fulfill({ json: { data: GRAND_HALL_SPACE } });
  });
  await page.route(`${API}/venues/${VENUE.id}`, (route) => {
    void route.fulfill({ json: { data: { ...VENUE, spaces: [GRAND_HALL_SPACE] } } });
  });
  await page.goto(`/plan/${CONFIG_ID}`);
  await page.waitForSelector("canvas", { timeout: 60_000 });

  const hall = async (): Promise<HallState> => page.evaluate(async () => {
    const [placement, channel, recall, cockpit] = await Promise.all([
      import("/src/stores/placement-store.ts") as Promise<{ usePlacementStore: { getState: () => { placedItems: readonly unknown[] } } }>,
      import("/src/floor/presentation-channel.ts") as Promise<{ currentFurniturePresentation: () => unknown }>,
      import("/src/floor/assembly/recall.ts") as Promise<{ useAssemblyRecallStore: { getState: () => { onStage: boolean; request: unknown } } }>,
      import("/src/stores/cockpit-store.ts") as Promise<{ useCockpitStore: { getState: () => { walkMode: boolean; layerMode: string } } }>,
    ]);
    const assembly = recall.useAssemblyRecallStore.getState();
    const view = cockpit.useCockpitStore.getState();
    return {
      placed: placement.usePlacementStore.getState().placedItems.length,
      held: channel.currentFurniturePresentation() !== null,
      onStage: assembly.onStage,
      request: assembly.request !== null,
      walkMode: view.walkMode,
      layerMode: view.layerMode,
    };
  });

  // Furnished and standing as placed: nothing holds the room empty for a show that cannot come.
  await expect.poll(async () => { const now = await hall(); return now.placed > 0 && !now.held && !now.request; }, { timeout: 60_000 }).toBe(true);
  // Past the longest a hold waits once nothing is on its way (8 s), it still stands; the 3D view did not stop.
  await page.waitForTimeout(10_000);
  const standing = await hall();
  expect(aborted.length).toBeGreaterThan(0);
  expect(standing).toMatchObject({ placed: OBJECTS.length, held: false, onStage: false, request: false });
  await expect(page.getByText("The 3D view stopped", { exact: false })).toHaveCount(0);
  await expect(page.locator(".assembly-replay")).toHaveCount(0);
  await expect(page.locator("canvas").first()).toBeVisible();

  // Present: what it offers here, and what a press on it does.
  const present = page.getByRole("button", { name: /^Present/u }).first();
  const offered = (await present.count()) > 0 ? await present.getAttribute("aria-label") ?? await present.textContent() ?? "" : "no Present on screen";
  expect(offered).not.toContain("watch the room set itself");
  if ((await present.count()) > 0 && await present.isEnabled()) await present.click();
  await page.waitForTimeout(3_000);
  await expect(page.locator(".assembly-replay")).toHaveCount(0);
  await expect(page.getByText("The 3D view stopped", { exact: false })).toHaveCount(0);
  const afterPresent = await hall();
  expect(afterPresent).toMatchObject({ placed: OBJECTS.length, held: false, onStage: false });

  const out = process.env["LAB_OUT"];
  if (out !== undefined) {
    mkdirSync(`${out}/notes`, { recursive: true });
    await page.screenshot({ path: `${out}/notes/show-file-fails.png` });
    writeFileSync(`${out}/notes/show-file-fails.json`, `${JSON.stringify({
      loads, aborted, writes, standing, offered, afterPresent,
    }, null, 2)}\n`);
  }
});
