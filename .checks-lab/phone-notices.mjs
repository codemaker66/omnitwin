// On a phone or a tablet: when a tap can set nothing down, can the person read why? And the notice about a table in front of a door?
//   node journey-phone-notices.mjs --build <dist> [--device phone|phone-320|tablet] [--out <dir>] [--label NAME]
// The production build against the stand-in API held in memory. (1) An empty plan: a 6 ft round is set down, and the next one
// is put on the very same spot. (2) A plan saved with a table in front of the fire exit, then that table chosen. Each notice is measured against the
// window, and asked what is drawn over it at five points across; and whether it covers the bar or the card the bar carries.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi, roundsOfTen } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BUILD = option("build", "dist");
const DEVICE = option("device", "phone");
const OUT = option("out", "phone-notices");
const LABEL = option("label", `phone-notices-${DEVICE}`);
const CASES = option("cases", "refused-tap,table-before-a-door").split(",");
mkdirSync(OUT, { recursive: true });
const ID = "qol-phone-notices";
const sleep = (ms) => new Promise((wake) => { setTimeout(wake, ms); });

const rows = [];
for (const name of CASES) {
  const api = new FakeApi();
  const run = await Run.start({
    build: BUILD, chrome: "v1", device: DEVICE, out: OUT, label: `${LABEL}-${name}`, video: false, api,
    storage: [
      { name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) },
      { name: "venviewer.assembly", value: "off" },
    ],
  });
  const { page } = run;
  const row = { case: name, device: DEVICE, failure: null };
  const shot = (what) => page.screenshot({ path: join(OUT, `${LABEL}-${name}-${what}.png`) }).catch(() => undefined);
  /** Where the notice stands, what is drawn over it, and what it covers. It takes no pointer, so for the question the pointer is let through to it. */
  const measure = (testId) => page.getByTestId(testId).first().evaluate((node) => {
    const own = node.style.pointerEvents;
    node.style.pointerEvents = "auto";
    const box = node.getBoundingClientRect();
    const points = [0.04, 0.27, 0.5, 0.73, 0.96].map((share) => document.elementFromPoint(box.left + box.width * share, box.top + box.height / 2));
    node.style.pointerEvents = own;
    const mine = (one) => one !== null && (one === node || node.contains(one));
    const meets = (selector) => [...document.querySelectorAll(selector)].some((other) => {
      const b = other.getBoundingClientRect();
      return b.width > 0 && b.height > 0 && b.left < box.right - 0.5 && b.right > box.left + 0.5 && b.top < box.bottom - 0.5 && b.bottom > box.top + 0.5;
    });
    const label = (one) => one === null ? "nothing" : `${one.closest("button")?.getAttribute("aria-label") ?? one.closest("[data-testid]")?.getAttribute("data-testid") ?? one.tagName.toLowerCase()}`;
    return {
      words: (node.textContent ?? "").trim(), box: { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) },
      insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      pointsSeen: points.filter(mine).length, drawnOverIt: [...new Set(points.filter((one) => !mine(one)).map(label))],
      coversTheBar: meets(".mobile-planner-dock button"), coversTheCard: meets("[data-testid=mobile-planner-sheet], [data-testid=mobile-object-sheet]"), meetsTheTopBar: meets("[data-testid=mobile-planner-topbar]"),
    };
  });
  // The stand-in has no sign-in, so no real timeline: only the height one takes at the foot of the screen is put there.
  // Staff's room timeline on a phone is 96 px folded and min(386px, 54dvh) open, and it opens by default.
  const TIMELINES = { folded: "96px", open: "min(386px, 54dvh)" };
  const setTimeline = (height) => page.evaluate((value) => {
    const shell = document.querySelector(".cockpit-shell");
    if (shell === null) return false;
    if (value === null) shell.style.removeProperty("--client-event-dock-height"); else shell.style.setProperty("--client-event-dock-height", value);
    return true;
  }, height);
  const topBarEnds = async () => { const bar = await page.getByTestId("mobile-planner-topbar").boundingBox(); return bar === null ? null : Math.round(bar.y + bar.height); };
  /** The notice measured with each timeline height at the foot of the page, then with none again. */
  const withATimeline = async (testId, label, more = async () => ({})) => {
    const found = {};
    for (const [state, height] of Object.entries(TIMELINES)) {
      if (!(await setTimeline(height))) { found[state] = { note: "no shell" }; continue; }
      await page.waitForTimeout(300);
      found[state] = await page.getByTestId(testId).count() === 0 ? { gone: true } : { ...(await measure(testId)), ...(await more()), topBarEnds: await topBarEnds() };
      if (state === "open") await shot(label);
    }
    await setTimeline(null);
    await page.waitForTimeout(300);
    return found;
  };
  try {
    const [round] = roundsOfTen(1, ID);
    // The fire exit, in the fireplace end, is the door a touch screen's first view shows: at z -3.24 (hall-spec), its clear space 1.5 m into the room.
    api.seed({ id: ID, name: "Phone notices", objects: name === "refused-tap" ? [] : [{ ...round, id: "a0a0a0a0-0000-4000-8000-000000000001", positionX: "-9.600", positionZ: "-3.235", sortOrder: 1, metadata: { displayLabel: "Table 1" } }] });
    await page.goto(run.url(`/plan/${ID}`), { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.getByTestId("mobile-planner-topbar").waitFor({ state: "visible", timeout: 90000 });
    const began = Date.now();
    while (!(await page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") === null && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false)))) {
      if (Date.now() - began > 60000) throw new Error("the arrival curtain did not lift within 60 s");
      await sleep(250);
    }
    await page.waitForTimeout(1000);
    if (name === "refused-tap") {
      await page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true }).tap();
      const card = page.getByRole("region", { name: "Furniture catalogue" }).getByText("6ft Round Table", { exact: true });
      await card.waitFor({ state: "visible", timeout: 15000 });
      await card.scrollIntoViewIfNeeded();
      await card.tap();
      await page.getByText("Tap to place 6ft Round Table").waitFor({ state: "visible", timeout: 10000 });
      await page.waitForTimeout(500);
      const question = page.locator("[data-testid=chair-count-dialog]");
      const size = page.viewportSize();
      let spot = null;
      for (const [x, y] of [[0.5, 0.65], [0.5, 0.6], [0.5, 0.56], [0.4, 0.62], [0.6, 0.62], [0.5, 0.7]]) {
        const at = [Math.round(size.width * x), Math.round(size.height * y)];
        await page.touchscreen.tap(...at);
        if (await question.waitFor({ state: "visible", timeout: 4000 }).then(() => true, () => false)) { spot = at; break; }
      }
      if (spot === null) throw new Error("no floor point took the table");
      row.setDownAt = spot;
      await page.waitForTimeout(900);
      await question.getByRole("button", { name: "Table only" }).tap();
      await question.waitFor({ state: "hidden", timeout: 8000 });
      await page.waitForTimeout(900);
      await page.touchscreen.tap(...spot);
      await page.getByTestId("placement-notice").first().waitFor({ state: "attached", timeout: 5000 });
      await page.waitForTimeout(400);
      row.notice = await measure("placement-notice");
      row.withATimeline = await withATimeline("placement-notice", "timeline");
    } else {
      await page.getByTestId("door-clear-notice").first().waitFor({ state: "attached", timeout: 8000 });
      await page.waitForTimeout(600);
      row.notice = await measure("door-clear-notice");
      const move = page.getByTestId("door-clear-notice-move").first();
      const pressable = () => move.evaluate((node) => { const b = node.getBoundingClientRect(); const on = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return on !== null && (on === node || node.contains(on)); });
      row.canBePressed = await pressable();
      await shot("notice");
      const canBePressed = async () => ({ canBePressed: await pressable() });
      row.withATimeline = await withATimeline("door-clear-notice", "timeline", canBePressed);
      // The same with that table chosen, when the bar carries the table's card: the table is looked for with a few taps on the floor by the door.
      const size = page.viewportSize();
      const chosen = page.getByTestId("mobile-object-sheet");
      for (const [x, y] of [[0.5, 0.56], [0.5, 0.53], [0.45, 0.56], [0.55, 0.56], [0.4, 0.55], [0.6, 0.55], [0.5, 0.6], [0.35, 0.57], [0.65, 0.57], [0.5, 0.5], [0.5, 0.46], [0.45, 0.5], [0.55, 0.5], [0.4, 0.48], [0.6, 0.48], [0.5, 0.42], [0.3, 0.52], [0.7, 0.52], [0.39, 0.33], [0.37, 0.35], [0.41, 0.32], [0.39, 0.37], [0.35, 0.34], [0.43, 0.35], [0.33, 0.37], [0.45, 0.31]]) {
        // Only the room is tapped: a tap on the notice's own button would move the table away.
        if (!(await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.tagName === "CANVAS", [Math.round(size.width * x), Math.round(size.height * y)]))) continue;
        await page.touchscreen.tap(Math.round(size.width * x), Math.round(size.height * y));
        if (await chosen.waitFor({ state: "visible", timeout: 900 }).then(() => true, () => false)) { row.chosenAt = [x, y]; break; }
      }
      if (row.chosenAt !== undefined) {
        await page.waitForTimeout(700);
        row.whileChosen = { ...(await measure("door-clear-notice")), canBePressed: await pressable() };
        await shot("chosen");
        row.whileChosenWithATimeline = await withATimeline("door-clear-notice", "chosen-timeline", canBePressed);
      }
    }
    if (name === "refused-tap") await shot("notice");
  } catch (error) {
    row.failure = String(error?.stack ?? error).slice(0, 900);
    await shot("failure");
  }
  row.unknown = api.unknown;
  row.pageErrors = run.pageErrors;
  rows.push(row);
  writeFileSync(join(OUT, `${LABEL}-${name}-result.json`), `${JSON.stringify(row, null, 1)}\n`);
  await run.finish({ notice: row }).catch(() => undefined);
}
console.log(JSON.stringify(rows, null, 1).slice(0, 7000));
const failed = rows.filter((row) => row.failure !== null);
console.log(`PHONE NOTICES ${String(rows.length - failed.length)} of ${String(CASES.length)} cases ran`);
process.exit(rows.length === CASES.length && failed.length === 0 ? 0 : 1);
