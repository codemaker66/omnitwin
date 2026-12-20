// The 2D room page's status bar: the stand-alone /blueprint page, signed out, and the planner's own 2D mode as venue
// staff. In each window: a photograph and, in the results, the layout boxes, the body grid's rows, the side panes'
// heights, the bar's words with something other than the bar at their centre, and where each side pane's last control
// stands once scrolled into view. Part 1 is this branch, part 2 the public commit it stands on.
import { join } from "node:path";
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
import { chromium, serveBuild, DEVICES } from "./planner-lib.mjs";

const STANDALONE = [
  [1024, 768], [1366, 650], [1440, 780], [1920, 950],
  [900, 1024], [900, 700], [768, 1024], [640, 960], [640, 700], [390, 844],
];
const TOUCH = ["phone", "phone-land"];
const PLANNER = [[1024, 768], [1366, 650], [1440, 780]];

/** Everything measured in one browser task. Runs in the page. */
const MEASURE = () => {
  const box = (one) => {
    if (one === null) return null;
    const b = one.getBoundingClientRect();
    return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
  };
  const q = (selector) => document.querySelector(selector);
  const bar = q(".bp-status-bar");
  const body = q(".bp-body");
  const named = (one) => one === null ? "nothing" : (one.getAttribute("data-testid") ?? one.getAttribute("aria-label") ?? `${one.tagName.toLowerCase()}.${String(one.getAttribute("class") ?? "").slice(0, 30)}`);
  const words = [];
  const covered = [];
  if (bar !== null) {
    const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      for (const match of (node.textContent ?? "").matchAll(/\S+/gu)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const b = range.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        words.push(match[0]);
        if (hit === null || !bar.contains(hit)) covered.push(`${match[0]} under ${named(hit === null ? null : (hit.closest(".bp-canvas, .bp-left, .bp-right") ?? hit))}`);
      }
    }
  }
  const pane = (selector) => {
    const one = q(selector);
    if (one === null) return null;
    const style = getComputedStyle(one);
    return { box: box(one), scrollHeight: one.scrollHeight, clientHeight: one.clientHeight, scrollWidth: one.scrollWidth, clientWidth: one.clientWidth, overflowX: style.overflowX, overflowY: style.overflowY };
  };
  const scroller = document.scrollingElement ?? document.documentElement;
  return {
    rows: body === null ? null : getComputedStyle(body).gridTemplateRows,
    columns: body === null ? null : getComputedStyle(body).gridTemplateColumns,
    boxes: {
      root: box(q(".bp-root")), chrome: box(q(".bp-chrome")), body: box(body), left: box(q(".bp-left")),
      canvas: box(q(".bp-canvas")), svg: box(q(".bp-canvas svg")), right: box(q(".bp-right")), bar: box(bar),
    },
    chips: bar === null ? [] : [...bar.children].map(box),
    panes: { left: pane(".bp-left"), right: pane(".bp-right") },
    page: { scrollHeight: scroller.scrollHeight, scrollWidth: scroller.scrollWidth, innerHeight, innerWidth },
    words: words.length,
    covered,
  };
};

/** Where each side pane's last control stands once scrolled into view. Runs in the page. */
const LAST_CONTROLS = () => {
  const bar = document.querySelector(".bp-status-bar");
  const scroller = document.scrollingElement ?? document.documentElement;
  const out = {};
  for (const [name, selector] of [["left", ".bp-left"], ["right", ".bp-right"]]) {
    const pane = document.querySelector(selector);
    const controls = pane === null ? [] : [...pane.querySelectorAll("button, a[href], input, select, textarea")];
    const one = controls.at(-1);
    if (one === undefined) { out[name] = null; continue; }
    one.scrollIntoView({ block: "nearest", inline: "nearest" });
    const b = one.getBoundingClientRect();
    const within = pane.getBoundingClientRect();
    const floor = Math.min(within.bottom, bar === null ? Infinity : bar.getBoundingClientRect().top, innerHeight);
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    out[name] = {
      name: (one.getAttribute("aria-label") ?? one.textContent ?? "").trim().slice(0, 30),
      box: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)],
      inView: b.top >= Math.max(0, within.top) - 1 && b.bottom <= floor + 1 && b.left >= Math.max(0, within.left) - 1 && b.right <= Math.min(innerWidth, within.right) + 1,
      onTop: hit !== null && (hit === one || one.contains(hit)),
    };
  }
  out.pageScrolled = scroller.scrollTop !== 0 || scroller.scrollLeft !== 0;
  return out;
};

