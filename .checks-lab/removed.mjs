// A table removed by mistake: what does the planner say, and what does it take to have it back?
//   node journey-removed.mjs --build <dist> [--device lap-1366|win-1100|win-960|win-700|phone|phone-320|tablet] [--out <dir>] [--label NAME]
// The production build against the stand-in API held in memory: a saved plan with three rounds of ten. The person chooses one
// (from the list on a laptop, by a tap on a touch screen) and removes it (the Delete key; the bar's Delete). Then: the words on
// the screen, whether they can be read, and the way back: the Undo beside them when there is one, otherwise the planner's own.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi, roundsOfTen } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BUILD = option("build", "dist");
const DEVICE = option("device", "lap-1366");
const OUT = option("out", "removed");
const LABEL = option("label", `removed-${DEVICE}`);
mkdirSync(OUT, { recursive: true });
const ID = "qol-removed";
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
const row = { device: DEVICE, failure: null };
const shot = (what) => page.screenshot({ path: join(OUT, `${LABEL}-${what}.png`) }).catch(() => undefined);
const held = () => api.layouts.get(ID).objects.length;
const until = async (what, done, timeoutMs) => {
  const began = Date.now();
  while (Date.now() - began < timeoutMs) { if (await done()) return Date.now() - began; await sleep(50); }
  throw new Error(`${what}: not within ${String(timeoutMs)} ms`);
};
const line = page.getByTestId("placement-notice").first();
try {
  // Three rounds of ten; the first stands where a touch screen's first view looks.
  const pieces = roundsOfTen(3, ID);
  const at = [[-4, 0], [1.5, 0], [6, 0]];
  let table = -1;
  const centre = [];
  for (const piece of pieces) {
    if (!centre.some((one) => one.groupId === piece.metadata.groupId)) { table += 1; centre.push({ groupId: piece.metadata.groupId, x: Number(piece.positionX), z: Number(piece.positionZ), to: at[table] }); piece.metadata = { ...piece.metadata, displayLabel: `Table ${String(table + 1)}` }; }
    const mine = centre.find((one) => one.groupId === piece.metadata.groupId);
    piece.positionX = (Number(piece.positionX) - mine.x + mine.to[0]).toFixed(3);
    piece.positionZ = (Number(piece.positionZ) - mine.z + mine.to[1]).toFixed(3);
  }
  api.seed({ id: ID, name: "Removed", objects: pieces });
  row.before = held();
  await page.goto(run.url(`/plan/${ID}`), { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 90000 });
  await until("the arrival curtain lifts", () => page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") === null
    && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false)), 60000);
  await page.waitForTimeout(1000);

  if (run.touch) {
    const size = page.viewportSize();
    const card = page.getByTestId("mobile-object-sheet");
    for (const [x, y] of [[0.28, 0.63], [0.3, 0.62], [0.25, 0.64], [0.35, 0.62], [0.4, 0.6], [0.5, 0.6], [0.2, 0.62]]) {
      await page.touchscreen.tap(Math.round(size.width * x), Math.round(size.height * y));
      if (await card.waitFor({ state: "visible", timeout: 900 }).then(() => true, () => false)) { row.chosenAt = [x, y]; break; }
    }
    if (row.chosenAt === undefined) throw new Error("no tap chose the table");
    await page.waitForTimeout(500);
    await shot("chosen");
    await page.getByTestId("planner-toolbar").getByRole("button", { name: "Delete", exact: true }).tap();
  } else {
    await page.getByText("Table 1", { exact: true }).first().click();
    await page.waitForTimeout(800);
    await page.keyboard.press("Delete");
  }
  await page.waitForTimeout(700);
  row.says = await line.count() > 0 ? await line.evaluate((node) => {
    const own = node.style.pointerEvents;
    node.style.pointerEvents = "auto";
    const box = node.getBoundingClientRect();
    const across = [0.04, 0.27, 0.5, 0.73, 0.96].map((share) => document.elementFromPoint(box.left + box.width * share, box.top + box.height / 2));
    node.style.pointerEvents = own;
    // What the line's box meets, of the things a person presses or reads around it.
    const AROUND = { deck: ".planner-command-deck", viewBar: ".reference-layer-controls", leftColumn: ".reference-left-dock", rightColumn: ".reference-inspector-dock, .lens-panel, .reference-view-switch, [data-testid=save-send-panel]", phoneBar: ".mobile-planner-dock button", topBar: "[data-testid=mobile-planner-topbar]" };
    const meets = Object.entries(AROUND).filter(([, selector]) => [...document.querySelectorAll(selector)].some((other) => {
      const b = other.getBoundingClientRect();
      return b.width > 0 && b.height > 0 && b.left < box.right - 0.5 && b.right > box.left + 0.5 && b.top < box.bottom - 0.5 && b.bottom > box.top + 0.5;
    })).map(([name]) => name);
    // Of five points across a key, those where something else is on top.
    const covered = (one) => { const b = one.getBoundingClientRect(); return [0.1, 0.3, 0.5, 0.7, 0.9].filter((share) => { const hit = document.elementFromPoint(b.left + b.width * share, b.top + b.height / 2); return hit === null || (hit !== one && !one.contains(hit)); }).length; };
    const key = node.querySelector("button");
    const deckKeys = [...document.querySelectorAll(".planner-command-deck button")].filter((one) => one.getBoundingClientRect().width > 0);
    return { words: (node.querySelector("span") ?? node).textContent, undoBeside: key !== null, box: { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) },
      readable: across.every((one) => one !== null && (one === node || node.contains(one))) && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      meets, keyCovered: key === null ? null : covered(key), keyBox: key === null ? null : { w: Math.round(key.getBoundingClientRect().width), h: Math.round(key.getBoundingClientRect().height) },
      deckKeysCovered: deckKeys.map((one) => `${one.getAttribute("aria-label") ?? (one.textContent ?? "").trim()}:${String(covered(one))}`).filter((one) => !one.endsWith(":0")), window: { w: innerWidth, h: innerHeight } };
  }) : null;
  await shot("removed");

  // The way back.
  row.presses = [];
  const press = async (what, locator) => { row.presses.push(what); if (run.touch) await locator.tap({ timeout: 8000 }); else await locator.click({ timeout: 8000 }); };
  const beside = line.getByRole("button", { name: "Undo" });
  if (await beside.count() > 0) await press("Undo, beside the words", beside);
  else if (run.touch) {
    const bar = page.getByTestId("planner-toolbar");
    await press("More, on the bar", bar.getByRole("button", { name: "More", exact: true }));
    await page.waitForTimeout(400);
    await press("Undo, in More", page.getByTestId("mobile-more-sheet").getByRole("button", { name: "Undo", exact: true }));
  } else await press("Undo, on the deck", page.getByRole("button", { name: /^Undo/u }).first());
  await page.waitForTimeout(600);
  row.lineGone = await line.count() === 0;
  await shot("back");
  row.savedBackMs = await until("the plan is whole again on the server", async () => held() === row.before, 15000);
  row.after = held();
} catch (error) {
  row.failure = String(error?.stack ?? error).slice(0, 900);
  await shot("failure");
}
row.unknown = api.unknown;
row.pageErrors = run.pageErrors;
writeFileSync(join(OUT, `${LABEL}-result.json`), `${JSON.stringify(row, null, 1)}\n`);
await run.finish({ removed: row }).catch(() => undefined);
console.log(JSON.stringify(row, null, 1).slice(0, 4000));
process.exit(row.failure === null ? 0 : 1);
