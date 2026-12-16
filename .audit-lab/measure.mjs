// Audit lab: what a keyboard, a voice and a small window meet on the staff pages, measured in Chromium on the
// stack .audit-lab/stack.sh started. With the working directory at packages/web:
//   node measure.mjs setup <out>                    the made-up data the pages need, made through the API
//   node measure.mjs pages <label> <sizes> <out>    every page at every size named (comma list of 1366x641,
//                                                   1536x704, 1920x953, phone390x844); one JSON line a load
// Each load records: the rule engine's findings (WCAG A/AA and best practice, node counts and targets); every
// control's name as Chromium's accessibility tree gives it beside the words it shows; a walk of 30 Tab presses
// (where focus goes, whether it shows, whether anything covers it); the first-visit Diary panel's boxes and
// ring; the home page's rooms rail under the arrow keys; the API's answers of 400 and over; the page's
// first-level headings and main landmarks; and, at 1366 x 641 and on the phone, a screenshot of the whole page.
// Only Tab and arrow keys are pressed; no form is sent. Requests to any host but this runner are refused.
// People are made from the seed's first coordinator, with the role each page needs; no address is written.
import { createRequire } from "node:module";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function need(name) {
  const value = process.env[name];
  if (value === undefined || value === "") { console.log(`measure | FAILED | ${name} is not set`); process.exit(2); }
  return value;
}
const API = need("E2E_API_URL");
const BASE = need("E2E_BASE_URL");
const VENUE = need("E2E_VENUE_ID");
const GRAND_HALL = need("E2E_SPACE_ID");
const FIRST = need("LAB_FIRST_ID");
const DATABASE_URL = need("LAB_DATABASE_URL");
const API_DIR = need("LAB_API_DIR");
const ENGINE = need("LAB_RULE_ENGINE");
const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const PHONE_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const SIZES = {
  "1366x641": { width: 1366, height: 641, phone: false },
  "1536x704": { width: 1536, height: 704, phone: false },
  "1920x953": { width: 1920, height: 953, phone: false },
  "phone390x844": { width: 390, height: 844, phone: true },
};
const SHOT_SIZES = new Set(["1366x641", "phone390x844"]);

const [mode, ...rest] = process.argv.slice(2);
const require = createRequire(join(process.cwd(), "package.json"));
const { chromium } = require("@playwright/test");
const { Pool } = createRequire(join(API_DIR, "package.json"))("pg");

// ------------------------------------------------------------------------------------------------ people
const pool = new Pool({ connectionString: DATABASE_URL, max: 1, application_name: "page-check-measure" });
const row = (await pool.query("select id, email, name, role, venue_id from users where id = $1", [FIRST])).rows[0];
await pool.end();
if (row === undefined) { console.log(`measure | FAILED | no user ${FIRST}`); process.exit(1); }
function person(role, platformRole = "none") {
  return { id: row.id, email: row.email, name: row.name, role, platformRole, venueId: row.venue_id };
}
const PEOPLE = {
  admin: person("admin"), manager: person("manager"), sales: person("sales"), hallkeeper: person("hallkeeper"),
  staff: person("staff"), platform: person("admin", "admin"),
};
const tokenOf = (who) => JSON.stringify({ id: who.id, email: who.email, role: who.role, platformRole: who.platformRole, venueId: who.venueId });

async function api(who, method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${tokenOf(who)}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  return { status: response.status, data: response.ok ? JSON.parse(text).data : text.slice(0, 200) };
}