/** The stand-alone page in one window: nobody signed in, nothing asked of any server. */
async function standalone(session, browser, base, size, profile) {
  const name = `standalone-${size}`;
  const asked = [];
  const context = await browser.newContext({ ...profile, timezoneId: "Europe/London", locale: "en-GB" });
  await context.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: null, writable: false });
    if ("serviceWorker" in navigator) navigator.serviceWorker.register = () => Promise.reject(new Error("no worker here"));
  });
  await context.route(() => true, (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "data:" || url.protocol === "blob:" || url.origin === new URL(base).origin) return route.continue();
    asked.push(`${route.request().method()} ${url.origin}${url.pathname}`);
    return route.abort("blockedbyclient");
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => { errors.push(String(error.message).slice(0, 200)); });
  let failed = null;
  try {
    await page.goto(`${base}/blueprint`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.locator(".bp-status-bar").waitFor({ state: "visible", timeout: 30000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.waitForTimeout(600);
    const file = `${session.label}-${name}.png`;
    await page.screenshot({ path: join(session.out, file), animations: "disabled", timeout: 60000 });
    const facts = await page.evaluate(MEASURE);
    const reach = await page.evaluate(LAST_CONTROLS);
    session.frames.push({ file, ...facts, reach, asked, errors });
    session.say(`  ${file}: rows ${String(facts.rows)}; words ${String(facts.words)}, covered ${String(facts.covered.length)}; page ${String(facts.page.scrollHeight)}/${String(facts.page.innerHeight)}; reach ${JSON.stringify(reach)}`);
    for (const one of facts.covered) session.say(`    covered: ${one}`);
  } catch (error) {
    failed = String(error?.message ?? error).slice(0, 400);
    await page.screenshot({ path: join(session.out, `FAILED-${session.label}-${name}.png`), timeout: 30000 }).catch(() => undefined);
  }
  await context.close();
  session.screens.push({ name, as: "visitor", size, failed, refused: asked, unused: [], errors, consoleErrors: [] });
  if (failed !== null) session.faults.push(`${name}: ${failed}`);
  for (const one of asked) session.faults.push(`${name}: asked another server: ${one}`);
  for (const one of errors) session.faults.push(`${name}: the page threw: ${one}`);
  session.say(`${session.label} ${name} (visitor, ${size}): ${failed === null && asked.length + errors.length === 0 ? "ok" : "NOT OK"}`);
}

await photograph(async (session) => {
  const server = await serveBuild(session.build);
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    for (const [width, height] of STANDALONE) {
      await standalone(session, browser, server.base, `${String(width)}x${String(height)}`, { viewport: { width, height }, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
    }
    for (const device of TOUCH) await standalone(session, browser, server.base, device, DEVICES[device]);
  } finally {
    await browser.close();
    server.close();
  }

  // The planner's own 2D mode, as staff, on a layout of twelve rounds.
  for (const viewport of PLANNER) {
    const size = viewport.join("x");
    await session.open({ name: `planner-2d-${size}`, as: "staff", viewport, objects: roundsOfTen(12, PLAN) }, async (shot) => {
      const { page } = shot;
      await page.getByRole("group", { name: "View mode", exact: true }).getByRole("button", { name: "2D", exact: true }).click();
      await page.locator(".bp-status-bar").waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(600);
      const facts = await page.evaluate(MEASURE);
      session.say(`  planner-2d-${size}: rows ${String(facts.rows)}; words ${String(facts.words)}, covered ${String(facts.covered.length)}; page ${String(facts.page.scrollHeight)}/${String(facts.page.innerHeight)}`);
      for (const one of facts.covered) session.say(`    bar word covered: ${one}`);
      await shot.take(`planner-2d-${size}`, { facts: { measured: facts } });
      const reach = await page.evaluate(LAST_CONTROLS);
      session.say(`    reach ${JSON.stringify(reach)}`);
      session.frames.at(-1).reach = reach;
    });
  }
});
