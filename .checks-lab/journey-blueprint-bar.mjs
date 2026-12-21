// The 2D room page's status bar: the stand-alone /blueprint page, signed out, and the planner's own 2D mode as venue
// staff. In each window: a photograph and, in the results, the layout boxes, the body grid's rows, the side panes'
// heights, the bar's words with something other than the bar at their centre, and where each side pane's last control
// stands once scrolled into view. Part 1 is this branch, part 2 the public commit it stands on.
import { join } from "node:path";
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
import { chromium, serveBuild, DEVICES } from "./planner-lib.mjs";

const STANDALONE = [
  [1024, 768], [1366, 650], [1440, 780], [1920, 950],
  [900, 1024], [900, 700], [768, 1024], [640, 960], [640, 700], [390, 844], [375, 812],
  [640, 360], [683, 330], [700, 300], [812, 375], [899, 400],
  [568, 320], [390, 420], [320, 480], [455, 220], [320, 640], [320, 600], [320, 568], [360, 640],
];
/** Phone-width windows under 600 px tall, where the page scrolls: photographed at its top, half way and at its foot. */
const PAGE_SCROLLS = ["568x320", "390x420", "320x480", "455x220", "320x568"];
/** Where a pane is photographed scrolled: half way and to its end. */
const SCROLLED = { "1366x650": ".bp-left", "640x700": ".bp-right" };
/** Phone-width windows too short for the rows, where fitting them is measured as an alternative. */
const FIT_TRIED = [];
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
    const scrolledPane = SCROLLED[size];
    if (scrolledPane !== undefined) {
      for (const [label, share] of [["half", 0.5], ["end", 1]]) {
        const at = await page.locator(scrolledPane).evaluate((one, part) => {
          one.scrollTop = Math.round((one.scrollHeight - one.clientHeight) * part);
          return { scrollTop: one.scrollTop, scrollHeight: one.scrollHeight, clientHeight: one.clientHeight };
        }, share);
        await page.waitForTimeout(200);
        const shot = `${session.label}-${name}-scrolled-${label}.png`;
        await page.screenshot({ path: join(session.out, shot), animations: "disabled", timeout: 60000 });
        session.say(`  ${shot}: ${scrolledPane} ${JSON.stringify(at)}`);
      }
      await page.locator(scrolledPane).evaluate((one) => { one.scrollTop = 0; });
    }
    if (FIT_TRIED.includes(size)) {
      // What fitting the phone's rows would give instead: the drawing's 45% floor dropped and the three rows shared
      // 1:2:1, in phone-width windows under 600 px tall. Measured, never shipped.
      const room = () => page.evaluate(() => {
        const b = (s) => document.querySelector(s).getBoundingClientRect();
        const bar = b(".bp-status-bar"); const canvas = b(".bp-canvas"); const right = document.querySelector(".bp-right");
        return {
          drawingSeen: Math.max(0, Math.round(Math.min(canvas.bottom, bar.top, innerHeight) - canvas.top)), drawing: Math.round(canvas.height),
          rightPaneSeen: Math.max(0, Math.round(Math.min(right.getBoundingClientRect().bottom, bar.top) - right.getBoundingClientRect().top) - 40),
        };
      });
      const kept = await room();
      await page.addStyleTag({ content: "@media (max-width: 639px) and (max-height: 599px) { .bp-canvas { min-height: 0 !important } .bp-body { grid-template-rows: minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr) !important } }" });
      await page.waitForTimeout(150);
      const fitted = await room();
      session.say(`  fit tried ${size}: as shipped ${JSON.stringify(kept)}; rows shared 1:2:1 ${JSON.stringify(fitted)}`);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator(".bp-status-bar").waitFor({ state: "visible", timeout: 30000 });
    }
    if (PAGE_SCROLLS.includes(size)) {
      for (const [label, share] of [["page-half", 0.5], ["page-end", 1]]) {
        const at = await page.evaluate((part) => {
          const scroller = document.scrollingElement;
          scroller.scrollTo({ top: Math.round((scroller.scrollHeight - innerHeight) * part), behavior: "instant" });
          const bar = document.querySelector(".bp-status-bar").getBoundingClientRect();
          const canvas = document.querySelector(".bp-canvas").getBoundingClientRect();
          return { scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, canvas: [Math.round(canvas.top), Math.round(canvas.height)], bar: [Math.round(bar.top), Math.round(bar.height)] };
        }, share);
        await page.waitForTimeout(200);
        const shot = `${session.label}-${name}-${label}.png`;
        await page.screenshot({ path: join(session.out, shot), animations: "disabled", timeout: 60000 });
        session.say(`  ${shot}: ${JSON.stringify(at)}`);
      }
      await page.evaluate(() => { document.scrollingElement.scrollTo({ top: 0, behavior: "instant" }); });
    }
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

