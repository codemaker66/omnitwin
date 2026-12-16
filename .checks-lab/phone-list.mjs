// The furniture list under a finger: does it scroll from a row, and does a tap still take the piece?
//   node journey-phone-list.mjs --build <dist> [--device phone|phone-320|tablet] [--out <dir>] [--label NAME]
// The production build against the stand-in API held in memory. The list is opened and a finger that lands on a row goes up the
// screen (touch events given to the browser's own input code, which scrolls or not as it would). A section's name, which scrolls
// in every version, is the control: if the list does not go from there either, the measurement says nothing. Then: how far the list went, and whether a piece was
// picked up instead. Then a tap on the row now under the finger: is that piece in hand?
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BUILD = option("build", "dist");
const DEVICE = option("device", "phone");
const OUT = option("out", "phone-list");
const LABEL = option("label", `phone-list-${DEVICE}`);
mkdirSync(OUT, { recursive: true });
const ID = "qol-phone-list";
const sleep = (ms) => new Promise((wake) => { setTimeout(wake, ms); });

const api = new FakeApi();
const run = await Run.start({
  build: BUILD, chrome: "v1", device: DEVICE, out: OUT, label: LABEL, video: false, api,
  storage: [
    { name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) },
    { name: "venviewer.assembly", value: "off" },
  ],
});
const { page } = run;
const row = { device: DEVICE, failure: null, swipes: [] };
const shot = (what) => page.screenshot({ path: join(OUT, `${LABEL}-${what}.png`) }).catch(() => undefined);
try {
  api.seed({ id: ID, name: "List", objects: [] });
  await page.goto(run.url(`/plan/${ID}`), { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.getByTestId("mobile-planner-topbar").waitFor({ state: "visible", timeout: 90000 });
  const began = Date.now();
  while (!(await page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") === null && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false)))) {
    if (Date.now() - began > 60000) throw new Error("the arrival curtain did not lift within 60 s");
    await sleep(250);
  }
  await page.waitForTimeout(1000);
  const list = page.getByRole("region", { name: "Furniture catalogue" });
  const state = () => list.evaluate((node) => {
    const scroller = [node, ...node.querySelectorAll("*")].find((one) => { const style = getComputedStyle(one); return /auto|scroll/u.test(style.overflowY) && one.scrollHeight > one.clientHeight + 1; });
    return { scrolled: scroller === undefined ? null : Math.round(scroller.scrollTop), of: scroller === undefined ? null : scroller.scrollHeight - scroller.clientHeight };
  });
  const cdp = await page.context().newCDPSession(page);
  for (const from of ["a row", "a section's name"]) {
    await page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true }).tap();
    await list.waitFor({ state: "visible", timeout: 15000 });
    await page.waitForTimeout(700);
    // A row or a name well inside the list's window: a small phone shows neither until the list has gone down a little.
    await page.getByTestId(from === "a row" ? "catalogue-item-round-table-6ft-white" : "category-header-chair").first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    // The finger lands on something inside the list's own window, low down, and goes up.
    const box = await list.boundingBox();
    const spot = await page.evaluate(({ what, top, bottom, left, right }) => {
      const nodes = [...document.querySelectorAll(what === "a row" ? "[data-testid^=catalogue-item-]" : "[data-testid^=category-header-]")];
      for (const node of nodes) {
        const b = node.getBoundingClientRect();
        const x = b.left + b.width / 2, y = b.top + b.height / 2;
        if (b.height > 0 && y > top + 60 && y < bottom - 12 && x > left && x < right && node.contains(document.elementFromPoint(x, y))) return { x, y, name: node.getAttribute("data-testid") };
      }
      return null;
    }, { what: from, top: box.y, bottom: box.y + box.height, left: box.x, right: box.x + box.width });
    if (spot === null) { row.swipes.push({ from, note: "nothing of that kind in view" }); await list.getByRole("button", { name: "Close furniture catalogue" }).tap(); await page.waitForTimeout(500); continue; }
    const before = await state();
    const finger = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: Math.round(spot.x), y: Math.round(y), id: 1 }] });
    await finger("touchStart", spot.y);
    for (let step = 1; step <= 14; step += 1) { await finger("touchMove", spot.y - step * 12); await sleep(16); }
    await sleep(60);
    await finger("touchEnd", 0);
    // Drawn in software, a frame can take seconds: the list is given six to show where it went.
    for (let waited = 0; waited < 6000; waited += 200) {
      await sleep(200);
      const now = await list.isVisible().catch(() => false) ? (await state()).scrolled : null;
      if (now === null || Math.abs(now - (before.scrolled ?? 0)) > 60) break;
    }
    const open = await list.isVisible().catch(() => false);
    const after = open ? await state() : null;
    const picked = await page.evaluate(() => document.body.classList.contains("omni-catalogue-dragging")) || await page.getByTestId("mobile-planner-sheet").isVisible().catch(() => false);
    row.swipes.push({ from, landedOn: spot.name, before, after, wentBy: after === null || after.scrolled === null ? null : after.scrolled - (before.scrolled ?? 0), listStillOpen: open, pickedAPieceUp: picked });
    await shot(from === "a row" ? "swiped-from-a-row" : "swiped-from-a-name");
    if (open) { await list.getByRole("button", { name: "Close furniture catalogue" }).tap(); await page.waitForTimeout(500); }
    const cancel = page.getByTestId("planner-toolbar").getByRole("button", { name: "Cancel", exact: true });
    if (await cancel.isVisible().catch(() => false)) { await cancel.tap(); await page.waitForTimeout(400); }
  }
  // A tap still takes the piece.
  await page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true }).tap();
  const round = list.getByText("6ft Round Table", { exact: true });
  await round.scrollIntoViewIfNeeded();
  await round.tap();
  const card = page.getByTestId("mobile-planner-sheet");
  await card.waitFor({ state: "visible", timeout: 8000 });
  row.afterATap = (await card.textContent())?.trim();
  await shot("tapped");
} catch (error) {
  row.failure = String(error?.stack ?? error).slice(0, 900);
  await shot("failure");
}
row.unknown = api.unknown;
row.pageErrors = run.pageErrors;
writeFileSync(join(OUT, `${LABEL}-result.json`), `${JSON.stringify(row, null, 1)}\n`);
await run.finish({ list: row }).catch(() => undefined);
console.log(JSON.stringify(row, null, 1).slice(0, 4000));
process.exit(row.failure === null ? 0 : 1);
