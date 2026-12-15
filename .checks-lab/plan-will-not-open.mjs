// T-837: a plan whose read fails. What does the screen say and offer, and does it let the person out?
//   node repro-t837.mjs [--build <dist>] [--device lap-1366|phone] [--out <dir>] [--label NAME]
// Works on master's build and on the fix's (it finds either build's controls). Three cases, each from a fresh page:
//   link  : a plan link whose read fails; the screen, a frame; then "Try again" with the read working, if offered.
//   new   : the same; the start-new control is pressed; where the person ends up; then the browser's Back.
//   clash : a plan opens, a table is set down, its save clashes, Reload is pressed while the read fails; then the
//           start-new control is pressed up to three times.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BUILD = option("build", "packages/web/dist");
const DEVICE = option("device", "lap-1366");
const OUT = option("out", "plan-will-not-open");
const LABEL = option("label", `t837-${DEVICE}`);
const TOUCH = DEVICE.startsWith("phone");
mkdirSync(OUT, { recursive: true });

const api = new FakeApi();
const run = await Run.start({
  build: BUILD, chrome: "v1", device: DEVICE, out: OUT, label: LABEL, video: false, api,
  storage: [{ name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) }],
});
const { page } = run;
const PANEL = ".vv-state-panel[role=alert]";
const START_NEW = /^Start a (new plan|fresh planner draft)$/u;
const results = [];
let failure = null;

/** What the failure screen says and offers; null when it is not on screen. */
const failureScreen = () => page.evaluate((selector) => {
  const panel = document.querySelector(selector);
  if (panel === null) return null;
  return {
    title: panel.querySelector("h1")?.textContent ?? "",
    words: [...panel.querySelectorAll("p")].map((p) => p.textContent ?? ""),
    controls: [...panel.querySelectorAll("button, a")].map((control) => ({
      kind: control.tagName.toLowerCase(), name: (control.textContent ?? "").trim(), href: control.getAttribute("href"),
      w: Math.round(control.getBoundingClientRect().width), h: Math.round(control.getBoundingClientRect().height),
    })),
  };
}, PANEL);
const address = () => page.evaluate(() => location.pathname + location.search);
const openPlan = () => page.evaluate(() => document.querySelector("[data-planner-config-id]")?.getAttribute("data-planner-config-id") ?? null);
const where = async () => ({ address: await address(), openPlan: await openPlan(), screen: (await failureScreen())?.title ?? null });
async function press(name) {
  const control = page.locator(PANEL).getByRole("button", { name });
  if (await control.count() === 0) return false;
  if (TOUCH) await control.first().tap(); else await control.first().click();
  return true;
}
/** Waits until the failure screen has gone or a plan other than `not` is open; true when one of them happened. */
async function leftTheScreen(not, timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const now = await where();
    if (now.screen === null && now.openPlan !== null && now.openPlan !== not) return true;
    await page.waitForTimeout(250);
  }
  return false;
}
/** Records, from now on, every state panel the page shows (its role and heading), in order, with no repeats in a row. */
const watchPanels = () => page.evaluate(() => {
  const seen = [];
  const started = performance.now();
  const note = () => {
    const panel = document.querySelector(".vv-state-panel");
    const plan = document.querySelector("[data-planner-config-id]")?.getAttribute("data-planner-config-id") ?? null;
    // On builds with the arrival curtain, "loading" and "opening" are said by the curtain, which lies over the page.
    const curtain = document.querySelector("[data-testid=planner-threshold]");
    const now = curtain !== null ? `curtain:${curtain.querySelector("h1")?.textContent ?? ""}`
      : panel === null ? `planner:${String(plan)}` : `${panel.getAttribute("role") ?? "?"}:${panel.querySelector("h1")?.textContent ?? ""}`;
    if (seen.length === 0 || seen[seen.length - 1].what !== now) seen.push({ ms: Math.round(performance.now() - started), what: now });
  };
  note();
  new MutationObserver(note).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  window.__t837Panels = seen;
});
const panelsSeen = () => page.evaluate(() => window.__t837Panels ?? null);
/** Where the keyboard is: the focused control's tag and name. */
const focused = () => page.evaluate(() => {
  const el = document.activeElement;
  return el === null ? null : `${el.tagName.toLowerCase()}${el === document.body ? "" : `:${(el.textContent ?? "").trim().slice(0, 40)}`}`;
});
/**
 * Whether the arrival curtain is on the page, or still holds the planner out of reach behind it (a build without
 * the curtain never has either).
 */