/** Each text-bearing element of the side panes, its height and how far it runs past its pane. Runs in the page. */
const SHAPES = () => {
  const out = {};
  for (const [name, selector] of [["left", ".bp-left"], ["right", ".bp-right"]]) {
    const pane = document.querySelector(selector);
    if (pane === null) continue;
    const edge = pane.getBoundingClientRect().left + pane.clientLeft + pane.clientWidth;
    const items = [...pane.querySelectorAll("*")].filter((one) => [...one.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim() !== ""));
    // Rows that wrap: each wrapping flex row's children, counted by where they start.
    const flexRows = [...pane.querySelectorAll("*")].filter((one) => getComputedStyle(one).display.includes("flex") && getComputedStyle(one).flexWrap === "wrap" && one.children.length > 1)
      .map((one) => ({ text: one.textContent.trim().replace(/\s+/gu, " ").slice(0, 40), rows: new Set([...one.children].map((child) => Math.round(child.getBoundingClientRect().top))).size }));
    out[name] = {
      clientWidth: pane.clientWidth, scrollWidth: pane.scrollWidth, flexRows,
      items: items.map((one) => { const b = one.getBoundingClientRect(); return { text: one.textContent.trim().replace(/\s+/gu, " ").slice(0, 32), height: Math.round(b.height), past: Math.max(0, Math.round(b.right - edge)) }; }),
    };
  }
  return out;
};

/** A desk's scrollbar in the side panes, which the runner's browser does not draw: the runner's own classic scrollbar, and
 *  a 17 px gutter for Windows' classic one, compared with none. Lists every text that wraps onto more lines or runs past
 *  its pane. */
