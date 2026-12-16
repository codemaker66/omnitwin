import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, VENUE, stubPlannerBootstrap, waitForCurtainGone } from "./support/plan-bootstrap.js";

// ---------------------------------------------------------------------------
// Lab probe, never committed: Measure's instruction line in the real planner, in the modelled Grand Hall, at four
// desktop widths and on a phone-wide window. At each width it takes Measure up (the M key), places a first point,
// lays a tape, shows the planner's other notices beside it, and puts Measure down. At every step it measures, from
// the page itself, the box of every place where the planner tells a person something, and what is drawn over each
// (the element the browser hits first at each sampled point of the box), and saves a still named for what it
// shows. The live-region changes (what a screen reader is handed) are logged as they happen.
// PROBE_LOOK names the look planted for the run: today, under-the-tool-bar or where-notices-show.
// Notes: $LAB_OUT/notes/measure-line-<look>.jsonl. Stills: $LAB_OUT/stills/line-<look>-<width>-<step>.png.
// ---------------------------------------------------------------------------

test.describe.configure({ retries: 0 });

type Point3 = readonly [number, number, number];
interface MeasureModule {
  readonly useMeasurementStore: {
    getState(): {
      readonly active: boolean;
      readonly pendingPoint: Point3 | null;
      placePoint(point: Point3): void;
      clearAll(): void;
    };
  };
}
interface ToolModule { readonly useToolStore: { getState(): { readonly activeTool: string; setTool(tool: string): void } } }
interface HallViewModule {
  readonly useHallViewStore: { getState(): { readonly surfaces: { readonly total: number; readonly loaded: number; readonly failed: number } | null } };
}

const LOOK = process.env["PROBE_LOOK"] ?? "today";
const ROOT = process.env["LAB_OUT"];
const DESKTOPS: readonly (readonly [number, number])[] = [[1280, 800], [1440, 900], [1680, 1000], [1920, 1080]];
const PHONE: readonly [number, number] = [390, 844];

/** Where the planner tells a person something. The measure line's own selector depends on the look. */
const SPEAKERS: readonly (readonly [string, string])[] = [
  ["measure line", LOOK === "today" ? '[aria-label="Measurement tool status"]' : '[data-testid="measure-line"] > p'],
  ["room note", '.room-resolve-caption[data-visible="true"]'],
  ["placement line", '[data-testid="placement-notice"]'],
  ["door notice", '[data-testid="door-clear-notice"]'],
  ["placement coach", '[data-testid="placement-hint"]'],
  ["clear hint", '.chrome-clear-hint[data-shown="true"]'],
  ["save word", '.chrome-save-word[data-shown="true"]'],
  ["phone sheet", '[data-testid="mobile-planner-sheet"]'],
];
/** The chrome that can stand over them. */
const CHROME: readonly (readonly [string, string])[] = [
  ["tool bar", '[data-testid="planner-tool-pill"]'],
  ["more tools", ".reference-more-tools"],
  ["command bar", ".planner-command-deck"],
  ["view bar", '[data-testid="planner-layer-controls"]'],
  ["left dock", ".reference-left-dock"],
  ["right dock", ".reference-inspector-dock, .reference-viewer > .cockpit-panel, .reference-viewer > .lens-panel"],
  ["view switch", ".reference-view-switch"],
  ["event details", ".reference-event-details"],
  ["booking time", ".reference-when-ribbon"],
  ["timeline", ".cockpit-bottom"],
  ["phone top bar", '[data-testid="mobile-planner-topbar"]'],
  ["phone tool dock", ".mobile-planner-dock > *"],
  ["phone utilities", ".mobile-planner-utilities > *"],
  ["proxy badge", ".generated-furniture-proxy-badge"],
  ["section slider", ".planner-section-slider-dock"],
  ["floating panel", ".vv-floating-widget"],
  ["fold marks", ".chrome-fold-mark, .chrome-fold-controls, .chrome-spine"],
];

function notesFile(): string {
  const dir = ROOT === undefined ? path.join(process.cwd(), "lab-notes") : path.join(ROOT, "notes");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, `measure-line-${LOOK}.jsonl`);
}
function note(entry: Record<string, unknown>): void {
  appendFileSync(notesFile(), `${JSON.stringify({ look: LOOK, ...entry })}\n`);
}
async function still(page: Page, name: string): Promise<void> {
  const dir = ROOT === undefined ? path.join(process.cwd(), "lab-stills") : path.join(ROOT, "stills");
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `line-${LOOK}-${name}.png`) });
}