const curtainUp = () => page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") !== null
  || (document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false));
/** Waits for the arrival curtain to lift, so a frame shows the room and not the curtain; true when it is off. */
async function curtainLifted(timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!(await curtainUp())) return true;
    await page.waitForTimeout(250);
  }
  return false;
}
async function failingLink(id) {
  api.seed({ id, name: "T-837", objects: [] });
  api.failReads = 99;
  await run.goto(`/plan/${id}`);
  await page.locator(PANEL).waitFor({ state: "visible", timeout: 60000 });
  await page.waitForTimeout(400);
}

try {
  {
    await failingLink("qol-t837-link");
    const result = { case: "link", ...(await where()), shown: await failureScreen() };
    results.push(result);
    await page.screenshot({ path: join(OUT, `${LABEL}-link-screen.png`) });
    if (!TOUCH) {
      // A keyboard's way in: where focus is when the screen appears, and what Tab then reaches, in order.
      result.focusAtTheScreen = await focused();
      result.tabOrder = [];
      for (let n = 0; n < 4; n += 1) { await page.keyboard.press("Tab"); result.tabOrder.push(await focused()); }
    }
    // The screen is never under the arrival curtain.
    result.curtainOverTheScreen = await curtainUp();
    // Try again from the keyboard while the read still fails: the button goes with the screen, so where is the
    // keyboard when the screen comes back? (Only a real browser can say: a heading takes focus only if it may.)
    const tryAgain = page.locator(PANEL).getByRole("button", { name: "Try again" });
    if (await tryAgain.count() > 0) {
      const readsBefore = api.log.filter((entry) => entry.method === "GET" && entry.path.includes("qol-t837-link")).length;
      await tryAgain.first().focus();
      result.keyboardBeforeTheRetry = await focused();
      await page.keyboard.press("Enter");
      const until = Date.now() + 20000;
      while (Date.now() < until) {
        const reads = api.log.filter((entry) => entry.method === "GET" && entry.path.includes("qol-t837-link")).length;
        if (reads > readsBefore && (await failureScreen()) !== null) break;
        await page.waitForTimeout(100);
      }
      await page.waitForTimeout(600);
      result.keyboardAfterAFailedRetry = await focused();
      result.screenAfterAFailedRetry = (await failureScreen())?.title ?? null;
      result.curtainOverTheScreenAfterTheRetry = await curtainUp();
    }
    api.failReads = 0;
    if (await press("Try again")) {
      result.tryAgain = { left: await leftTheScreen(null, 30000), ...(await where()) };
    } else result.tryAgain = "not offered";
  }
  {
    await failingLink("qol-t837-new");
    const result = { case: "new", before: await where() };
    results.push(result);
    result.pressed = await press(START_NEW);
    result.left = await leftTheScreen("qol-t837-new", 30000);
    result.after = await where();
    await page.goBack();
    await page.waitForTimeout(3000);
    result.afterBack = await where();
    // Forward again: the plan that was started must be there, not the link's failure over it.
    await page.goForward();
    await page.waitForTimeout(3000);
    result.afterForward = await where();
  }
  {
    api.failReads = 0;
    const id = api.seed({ id: "qol-t837-clash", name: "T-837 clash", objects: [] });
    await run.goto(`/plan/${id}`);
    await page.getByTestId("cockpit-shell").waitFor({ state: "visible", timeout: 60000 });
    await run.settle(500, 30000);
    const result = { case: "clash" };
    results.push(result);
    // The planner is out of reach until the arrival curtain has lifted (where the build has one).
    result.curtainLiftedOverTheLayout = await curtainLifted(45000);
    result.curtainLiftedBy = await page.evaluate(() => document.querySelector("[data-lift-cause]")?.getAttribute("data-lift-cause") ?? null);
    if (!result.curtainLiftedOverTheLayout) throw new Error("the arrival curtain did not lift within 45 s over the layout: the check cannot go on");
    // One edit, so there is a save to clash: the 6 ft round table, set down as a table only.
    api.conflictNext = true;
    if (TOUCH) {
      await page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true }).tap();
      const row = page.getByRole("region", { name: "Furniture catalogue" }).getByText("6ft Round Table", { exact: true });
      await row.scrollIntoViewIfNeeded();
      await row.tap();
      await page.getByText("Tap to place 6ft Round Table").waitFor({ state: "visible", timeout: 10000 });
    } else {
      await page.getByRole("button", { name: /^add furniture$/iu }).first().click();
      const row = page.getByText("6ft Round Table", { exact: true }).first();
      await row.waitFor({ state: "visible", timeout: 10000 });
      await row.scrollIntoViewIfNeeded();
      await row.click();
    }
    await page.waitForTimeout(400);
    const size = page.viewportSize();
    const spot = [Math.round(size.width * 0.5), Math.round(size.height * (TOUCH ? 0.65 : 0.42))];
    if (TOUCH) await page.touchscreen.tap(spot[0], spot[1]); else await page.mouse.click(spot[0], spot[1]);
    const question = page.locator("[data-testid=chair-count-dialog]");
    await question.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(900);
    const tableOnly = question.getByRole("button", { name: "Table only" });
    if (TOUCH) await tableOnly.tap(); else await tableOnly.click();
    const reload = page.getByRole("button", { name: "Reload", exact: true });
    await reload.waitFor({ state: "visible", timeout: 20000 });
    result.clashNotice = await page.evaluate(() => [...document.querySelectorAll("[role=status]")].map((n) => (n.textContent ?? "").trim()).filter((t) => t.includes("save")).slice(0, 2));
    api.failReads = 99;
    const logBeforeReload = api.log.length;
    if (TOUCH) await reload.tap(); else await reload.click();
    await page.locator(PANEL).waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(400);
    result.shown = await failureScreen();
    result.atTheScreen = await where();
    // Reload lets the unsaved work go: is any of it still written to the plan once Reload is pressed?
    await page.waitForTimeout(1200);
    result.writesToTheOldPlanAfterReload = api.log.slice(logBeforeReload)
      .filter((entry) => entry.path.includes(id) && entry.method !== "GET").map((entry) => `${entry.method} ${entry.path} ${String(entry.status)}`);
    await page.screenshot({ path: join(OUT, `${LABEL}-clash-screen.png`) });
    result.presses = [];
    await watchPanels();
    const logBeforeThePress = api.log.length;
    for (let n = 1; n <= 3; n += 1) {
      const pressed = await press(START_NEW);
      const left = pressed && await leftTheScreen(id, n === 1 ? 20000 : 4000);
      result.presses.push({ n, pressed, left, ...(await where()) });
      if (left || !pressed) break;
    }
    result.heldOnTheScreen = result.presses.at(-1)?.left !== true;
    // What the page showed from the press on, in order: the failure alert must not come back on the way out.
    result.panelsFromThePress = await panelsSeen();
    result.alertShownAgain = (result.panelsFromThePress ?? []).slice(1).some((entry) => entry.what.startsWith("alert:"));
    if (!result.heldOnTheScreen) {
      // The frame is of the new plan's room, so it waits for the arrival curtain to lift where there is one.
      result.curtainLiftedOverTheNewPlan = await curtainLifted(30000);
      await page.waitForTimeout(1500);
      await page.screenshot({ path: join(OUT, `${LABEL}-clash-after.png`) });
    }
    // The work let go with Reload: is it sent again by the press, and is the new plan told it was kept?
    result.writesToTheOldPlanAfterThePress = api.log.slice(logBeforeThePress)
      .filter((entry) => entry.path.includes(id) && entry.method !== "GET").map((entry) => `${entry.method} ${entry.path} ${String(entry.status)}`);
    result.keptNoteShown = await page.evaluate(() => document.body.innerText.includes("kept on this device"));
  }
} catch (error) {
  failure = String(error?.stack ?? error).slice(0, 1500);
  await page.screenshot({ path: join(OUT, `${LABEL}-failure.png`) }).catch(() => undefined);
}

const summary = {
  label: LABEL, build: BUILD, device: DEVICE, failure, results,
  requests: api.log.filter((entry) => entry.path.includes("configurations")).map((entry) => `${entry.method} ${entry.path} ${String(entry.status)}`).slice(-40),
  unknown: api.unknown.slice(0, 10),
};
writeFileSync(join(OUT, `${LABEL}-result.json`), JSON.stringify(summary, null, 1));
for (const result of results) console.log(JSON.stringify(result).slice(0, 900));
console.log(failure === null ? "RUN complete" : `RUN FAILED: ${failure.slice(0, 600)}`);
await run.finish({ t837: summary }).catch(() => undefined);
process.exit(failure === null ? 0 : 1);
