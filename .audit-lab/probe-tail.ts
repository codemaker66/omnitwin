
// ---- the probe (not in the tree): the same opening as the cases above, and one right press on the room ----
import { waitForCurtainGone } from "./support/plan-bootstrap.js";

/** Notes, from the first script on, each change of the curtain and the pill, and each press with where it landed. */
async function noteThePage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const notes: unknown[] = [];
    (window as unknown as { __race: unknown[] }).__race = notes;
    let last = "";
    const look = (): void => {
      const shell = document.querySelector('[data-testid="cockpit-shell"]')?.getAttribute("data-threshold") ?? "none";
      const curtain = document.querySelector('[data-testid="planner-threshold"]');
      const inert = document.querySelector('[data-testid="planner-behind-threshold"]')?.hasAttribute("inert") ?? false;
      const pill = document.querySelector('[data-testid="planner-tool-pill"]') !== null;
      const now = `${shell}|curtain ${curtain === null ? "gone" : curtain.getAttribute("data-revealing") === "true" ? "dissolving" : "covering"}|${inert ? "inert" : "reachable"}|${pill ? "pill" : "no pill"}`;
      if (now === last) return;
      last = now;
      notes.push({ t: Math.round(performance.now()), phase: now });
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-threshold", "data-revealing", "data-testid", "inert"] });
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "contextmenu"]) {
      window.addEventListener(type, (event) => {
        const target = event.target instanceof Element ? `${event.target.tagName}.${event.target.getAttribute("class") ?? ""}`.slice(0, 48) : "?";
        notes.push({ t: Math.round(performance.now()), press: type, target, phase: last });
      }, true);
    }
  });
}

/** What the show says of itself, from the page's own module. */
async function theShow(page: Page): Promise<unknown> {
  return page.evaluate(async () => {
    const path = "/src/floor/assembly/recall.ts";
    const recall = await import(/* @vite-ignore */ path) as {
      useAssemblyRecallStore: { getState: () => { active: boolean; onStage: boolean; request: unknown } };
      pressIsTheShows?: (press: Event) => boolean;
    };
    const { active, onStage, request } = recall.useAssemblyRecallStore.getState();
    return { active, onStage, request: request !== null, pressIsTheShows: recall.pressIsTheShows?.(new Event("pointerdown")) ?? "no such rule" };
  });
}

test.describe("probe", () => {
  for (const way of ["as the case does", "as soon as the pill counts as visible", "after the curtain has gone"] as const) {
    test(`press ${way}`, async ({ page }, info) => {
      test.setTimeout(90_000);
      await noteThePage(page);
      await routeTheLayout(page);
      await page.goto(`/plan/${CONFIG_ID}`);
      await page.waitForSelector("canvas", { timeout: 15_000 });
      await expect(page.getByTestId("planner-tool-pill")).toBeVisible();
      let at = { x: 780, y: 288 };
      if (way === "after the curtain has gone") await waitForCurtainGone(page);
      if (way !== "as soon as the pill counts as visible") {
        await page.waitForTimeout(250);
        const box = await page.locator("canvas").boundingBox();
        if (box !== null) at = { x: box.x + Math.floor(box.width * 0.61), y: box.y + Math.floor(box.height * 0.4) };
      }
      const before = way === "as the case does" ? null : await theShow(page);
      await page.mouse.move(at.x, at.y);
      await page.mouse.down({ button: "right" });
      await page.mouse.up({ button: "right" });
      const opened = await page.getByRole("dialog", { name: "Add camera POV" }).waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
      const show = await theShow(page);
      const notes = await page.evaluate(() => (window as unknown as { __race: unknown[] }).__race);
      console.log(`RACE ${JSON.stringify({ way, at, repeat: info.repeatEachIndex, opened, before, show, notes })}`);
    });
  }
});
