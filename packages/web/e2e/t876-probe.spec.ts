import { writeFileSync } from "node:fs";

import { test, expect, type Locator, type Page, type TestInfo } from "@playwright/test";

import type { Space, VenueDetail } from "../src/api/spaces.js";

// ---------------------------------------------------------------------------
// T-876 probe. NOT a product test and never to be merged: it lives on a
// throwaway branch and measures where the seconds of the catalogue-drag case
// in editor.spec.ts go on a hosted runner. It asserts nothing about the
// product; it only records. Its own time limit is long so that a slow runner
// still gives the whole timeline.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const CONFIG_ID = "e2e-config-001";

// The same answer editor.spec.ts gives the planner for its truth summary.
const TRUTH_MODE_SUMMARY_FIXTURE = {
  targetType: "configuration",
  targetId: CONFIG_ID,
  source: "Planning context - not a measured source of record",
  confidence: "unknown",
  assumption: "Human review required before reliance",
  evidenceStatus: "not_checked",
  reviewGate: "Human review required",
  staleState: "unknown",
  safeWording: ["Planning evidence - human review required before operational reliance."],
  humanReviewRequired: true,
  counts: { evidenceItems: 0, checkResults: 0, assumptions: 0, reviewGates: 0, staleEvents: 0 },
} as const;

interface PageProbe {
  readonly events: ReadonlyArray<readonly [string, number]>;
  readonly longTasks: ReadonlyArray<readonly [number, number]>;
  readonly renderer: string;
  readonly cores: number;
  readonly hasWebGpu: boolean;
}

type Steps = Array<[string, number]>;

function addFurniture(page: Page): Locator {
  return page.getByTestId("reference-scene-outliner").getByRole("button", { name: "Add furniture", exact: true });
}

async function timed<T>(steps: Steps, name: string, run: () => Promise<T>): Promise<T> {
  const at = Date.now();
  try {
    return await run();
  } finally {
    steps.push([name, Date.now() - at]);
  }
}

/** What the page saw: pointer events, the preview coming and going, and every main-thread task over 50 ms. */
async function installPageProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const events: Array<[string, number]> = [];
    const longTasks: Array<[number, number]> = [];
    const note = (name: string): void => { events.push([name, Math.round(performance.now())]); };
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) longTasks.push([Math.round(entry.startTime), Math.round(entry.duration)]);
      }).observe({ type: "longtask", buffered: true });
    } catch {
      note("no longtask observer");
    }
    let moves = 0;
    let bodyDragging = false;
    const describe = (target: EventTarget | null): string => {
      if (!(target instanceof Element)) return "?";
      const row = target.closest("[data-testid]");
      return `${target.tagName.toLowerCase()}${row === null ? "" : ` in ${row.getAttribute("data-testid") ?? ""}`}`;
    };
    window.addEventListener("pointerdown", (event) => { note(`pointerdown on ${describe(event.target)} at ${String(Math.round(event.clientX))},${String(Math.round(event.clientY))}`); }, true);
    for (const type of ["pointercancel", "dragstart", "selectstart", "lostpointercapture", "contextmenu", "blur"]) {
      window.addEventListener(type, (event) => { note(`${type} on ${describe(event.target)}`); }, true);
    }
    const watchBody = (): void => {
      new MutationObserver(() => {
        const dragging = document.body !== null && document.body.classList.contains("omni-catalogue-dragging");
        if (dragging !== bodyDragging) { bodyDragging = dragging; note(dragging ? "body says dragging" : "body no longer dragging"); }
      }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"], subtree: true });
    };
    if (document.documentElement !== null) watchBody(); else document.addEventListener("DOMContentLoaded", watchBody);
    window.addEventListener("pointerup", () => { note("pointerup"); }, true);
    window.addEventListener("pointermove", () => { moves += 1; note(`pointermove ${String(moves)}`); }, true);
    let present = false;
    const watch = (): void => {
      new MutationObserver(() => {
        const here = document.querySelector('[data-testid="catalogue-drag-preview"]') !== null;
        if (here !== present) {
          present = here;
          note(here ? "preview added" : "preview removed");
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
    };
    if (document.documentElement !== null) watch(); else document.addEventListener("DOMContentLoaded", watch);
    Object.assign(window, { t876Probe: { events, longTasks, note } });
  });
}

async function readPageProbe(page: Page): Promise<PageProbe> {
  return page.evaluate(() => {
    const probe = (window as unknown as { t876Probe?: { events: Array<[string, number]>; longTasks: Array<[number, number]> } }).t876Probe
      ?? { events: [["the page probe did not start", 0]] as Array<[string, number]>, longTasks: [] as Array<[number, number]> };
    let renderer = "unknown";
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      const info = gl?.getExtension("WEBGL_debug_renderer_info") ?? null;
      if (gl !== null && gl !== undefined && info !== null) renderer = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
    } catch {
      renderer = "could not ask";
    }
    return {
      events: probe.events,
      longTasks: probe.longTasks,
      renderer,
      cores: navigator.hardwareConcurrency,
      hasWebGpu: "gpu" in navigator,
    };
  });
}