/** The live regions' changes, from the first script on the page: what a screen reader is handed, and how. */
async function logLiveRegions(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const log: { at: number; kind: string; region: string; text: string }[] = [];
    (window as unknown as { __labLive: typeof log }).__labLive = log;
    const live = (node: Node | null): Element | null => {
      let element: Element | null = node instanceof Element ? node : node?.parentElement ?? null;
      while (element !== null) {
        if (element.getAttribute("role") === "status" || element.getAttribute("role") === "alert" || element.hasAttribute("aria-live")) return element;
        element = element.parentElement;
      }
      return null;
    };
    const name = (element: Element): string => element.getAttribute("aria-label") ?? element.getAttribute("data-testid") ?? element.className.toString().slice(0, 60);
    const words = (element: Element): string => (element.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 200);
    const push = (kind: string, element: Element): void => { log.push({ at: Math.round(performance.now()), kind, region: name(element), text: words(element) }); };
    // From the first moment: the document is there before any of the page's own scripts run.
    const start = (): void => {
      new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === "characterData") { const region = live(record.target); if (region !== null) push("words changed in a standing region", region); continue; }
          for (const node of record.addedNodes) {
            if (node instanceof Element && live(node) === node && live(record.target) === null) push(words(node) === "" ? "region added empty" : "region added already holding words", node);
            else { const region = live(record.target); if (region !== null) push("words changed in a standing region", region); }
          }
          for (const node of record.removedNodes) {
            if (node instanceof Element && (node.getAttribute("role") === "status" || node.hasAttribute("aria-live"))) push("region removed", node);
            else { const region = live(record.target); if (region !== null) push("words changed in a standing region", region); }
          }
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    };
    start();
  });
}

async function liveSince(page: Page, since: number): Promise<{ at: number; kind: string; region: string; text: string }[]> {
  return page.evaluate((from) => {
    const log = (window as unknown as { __labLive?: { at: number; kind: string; region: string; text: string }[] }).__labLive ?? [];
    return log.filter((entry) => entry.at >= from);
  }, since);
}
async function now(page: Page): Promise<number> { return page.evaluate(() => Math.round(performance.now())); }

async function openGrandHall(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await logLiveRegions(page);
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
  await expect.poll(() => page.evaluate(async () => {
    const hall = (await import("/src/stores/hall-view-store.ts")) as HallViewModule;
    const surfaces = hall.useHallViewStore.getState().surfaces;
    return surfaces === null ? "no hall" : `${String(surfaces.loaded + surfaces.failed)}/${String(surfaces.total)}`;
  }), { timeout: 150_000, message: "waiting for the modelled hall's surfaces to settle" }).toMatch(/^(\d+)\/\1$/u);
  await cameraAtRest(page);
}

async function cameraAtRest(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(async () => {
    const camera = window.__venPerf?.camera;
    if (camera === undefined) return Number.POSITIVE_INFINITY;
    const before = [...camera.matrixWorld.elements];
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    return Math.max(...camera.matrixWorld.elements.map((value, index) => Math.abs(value - (before[index] ?? 0))));
  }), { timeout: 60_000, message: "waiting for the camera to come to rest" }).toBeLessThan(0.0001);
  await page.waitForTimeout(800);
}

/** The floor point under the middle of the canvas (the room's middle, from the opening view). */
async function floorAtCentre(page: Page): Promise<Point3> {
  const point = await page.evaluate(() => {
    const runtime = window.__venPerf;
    if (runtime === undefined) return null;
    const eye = runtime.camera;
    const near = eye.position.clone().set(0, 0, -1).unproject(eye);
    const far = eye.position.clone().set(0, 0, 1).unproject(eye);
    if (near.y <= far.y) return null;
    const t = near.y / (near.y - far.y);
    return [near.x + (far.x - near.x) * t, 0, near.z + (far.z - near.z) * t] as const;
  });
  return point ?? [0, 0, 0];
}