// ------------------------------------------------------------------------------------------------ setup
if (mode === "setup") {
  const out = rest[0];
  mkdirSync(out, { recursive: true });
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const made = { opportunities: [], configurationId: null, problems: [] };
  const deals = [
    ["Autumn wedding (made up)", { eventType: "wedding", preferredDate: day(100), guestCount: 120, estimatedValueMinor: 1_200_000, nextAction: "Send the proposal", nextActionDueAt: new Date(Date.now() + 3_600_000).toISOString() }],
    ["Annual conference (made up)", { eventType: "conference", preferredDate: day(80), guestCount: 200, estimatedValueMinor: 900_000, nextAction: "Chase the decision", nextActionDueAt: new Date(Date.now() - 86_400_000).toISOString() }],
    ["Charity gala (made up)", { eventType: "gala", preferredDate: day(400), guestCount: 250, estimatedValueMinor: 1_500_000, nextAction: "Confirm the tasting", nextActionDueAt: new Date(Date.now() + 3 * 86_400_000).toISOString() }],
    ["Summer party (made up)", { eventType: "party", preferredDate: null, guestCount: 90 }],
  ];
  for (const [title, extra] of deals) {
    const answer = await api(PEOPLE.admin, "POST", "/opportunities", { venueId: VENUE, title, ...extra });
    if (answer.status >= 300) made.problems.push(`POST /opportunities ${String(answer.status)}: ${String(answer.data)}`);
    else made.opportunities.push(title);
  }
  const layout = await api(PEOPLE.admin, "POST", "/configurations", { spaceId: GRAND_HALL, venueId: VENUE, name: "Dinner layout (made up)", layoutStyle: "dinner-rounds" });
  if (layout.status >= 300) made.problems.push(`POST /configurations ${String(layout.status)}: ${String(layout.data)}`);
  else {
    made.configurationId = layout.data.id;
    const objects = Array.from({ length: 6 }, (_, index) => ({ assetDefinitionId: ROUND_TABLE, positionX: index * 3, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: index }));
    const placed = await api(PEOPLE.admin, "POST", `/configurations/${layout.data.id}/objects/batch`, { expectedRevision: layout.data.revision, objects });
    if (placed.status >= 300) made.problems.push(`objects batch ${String(placed.status)}: ${String(placed.data)}`);
  }
  writeFileSync(join(out, "fixtures.json"), JSON.stringify(made, null, 1));
  console.log(`measure | setup | ${String(made.opportunities.length)} deals, layout ${made.configurationId === null ? "not made" : "made"}; problems: ${made.problems.join(" / ") || "none"}`);
  process.exit(0);
}
if (mode !== "pages") { console.log("usage: node measure.mjs setup <out> | pages <label> <sizes> <out>"); process.exit(2); }

const [label, sizeList, out] = rest;
const fixtures = JSON.parse(readFileSync(join(out, "fixtures.json"), "utf8"));
const views = (who, list) => list.map((view) => ({ who, id: `dashboard-${view}`, path: `/dashboard?view=${view}` }));
const PAGES = [
  ...views("admin", ["enquiries", "pipeline", "proposals", "pricing", "analytics", "reviews", "search", "loadouts", "rota", "settings", "team", "inventory"]),
  { who: "admin", id: "diary-week", path: "/diary", firstVisit: true },
  { who: "admin", id: "event-architect", path: "/event-architect" },
  { who: "admin", id: "dayboard", path: "/hallkeeper/today" },
  { who: "admin", id: "rooms", path: "/hallkeeper/rooms" },
  ...(fixtures.configurationId === null ? [] : [{ who: "hallkeeper", id: "sheet", path: `/hallkeeper/${fixtures.configurationId}` }]),
  { who: "sales", id: "diary-week", path: "/diary", firstVisit: true },
  ...views("sales", ["enquiries"]),
  { who: "hallkeeper", id: "dayboard", path: "/hallkeeper/today" },
  { who: "hallkeeper", id: "diary-week", path: "/diary", firstVisit: true },
  ...views("platform", ["admin", "stuckWork", "onboarding"]),
  { who: "visitor", id: "home", path: "/" },
  { who: "visitor", id: "fresh", path: "/fresh" },
  { who: "nobody", id: "dashboard", path: "/dashboard" },
];
const sizes = sizeList.split(",").map((name) => ({ name, ...SIZES[name] }));
if (sizes.some((size) => size.width === undefined)) { console.log(`measure | FAILED | unknown size in ${sizeList}`); process.exit(2); }
const dir = join(out, label);
mkdirSync(join(dir, "shots"), { recursive: true });
const RESULTS = join(dir, "results.jsonl");
const ENGINE_SOURCE = readFileSync(ENGINE, "utf8");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;
const normPath = (url) => { try { const u = new URL(url); return u.pathname.replace(UUID, ":id"); } catch { return String(url).slice(0, 120); } };