function writeProbe(testInfo: TestInfo, name: string, value: unknown): void {
  writeFileSync(testInfo.outputPath(`t876-${name}.json`), `${JSON.stringify(value)}\n`);
}

interface ProfileNode {
  readonly id: number;
  readonly callFrame: { readonly functionName: string; readonly url: string; readonly lineNumber: number };
}
interface Profile {
  readonly nodes: readonly ProfileNode[];
  readonly samples?: readonly number[];
  readonly timeDeltas?: readonly number[];
  readonly startTime: number;
  readonly endTime: number;
}

/** The functions the main thread spent its own time in, most first, in milliseconds. */
function selfTimes(profile: Profile, top: number): { readonly totalMs: number; readonly top: ReadonlyArray<readonly [string, number]> } {
  const byNode = new Map<number, number>();
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  samples.forEach((node, index) => { byNode.set(node, (byNode.get(node) ?? 0) + (deltas[index] ?? 0)); });
  const byName = new Map<string, number>();
  for (const node of profile.nodes) {
    const micros = byNode.get(node.id) ?? 0;
    if (micros === 0) continue;
    const file = node.callFrame.url.split("/").slice(-2).join("/").split("?")[0] ?? "";
    const name = `${node.callFrame.functionName === "" ? "(anonymous)" : node.callFrame.functionName} @ ${file}:${String(node.callFrame.lineNumber + 1)}`;
    byName.set(name, (byName.get(name) ?? 0) + micros);
  }
  const sorted = [...byName].sort((a, b) => b[1] - a[1]).slice(0, top).map(([name, micros]) => [name, Math.round(micros / 1000)] as const);
  return { totalMs: Math.round((profile.endTime - profile.startTime) / 1000), top: sorted };
}

/** The same, by the file each function is in. */
function selfTimesByFile(profile: Profile, top: number): ReadonlyArray<readonly [string, number]> {
  const byNode = new Map<number, number>();
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  samples.forEach((node, index) => { byNode.set(node, (byNode.get(node) ?? 0) + (deltas[index] ?? 0)); });
  const byFile = new Map<string, number>();
  for (const node of profile.nodes) {
    const micros = byNode.get(node.id) ?? 0;
    if (micros === 0) continue;
    const url = node.callFrame.url;
    const file = url === "" ? node.callFrame.functionName : (url.split("/").slice(-2).join("/").split("?")[0] ?? "");
    byFile.set(file, (byFile.get(file) ?? 0) + micros);
  }
  return [...byFile].sort((a, b) => b[1] - a[1]).slice(0, top).map(([file, micros]) => [file, Math.round(micros / 1000)] as const);
}

