import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, VENUE, settleCockpit, stubPlannerBootstrap, waitForCurtainGone } from "./support/plan-bootstrap.js";

// ---------------------------------------------------------------------------
// Lab probe, never committed: what a person's measuring click and double click cost in a full banquet, on a CPU
// slowed four times, as a slow phone is. The Grand Hall with 60 white-clothed rounds and 600 chairs.
//
// Each click is a real one, sent by the mouse to one point of the canvas. Two timings are taken of it:
// - the handlers': a mark in a capture listener on the window, which runs before the canvas's own listeners, and
//   another in a bubble listener on the window, which runs after them: every click handler on the way, Measure's
//   raycast included. The capture listener also sets the camera's pose for that click, so the view does not
//   depend on the planner's camera controls.
// - the browser's own Event Timing entry for that event, processingEnd - processingStart, where it reports one: it
//   reports only events of 16 ms or more, so a click without one is "under 16 ms".
//
// The same measuring click twenty times low over the end wall, down the middle of the room through two rows of
// rounds, the first (cold) reported alone; five each from three other views (across the width, a corner diagonal,
// a steep plan view) and the first view again; and twenty double clicks with the selection tool, low down the
// middle. Figures go to $LAB_OUT/notes/tape-cost-<label>.json and to the log as plain lines. The probe fails if
// any handler timing is missing, so it cannot pass having measured nothing.
// ---------------------------------------------------------------------------

type Vec = readonly [number, number, number];
interface Pose { readonly name: string; readonly from: Vec; readonly to: Vec }
interface Timed { readonly handlerMs: number | null; readonly eventTimingMs: number | null }

const LOW_MIDDLE: Pose = { name: "low down the middle", from: [-11.5, 1.5, 0.2], to: [11, 0.5, -0.2] };
const OTHER_VIEWS: readonly Pose[] = [
  { name: "low across the width", from: [1.1, 1.4, 6.5], to: [0.9, 0.3, -6] },
  { name: "diagonal from a corner, 30 degrees down", from: [-11, 7.5, 6], to: [3, 0, -2] },
  { name: "steep plan view over the middle", from: [0.3, 18, 0.6], to: [0, 0, 0] },
  { name: "low down the middle, again", from: LOW_MIDDLE.from, to: LOW_MIDDLE.to },
];

type AnyModule = Record<string, unknown>;

interface ClearPoint { readonly at: { x: number; y: number } | null; readonly covering: string }

/** A point near the canvas's middle where a click reaches the planner: the hit element is the canvas itself, or one
 * of the two wrappers the 3D view puts round it, where its pointer listeners sit. Layers with pointer-events none
 * are passed through by the hit test itself. Where none is clear, what covers the middle is named. */
async function clearPoint(page: Page): Promise<ClearPoint> {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    if (canvas === null) return { at: null, covering: "no canvas" };
    const box = canvas.getBoundingClientRect();
    const reaches = (hit: Element | null): boolean =>
      hit !== null && (hit === canvas || hit === canvas.parentElement || hit === canvas.parentElement?.parentElement);
    const name = (hit: Element | null): string => {
      if (hit === null) return "nothing";
      const dialog = hit.closest("dialog");
      const label = dialog?.getAttribute("aria-label") ?? hit.getAttribute("aria-label") ?? hit.getAttribute("data-testid") ?? "";
      return `${hit.tagName.toLowerCase()}${hit.className === "" ? "" : `.${String(hit.className).split(" ")[0] ?? ""}`}${label === "" ? "" : ` "${label}"`}${dialog !== null && dialog !== hit ? " (inside a dialog)" : ""}`;
    };
    for (let ring = 0; ring <= 4; ring++) {
      for (const [dx, dy] of [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
        if (ring === 0 && (dx !== 0 || dy !== 0)) continue;
        const x = Math.round(box.left + box.width / 2 + dx * ring * 50);
        const y = Math.round(box.top + box.height / 2 + dy * ring * 40);
        if (reaches(document.elementFromPoint(x, y))) return { at: { x, y }, covering: "" };
      }
    }
    return { at: null, covering: name(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) };
  });
}