const browser = await chromium.launch({ args: ["--disable-gpu", "--disable-webgl", "--disable-webgl2", "--disable-features=WebGPU"] });
console.log(`measure | ${label} | ${String(PAGES.length)} pages x ${String(sizes.length)} sizes, Chromium ${browser.version()}`);
const began = Date.now();
let loads = 0;
try {
  for (const page of PAGES) for (const size of sizes) {
    const record = await measureOne(page, size).catch((error) => ({ who: page.who, pageId: page.id, size: size.name, failed: String(error?.message ?? error).slice(0, 300) }));
    appendFileSync(RESULTS, `${JSON.stringify(record)}\n`);
    loads += 1;
    console.log(`measure | ${label} | ${page.who} ${page.id} ${size.name} | ${record.failed ?? `engine ${String(record.engine?.length ?? "?")} rules, names ${String(record.names?.notContained ?? "?")}/${String(record.names?.checked ?? "?")} drop their words, focus hidden ${String(record.keyboard?.covered ?? "?")}, ${String(record.ms)} ms`}`);
  }
} finally {
  await browser.close();
}
console.log(`measure | ${label} | done: ${String(loads)} loads in ${String(Math.round((Date.now() - began) / 1000))} s`);
process.exit(0);

// ------------------------------------------------------------------------------------------------ one load
async function measureOne(pageSpec, size) {
  const t0 = Date.now();
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height }, deviceScaleFactor: 1, isMobile: size.phone, hasTouch: size.phone,
    ...(size.phone ? { userAgent: PHONE_UA } : {}), locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block",
  });
  await context.route((url) => (url.protocol === "http:" || url.protocol === "https:") && !LOCAL_HOSTS.has(url.hostname), (route) => route.abort("blockedbyclient").catch(() => undefined));
  const who = pageSpec.who;
  if (who !== "visitor") {
    const seed = who === "nobody" ? null : PEOPLE[who];
    await context.addInitScript((user) => { Object.assign(window, { __OMNITWIN_E2E__: true, __OMNITWIN_E2E_LIVE__: true, __OMNITWIN_SEED_USER__: user }); }, seed);
  }
  const record = { who, pageId: pageSpec.id, size: size.name, label, at: new Date().toISOString(), apiErrors: [], pageErrors: [] };
  const tab = await context.newPage();
  const inflight = new Set();
  tab.on("request", (request) => { if (request.url().startsWith(API)) inflight.add(request); });
  tab.on("requestfinished", (request) => { inflight.delete(request); });
  tab.on("requestfailed", (request) => { inflight.delete(request); });
  tab.on("response", (response) => {
    if (response.url().startsWith(API) && response.status() >= 400) record.apiErrors.push(`${response.request().method()} ${normPath(response.url())} ${String(response.status())}`);
  });
  tab.on("pageerror", (error) => { record.pageErrors.push(String(error.message).split("\n")[0].slice(0, 200)); });
  try {
    await tab.goto(`${BASE}${pageSpec.path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    // Settled: no API request in flight for 1.2 s and no working state on show, at most 20 s.
    const settle = Date.now(); let quiet = Date.now();
    while (Date.now() - settle < 20_000) {
      await tab.waitForTimeout(300);
      if (inflight.size > 0) { quiet = Date.now(); continue; }
      const busy = await tab.evaluate(() => [...document.querySelectorAll("[data-activity-indicator], [aria-busy='true']")]
        .some((el) => el.checkVisibility() && el.getBoundingClientRect().width > 0)).catch(() => true);
      if (!busy && Date.now() - quiet >= 1200) break;
    }
    record.settleMs = Date.now() - settle;
    await tab.evaluate(() => document.fonts?.ready).catch(() => undefined);
    record.final = new URL(tab.url()).pathname;
    record.structure = await tab.evaluate(() => ({
      h1: [...document.querySelectorAll("h1")].filter((h) => !h.closest("[hidden]")).map((h) => h.textContent.trim().slice(0, 60)),
      main: document.querySelectorAll("main, [role='main']").length,
      scrollPaddingTop: document.documentElement.style.scrollPaddingTop || null,
    }));
    if (pageSpec.firstVisit) record.welcome = await welcomeBoxes(tab, "on opening");
    if (SHOT_SIZES.has(size.name)) {
      const shot = `${who}__${pageSpec.id}__${size.name}.png`;
      await tab.screenshot({ path: join(dir, "shots", shot), fullPage: true, timeout: 30_000 }).catch(() => undefined);
      if (pageSpec.firstVisit) await tab.screenshot({ path: join(dir, "shots", `${who}__${pageSpec.id}__${size.name}__window.png`), timeout: 30_000 }).catch(() => undefined);
    }
    record.engine = await runEngine(tab);
    record.names = await namesBesideWords(context, tab);
    record.keyboard = await tabWalk(tab);
    if (pageSpec.firstVisit) record.welcomeAfterTab = await welcomeBoxes(tab, "after Tab");
    if (pageSpec.id === "home") record.rail = await railByKeyboard(tab);
  } finally {
    record.ms = Date.now() - t0;
    await context.close().catch(() => undefined);
  }
  return record;
}

async function runEngine(tab) {
  await tab.addScriptTag({ content: ENGINE_SOURCE });
  return tab.evaluate(async () => {
    const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa", "best-practice"];
    const result = await window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
    return result.violations.map((rule) => ({ id: rule.id, nodes: rule.nodes.length, targets: rule.nodes.slice(0, 6).map((node) => node.target.join(" ").slice(0, 140)) }));
  });
}

/** Every control's name from Chromium's accessibility tree, beside the words it shows on the screen. */
async function namesBesideWords(context, tab) {
  const shown = await tab.evaluate(() => {
    const selector = "button, a[href], summary, [role='button'], [role='tab'], [role='link'], [role='menuitem'], [role='option'], input[type='checkbox'], input[type='radio']";
    const onScreen = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().height > 1;
    // The words a control shows, as written in the page (a sheet that sets them in capitals does not change
    // what is read out), and whether any of them is drawn in capitals.
    const words = (el) => {
      const parts = [];
      let caps = false;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const parent = walker.currentNode.parentElement;
        if (parent === null || parent.closest("kbd, [hidden]") !== null || !onScreen(parent)) continue;
        if (walker.currentNode.nodeValue.trim() !== "" && getComputedStyle(parent).textTransform === "uppercase") caps = true;
        parts.push(walker.currentNode.nodeValue);
      }
      return { text: parts.join(" ").replace(/\s+/gu, " ").trim(), caps };
    };
    const controls = [...document.querySelectorAll(selector)].filter(onScreen).slice(0, 400);
    return controls.map((el, index) => {
      el.setAttribute("data-page-check", String(index));
      const shown = words(el);
      return { index, tag: el.tagName.toLowerCase(), cls: (el.getAttribute("class") ?? "").split(/\s+/u)[0] ?? "", shows: shown.text, caps: shown.caps };
    });
  });
  const cdp = await context.newCDPSession(tab);
  await cdp.send("DOM.enable");
  await cdp.send("Accessibility.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
  const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: "[data-page-check]" });
  const letters = (text) => text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  let notContained = 0; let notFirst = 0; let checked = 0;
  const examples = [];
  // Every control's whole name and description as Chromium's tree gives them, longest name first.
  const all = [];
  for (const [position, nodeId] of nodeIds.entries()) {
    const item = shown[position];
    if (item === undefined) continue;
    const tree = await cdp.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false }).catch(() => null);
    const node = tree?.nodes?.[0];
    const name = String(node?.name?.value ?? "");
    const description = String(node?.description?.value ?? "");
    all.push({ el: `${item.tag}.${item.cls}`, role: String(node?.role?.value ?? ""), name, length: name.length, description, shows: item.shows, caps: item.caps });
    if (item.shows === "") continue;
    checked += 1;
    const a = letters(item.shows); const b = letters(name);
    const contained = b.includes(a); const first = b.startsWith(a);
    if (!contained) notContained += 1;
    if (!first) notFirst += 1;
    if ((!contained || !first) && examples.length < 12) examples.push({ el: `${item.tag}.${item.cls}`, shows: item.shows.slice(0, 80), named: name.slice(0, 120), contained, first });
  }
  await cdp.detach().catch(() => undefined);
  all.sort((a, b) => b.length - a.length);
  return { checked, notContained, notFirst, examples, all };
}

/** 30 presses of Tab: where focus goes, whether it shows, and whether anything covers it. */
async function tabWalk(tab) {
  await tab.evaluate(() => { window.scrollTo({ left: 0, top: 0, behavior: "instant" }); });
  const stops = [];
  for (let press = 0; press < 30; press += 1) {
    await tab.keyboard.press("Tab");
    // Wait for the page to stop scrolling the focused control into view.
    let last = -1;
    for (let wait = 0; wait < 12; wait += 1) {
      await tab.waitForTimeout(50);
      const y = await tab.evaluate(() => window.scrollY + window.scrollX * 1e6).catch(() => 0);
      if (y === last) break;
      last = y;
    }
    stops.push(await tab.evaluate(() => {
      const el = document.activeElement;
      if (el === null || el === document.body || el === document.documentElement) return { body: true };
      const rings = (node) => {
        if (node === null) return false;
        const style = getComputedStyle(node);
        const outline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0 && !/rgba\([^)]*,\s*0\)/u.test(style.outlineColor);
        return outline || style.boxShadow !== "none";
      };
      const r = el.getBoundingClientRect();
      const inView = r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      let coveredBy = null;
      if (inView) {
        for (const y of [r.top + Math.min(4, r.height / 2), r.top + r.height / 2]) {
          const hit = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, y)));
          if (hit !== null && !(hit === el || el.contains(hit) || hit.contains(el) || (el.labels && [...el.labels].some((label) => label.contains(hit))))) {
            coveredBy = `${hit.tagName.toLowerCase()}.${(hit.getAttribute("class") ?? "").split(/\s+/u)[0] ?? ""}`;
            break;
          }
        }
      }
      const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/gu, " ").slice(0, 50);
      const kind = el.tagName === "INPUT" ? `input:${el.type}` : el.tagName.toLowerCase();
      return { kind, name, ring: rings(el), ringAround: rings(el.closest("label, .team-role")), inView, coveredBy, top: Math.round(r.top), height: Math.round(r.height) };
    }).catch(() => ({ failed: true })));
  }
  const focused = stops.filter((stop) => stop.kind !== undefined);
  return {
    stops,
    covered: focused.filter((stop) => stop.coveredBy !== null).length,
    noRing: focused.filter((stop) => !stop.ring && !stop.ringAround).length,
    dateTimeNoRing: focused.filter((stop) => /^input:(date|time|datetime-local|month|week)$/u.test(stop.kind) && !stop.ring).length,
    radioNoRing: focused.filter((stop) => stop.kind === "input:radio" && !stop.ring && !stop.ringAround).length,
  };
}

/** The first-visit Diary panel: where its button is, whether the window shows all of it, and its ring. */
async function welcomeBoxes(tab, when) {
  return tab.evaluate((moment) => {
    const panel = document.querySelector(".diary-welcome");
    if (panel === null) return { when: moment, open: false };
    const button = panel.querySelector(":scope > .diary-button");
    const box = (el) => { if (el === null) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
    const style = button === null ? null : getComputedStyle(button);
    return {
      when: moment, open: true, window: { width: innerWidth, height: innerHeight }, panel: box(panel), button: box(button),
      buttonInWindow: button !== null && button.getBoundingClientRect().top >= 0 && button.getBoundingClientRect().bottom <= innerHeight,
      buttonFocused: document.activeElement === button,
      ring: style === null ? null : { outline: `${style.outlineStyle} ${style.outlineWidth}`, shadow: style.boxShadow !== "none" },
    };
  }, when);
}

/** The home page's rooms rail: can the keyboard stop on it, and do the arrow keys scroll it. */
async function railByKeyboard(tab) {
  const before = await tab.evaluate(() => {
    const rail = document.querySelector(".rooms__track");
    if (rail === null) return null;
    rail.focus();
    return { focusable: document.activeElement === rail, scrollable: rail.scrollWidth > rail.clientWidth + 1, left: rail.scrollLeft };
  });
  if (before === null) return { present: false };
  for (let press = 0; press < 4; press += 1) await tab.keyboard.press("ArrowRight");
  await tab.waitForTimeout(600);
  const after = await tab.evaluate(() => document.querySelector(".rooms__track")?.scrollLeft ?? 0);
  return { present: true, ...before, movedBy: Math.round(after - before.left) };
}
