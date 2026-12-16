import { expect, test } from "@playwright/test";
import { settleCockpit, stubPlannerBootstrap, waitForCurtainGone } from "./support/plan-bootstrap.js";

// ---------------------------------------------------------------------------
// Stage S2 — the hands (T-562).
//
// The pill's DOM state machine and the judged clearance ring, on a booted
// cockpit with the whole backend stubbed (no live API, an uncaptured room
// plans on procedural geometry — the pill owes nothing to the captured
// layer). Furniture is staged through the DEV __plannerHands bridge: placing
// through the catalogue drawer would couple this evidence to drawer
// choreography, and the ring's judgement needs an EXACT 0.60 m planning gap.
//
// GPU e2e law: one file, serial with the others via the shared config.
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    __plannerHands?: {
      placeTable: (x: number, z: number) => string | null;
      select: (id: string) => void;
      activeTool: () => string;
    };
  }
}

/** 6ft Round Table (round-table-6ft) is 1.83 m across — asset-catalogue.ts. */
const TABLE_WIDTH_M = 1.83;
/** Inside [blockedM 0.45, tightM 0.90) → the amber "single-file" reason. */
const STAGED_GAP_M = 0.6;

test.describe("Stage S2 — the tool pill and the clearance ring", () => {
  // Wide enough for the pill's labels (they collapse to icons below 1280).
  test.use({ viewport: { width: 1680, height: 1000 } });

  // The title is this case's identity in .github/gpu/browser-baseline.json; it keeps "five hands" though Scale has gone (QoL B-07).
  test("five hands, the Escape ladder, and a judged amber ring", async ({ page }, testInfo) => {
    // Boot + resolve choreography on a churned worker can exceed the default
    // 30s (the S1 lesson); the interactions themselves are fast.
    test.setTimeout(180_000);
    await stubPlannerBootstrap(page, true);
    // No captured layer in this spec: the staged-capture path would stream
    // real SOG tiles and the pill owes nothing to them.
    await page.route("**/splats/**", (route) => {
      void route.fulfill({ status: 404, body: "not in this spec" });
    });

    await page.goto("/plan?space=reception-room");
    await settleCockpit(page);

    // Interact only with a settled stage: the resolve choreography animates
    // ancestors of the pill, and a moving bounding box fails Playwright's
    // stability check in a way that reads as a mystery timeout. With the
    // explicitly uncaptured room the phase must land on "fallback".
    await expect
      .poll(
        () => page.evaluate(() =>
          document.querySelector(".cockpit-stage")?.getAttribute("data-resolve-phase") ?? "missing",
        ),
        { timeout: 90_000, message: "waiting for the room resolve to settle" },
      )
      .toBe("fallback");
    // A click lands once the curtain lets the pointer through, as its dissolve begins; its keys stay held until
    // it has gone. Wait for that, so the Escape ladder below is the planner's.
    await waitForCurtainGone(page);

    // The pill: four hands, Select in hand.
    const pill = page.getByTestId("planner-tool-pill");
    await expect(pill).toBeVisible();
    for (const tool of ["select", "move", "rotate", "measure"]) {
      await expect(page.getByTestId(`planner-tool-${tool}`)).toBeVisible();
    }
    // Catalogue pieces have real sizes, so Scale is gone (spec D10, QoL B-07).
    await expect(page.getByTestId("planner-tool-scale")).toHaveCount(0);
    await expect(page.getByTestId("planner-tool-select")).toHaveAttribute("aria-pressed", "true");

    // Taking a hand by click.
    await page.getByTestId("planner-tool-rotate").click();
    await expect(page.getByTestId("planner-tool-rotate")).toHaveAttribute("aria-pressed", "true");

    // Escape backs out one layer: rotate → select.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("planner-tool-select")).toHaveAttribute("aria-pressed", "true");

    // M is the tape's own key, routed through the store; M again puts it away.
    await page.keyboard.press("KeyM");
    await expect(page.getByTestId("planner-tool-measure")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("KeyM");
    await expect(page.getByTestId("planner-tool-select")).toHaveAttribute("aria-pressed", "true");

    // Stage two tables an exact 0.60 m apart and select the first.
    const staged = await page.evaluate(
      ([tableWidth, gap]) => {
        const hands = window.__plannerHands;
        if (hands === undefined) return null;
        const a = hands.placeTable(2, 2);
        const b = hands.placeTable(2 + tableWidth + gap, 2);
        if (a === null || b === null) return null;
        hands.select(a);
        return { a, b };
      },
      [TABLE_WIDTH_M, STAGED_GAP_M] as const,
    );
    expect(staged).not.toBeNull();

    // The ring judges the gap and says why, in planning-grade language.
    const reason = page.getByTestId("clearance-ring-reason");
    await expect(reason).toBeVisible();
    await expect(reason).toHaveText(/0\.60 m to 6ft Round Table — needs 0\.90 m single-file/);
    await expect(reason).toHaveAttribute("title", "Planning-grade clearance estimate");

    // Visual evidence at the judgement moment: pill + amber ring + reason.
    const shot = await page.screenshot({ path: testInfo.outputPath("s2-hands-pill-and-ring.png") });
    await testInfo.attach("s2-hands-pill-and-ring", { body: shot, contentType: "image/png" });

    // The value chip reads the selected table's rotation, tabular.
    await page.getByTestId("planner-tool-rotate").click();
    await expect(page.getByTestId("planner-tool-value")).toHaveText("0°");

    // The tape across the staged gap. The planner draws both tables through its instanced layer, whose meshes take
    // no raycast, so a click on a table meets its hidden pick box: the tape lands on the box's top, 2.5 cm above
    // the 0.76 m top. A chair is in hand first: taking up the tape puts it down, and no click may set it down.
    expect(await page.evaluate(() => window.__plannerTouch?.arm("banquet-chair") ?? false)).toBe(true);
    const placedBefore = await page.evaluate(() => window.__plannerTouch?.placed().length ?? -1);
    expect(placedBefore).toBe(2);
    await page.keyboard.press("KeyM");
    await expect(page.getByTestId("planner-tool-measure")).toHaveAttribute("aria-pressed", "true");
    // The points below are worked out once and clicked one after another: the camera has come to rest first.
    await expect.poll(() => page.evaluate(async () => {
      const camera = window.__venPerf?.camera;
      if (camera === undefined) return Number.POSITIVE_INFINITY;
      const before = [...camera.matrixWorld.elements];
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      return Math.max(...camera.matrixWorld.elements.map((value, index) => Math.abs(value - (before[index] ?? 0))));
    }), { timeout: 30_000, message: "waiting for the camera to come to rest" }).toBeLessThan(0.0001);
    const aim = await page.evaluate(([tableWidth, gap]) => {
      const runtime = window.__venPerf;
      if (runtime === undefined) return null;
      const { camera } = runtime;
      const canvas = runtime.gl.domElement;
      const bounds = canvas.getBoundingClientRect();
      const r = tableWidth / 2;
      const top = 0.76 + 0.025;
      const bx = 2 + tableWidth + gap;
      const screen = (x: number, y: number, z: number): { x: number; y: number } => {
        const p = camera.position.clone().set(x, y, z).project(camera);
        return { x: bounds.x + (p.x + 1) * bounds.width / 2, y: bounds.y + (1 - p.y) * bounds.height / 2 };
      };
      const clear = (...points: readonly { x: number; y: number }[]): boolean =>
        points.every((point) => document.elementFromPoint(point.x, point.y) === canvas);
      // 1. Across the gap: each table's top 2 cm inside its facing rim, on a line clear of the screen's panels.
      let across: { a: { x: number; y: number }; b: { x: number; y: number }; tape: number; between: number } | null = null;
      for (const dz of [0, 0.15, -0.15, 0.3, -0.3]) {
        const rim = Math.sqrt(r * r - dz * dz);
        const a = screen(2 + rim - 0.02, top, 2 + dz);
        const b = screen(bx - rim + 0.02, top, 2 + dz);
        if (clear(a, b)) { across = { a, b, tape: bx - 2 - 2 * rim + 0.04, between: bx - 2 - 2 * rim }; break; }
      }
      // 2. From the first table's top to the floor 1 m beyond it: the tape that tells the top from the floor
      // behind it, since a top point carried down the ray to the floor would read another length. Of three
      // directions, the clear one whose two readings differ most. All three lie on the floor: the room here is
      // 13.4 by 11.2 m round the origin.
      const toCamera = Math.atan2(camera.position.z - 2, camera.position.x - 2);
      let down: { a: { x: number; y: number }; b: { x: number; y: number }; tape: number; floorBehind: number } | null = null;
      for (const turn of [0, Math.PI / 2, -Math.PI / 2]) {
        const u = { x: Math.cos(toCamera + turn), z: Math.sin(toCamera + turn) };
        const at = { x: 2 + 0.6 * u.x, z: 2 + 0.6 * u.z };
        const to = { x: 2 + 1.6 * u.x, z: 2 + 1.6 * u.z };
        // The floor point must be seen past both tables: the last stretch of its ray, below the tops, clear of their boxes.
        let hidden = false;
        for (let t = 0; t <= 1 && !hidden; t += 0.02) {
          const y = camera.position.y * t;
          if (y > top) break;
          const x = to.x + (camera.position.x - to.x) * t;
          const z = to.z + (camera.position.z - to.z) * t;
          hidden = [2, bx].some((cx) => Math.abs(x - cx) < 0.96 && Math.abs(z - 2) < 0.96);
        }
        if (hidden) continue;
        const a = screen(at.x, top, at.z);
        const b = screen(to.x, 0, to.z);
        const k = top / (camera.position.y - top);
        const behind = { x: at.x + (at.x - camera.position.x) * k, z: at.z + (at.z - camera.position.z) * k };
        const candidate = { a, b, tape: Math.hypot(1, top), floorBehind: Math.hypot(behind.x - to.x, behind.z - to.z) };
        const apart = (c: { tape: number; floorBehind: number }): number => Math.abs(c.tape - c.floorBehind);
        if (clear(a, b) && (down === null || apart(candidate) > apart(down))) down = candidate;
      }
      return { across, down };
    }, [TABLE_WIDTH_M, STAGED_GAP_M] as const);
    expect(aim?.across, "no clear view of both tables' facing rims").toBeTruthy();
    expect(aim?.down, "no clear view of a table top and the floor beside it").toBeTruthy();
    if (aim === null || aim.across === null || aim.down === null) return;
    const tapeReads = async (): Promise<number> =>
      Number.parseFloat((await page.getByTestId("measurement-label").last().textContent()) ?? "");
    await page.mouse.click(aim.across.a.x, aim.across.a.y);
    await page.mouse.click(aim.across.b.x, aim.across.b.y);
    await expect(page.getByTestId("measurement-label")).toHaveCount(1);
    // What stands between the tables there, and the 2 cm inset on each side.
    expect(Math.abs((await tapeReads()) - aim.across.tape)).toBeLessThanOrEqual(0.02);
    expect(Math.abs((await tapeReads()) - aim.across.between)).toBeLessThanOrEqual(0.05);
    await page.mouse.click(aim.down.a.x, aim.down.a.y);
    await page.mouse.click(aim.down.b.x, aim.down.b.y);
    await expect(page.getByTestId("measurement-label")).toHaveCount(2);
    expect(Math.abs(aim.down.tape - aim.down.floorBehind), "this view cannot tell a top from the floor behind it").toBeGreaterThan(0.1);
    expect(Math.abs((await tapeReads()) - aim.down.tape)).toBeLessThanOrEqual(0.02);
    // No measuring click set the chair, or anything, down.
    expect(await page.evaluate(() => window.__plannerTouch?.placed().length ?? -1)).toBe(placedBefore);
  });
});