/** Waits for the state a person can click in: the arrival's curtain gone and, where the Grand Hall's welcome opens
 * over the planner (a modal dialog that keeps the room inert while the captured hall arrives), its "Open planner"
 * pressed, as the repository's own planner cases do. A point is taken as clear only when it is clear twice, a
 * second apart, so a welcome opening just after the curtain cannot slip in between. */
async function reachTheRoom(page: Page): Promise<{ at: { x: number; y: number }; welcomeOpened: number }> {
  const welcome = page.getByRole("dialog", { name: "Opening the Grand Hall", exact: true });
  let welcomeOpened = 0;
  let covering = "never looked";
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    await waitForCurtainGone(page);
    if (await welcome.isVisible()) {
      await welcome.getByRole("button", { name: /Open planner/u }).click();
      await expect(welcome, "the welcome closes on Open planner").toHaveCount(0, { timeout: 15_000 });
      welcomeOpened += 1;
      continue;
    }
    const first = await clearPoint(page);
    if (first.at !== null) {
      await page.waitForTimeout(1_000);
      const second = await clearPoint(page);
      if (second.at !== null && !(await welcome.isVisible())) return { at: second.at, welcomeOpened };
      covering = second.covering;
    } else {
      covering = first.covering;
    }
    await page.waitForTimeout(500);
  }
  throw new Error(`no clear point on the canvas in two minutes; covering its middle: ${covering}`);
}

/** The page-side harness: pose setting, handler marks and Event Timing entries. */
async function installHarness(page: Page): Promise<void> {
  await page.evaluate(() => {
    interface Harness {
      pose: { from: readonly number[]; to: readonly number[] } | null;
      start: Record<string, number>;
      last: Record<string, number | null>;
      entries: { name: string; processingStart: number; processingEnd: number }[];
    }
    const harness: Harness = { pose: null, start: {}, last: {}, entries: [] };
    (window as unknown as { __tapeCost: Harness }).__tapeCost = harness;
    for (const type of ["click", "dblclick"]) {
      window.addEventListener(type, () => {
        const runtime = (window as unknown as { __venPerf?: { camera: { position: { set(x: number, y: number, z: number): void }; lookAt(x: number, y: number, z: number): void; updateMatrixWorld(force?: boolean): void } } }).__venPerf;
        const pose = harness.pose;
        if (runtime !== undefined && pose !== null) {
          runtime.camera.position.set(pose.from[0] ?? 0, pose.from[1] ?? 0, pose.from[2] ?? 0);
          runtime.camera.lookAt(pose.to[0] ?? 0, pose.to[1] ?? 0, pose.to[2] ?? 0);
          runtime.camera.updateMatrixWorld(true);
        }
        harness.last[type] = null;
        harness.start[type] = performance.now();
      }, { capture: true });
      window.addEventListener(type, () => {
        const start = harness.start[type];
        harness.last[type] = start === undefined ? null : performance.now() - start;
      });
    }
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as { name: string; processingStart: number; processingEnd: number }[]) {
        if (entry.name === "click" || entry.name === "dblclick") harness.entries.push({ name: entry.name, processingStart: entry.processingStart, processingEnd: entry.processingEnd });
      }
    }).observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
  });
}

/** One real click (or double click) at `at` from `pose`: its handlers' time and the browser's Event Timing time. */
async function timedClick(page: Page, at: { x: number; y: number }, pose: Pose, type: "click" | "dblclick"): Promise<Timed> {
  await page.evaluate((p) => {
    (window as unknown as { __tapeCost: { pose: unknown } }).__tapeCost.pose = { from: p.from, to: p.to };
  }, pose);
  if (type === "click") await page.mouse.click(at.x, at.y);
  else await page.mouse.dblclick(at.x, at.y);
  await page.waitForTimeout(250);
  return page.evaluate((kind) => {
    const harness = (window as unknown as { __tapeCost: { start: Record<string, number>; last: Record<string, number | null>; entries: { name: string; processingStart: number; processingEnd: number }[] } }).__tapeCost;
    const start = harness.start[kind];
    const entry = start === undefined ? undefined : harness.entries.find((candidate) => candidate.name === kind && candidate.processingStart <= start + 1 && candidate.processingEnd >= start - 1);
    return { handlerMs: harness.last[kind] ?? null, eventTimingMs: entry === undefined ? null : entry.processingEnd - entry.processingStart };
  }, type);
}