/** Every speaking place on screen: its box, its words, and what stands over it, sampled point by point. */
async function measureSpeakers(page: Page, width: number, step: string): Promise<void> {
  const found = await page.evaluate(({ speakers, chrome }) => {
    const shown = (element: Element): boolean => {
      for (let at: Element | null = element; at !== null; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.05) return false;
      }
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    };
    const registered: { name: string; element: Element }[] = [];
    for (const [name, selector] of [...speakers, ...chrome]) {
      for (const element of document.querySelectorAll(selector)) if (shown(element)) registered.push({ name, element });
    }
    const owner = (hit: Element): { name: string; element: Element } | null => {
      let best: { name: string; element: Element } | null = null;
      for (const entry of registered) if (entry.element.contains(hit) && (best === null || best.element.contains(entry.element))) best = entry;
      return best;
    };
    // Every element takes the pointer for the count, so a line that lets clicks through is still found where it is drawn.
    const force = document.createElement("style");
    force.textContent = "* { pointer-events: auto !important; }";
    document.head.append(force);
    const rows: Record<string, unknown>[] = [];
    try {
      for (const { name, element } of registered) {
        if (!speakers.some(([speaker]) => speaker === name)) continue;
        const box = element.getBoundingClientRect();
        const over = new Map<string, number>();
        let samples = 0;
        let hidden = 0;
        const stepX = Math.max(2, box.width / 60);
        const stepY = Math.max(2, box.height / 12);
        for (let y = box.top + stepY / 2; y < box.bottom; y += stepY) {
          for (let x = box.left + stepX / 2; x < box.right; x += stepX) {
            if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { samples += 1; hidden += 1; over.set("off the screen", (over.get("off the screen") ?? 0) + 1); continue; }
            samples += 1;
            const stack = document.elementsFromPoint(x, y);
            const top = stack.map(owner).find((entry) => entry !== null) ?? null;
            if (top === null || top.element === element || element.contains(top.element)) continue;
            hidden += 1;
            over.set(top.name, (over.get(top.name) ?? 0) + 1);
          }
        }
        const style = getComputedStyle(element);
        rows.push({
          speaker: name,
          box: { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) },
          words: (element.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 200),
          font: `${style.fontWeight} ${style.fontSize} ${style.fontFamily.slice(0, 40)}`,
          colour: style.color,
          ground: style.backgroundColor,
          hiddenShare: samples === 0 ? 0 : Math.round((hidden / samples) * 1000) / 10,
          hiddenBy: Object.fromEntries(over),
        });
      }
    } finally {
      force.remove();
    }
    const others = registered.filter(({ name }) => !speakers.some(([speaker]) => speaker === name)).map(({ name, element }) => {
      const box = element.getBoundingClientRect();
      return { chrome: name, box: { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) } };
    });
    return { rows, others };
  }, { speakers: SPEAKERS, chrome: CHROME });
  for (const row of found.rows) note({ what: "speaker", width, step, ...row });
  note({ what: "chrome", width, step, boxes: found.others });
}

async function takeUpMeasure(page: Page): Promise<boolean> {
  const active = async (): Promise<boolean> => page.evaluate(async () => {
    const measure = (await import("/src/stores/measurement-store.ts")) as MeasureModule;
    return measure.useMeasurementStore.getState().active;
  });
  await page.locator("canvas").first().focus();
  await page.keyboard.press("KeyM");
  try {
    await expect.poll(active, { timeout: 8_000 }).toBe(true);
    return true;
  } catch {
    await page.evaluate(async () => {
      const tools = (await import("/src/stores/tool-store.ts")) as ToolModule;
      tools.useToolStore.getState().setTool("measure");
    });
    await expect.poll(active, { timeout: 8_000 }).toBe(true);
    return false;
  }
}

async function putDownMeasure(page: Page): Promise<boolean> {
  const active = async (): Promise<boolean> => page.evaluate(async () => {
    const measure = (await import("/src/stores/measurement-store.ts")) as MeasureModule;
    return measure.useMeasurementStore.getState().active;
  });
  await page.locator("canvas").first().focus();
  await page.keyboard.press("KeyM");
  try {
    await expect.poll(active, { timeout: 8_000 }).toBe(false);
    return true;
  } catch {
    await page.evaluate(async () => {
      const tools = (await import("/src/stores/tool-store.ts")) as ToolModule;
      tools.useToolStore.getState().setTool("select");
    });
    await expect.poll(active, { timeout: 8_000 }).toBe(false);
    return false;
  }
}

async function placePoint(page: Page, point: Point3): Promise<void> {
  await page.evaluate(async (at) => {
    const measure = (await import("/src/stores/measurement-store.ts")) as MeasureModule;
    measure.useMeasurementStore.getState().placePoint(at);
  }, point);
  await page.waitForTimeout(600);
}

