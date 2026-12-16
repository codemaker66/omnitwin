// Is a table moved in the flat 2D plan saved without another change?
//   node journey-2d-move.mjs [--build <dist>] [--device lap-1366] [--out <dir>] [--label NAME] [--seats yes]
// A saved layout with one round table (--seats yes: with its ten chairs) is opened. The planner is switched to 2D and
// the table is dragged with the mouse. Nothing else is touched for 10 s. Recorded: when
// the next save went (ms after the mouse was released), what the planner's save line said meanwhile, and where the
// stand-in API holds the table before and after.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi, roundsOfTen } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BUILD = option("build", "dist");
const DEVICE = option("device", "lap-1366");
const OUT = option("out", "move-2d");
const LABEL = option("label", `2d-move-${DEVICE}`);
/** --seats yes: the table has its chairs, so the 2D drag moves a group (the store's other action). */
const SEATS = option("seats", "no") === "yes";
mkdirSync(OUT, { recursive: true });

const api = new FakeApi();
const run = await Run.start({
  build: BUILD, chrome: "v1", device: DEVICE, out: OUT, label: LABEL, video: false, api,
  storage: [{ name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) }],
});
const { page } = run;
const result = { label: LABEL, build: BUILD, device: DEVICE, failure: null };
const held = (id) => { const o = api.layouts.get(id)?.objects ?? []; return o.map((p) => ({ x: Number(p.positionX), z: Number(p.positionZ) })); };
/** What the planner says about saving, wherever it says it. */
const saveLine = () => page.evaluate(() => {
  const said = [...document.querySelectorAll("button, [role=status], span, p, div")]
    // The 2D plan's line starts with a dot ("● UNSAVED CHANGES"): anything before the first letter is dropped.
    .filter((node) => node.children.length === 0).map((node) => (node.textContent ?? "").trim().replace(/^[^a-z]+/iu, ""))
    .filter((text) => /^(unsaved|saving|saved|layout saved|save layout|all changes saved)/iu.test(text) && text.length < 60);
  return [...new Set(said)].slice(0, 4);
});
/**
 * Waits until the arrival curtain is gone and no longer holds the planner out of reach (a build without the
 * curtain passes at once). Says what lifted it where the build records that: the room as drawn, or its time limit.
 */
async function curtainGone(timeoutMs) {
  const began = Date.now();
  for (;;) {
    const now = await page.evaluate(() => ({
      up: document.querySelector("[data-testid=planner-threshold]") !== null,
      held: document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false,
      liftedBy: document.querySelector("[data-lift-cause]")?.getAttribute("data-lift-cause") ?? null,
    }));
    if (!now.up && !now.held) return { gone: true, afterMs: Date.now() - began, liftedBy: now.liftedBy };
    if (Date.now() - began > timeoutMs) return { gone: false, afterMs: Date.now() - began, liftedBy: now.liftedBy };
    await page.waitForTimeout(250);
  }
}

try {
  const pieces = roundsOfTen(1, "qol-2d-move");
  const id = api.seed({ id: "qol-2d-move", name: "2D move", objects: SEATS ? pieces : pieces.slice(0, 1) });
  await run.goto(`/plan/${id}`);
  await page.getByTestId("cockpit-shell").waitFor({ state: "visible", timeout: 60000 });
  await run.settle(500, 30000);
  // A build with the arrival curtain keeps the planner out of reach until the curtain has lifted.
  result.curtain = await curtainGone(45000);
  if (!result.curtain.gone) throw new Error("the arrival curtain did not lift within 45 s: the check cannot go on");
  result.heldBefore = held(id);
  // To the flat plan, and a drag of that table with the mouse.
  await page.getByRole("button", { name: "2D", exact: true }).click();
  await page.locator("g.bp-furn").first().waitFor({ state: "visible", timeout: 20000 });
  await page.waitForTimeout(800);
  result.piecesIn2d = await page.locator("g.bp-furn").count();
  // The table is the largest piece on the plan: with chairs round it, the first piece may be a chair.
  let largest = 0;
  let largestArea = -1;
  for (let n = 0; n < result.piecesIn2d; n += 1) {
    const candidate = await page.locator("g.bp-furn").nth(n).boundingBox();
    if (candidate !== null && candidate.width * candidate.height > largestArea) { largestArea = candidate.width * candidate.height; largest = n; }
  }
  const piece = page.locator("g.bp-furn").nth(largest);
  const box = await piece.boundingBox();
  if (box === null) throw new Error("the table has no box in the 2D plan");
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.screenshot({ path: join(OUT, `${LABEL}-2d-before-drag.png`) });
  const savesBeforeDrag = api.saves.length;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(from.x + step * 12, from.y + step * 6);
    await page.waitForTimeout(40);
  }
  await page.mouse.up();
  const released = Date.now();
  const after = await piece.boundingBox();
  result.movedOnScreenPx = after === null ? null : { dx: Math.round(after.x + after.width / 2 - from.x), dy: Math.round(after.y + after.height / 2 - from.y) };
  await page.waitForTimeout(600);
  result.lineJustAfterTheDrag = await saveLine();
  // Nothing else is touched. Does the move reach the server?
  let savedAfterMs = null;
  while (Date.now() - released < 10000) {
    if (api.saves.length > savesBeforeDrag) { savedAfterMs = Date.now() - released; break; }
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(700);
  result.savedAfterMs = savedAfterMs;
  result.savesAfterTheDrag = api.saves.length - savesBeforeDrag;
  result.lineTenSecondsOn = await saveLine();
  result.heldAfter = held(id);
  result.serverHasTheMove = JSON.stringify(result.heldAfter) !== JSON.stringify(result.heldBefore);
  // For a table with its chairs: how many of the pieces the stand-in held before are now held somewhere else.
  const heldAfterKeys = new Set(result.heldAfter.map((p) => `${String(p.x)},${String(p.z)}`));
  result.withSeats = SEATS;
  result.piecesHeld = result.heldAfter.length;
  result.piecesMovedOnTheServer = result.heldBefore.filter((p) => !heldAfterKeys.has(`${String(p.x)},${String(p.z)}`)).length;
  await page.screenshot({ path: join(OUT, `${LABEL}-2d-after-wait.png`) });
} catch (error) {
  result.failure = String(error?.stack ?? error).slice(0, 1200);
  await page.screenshot({ path: join(OUT, `${LABEL}-failure.png`) }).catch(() => undefined);
}
result.requests = api.log.filter((entry) => entry.path.includes("configurations")).map((entry) => `${entry.method} ${entry.path} ${String(entry.status)}`).slice(-20);
writeFileSync(join(OUT, `${LABEL}-result.json`), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result).slice(0, 1400));
console.log(result.failure === null ? "RUN complete" : `RUN FAILED: ${result.failure.slice(0, 500)}`);
await run.finish({ move2d: result }).catch(() => undefined);
process.exit(result.failure === null ? 0 : 1);