test.describe("T-876 probe", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const space: Space = {
      id: "e2e-space-001", venueId: "e2e-venue-001", name: "Test room", slug: "test-room",
      widthM: "20", lengthM: "15", heightM: "6", floorPlanOutline: [],
    };
    const venue: VenueDetail = {
      id: "e2e-venue-001", name: "Test venue", slug: "test-venue", address: "Test address",
      logoUrl: null, brandColour: null, spaces: [space],
    };
    await page.route(`${API}/venues/e2e-venue-001`, (route) => route.fulfill({ json: { data: venue } }));
    await page.route(`${API}/venues/e2e-venue-001/spaces/e2e-space-001`, (route) => route.fulfill({ json: { data: space } }));
    await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
      void route.fulfill({
        json: {
          data: {
            id: CONFIG_ID, spaceId: "e2e-space-001", venueId: "e2e-venue-001", userId: null,
            name: "Test Layout", isPublicPreview: true, revision: 1, objects: [],
          },
        },
      });
    });
    await page.route(`${API}/assets/runtime-packages/latest*`, (route) => {
      void route.fulfill({ json: { data: null } });
    });
    await page.route(`${API}/truth-mode/summary*`, (route) => {
      void route.fulfill({ json: { data: TRUTH_MODE_SUMMARY_FIXTURE } });
    });
    await installPageProbe(page);
    const arrival: Steps = [];
    await timed(arrival, "goto", () => page.goto(`/plan/${CONFIG_ID}`));
    await timed(arrival, "canvas", () => page.waitForSelector("canvas", { timeout: 45_000 }));
    writeProbe(testInfo, "arrival", arrival);
  });

  test("the case's own steps, timed", async ({ page }, testInfo) => {
    const steps: Steps = [];
    await timed(steps, "open the catalogue", async () => {
      await addFurniture(page).click();
      await page.getByTestId("furniture-panel").waitFor({ state: "visible" });
    });
    const panel = page.getByTestId("furniture-panel");
    const chairRow = panel.getByTestId("catalogue-item-banquet-chair");
    await timed(steps, "scroll to the chair", () => chairRow.scrollIntoViewIfNeeded());
    const rowBox = await chairRow.boundingBox();
    const canvasBox = await page.locator("canvas").boundingBox();
    if (rowBox === null || canvasBox === null) throw new Error("no boxes");
    const startX = rowBox.x + rowBox.width * 0.42;
    const startY = rowBox.y + rowBox.height * 0.5;
    await timed(steps, "move to the chair", () => page.mouse.move(startX, startY));
    await timed(steps, "press", () => page.mouse.down());
    await timed(steps, "two moves that begin the drag", () => page.mouse.move(startX + 20, startY + 6, { steps: 2 }));
    const preview = page.getByTestId("catalogue-drag-preview");
    const rowAfter = await chairRow.boundingBox();
    let shown = true;
    await timed(steps, "preview visible", async () => {
      try { await expect(preview).toBeVisible({ timeout: 8_000 }); } catch { shown = false; }
    });
    if (!shown) {
      await page.mouse.up();
      writeProbe(testInfo, "steps", { steps, total: 0, noPreview: true, pressedAt: [Math.round(startX), Math.round(startY)], rowBefore: rowBox, rowAfter, page: await readPageProbe(page) });
      return;
    }
    await timed(steps, "preview texts", async () => {
      await expect(preview).toContainText("Banquet Chair");
      await expect(preview).toContainText("Drop to place");
    });
    await timed(steps, "twelve moves onto the canvas", () => page.mouse.move(canvasBox.x + canvasBox.width * 0.62, canvasBox.y + canvasBox.height * 0.56, { steps: 12 }));
    await timed(steps, "release", () => page.mouse.up());
    await timed(steps, "preview gone", () => expect(preview).toHaveCount(0, { timeout: 120_000 }));
    await timed(steps, "panel visible", () => expect(panel).toBeVisible());
    writeProbe(testInfo, "steps", { steps, total: steps.reduce((sum, [, ms]) => sum + ms, 0), noPreview: false, pressedAt: [Math.round(startX), Math.round(startY)], rowBefore: rowBox, rowAfter, page: await readPageProbe(page) });
  });

  test("the same steps under the profiler", async ({ page }, testInfo) => {
    const steps: Steps = [];
    await addFurniture(page).click();
    const panel = page.getByTestId("furniture-panel");
    await panel.waitFor({ state: "visible" });
    const chairRow = panel.getByTestId("catalogue-item-banquet-chair");
    await chairRow.scrollIntoViewIfNeeded();
    const rowBox = await chairRow.boundingBox();
    const canvasBox = await page.locator("canvas").boundingBox();
    if (rowBox === null || canvasBox === null) throw new Error("no boxes");
    const startX = rowBox.x + rowBox.width * 0.42;
    const startY = rowBox.y + rowBox.height * 0.5;
    const client = await page.context().newCDPSession(page);
    await client.send("Profiler.enable");
    await client.send("Profiler.setSamplingInterval", { interval: 1000 });
    await client.send("Profiler.start");
    await page.mouse.move(startX, startY);
    await timed(steps, "press", () => page.mouse.down());
    await timed(steps, "two moves that begin the drag", () => page.mouse.move(startX + 20, startY + 6, { steps: 2 }));
    const preview = page.getByTestId("catalogue-drag-preview");
    await timed(steps, "preview visible", () => expect(preview).toBeVisible({ timeout: 120_000 }));
    await timed(steps, "twelve moves onto the canvas", () => page.mouse.move(canvasBox.x + canvasBox.width * 0.62, canvasBox.y + canvasBox.height * 0.56, { steps: 12 }));
    await timed(steps, "release", () => page.mouse.up());
    await timed(steps, "preview gone", () => expect(preview).toHaveCount(0, { timeout: 120_000 }));
    const { profile } = await client.send("Profiler.stop") as { profile: Profile };
    writeFileSync(testInfo.outputPath("t876-drag.cpuprofile"), JSON.stringify(profile));
    writeProbe(testInfo, "profile", { steps, self: selfTimes(profile, 40), files: selfTimesByFile(profile, 25), page: await readPageProbe(page) });
  });

  test("a piece taken in hand and never brought to the canvas", async ({ page }, testInfo) => {
    const steps: Steps = [];
    await addFurniture(page).click();
    const panel = page.getByTestId("furniture-panel");
    await panel.waitFor({ state: "visible" });
    const chairRow = panel.getByTestId("catalogue-item-banquet-chair");
    await chairRow.scrollIntoViewIfNeeded();
    const rowBox = await chairRow.boundingBox();
    if (rowBox === null) throw new Error("no box");
    const startX = rowBox.x + rowBox.width * 0.42;
    const startY = rowBox.y + rowBox.height * 0.5;
    await page.mouse.move(startX, startY);
    await timed(steps, "press", () => page.mouse.down());
    await timed(steps, "two moves that begin the drag", () => page.mouse.move(startX + 20, startY + 6, { steps: 2 }));
    const preview = page.getByTestId("catalogue-drag-preview");
    await timed(steps, "preview visible", () => expect(preview).toBeVisible({ timeout: 120_000 }));
    // Held over the panel: whatever the page does for a piece in hand, without a ghost on the floor.
    await timed(steps, "held for ten seconds", () => page.waitForTimeout(10_000));
    await timed(steps, "one more move over the panel", () => page.mouse.move(startX + 24, startY + 8));
    await timed(steps, "release over the panel", () => page.mouse.up());
    await timed(steps, "preview gone", () => expect(preview).toHaveCount(0, { timeout: 120_000 }));
    writeProbe(testInfo, "in-hand", { steps, page: await readPageProbe(page) });
  });

  test("a plain case for scale: the catalogue opens", async ({ page }, testInfo) => {
    const steps: Steps = [];
    await timed(steps, "open the catalogue", async () => {
      await addFurniture(page).click();
      await expect(page.getByTestId("furniture-panel")).toBeVisible({ timeout: 120_000 });
    });
    writeProbe(testInfo, "plain", { steps, page: await readPageProbe(page) });
  });
});