function summary(times: readonly Timed[]): { median: number; worst: number; eventTiming: string } {
  const handler = times.map((time) => time.handlerMs ?? Number.NaN).sort((a, b) => a - b);
  const reported = times.map((time) => time.eventTimingMs).filter((value): value is number => value !== null);
  return {
    median: handler[Math.floor(handler.length / 2)] ?? Number.NaN,
    worst: handler[handler.length - 1] ?? Number.NaN,
    eventTiming: reported.length === 0 ? "under 16 ms every time" : `${String(reported.length)} of ${String(times.length)} at 16 ms or more, worst ${Math.max(...reported).toFixed(1)} ms`,
  };
}

test("lab probe: the cost of a real measuring click and double click in a banquet", async ({ page }) => {
  test.setTimeout(420_000);
  const label = process.env["PROBE_LABEL"] ?? "candidate";
  await page.setViewportSize({ width: 1440, height: 900 });
  await stubPlannerBootstrap(page);
  await page.route(`${API}/public/configurations/${CONFIG_ID}**`, (route) => {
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
  await settleCockpit(page);
  await waitForCurtainGone(page);

  // The banquet: 60 white-clothed 6 ft rounds, ten along the hall and six across, each with ten chairs.
  const placed = await page.evaluate(async () => {
    const catalogue = (await import("/src/lib/catalogue.ts")) as AnyModule;
    const editor = (await import("/src/stores/editor-store.ts")) as AnyModule;
    const bySlug = catalogue["getCatalogueItemBySlug"] as (slug: string) => { id: string } | undefined;
    const useEditorStore = editor["useEditorStore"] as { getState(): { replaceObjectsFromScene(objects: readonly Record<string, unknown>[]): void } };
    const round = bySlug("round-table-6ft-white");
    const chair = bySlug("banquet-chair");
    if (round === undefined || chair === undefined) throw new Error("catalogue pieces missing");
    const piece = (id: string, assetDefinitionId: string, x: number, z: number, rotationY: number, groupId: string): Record<string, unknown> => ({
      id, assetDefinitionId, groupId, positionX: x, positionY: 0, positionZ: z, rotationX: 0, rotationY, rotationZ: 0,
      scale: 1, sortOrder: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, notes: "",
    });
    const objects: Record<string, unknown>[] = [];
    for (let i = 0; i < 10; i++) {
      for (let j = 0; j < 6; j++) {
        const x = -9.2 + i * 2.05;
        const z = -4.2 + j * 1.68;
        const group = `banquet-${String(i)}-${String(j)}`;
        objects.push(piece(`${group}-round`, round.id, x, z, 0, group));
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2;
          objects.push(piece(`${group}-chair-${String(k)}`, chair.id, x + Math.cos(a) * 1.25, z + Math.sin(a) * 1.25, -a + Math.PI / 2, group));
        }
      }
    }
    useEditorStore.getState().replaceObjectsFromScene(objects);
    return objects.length;
  });
  expect(placed).toBe(660);
  await page.waitForTimeout(4_000);
  const furnitureGroups = await page.evaluate(() => {
    const scene = (window as unknown as { __venPerf?: { scene: { getObjectByName(name: string): { children: { name: string }[] } | undefined } } }).__venPerf?.scene;
    return (scene?.getObjectByName("placed-furniture")?.children ?? []).filter((child) => child.name.startsWith("furniture-")).length;
  });
  expect(furnitureGroups, "pieces in the planner's scene").toBe(660);

  // The state a person can click in, and a point of the canvas near its middle that the click reaches.
  const reached = await reachTheRoom(page);
  const at = reached.at;
  console.log(`tape cost ${label}: the welcome was passed by Open planner ${String(reached.welcomeOpened)} time(s); clicking at ${String(at.x)},${String(at.y)}`);

  await installHarness(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.waitForTimeout(1_000);

  const setTool = async (tool: string): Promise<void> => {
    await page.evaluate(async (name) => {
      const tools = (await import("/src/stores/tool-store.ts")) as AnyModule;
      (tools["useToolStore"] as { getState(): { setTool(value: string): void } }).getState().setTool(name);
    }, tool);
    await page.waitForTimeout(300);
  };
  const resetTape = async (): Promise<void> => {
    await page.evaluate(async () => {
      const measure = (await import("/src/stores/measurement-store.ts")) as AnyModule;
      (measure["useMeasurementStore"] as { setState(partial: Record<string, unknown>): void }).setState({ pendingPoint: null, measurements: [] });
    });
  };

  await setTool("measure");
  const lowMiddle: Timed[] = [];
  for (let i = 0; i < 20; i++) {
    lowMiddle.push(await timedClick(page, at, LOW_MIDDLE, "click"));
    await resetTape();
  }
  const views: { view: string; times: Timed[] }[] = [];
  for (const pose of OTHER_VIEWS) {
    const times: Timed[] = [];
    for (let i = 0; i < 5; i++) {
      times.push(await timedClick(page, at, pose, "click"));
      await resetTape();
    }
    views.push({ view: pose.name, times });
  }
  await setTool("select");
  const doubles: Timed[] = [];
  for (let i = 0; i < 20; i++) {
    doubles.push(await timedClick(page, at, LOW_MIDDLE, "dblclick"));
    await page.keyboard.press("Escape");
    await page.evaluate(async () => {
      const selection = (await import("/src/stores/selection-store.ts")) as AnyModule;
      (selection["useSelectionStore"] as { getState(): { clearSelection(): void } }).getState().clearSelection();
    });
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

  const every = [...lowMiddle, ...views.flatMap((view) => view.times), ...doubles];
  const missing = every.filter((time) => time.handlerMs === null).length;
  const result = {
    label,
    cpuSlowdown: 4,
    clickedAt: at,
    welcomePassedByOpenPlanner: reached.welcomeOpened,
    furnitureGroups,
    firstClick: lowMiddle[0] ?? null,
    measureClickNext19: summary(lowMiddle.slice(1)),
    otherViews: views.map((view) => ({ view: view.view, ...summary(view.times) })),
    worstMeasureClickOfAll: Math.max(...[...lowMiddle, ...views.flatMap((view) => view.times)].map((time) => time.handlerMs ?? Number.NaN)),
    doubleClick: summary(doubles),
    missingTimings: missing,
    all: { lowMiddle, views, doubles },
  };
  const out = process.env["LAB_OUT"] === undefined ? test.info().outputPath("notes") : path.join(process.env["LAB_OUT"], "notes");
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, `tape-cost-${label}.json`), `${JSON.stringify(result, null, 2)}\n`);
  const ms = (value: number | null | undefined): string => (value === null || value === undefined || Number.isNaN(value) ? "missing" : `${value.toFixed(1)} ms`);
  const lines = [
    `tape cost ${label}, CPU slowed 4x, 660 pieces, clicked at ${String(at.x)},${String(at.y)}`,
    `${label}: first measuring click (cold): handlers ${ms(result.firstClick?.handlerMs)}, event timing ${result.firstClick?.eventTimingMs === null || result.firstClick === null ? "under 16 ms" : ms(result.firstClick.eventTimingMs)}`,
    `${label}: next 19 measuring clicks low down the middle: median ${ms(result.measureClickNext19.median)}, worst ${ms(result.measureClickNext19.worst)}; event timing ${result.measureClickNext19.eventTiming}`,
    ...result.otherViews.map((view) => `${label}: 5 measuring clicks ${view.view}: median ${ms(view.median)}, worst ${ms(view.worst)}; event timing ${view.eventTiming}`),
    `${label}: worst measuring click of all: ${ms(result.worstMeasureClickOfAll)}`,
    `${label}: 20 double clicks low down the middle: median ${ms(result.doubleClick.median)}, worst ${ms(result.doubleClick.worst)}; event timing ${result.doubleClick.eventTiming}`,
  ];
  for (const line of lines) console.log(line);
  writeFileSync(path.join(out, `tape-cost-${label}.txt`), `${lines.join("\n")}\n`);
  expect(missing, "clicks whose handler timing is missing").toBe(0);
  expect(every.length).toBe(60);
});
