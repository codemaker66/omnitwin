import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { CANONICAL_ASSETS } from "@omnitwin/types";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, VENUE, stubPlannerBootstrap, waitForCurtainGone } from "./support/plan-bootstrap.js";

// ---------------------------------------------------------------------------
// Lab probe, never committed: the 2D view's status bar at 640, 768 and 899 px wide, where its phone rule (639 px
// and narrower) no longer wraps it. In the planner's own 2D view of the Grand Hall (the Ask link and the sentence
// beside it) and in the stand-alone 2D page (the sentence shown with no address to ask). At each width a still of
// the bar goes to $LAB_OUT/notes, and nothing in the bar may be cut off: no item past the bar's edges, the bar not
// scrolling sideways, no sentence clipped.
// ---------------------------------------------------------------------------

const WIDTHS = [640, 768, 899] as const;
const ROUND = CANONICAL_ASSETS.find((asset) => asset.slug === "round-table-6ft");
const PIECE_ID = "00000000-0000-4000-8000-0000000000a1";
/** A round table, as the editor holds a piece, put into the open layout by the probe once the 2D view is up. */
const PIECE = {
  id: PIECE_ID, assetDefinitionId: ROUND?.id ?? "", groupId: null,
  positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0,
  clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, notes: "",
};
interface StoreModule { readonly [name: string]: { getState(): Record<string, (value: unknown) => void> } }

interface BarMeasure {
  readonly bar: { readonly left: number; readonly right: number; readonly scroll: number; readonly client: number; readonly height: number };
  readonly outside: readonly string[];
  readonly clipped: readonly string[];
}

async function measureBar(page: Page): Promise<BarMeasure> {
  return page.evaluate(() => {
    const bar = document.querySelector(".bp-status-bar");
    if (!(bar instanceof HTMLElement)) throw new Error("no 2D status bar");
    const box = bar.getBoundingClientRect();
    const outside: string[] = [];
    const clipped: string[] = [];
    for (const child of Array.from(bar.children)) {
      if (!(child instanceof HTMLElement)) continue;
      const rect = child.getBoundingClientRect();
      if (rect.width === 0) continue;
      const name = (child.textContent ?? child.tagName).trim().slice(0, 60);
      if (rect.left < box.left - 1 || rect.right > box.right + 1 || rect.right > window.innerWidth + 1) outside.push(`${name}: ${rect.left.toFixed(0)}..${rect.right.toFixed(0)} of ${box.left.toFixed(0)}..${box.right.toFixed(0)}`);
      if (child.scrollWidth > child.clientWidth + 1) clipped.push(`${name}: ${String(child.scrollWidth)} wide in ${String(child.clientWidth)}`);
    }
    return { bar: { left: box.left, right: box.right, scroll: bar.scrollWidth, client: bar.clientWidth, height: box.height }, outside, clipped };
  });
}

async function eachWidth(page: Page, label: string): Promise<string[]> {
  const out = process.env["LAB_OUT"] === undefined ? test.info().outputPath("notes") : path.join(process.env["LAB_OUT"], "notes");
  mkdirSync(out, { recursive: true });
  const probe = process.env["PROBE_LABEL"] ?? "candidate";
  const problems: string[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(400);
    const bar = page.locator(".bp-status-bar");
    await expect(bar).toBeVisible();
    await bar.screenshot({ path: path.join(out, `2d-bar-${label}-${String(width)}-${probe}.png`) });
    const measured = await measureBar(page);
    writeFileSync(path.join(out, `2d-bar-${label}-${String(width)}-${probe}.json`), `${JSON.stringify(measured, null, 2)}\n`);
    if (measured.bar.scroll > measured.bar.client + 1) problems.push(`${label} at ${String(width)} px: the bar scrolls sideways (${String(measured.bar.scroll)} in ${String(measured.bar.client)})`);
    for (const item of measured.outside) problems.push(`${label} at ${String(width)} px: past the bar's edge: ${item}`);
    for (const item of measured.clipped) problems.push(`${label} at ${String(width)} px: clipped: ${item}`);
  }
  return problems;
}

test("lab probe: the 2D status bar at 640, 768 and 899 px", async ({ page }) => {
  test.setTimeout(240_000);
  const problems: string[] = [];

  // The planner's own 2D view of the Grand Hall: the Ask link with its sentence.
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
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/plan/${CONFIG_ID}`);
  await expect(page.getByTestId("cockpit-shell")).toBeVisible({ timeout: 60_000 });
  await waitForCurtainGone(page);
  await page.getByRole("group", { name: "View mode", exact: true }).getByRole("button", { name: "2D", exact: true }).click();
  await expect(page.locator(".bp-status-bar")).toBeVisible({ timeout: 30_000 });
  const planner = await eachWidth(page, "planner");
  problems.push(...planner);

  // At 768 px with the round table selected: the note panel stands at the bottom right. A still, and which of the
  // bar's items it covers, for the owner's list (not a failure here).
  await page.setViewportSize({ width: 768, height: 900 });
  await page.evaluate(async (piece) => {
    const editor = (await import("/src/stores/editor-store.ts")) as StoreModule;
    const selection = (await import("/src/stores/selection-store.ts")) as StoreModule;
    editor["useEditorStore"]?.getState()["replaceObjectsFromScene"]?.([piece]);
    selection["useSelectionStore"]?.getState()["select"]?.(piece.id);
    editor["useEditorStore"]?.getState()["selectObject"]?.(piece.id);
  }, PIECE);
  await page.waitForTimeout(600);
  const out = process.env["LAB_OUT"] === undefined ? test.info().outputPath("notes") : path.join(process.env["LAB_OUT"], "notes");
  const probe = process.env["PROBE_LABEL"] ?? "candidate";
  await page.screenshot({ path: path.join(out, `2d-selected-768-${probe}.png`) });
  const covered = await page.evaluate(() => {
    const panel = document.querySelector('[role="region"][aria-label="Dressing and note for the hallkeeper"]');
    const bar = document.querySelector(".bp-status-bar");
    if (!(bar instanceof HTMLElement)) return { panel: false, covered: ["no 2D status bar"] };
    if (!(panel instanceof HTMLElement)) return { panel: false, covered: [] };
    const p = panel.getBoundingClientRect();
    const names: string[] = [];
    for (const child of Array.from(bar.querySelectorAll("a, button, span, div"))) {
      const r = child.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const overlaps = r.left < p.right && r.right > p.left && r.top < p.bottom && r.bottom > p.top;
      if (overlaps) names.push(`${child.tagName.toLowerCase()}: ${(child.textContent ?? "").trim().slice(0, 60)}`);
    }
    return { panel: true, covered: names };
  });
  writeFileSync(path.join(out, `2d-selected-768-${probe}.json`), `${JSON.stringify(covered, null, 2)}\n`);

  // The stand-alone 2D page: no address to ask, so the sentence shown instead.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/blueprint");
  await expect(page.locator(".bp-status-bar")).toBeVisible({ timeout: 60_000 });
  problems.push(...await eachWidth(page, "demo"));

  expect(problems).toEqual([]);
});
