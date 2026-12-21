// The 2D room page's status bar: the stand-alone /blueprint page, signed out, and the planner's own 2D mode as venue
// staff. In each window: a photograph and, in the results, the layout boxes, the body grid's rows, the side panes'
// heights, the bar's words with something other than the bar at their centre, and where each side pane's last control
// stands once scrolled into view. Part 1 is this branch, part 2 the public commit it stands on.
import { join } from "node:path";
import { photograph, roundsOfTen, PLAN, SALOON } from "./frames-lib.mjs";
import { chromium, serveBuild, DEVICES } from "./planner-lib.mjs";

const STANDALONE = [
  // The reported laptops, the narrowest desk, a tablet's short window.
  [1024, 768], [1366, 650], [1440, 780], [900, 700], [640, 700],
  // Each limit, one window inside and one just outside.
  [1100, 550], [1100, 548], [1366, 636], [1366, 634], [800, 740], [800, 738], [800, 860], [800, 862], [640, 670], [640, 668],
  // Tall windows, and the short tablet and phone windows the change leaves as they were.
  [1920, 950], [900, 1024], [768, 1024], [640, 960], [390, 844], [375, 812], [360, 640],
  [1920, 800], [1366, 600], [1024, 460], [640, 360], [683, 330], [700, 300], [812, 375], [899, 400],
  [568, 320], [390, 420], [320, 480], [455, 220], [320, 568], [320, 600], [320, 640],
];
/** Phone-width windows where the page scrolls: none now. */
const PAGE_SCROLLS = [];
/** Where a pane is photographed scrolled: half way and to its end. */
const SCROLLED = { "1366x650": ".bp-left", "640x700": ".bp-right" };
/** Phone-width windows too short for the rows, where fitting them is measured as an alternative. */
const FIT_TRIED = [];
const TOUCH = ["phone", "phone-land"];
/** The planner's own 2D mode: a laptop, each side of the desk limit, and a small phone on its side and upright; in the
 *  Grand Hall, and in the Saloon (a squarer room) at the desk windows nearest a limit. */
DEVICES["phone-568x320"] = { ...DEVICES["phone-land"], viewport: { width: 568, height: 320 } };
const PLANNER = [
  { viewport: [1366, 650] }, { viewport: [1366, 636] }, { viewport: [1366, 634] }, { viewport: [1100, 550] }, { viewport: [1100, 548] },
  { viewport: [1366, 636], room: "saloon" }, { viewport: [1100, 550], room: "saloon" }, { viewport: [1024, 768], room: "saloon" },
  { device: "phone-568x320" }, { device: "phone-320" },
  // The Reception Room (13.4 by 11.2 m, the venue's deepest room for its width), with 24 rounds, so that the panes
  // hold more than the body at laptop sizes.
  { viewport: [1366, 650], room: "reception", tables: 24 }, { viewport: [1440, 780], room: "reception", tables: 24 },
  { viewport: [1100, 550], room: "reception", tables: 24 }, { viewport: [1024, 768], room: "reception", tables: 24 },
];
/** What the desk rule would do in the planner without its scope to the stand-alone page. */
const UNSCOPED = "@media (min-width: 900px) and (max-aspect-ratio: 2/1), (min-width: 1280px) and (max-aspect-ratio: 43/20) { .bp-left, .bp-right { overflow-y: auto !important; } }";
/** The Reception Room, served in the Saloon's place for one pass (this journey's own copy of the fixture). */
const RECEPTION = { name: "Reception Room", slug: "reception-room", widthM: "13.4", lengthM: "11.2",
  floorPlanOutline: [{ x: -6.7, y: -5.6 }, { x: 6.7, y: -5.6 }, { x: 6.7, y: 5.6 }, { x: -6.7, y: 5.6 }] };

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
    rootParent: (() => { const p = q(".bp-root")?.parentElement ?? null; return p === null ? null : p.id !== "" ? `#${p.id}` : p.getAttribute("data-testid") ?? p.tagName.toLowerCase(); })(),
    tool: (() => {
      // The room's outline, and how much of it the drawing's toolbar (14 px in from the canvas's top left) and its
      // coordinates (14 px in from its top right) stand over, within what the canvas shows.
      const canvas = q(".bp-canvas");
      const room = canvas === null ? null : canvas.querySelector("svg > g > rect[fill='none']");
      if (canvas === null || room === null) return null;
      const c = canvas.getBoundingClientRect();
      const r = room.getBoundingClientRect();
      const v = { left: Math.max(r.left, c.left), top: Math.max(r.top, c.top), right: Math.min(r.right, c.right), bottom: Math.min(r.bottom, c.bottom) };
      const floating = [...canvas.children].map((one) => one.getBoundingClientRect())
        .filter((f) => f.width > 0 && Math.abs(f.top - c.top - 14) < 2 && (Math.abs(f.left - c.left - 14) < 2 || Math.abs(c.right - f.right - 14) < 2));
      const overlap = floating.reduce((sum, f) => sum + Math.max(0, Math.min(v.right, f.right) - Math.max(v.left, f.left)) * Math.max(0, Math.min(v.bottom, f.bottom) - Math.max(v.top, f.top)), 0);
      return { roomTop: Math.round(r.top - c.top), roomBox: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], floating: floating.length, overlap: Math.round(overlap) };
    })(),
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

/** A finger, by touch events through the browser's own input (Chromium with touch, at a desk and a tablet window): a
 *  stroke up on each side pane, a stroke sideways on the tablet's top strip, and a stroke on an empty stretch of the
 *  drawing. Says what each moved. */