/** The planner's other notices, as it shows them: a placement line, and a table standing in a door's clear space. */
async function showOtherNotices(page: Page): Promise<Record<string, unknown>> {
  const shown = await page.evaluate(async () => {
    const notices = (await import("/src/stores/placement-notice-store.ts")) as { postPlacementNotice(text: string): void };
    notices.postPlacementNotice("The venue has one of these, and it is already placed; move it to use it elsewhere.");
    const doors = (await import("/src/stores/door-clear-space-store.ts")) as { useDoorClearSpaceStore: { getState(): { readonly spaces: readonly { readonly name: string; readonly rect: { minX: number; maxX: number; minZ: number; maxZ: number } }[] } } };
    const catalogue = (await import("/src/lib/catalogue.ts")) as { CATALOGUE_ITEMS: readonly { readonly id: string; readonly slug: string }[] };
    const placement = (await import("/src/stores/placement-store.ts")) as { usePlacementStore: { getState(): { placeItem(id: string, x: number, z: number): void; readonly placedItems: readonly { readonly id: string }[] } } };
    const door = doors.useDoorClearSpaceStore.getState().spaces[0];
    const table = catalogue.CATALOGUE_ITEMS.find((item) => item.slug === "round-table-6ft");
    if (door === undefined || table === undefined) return { door: door?.name ?? null, table: table?.id ?? null, placed: null };
    placement.usePlacementStore.getState().placeItem(table.id, (door.rect.minX + door.rect.maxX) / 2, (door.rect.minZ + door.rect.maxZ) / 2);
    return { door: door.name, table: table.id, placed: placement.usePlacementStore.getState().placedItems.at(-1)?.id ?? null };
  });
  await page.waitForTimeout(900);
  return shown;
}

async function clearUp(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const measure = (await import("/src/stores/measurement-store.ts")) as MeasureModule;
    measure.useMeasurementStore.getState().clearAll();
    const placement = (await import("/src/stores/placement-store.ts")) as { usePlacementStore: { getState(): { clearAll(): void } } };
    placement.usePlacementStore.getState().clearAll();
    const notices = (await import("/src/stores/placement-notice-store.ts")) as { usePlacementNoticeStore: { getState(): { dismiss(): void } } };
    notices.usePlacementNoticeStore.getState().dismiss();
  });
  await page.waitForTimeout(600);
}

/** One width: Measure taken up, a first point, a tape laid, the other notices beside it, Measure put down. */
async function walkOneWidth(page: Page, width: number, height: number): Promise<void> {
  const name = `${String(width)}`;
  const floor = await floorAtCentre(page);
  const renderer = await page.evaluate(() => {
    const gl = window.__venPerf?.gl as { getPixelRatio?: () => number } | undefined;
    return { pixelRatio: gl?.getPixelRatio?.() ?? null, devicePixelRatio: window.devicePixelRatio };
  });
  note({ what: "width", width, height, floor, renderer, camera: await page.evaluate(() => window.__venPerf?.camera.position.toArray() ?? null) });

  let mark = await now(page);
  const byKey = await takeUpMeasure(page);
  await page.waitForTimeout(700);
  note({ what: "step", width, step: "taken up", byTheKey: byKey, live: await liveSince(page, mark) });
  await measureSpeakers(page, width, "taken up");
  await still(page, `${name}-taken-up`);

  mark = await now(page);
  await placePoint(page, floor);
  note({ what: "step", width, step: "first point", live: await liveSince(page, mark) });
  await measureSpeakers(page, width, "first point");
  await still(page, `${name}-first-point`);

  mark = await now(page);
  await placePoint(page, [floor[0] + 4, floor[1], floor[2]]);
  const chip = await page.evaluate(() => {
    const element = document.querySelector('[data-testid="planner-tool-value"]');
    return element === null ? null : { words: element.textContent, name: element.getAttribute("aria-label") };
  });
  note({ what: "step", width, step: "tape laid", toolBarValue: chip, live: await liveSince(page, mark) });
  await measureSpeakers(page, width, "tape laid");
  await still(page, `${name}-tape-laid`);

  mark = await now(page);
  const notices = await showOtherNotices(page);
  note({ what: "step", width, step: "with the other notices", notices, live: await liveSince(page, mark) });
  await measureSpeakers(page, width, "with the other notices");
  await still(page, `${name}-with-other-notices`);

  await clearUp(page);
  mark = await now(page);
  const putByKey = await putDownMeasure(page);
  await page.waitForTimeout(700);
  note({ what: "step", width, step: "put down", byTheKey: putByKey, live: await liveSince(page, mark) });
}

test("lab probe: Measure's line at four desktop widths in the modelled Grand Hall", async ({ page }) => {
  test.setTimeout(900_000);
  const [firstWidth, firstHeight] = DESKTOPS[0] ?? [1280, 800];
  await openGrandHall(page, firstWidth, firstHeight);
  for (const [width, height] of DESKTOPS) {
    await page.setViewportSize({ width, height });
    await cameraAtRest(page);
    await walkOneWidth(page, width, height);
  }
});

test("lab probe: Measure's line on a phone-wide window", async ({ page }) => {
  test.setTimeout(600_000);
  const [width, height] = PHONE;
  await openGrandHall(page, width, height);
  await walkOneWidth(page, width, height);
});
