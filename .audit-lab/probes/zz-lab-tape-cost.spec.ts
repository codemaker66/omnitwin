import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, VENUE, stubPlannerBootstrap, waitForCurtainGone } from "./support/plan-bootstrap.js";

// ---------------------------------------------------------------------------
// Lab probe, never committed: what a measuring click and a double click's pick cost in a full banquet, on a CPU
// slowed four times, as a slow phone is. The Grand Hall with 60 white-clothed rounds and 600 chairs. The same Measure
// click twenty times, low over the end wall down the middle of the room through two rows of rounds, the first
// (cold: each shared geometry's bounds are worked out then) reported alone; then five each from three other views
// (low across the width, a corner diagonal, a steep plan view) and the first view again. Each is the real click on
// the canvas, timed from its dispatch to its return. And twenty of the double click's pick, the furniture raycast
// the double click and the camera draft make, timed alone (a real double click would open what it hits).
// Figures go to $LAB_OUT/notes/tape-cost-<label>.json and the step's log.
// ---------------------------------------------------------------------------

type AnyModule = Record<string, unknown>;

test("lab probe: the cost of a measuring click and a double click's pick in a banquet", async ({ page }) => {
  test.setTimeout(300_000);
  const label = process.env["PROBE_LABEL"] ?? "candidate";
  await page.setViewportSize({ width: 1440, height: 900 });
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
  await waitForCurtainGone(page);

  // The banquet: 60 white-clothed 6 ft rounds, ten across the hall's length and six across its width, each with ten chairs.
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

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.waitForTimeout(1_000);

  // How the sources under test pick for a double click: the selection visit on this head, three's own before.
  const pickVisit = process.env["PROBE_PICK"] ?? "selection";
  const result = await page.evaluate(async (visit) => {
    const runtime = (window as unknown as { __venPerf?: { scene: { getObjectByName(name: string): { children: unknown[] } | undefined }; camera: { position: { set(x: number, y: number, z: number): void }; lookAt(x: number, y: number, z: number): void; updateMatrixWorld(force?: boolean): void }; gl: { domElement: HTMLCanvasElement } } }).__venPerf;
    if (runtime === undefined) throw new Error("no planner scene");
    const threeUrl = performance.getEntriesByType("resource").map((entry) => entry.name).find((name) => /\/deps\/three\.js/u.test(name));
    if (threeUrl === undefined) throw new Error("three's module was not found among the page's resources");
    const three = (await import(/* @vite-ignore */ threeUrl)) as AnyModule;
    const tools = (await import("/src/stores/tool-store.ts")) as AnyModule;
    const measure = (await import("/src/stores/measurement-store.ts")) as AnyModule;
    const setTool = (tools["useToolStore"] as { getState(): { setTool(tool: string): void } }).getState().setTool;
    const measurement = measure["useMeasurementStore"] as { setState(partial: Record<string, unknown>): void };
    const canvas = runtime.gl.domElement;
    const box = canvas.getBoundingClientRect();
    // Camera poses: [name, position, looked-at point]. The first, timed twenty times, is low over the end wall
    // looking down the room's middle, between two rows of rounds; the others, five times each, so that the worst
    // covers views as well as repeats.
    const POSES: readonly (readonly [string, readonly [number, number, number], readonly [number, number, number]])[] = [
      ["low down the middle", [-11.5, 1.5, 0.2], [11, 0.5, -0.2]],
      ["low across the width", [1.1, 1.4, 6.5], [0.9, 0.3, -6]],
      ["diagonal from a corner, 30 degrees down", [-11, 7.5, 6], [3, 0, -2]],
      ["steep plan view over the middle", [0.3, 18, 0.6], [0, 0, 0]],
      ["low down the middle, again", [-11.5, 1.5, 0.2], [11, 0.5, -0.2]],
    ];
    let pose = POSES[0];
    const aim = (): void => {
      if (pose === undefined) return;
      runtime.camera.position.set(pose[1][0], pose[1][1], pose[1][2]);
      runtime.camera.lookAt(pose[2][0], pose[2][1], pose[2][2]);
      runtime.camera.updateMatrixWorld(true);
    };
    const stats = (all: number[]): { median: number; worst: number; all: number[] } => {
      const sorted = [...all].sort((p, q) => p - q);
      return { median: sorted[Math.floor(sorted.length / 2)] ?? Number.NaN, worst: sorted[sorted.length - 1] ?? Number.NaN, all };
    };
    setTool("measure");
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    const clicks: number[] = [];
    for (let i = 0; i < 20; i++) {
      aim();
      const event = new MouseEvent("click", { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, button: 0, bubbles: true });
      const start = performance.now();
      canvas.dispatchEvent(event);
      clicks.push(performance.now() - start);
      measurement.setState({ pendingPoint: null, measurements: [] });
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    const otherViews: { view: string; median: number; worst: number; all: number[] }[] = [];
    for (const other of POSES.slice(1)) {
      pose = other;
      const times: number[] = [];
      for (let i = 0; i < 5; i++) {
        aim();
        const event = new MouseEvent("click", { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, button: 0, bubbles: true });
        const start = performance.now();
        canvas.dispatchEvent(event);
        times.push(performance.now() - start);
        measurement.setState({ pendingPoint: null, measurements: [] });
        await new Promise((resolve) => { setTimeout(resolve, 50); });
      }
      otherViews.push({ view: other[0], ...stats(times) });
    }
    pose = POSES[0];
    setTool("select");
    // The double click's pick: the furniture raycast it and the camera draft make, through the same middle.
    const Raycaster = three["Raycaster"] as new () => { setFromCamera(ndc: unknown, camera: unknown): void; intersectObjects(objects: unknown[], recursive: boolean): unknown[] };
    const Vector2 = three["Vector2"] as new (x: number, y: number) => unknown;
    const gate = (await import("/src/lib/raycast-gate.ts")) as AnyModule;
    const intersectSelectable = gate["intersectSelectable"] as ((raycaster: unknown, roots: readonly unknown[]) => unknown[]) | undefined;
    const furniture = runtime.scene.getObjectByName("placed-furniture");
    const groups = (furniture?.children ?? []).filter((child) => /^furniture-/u.test((child as { name: string }).name));
    const raycaster = new Raycaster();
    const picks: number[] = [];
    const useSelectionVisit = visit === "selection";
    for (let i = 0; i < 20; i++) {
      aim();
      raycaster.setFromCamera(new Vector2(0, 0), runtime.camera);
      const start = performance.now();
      if (useSelectionVisit && intersectSelectable !== undefined) intersectSelectable(raycaster, groups);
      else raycaster.intersectObjects(groups, true);
      picks.push(performance.now() - start);
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
    const worstOfAll = Math.max(...clicks, ...otherViews.flatMap((view) => view.all));
    return { furnitureGroups: groups.length, pickVisit: visit, firstClick: clicks[0] ?? Number.NaN, measureClick: stats(clicks.slice(1)), otherViews, worstClickOfAll: worstOfAll, doubleClickPick: stats(picks) };
  }, pickVisit);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const out = process.env["LAB_OUT"] === undefined ? test.info().outputPath("notes") : path.join(process.env["LAB_OUT"], "notes");
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, `tape-cost-${label}.json`), `${JSON.stringify({ label, cpuSlowdown: 4, ...result }, null, 2)}\n`);
  console.log(`tape cost (${label}, CPU slowed 4x): first click ${result.firstClick.toFixed(1)} ms; the next 19 median ${result.measureClick.median.toFixed(1)} ms, worst ${result.measureClick.worst.toFixed(1)} ms; worst of every view ${result.worstClickOfAll.toFixed(1)} ms; double click pick median ${result.doubleClickPick.median.toFixed(1)} ms, worst ${result.doubleClickPick.worst.toFixed(1)} ms`);
  expect(result.furnitureGroups).toBe(660);
});