async function fingers(session, base) {
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    for (const [width, height] of [[1366, 650], [640, 700]]) {
      const size = `${String(width)}x${String(height)}`;
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true, timezoneId: "Europe/London", locale: "en-GB" });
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
      const stroke = async ([x, y], [dx, dy]) => {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        for (let step = 1; step <= 8; step += 1) {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * step) / 8, y: y + (dy * step) / 8 }] });
          await page.waitForTimeout(16);
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await page.waitForTimeout(500);
      };
      const state = () => page.evaluate(() => ({
        page: document.scrollingElement.scrollTop,
        left: [document.querySelector(".bp-left").scrollLeft, document.querySelector(".bp-left").scrollTop],
        right: document.querySelector(".bp-right").scrollTop, ...window.__fingers,
      }));
      const spot = async (selector, fx, fy) => {
        const found = await page.evaluate(([s, ax, ay]) => {
          const b = document.querySelector(s).getBoundingClientRect();
          const x = Math.round(b.left + b.width * ax); const y = Math.round(b.top + b.height * ay);
          const hit = document.elementFromPoint(x, y);
          const name = hit === null ? "nothing" : `${hit.tagName.toLowerCase()}${hit.className && typeof hit.className === "string" ? `.${hit.className.split(" ")[0]}` : ""} in ${hit.closest(".bp-left, .bp-right, .bp-canvas, .bp-status-bar, .bp-chrome")?.className.split(" ")[0] ?? "none"}`;
          return { at: [x, y], hit: name, page: [document.scrollingElement.scrollTop, document.scrollingElement.scrollHeight, innerHeight] };
        }, [selector, fx, fy]);
        session.say(`    finger ${size} ${selector} at ${JSON.stringify(found.at)}: ${found.hit}; page scrollTop/height/window ${JSON.stringify(found.page)}`);
        return found.at;
      };
      const said = [];
      const s0 = await state();
      if (width >= 900) {
        await stroke(await spot(".bp-left", 0.5, 0.7), [0, -120]);
        const s1 = await state(); said.push(`up on the left pane: it went ${String(s0.left[1])} -> ${String(s1.left[1])}, the page ${String(s0.page)} -> ${String(s1.page)}`);
      } else {
        await stroke(await spot(".bp-left", 0.6, 0.5), [-200, 0]);
        const s1 = await state(); said.push(`sideways on the top strip: it went ${String(s0.left[0])} -> ${String(s1.left[0])} across`);
      }
      const s2 = await state();
      await stroke(await spot(".bp-right", 0.5, 0.7), [0, -120]);
      const s3 = await state(); said.push(`up on the right pane: it went ${String(s2.right)} -> ${String(s3.right)}, the page ${String(s2.page)} -> ${String(s3.page)}`);
      await stroke(await spot(".bp-canvas", 0.06, 0.9), [0, -60]);
      const s4 = await state(); said.push(`on the drawing: ${String(s4.move - s3.move)} pointer moves and ${String(s4.cancel - s3.cancel)} cancels, the page ${String(s3.page)} -> ${String(s4.page)}`);
      session.say(`  finger ${size}: ${said.join("; ")}`);
      session.frames.push({ file: `finger-${size}`, finger: said });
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

  // The planner's own 2D mode, as staff, on a layout of twelve rounds (four in the Saloon).
  const saloon = { ...SALOON };
  for (const one of PLANNER) {
    const size = one.device ?? one.viewport.join("x");
    const name = `planner-2d-${one.room ?? "grand"}-${size}`;
    Object.assign(SALOON, one.room === "reception" ? RECEPTION : saloon);
    const where = one.room === undefined ? { objects: roundsOfTen(12, PLAN) } : { room: SALOON, objects: roundsOfTen(one.tables ?? 4, PLAN) };
    await session.open({ name, as: "staff", ...(one.device === undefined ? { viewport: one.viewport } : { device: one.device }), ...where }, async (shot) => {
      const { page } = shot;
      await page.getByRole("group", { name: "View mode", exact: true }).getByRole("button", { name: "2D", exact: true }).click();
      await page.locator(".bp-status-bar").waitFor({ state: "attached", timeout: 20000 });
      await page.waitForTimeout(600);
      const facts = await page.evaluate(MEASURE);
      session.say(`  ${name}: rows ${String(facts.rows)}; words ${String(facts.words)}, covered ${String(facts.covered.length)}; page ${String(facts.page.scrollHeight)}/${String(facts.page.innerHeight)}; room top ${String(facts.tool?.roomTop)}, under the toolbar or coordinates ${String(facts.tool?.overlap)} px²; root ${JSON.stringify(facts.boxes.root)}, bar ${JSON.stringify(facts.boxes.bar)}`);
      for (const covered of facts.covered) session.say(`    bar word covered: ${covered}`);
      await shot.take(name, { facts: { measured: facts } });
      const reach = await page.evaluate(LAST_CONTROLS);
      session.say(`    reach ${JSON.stringify(reach)}; the page's root sits in ${String(facts.rootParent)}`);
      session.frames.at(-1).reach = reach;
      await page.evaluate((rule) => { const style = document.createElement("style"); style.id = "unscoped-rule"; style.textContent = rule; document.head.append(style); }, UNSCOPED);
      const unscoped = await page.evaluate(MEASURE);
      await page.evaluate(() => { document.getElementById("unscoped-rule")?.remove(); });
      session.say(`    without the scope: rows ${String(unscoped.rows)}; covered ${String(unscoped.covered.length)}; room top ${String(unscoped.tool?.roomTop)}, under the toolbar or coordinates ${String(unscoped.tool?.overlap)} px²`);
      session.frames.at(-1).unscoped = { rows: unscoped.rows, covered: unscoped.covered.length, tool: unscoped.tool };
    });
  }
  Object.assign(SALOON, saloon);
});