async function scrollbars(session, base) {
  const browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ["--hide-scrollbars"], args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    for (const [width, height] of [[1366, 650], [1024, 768], [640, 700]]) {
      const size = `${String(width)}x${String(height)}`;
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, timezoneId: "Europe/London", locale: "en-GB" });
      await context.route(() => true, (route) => (new URL(route.request().url()).origin === new URL(base).origin || route.request().url().startsWith("data:") ? route.continue() : route.abort("blockedbyclient")));
      const page = await context.newPage();
      await page.goto(`${base}/blueprint`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.locator(".bp-status-bar").waitFor({ state: "visible", timeout: 30000 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const style = (css) => page.evaluate((text) => { document.getElementById("probe-style")?.remove(); const s = document.createElement("style"); s.id = "probe-style"; s.textContent = text; document.head.append(s); }, css);
      await style(".bp-left,.bp-right{scrollbar-width:none!important}");
      const none = await page.evaluate(SHAPES);
      await style(".bp-left,.bp-right{scrollbar-width:auto!important;scrollbar-color:auto!important}");
      await page.waitForTimeout(200);
      const classic = await page.evaluate(SHAPES);
      const shot = `${session.label}-scrollbar-${size}.png`;
      await page.screenshot({ path: join(session.out, shot), animations: "disabled", timeout: 60000 });
      await style(".bp-left,.bp-right{scrollbar-width:none!important}.bp-right{padding-right:37px!important}" + (width >= 900 ? ".bp-left{padding-right:37px!important}" : ""));
      const gutter = await page.evaluate(SHAPES);
      for (const [label, seen] of [["classic", classic], ["gutter-17", gutter]]) {
        for (const pane of ["left", "right"]) {
          const was = none[pane]; const now = seen[pane];
          if (was === undefined || now === undefined) continue;
          const changed = now.items.map((one, i) => ({ one, was: was.items[i] })).filter(({ one, was: before }) => before !== undefined && (one.height > before.height + 2 || one.past > before.past));
          const rowsChanged = now.flexRows.map((one, i) => ({ one, was: was.flexRows[i] })).filter(({ one, was: before }) => before !== undefined && one.rows !== before.rows);
          session.say(`  scrollbar ${size} ${label} ${pane}: wrapping rows changed: ${rowsChanged.length === 0 ? "none" : rowsChanged.map(({ one, was: before }) => `"${one.text}" ${String(before.rows)}->${String(one.rows)} rows`).join("; ")}`);
          session.say(`  scrollbar ${size} ${label} ${pane}: width ${String(was.clientWidth)} -> ${String(now.clientWidth)}, runs past ${String(now.scrollWidth > now.clientWidth)}; wraps or runs past: ${changed.length === 0 ? "none" : changed.map(({ one, was: before }) => `"${one.text}" ${String(before.height)}->${String(one.height)}${one.past > 0 ? ` past ${String(one.past)}` : ""}`).join("; ")}`);
        }
      }
      session.frames.push({ file: shot, scrollbars: { none, classic, gutter } });
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

/** A finger, by touch events through the browser's own input: on the drawing it must reach the drawing (pointer
 *  events, no cancel, the page still); elsewhere it scrolls the page. Phone-width windows where the page scrolls. */
async function fingers(session, base) {
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    for (const [width, height] of [[568, 320], [390, 420], [320, 480], [455, 220], [320, 568], [390, 844]]) {
      const size = `${String(width)}x${String(height)}`;
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: "Europe/London", locale: "en-GB" });
      await context.route(() => true, (route) => (new URL(route.request().url()).origin === new URL(base).origin || route.request().url().startsWith("data:") ? route.continue() : route.abort("blockedbyclient")));
      const page = await context.newPage();
      await page.goto(`${base}/blueprint`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.locator(".bp-status-bar").waitFor({ state: "visible", timeout: 30000 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForTimeout(400);
      await page.evaluate(() => {
        window.__fingers = { move: 0, cancel: 0 };
        const canvas = document.querySelector(".bp-canvas");
        canvas.addEventListener("pointermove", () => { window.__fingers.move += 1; }, true);
        canvas.addEventListener("pointercancel", () => { window.__fingers.cancel += 1; }, true);
      });
      const cdp = await context.newCDPSession(page);
      const drag = async (x, y, dy) => {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        for (let step = 1; step <= 8; step += 1) {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + (dy * step) / 8 }] });
          await page.waitForTimeout(16);
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await page.waitForTimeout(500);
      };
      // An empty stretch of the drawing: a quarter in from its left, in the visible middle of its height.
      const spot = await page.evaluate(() => {
        const canvas = document.querySelector(".bp-canvas").getBoundingClientRect();
        const top = Math.max(canvas.top, 0); const bottom = Math.min(canvas.bottom, innerHeight);
        return { x: Math.round(canvas.left + canvas.width * 0.08), y: Math.round((top + bottom) / 2), seen: Math.round(bottom - top) };
      });
      const before = await page.evaluate(() => document.scrollingElement.scrollTop);
      await drag(spot.x, spot.y, -Math.min(100, Math.max(20, spot.seen - 4)));
      const onDrawing = await page.evaluate(() => ({ scrollTop: document.scrollingElement.scrollTop, ...window.__fingers }));
      // The page's own chrome at its top: a finger there scrolls the page where the page scrolls.
      const chromeSpot = await page.evaluate(() => { const b = document.querySelector(".bp-chrome").getBoundingClientRect(); return { x: Math.round(b.left + b.width * 0.3), y: Math.round(b.top + b.height / 2) }; });
      await drag(chromeSpot.x, chromeSpot.y, -80);
      const onChrome = await page.evaluate(() => document.scrollingElement.scrollTop);
      // With the drawing's top at the window's top, how much of the window is not the drawing.
      const free = await page.evaluate(() => {
        const scroller = document.scrollingElement;
        scroller.scrollTo({ top: scroller.scrollTop + document.querySelector(".bp-canvas").getBoundingClientRect().top, behavior: "instant" });
        const canvas = document.querySelector(".bp-canvas").getBoundingClientRect();
        return Math.round(innerHeight - Math.min(Math.max(canvas.bottom, 0), innerHeight) + Math.max(canvas.top, 0));
      });
      session.say(`  finger ${size}: on the drawing (${String(spot.seen)} px of it in view) the page went ${String(before)} -> ${String(onDrawing.scrollTop)}, the drawing had ${String(onDrawing.move)} pointer moves and ${String(onDrawing.cancel)} cancels; on the chrome the page went ${String(onDrawing.scrollTop)} -> ${String(onChrome)}; with the drawing at the window's top, ${String(free)} px of the window are not the drawing`);
      session.frames.push({ file: `finger-${size}`, finger: { spot, before, onDrawing, onChrome, free } });
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

await photograph(async (session) => {
  const server = await serveBuild(session.build);
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    for (const [width, height] of STANDALONE) {
      await standalone(session, browser, server.base, `${String(width)}x${String(height)}`, { viewport: { width, height }, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
    }
    for (const device of TOUCH) await standalone(session, browser, server.base, device, DEVICES[device]);
    await scrollbars(session, server.base);
    await fingers(session, server.base);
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
