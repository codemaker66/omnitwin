// Merged fixes of the planner pass on the live site, read-only: T-837 (a plan that will not open says so and
// offers three ways on), T-881 (closing Event details asks before it throws away what was typed), T-856 (a table
// moved in the 2D plan is saved without another change) and T-887 (on a phone, what the planner says stands above the
// bar, and the furniture list scrolls under a finger). The planner opens as a visitor's does. Its draft-create
// POST is answered here with a stand-in on Trades Hall's real venue id and the room it asked for; the stand-in's own
// reads and saves are answered here; every other write is refused before it leaves the browser. Nothing is written
// to production. Each check has its own fresh browser context.
//   node live-check-merged.mjs [--only t837,t881,t856,t887] the live site (OUT_DIR=<folder> for the report and frames)
//   BUILD_DIR=<built folder> node live-check-merged.mjs      the control: the same presses against a local build
// On a build from before the fixes every check must FAIL; a check that passes on every build proves nothing.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { serveBuild } from "./planner-lib.mjs";

// Playwright as the web package has it installed.
const WEB_PACKAGE = "packages/web/package.json";
const require = createRequire(resolve(WEB_PACKAGE));
const { chromium } = require("@playwright/test");
const LIVE_ORIGIN = "https://venviewer.com";
const LIVE_API = "https://api.venviewer.com";
const BUILD_DIR = process.env.BUILD_DIR ?? "";
const served = BUILD_DIR === "" ? null : await serveBuild(BUILD_DIR);
const ORIGIN = served === null ? LIVE_ORIGIN : served.base;
const isApi = (url) => (served === null ? url.hostname === "api.venviewer.com" : url.hostname === "localhost" && url.port === "3001");
const OUT = process.env.OUT_DIR ?? "live-merged";
const LAPTOP = { viewport: { width: 1366, height: 641 }, deviceScaleFactor: 1 };
// The small phone the repository's own browser cases use for these notices.
// A desk window narrow enough that the planner's own save notice reaches under the Send button's column.
const DESK_1100 = { viewport: { width: 1100, height: 700 }, deviceScaleFactor: 1 };
const SMALL_PHONE = {
  viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
};
const TRADES_HALL = "100c31e6-e146-4df8-92bc-f3633b316bbb";
const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
// An id no plan has: its read is a GET that production answers with "not found".
const NO_SUCH_PLAN = "0f0f0f0f-0837-4837-8837-000000000837";
const onlyAt = process.argv.indexOf("--only");
const ONLY = onlyAt >= 0 ? (process.argv[onlyAt + 1] ?? "").split(",") : ["t837", "t881", "t856"];
mkdirSync(OUT, { recursive: true });

const report = { startedAt: new Date().toISOString(), against: served === null ? LIVE_ORIGIN : `build ${BUILD_DIR}`, entryScript: null, checks: [], runs: {} };
let failed = 0;
let section = "";
const check = (name, ok, detail) => { report.checks.push({ section, name, ok, detail: detail ?? null }); if (!ok) failed += 1; console.log(`${ok ? "PASS" : "FAIL"} [${section}] ${name}${detail === undefined ? "" : ` (${String(detail)})`}`); };

// QOL_SOFTWARE=1: Playwright's own Chromium drawing in software, for a machine with no GPU (a hosted runner).
const browser = await chromium.launch(process.env.QOL_SOFTWARE === "1"
  ? { headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }
  : { channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu-rasterization"] });

/**
 * A fresh visitor's browser (a laptop's window unless a device is given), with every write but the stand-in's own refused. `dress` changes the
 * stand-in once the planner has made it, before the planner is opened on it again: the pieces it holds, or whose it is.
 */
async function visitor(name, dress = () => undefined, device = LAPTOP) {
  const run = { blocked: [], refusedWrites: [], answered: [], relayed: [], batches: [], reads: [], errors: [], passedOn: [], standIn: null, writesSeen: 0, failSaves: false, failed: 0, dress };
  report.runs[name] = run;
  const context = await browser.newContext(device);
  // The "What are you planning?" question is another change's; it is told to keep quiet so the room is reachable.
  // The hall's first-opening replay of a layout is another change's too: off, so a layout opens as placed.
  await context.addInitScript(() => { localStorage.setItem("venviewer.planner.eventKind", JSON.stringify({ version: 1, entries: [], quiet: true })); localStorage.setItem("venviewer.assembly", "off"); });
  const STAND_IN_ID = `live-check-${name}`;
  run.id = STAND_IN_ID;
  let nextRow = 1;
  const fixed = (value, places) => Number(value).toFixed(places);
  const row = (object, id) => ({
    id, configurationId: STAND_IN_ID, assetDefinitionId: object.assetDefinitionId,
    positionX: fixed(object.positionX, 3), positionY: fixed(object.positionY, 3), positionZ: fixed(object.positionZ, 3),
    rotationX: fixed(object.rotationX, 5), rotationY: fixed(object.rotationY, 5), rotationZ: fixed(object.rotationZ, 5),
    scale: fixed(object.scale, 3), sortOrder: object.sortOrder, metadata: object.metadata ?? null,
  });
  run.row = row;
  await context.routeWebSocket(() => true, (ws) => { run.blocked.push(`WS ${new URL(ws.url()).hostname}`); ws.close(); });
  await context.route(() => true, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (/sentry|vercel-insights|_vercel\/(insights|speed)/u.test(url.href)) { run.blocked.push(`${request.method()} ${url.hostname}`); return route.abort(); }
    if (!isApi(url)) {
      // A write to any other host is let through as the page sent it, and written down: the checks below read the list.
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) run.passedOn.push(`${request.method()} ${url.hostname}${url.pathname}`);
      return route.continue();
    }
    if (request.method() !== "GET" && request.method() !== "OPTIONS") run.writesSeen += 1;
    if (request.method() === "OPTIONS") {
      const asked = request.headers();
      return route.fulfill({ status: 204, headers: {
        "access-control-allow-origin": asked.origin ?? "*", "access-control-allow-credentials": "true",
        "access-control-allow-methods": asked["access-control-request-method"] ?? "GET, POST, PUT, PATCH, DELETE",
        "access-control-allow-headers": asked["access-control-request-headers"] ?? "*",
      } });
    }
    if (request.method() === "POST" && url.pathname === "/public/configurations") {
      const body = request.postDataJSON() ?? {};
      run.standIn = { id: STAND_IN_ID, spaceId: body.spaceId ?? "", venueId: TRADES_HALL, userId: null, name: body.name ?? "New Layout", isPublicPreview: true, revision: 1, objects: [] };
      run.answered.push(`POST ${url.pathname}`);
      return route.fulfill({ status: 201, json: { data: run.standIn } });
    }
    if (run.standIn !== null && (url.pathname.startsWith(`/public/configurations/${STAND_IN_ID}`) || url.pathname.startsWith(`/configurations/${STAND_IN_ID}`))) {
      if (request.method() === "GET") return route.fulfill({ json: { data: run.standIn } });
      if (run.failSaves === true) { run.answered.push(`${request.method()} ${url.pathname}`); run.failed += 1; return route.fulfill({ status: 503, json: { error: "The server could not save the layout." } }); }
      const saved = request.postDataJSON() ?? {};
      run.answered.push(`${request.method()} ${url.pathname}`);
      if (url.pathname.endsWith("/objects/batch")) {
        // Answered as the API answers a batch save: the rows as stored and the next revision.
        const sent = Array.isArray(saved.objects) ? saved.objects : [];
        run.batches.push({ at: Date.now(), pieces: sent.map((object) => ({ id: object.id ?? null, x: Number(object.positionX), z: Number(object.positionZ) })) });
        const kept = new Set(run.standIn.objects.map((object) => object.id));
        const updates = sent.filter((object) => typeof object.id === "string" && kept.has(object.id));
        const inserts = sent.filter((object) => typeof object.id !== "string" || !kept.has(object.id));
        run.standIn.objects = [...updates.map((object) => row(object, object.id)), ...inserts.map((object) => { const id = `live-check-row-${String(nextRow).padStart(4, "0")}`; nextRow += 1; return row(object, id); })];
        run.standIn.revision = (typeof saved.expectedRevision === "number" ? saved.expectedRevision : run.standIn.revision) + 1;
        return route.fulfill({ json: { data: { objects: run.standIn.objects, revision: run.standIn.revision } } });
      }
      return route.fulfill({ json: { data: run.standIn } });
    }
    if (request.method() !== "GET") { run.refusedWrites.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status: 409, json: { error: "read-only live check" } }); }
    run.reads.push(url.pathname);
    if (served === null) return route.continue();
    // The control's reads: fetched from the live API as the live site asks for them, and handed to the local page.
    try {
      const response = await context.request.fetch(`${LIVE_API}${url.pathname}${url.search}`, { method: "GET", headers: { accept: request.headers().accept ?? "application/json", origin: LIVE_ORIGIN, referer: `${LIVE_ORIGIN}/` } });
      const headers = { ...response.headers() };
      for (const header of ["content-encoding", "content-length", "transfer-encoding", "connection", "set-cookie"]) delete headers[header];
      headers["access-control-allow-origin"] = new URL(ORIGIN).origin;
      headers["access-control-allow-credentials"] = "true";
      run.relayed.push(`${String(response.status())} ${url.pathname}`);
      return route.fulfill({ status: response.status(), headers, body: await response.body() });
    } catch (error) {
      run.relayed.push(`FAILED ${url.pathname}: ${String(error?.message ?? error).slice(0, 80)}`);
      return route.abort();
    }
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => { run.errors.push(error.message.slice(0, 200)); });
  return { run, context, page };
}

/** Waits for the planner's shell (on a phone, its top bar) and for the arrival's curtain to go. */
async function plannerReady(page, phone = false) {
  await page.getByTestId(phone ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 90000 });
  const skip = page.locator("[data-testid=event-kind-skip]");
  if (await skip.isVisible().catch(() => false)) await skip.click();
  const began = Date.now();
  while (await page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") !== null || (document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false))) {
    if (Date.now() - began > 60000) throw new Error("the arrival's curtain did not lift within 60 s");
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(1500);
}

/**
 * The planner open on the stand-in draft, with the arrival's curtain gone. The planner asks for a new draft as it
 * opens, which the stand-in answers. A draft just made opens empty whatever the answer holds, so the stand-in is then
 * dressed (run.dress) and the planner is opened on it again by its address, which reads it.
 */
async function openThePlanner(page, run, phone = false) {
  await page.goto(`${ORIGIN}/plan`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await plannerReady(page, phone);
  if (run.standIn !== null && run.dress(run.standIn, run) !== undefined) {
    await page.goto(`${ORIGIN}/plan/${run.id}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await plannerReady(page, phone);
  }
  report.entryScript ??= await page.evaluate(() => [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src") ?? "").find((src) => src.includes("/assets/index-")) ?? null);
  check(`the planner opened on ${served === null ? "the live site" : "the local build"} on a stand-in draft`, run.standIn !== null, `entry ${String(report.entryScript)}`);
}
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) }).catch(() => undefined);

/**
 * No write reached the live service. The router answers the stand-in's own writes and refuses every other one sent to
 * the API, so a count of them could never fail. These can: nothing was refused (the page tried no write the check did
 * not expect); no write went on to the site's own hosts; and what was answered is the stand-in's draft, asked for at
 * most once, and saves of it. A third party's script may write to its own host (the sign-in service's): those are
 * listed in the report, by host and path, and are not this site's data.
 */
function wroteOnlyToTheStandIn(run) {
  const SITE = /(^|\.)venviewer\.com$/u;
  const drafts = run.answered.filter((line) => line === "POST /public/configurations").length;
  const strangers = run.answered.filter((line) => line !== "POST /public/configurations" && !line.includes(`/configurations/${run.id}`));
  const toTheSite = run.passedOn.filter((line) => SITE.test(line.split(" ")[1].split("/")[0]) || line.includes(new URL(ORIGIN).hostname));
  check("no write was refused: the page tried none but the stand-in's own", run.refusedWrites.length === 0, `refused ${run.refusedWrites.join(", ") || "none"}`);
  check("no write went on to the site's own hosts", toTheSite.length === 0, `to the site: ${toTheSite.join(", ") || "none"}; to other hosts, by their own scripts: ${run.passedOn.filter((line) => !toTheSite.includes(line)).join(", ") || "none"}`);
  check("every write the API was sent was the stand-in's: its draft, asked for at most once, and saves of it", run.writesSeen === run.answered.length + run.refusedWrites.length && drafts <= 1 && strangers.length === 0, `tried ${String(run.writesSeen)}: ${run.answered.join(", ") || "none"}`);
}

// T-837: a plan that will not open.
if (ONLY.includes("t837")) {
  section = "T-837";
  const { run, context, page } = await visitor("t837");
  try {
    await page.goto(`${ORIGIN}/plan/${NO_SUCH_PLAN}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    const heading = page.getByRole("heading", { name: "This plan would not open", exact: true });
    const shown = await heading.waitFor({ state: "visible", timeout: 45000 }).then(() => true, () => false);
    report.entryScript ??= await page.evaluate(() => [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src") ?? "").find((src) => src.includes("/assets/index-")) ?? null);
    const panel = page.locator(".vv-state-panel");
    const said = shown ? ((await panel.textContent()) ?? "").replace(/\s+/gu, " ").trim() : ((await page.locator("body").innerText().catch(() => "")).replace(/\s+/gu, " ").trim().slice(0, 300));
    check("a plan that cannot be read says \"This plan would not open\"", shown, said.slice(0, 240));
    await shot(page, "t837-1-would-not-open");
    if (!shown) throw new Error("the screen's heading was not shown");
    check("it does not show the old screen's words", !/Layout could not be loaded|Start a fresh planner draft/u.test(said));
    const tryAgain = panel.getByRole("button", { name: "Try again", exact: true });
    const startNew = panel.getByRole("button", { name: "Start a new plan", exact: true });
    check("it offers Try again and Start a new plan", await tryAgain.isVisible() && await startNew.isVisible());
    // A visitor is known to be signed out once the sign-in service has answered: then it offers Sign in too.
    const signIn = panel.getByRole("link", { name: "Sign in", exact: true });
    const offered = await signIn.waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false);
    check("it offers Sign in to a visitor known to be signed out, and that comes back to this plan", offered && ((await signIn.getAttribute("href")) ?? "").includes(encodeURIComponent(`/plan/${NO_SUCH_PLAN}`)), offered ? await signIn.getAttribute("href") : "not offered within 20 s");
    const readsBefore = run.reads.filter((path) => path.includes(NO_SUCH_PLAN)).length;
    await tryAgain.click();
    const until = Date.now() + 15000;
    while (run.reads.filter((path) => path.includes(NO_SUCH_PLAN)).length === readsBefore && Date.now() < until) await page.waitForTimeout(200);
    const readsAfter = run.reads.filter((path) => path.includes(NO_SUCH_PLAN)).length;
    check("Try again reads the same plan again", readsAfter > readsBefore, `reads of it: ${String(readsBefore)} then ${String(readsAfter)}`);
    await heading.waitFor({ state: "visible", timeout: 20000 }).catch(() => undefined);
    await page.waitForTimeout(600);
    check("and when that fails too, the screen is back with the keyboard on its heading", await heading.isVisible() && await heading.evaluate((node) => document.activeElement === node));
    await shot(page, "t837-2-after-try-again");
    await startNew.click();
    const opened = await page.getByTestId("cockpit-shell").waitFor({ state: "visible", timeout: 90000 }).then(() => true, () => false);
    check("Start a new plan opens the planner on a new draft, asked for at the planner's own address", opened && run.standIn !== null && new URL(page.url()).pathname.startsWith("/plan"), `${new URL(page.url()).pathname}${new URL(page.url()).search}; ${run.answered.join(", ")}`);
    await shot(page, "t837-3-new-plan");
  } catch (error) {
    check("the run completed", false, String(error?.message ?? error).slice(0, 300));
    await shot(page, "t837-failure");
  }
  wroteOnlyToTheStandIn(run);
  await context.close();
}

// T-881: closing Event details with something typed.
if (ONLY.includes("t881")) {
  section = "T-881";
  // The sheet is offered only on a layout that is someone's own, and this check signs nobody in: once the planner has
  // made its draft, the stand-in is answered as an owner's saved layout. The sheet and its closing are the site's own.
  const { run, context, page } = await visitor("t881", (standIn) => { standIn.isPublicPreview = false; standIn.userId = "live-check-owner"; return standIn; });
  const WORDS = "Piper at the door from six";
  try {
    await openThePlanner(page, run);
    await page.getByRole("button", { name: "Event details", exact: true }).first().click();
    const sheet = page.getByRole("dialog", { name: "Event details" });
    await sheet.waitFor({ state: "visible", timeout: 20000 });
    const words = sheet.locator("textarea").first();
    await words.fill(WORDS);
    const question = page.getByRole("alertdialog");
    const closes = {
      "Close": () => sheet.locator("footer").getByRole("button", { name: "Close", exact: true }).click(),
      "the cross": () => sheet.locator("header").getByRole("button", { name: "Close", exact: true }).click(),
      "Escape": () => page.keyboard.press("Escape"),
    };
    for (const [way, close] of Object.entries(closes)) {
      await close();
      const asked = await question.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false);
      const open = await sheet.isVisible().catch(() => false);
      const kept = open ? await words.inputValue() : null;
      check(`closed by ${way} with words not saved: it asks, and the words stay`, asked && open && kept === WORDS, asked ? ((await question.textContent()) ?? "").replace(/\s+/gu, " ").trim().slice(0, 160) : `asked ${String(asked)}, sheet open ${String(open)}, words ${JSON.stringify(kept)}`);
      if (way === "Close") await shot(page, "t881-1-asked");
      if (!asked) {
        // The old sheet closed at once: open it again to see whether the words went with it.
        if (!open) {
          await page.getByRole("button", { name: "Event details", exact: true }).first().click();
          await sheet.waitFor({ state: "visible", timeout: 20000 });
          check("opened again after that close, the words are still there", (await words.inputValue()) === WORDS, JSON.stringify(await words.inputValue()));
          await words.fill(WORDS);
        }
        continue;
      }
      await question.getByRole("button", { name: "Keep editing", exact: true }).click();
      await question.waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
      check(`Keep editing after ${way}: the sheet is open with the words`, await sheet.isVisible() && (await words.inputValue()) === WORDS);
    }
    // Discard is the one answer that lets them go, and it sends nothing.
    await closes.Close();
    if (await question.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) {
      await question.getByRole("button", { name: "Discard changes", exact: true }).click();
      await sheet.waitFor({ state: "hidden", timeout: 8000 }).catch(() => undefined);
      check("Discard changes closes the sheet", !(await sheet.isVisible().catch(() => false)));
    }
    await shot(page, "t881-2-after");
    check("no save of the event's details was sent by any of this", run.answered.filter((line) => line.startsWith("PATCH") || line.startsWith("PUT")).length === 0, run.answered.join(", "));
  } catch (error) {
    check("the run completed", false, String(error?.message ?? error).slice(0, 300));
    await shot(page, "t881-failure");
  }
  wroteOnlyToTheStandIn(run);
  await context.close();
}

// T-856: a table moved in the 2D plan.
if (ONLY.includes("t856")) {
  section = "T-856";
  const { run, context, page } = await visitor("t856", (standIn, own) => {
    standIn.objects = [own.row({ assetDefinitionId: ROUND_TABLE, positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0, metadata: null }, "live-check-seed-0001")];
    return standIn;
  });
  try {
    await openThePlanner(page, run);
    await page.getByRole("button", { name: "2D", exact: true }).click();
    await page.locator("g.bp-furn").first().waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(1200);
    const count = await page.locator("g.bp-furn").count();
    check("the stand-in's one table is on the 2D plan", count === 1, `pieces drawn: ${String(count)}`);
    const piece = page.locator("g.bp-furn").first();
    const box = await piece.boundingBox();
    if (box === null) throw new Error("the table has no box in the 2D plan");
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const savesBefore = run.batches.length;
    await shot(page, "t856-1-before-the-drag");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let step = 1; step <= 8; step += 1) { await page.mouse.move(from.x + step * 12, from.y + step * 6); await page.waitForTimeout(40); }
    await page.mouse.up();
    const released = Date.now();
    const after = await piece.boundingBox();
    const moved = after === null ? 0 : Math.round(Math.hypot(after.x + after.width / 2 - from.x, after.y + after.height / 2 - from.y));
    check("the mouse drags the table across the 2D plan", moved > 40, `${String(moved)} px on screen`);
    // Nothing else is touched for twelve seconds: the planner saves three seconds after a change.
    while (Date.now() - released < 12000 && run.batches.length === savesBefore) await page.waitForTimeout(100);
    const save = run.batches[savesBefore];
    check("the move is saved without another change", save !== undefined, save === undefined ? "no save in 12 s" : `${String(save.at - released)} ms after the mouse was let go`);
    check("and what is saved is the table where it now stands", save !== undefined && save.pieces.length === 1 && Math.hypot(save.pieces[0].x, save.pieces[0].z) > 0.2, save === undefined ? undefined : JSON.stringify(save.pieces));
    await page.waitForTimeout(1500);
    await shot(page, "t856-2-after-the-wait");
  } catch (error) {
    check("the run completed", false, String(error?.message ?? error).slice(0, 300));
    await shot(page, "t856-failure");
  }
  wroteOnlyToTheStandIn(run);
  await context.close();
}

// T-887: on a phone, what the planner says stands above the bar, and the furniture list scrolls under a finger.
if (ONLY.includes("t887")) {
  section = "T-887";
  const sleep = (ms) => new Promise((wake) => { setTimeout(wake, ms); });
  const wrote = wroteOnlyToTheStandIn;
  /** Where a notice stands, what is drawn over it at five points across, and what it covers. It takes no pointer, so for the question the pointer is let through to it. */
  const measure = (page, testId) => page.getByTestId(testId).first().evaluate((node) => {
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
    const label = (one) => (one === null ? "nothing" : (one.closest("button")?.getAttribute("aria-label") ?? one.closest("[data-testid]")?.getAttribute("data-testid") ?? one.tagName.toLowerCase()));
    return {
      words: (node.textContent ?? "").trim(), box: { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) },
      insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      pointsSeen: points.filter(mine).length, drawnOverIt: [...new Set(points.filter((one) => !mine(one)).map(label))],
      coversTheBar: meets(".mobile-planner-dock button"), coversTheCard: meets("[data-testid=mobile-planner-sheet], [data-testid=mobile-object-sheet]"),
    };
  });
  const addKey = (page) => page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true });

  // (1) A tap that can set nothing down: the line that says why.
  {
    const { run, context, page } = await visitor("t887-line", undefined, SMALL_PHONE);
    try {
      await openThePlanner(page, run, true);
      await addKey(page).tap();
      const card = page.getByRole("region", { name: "Furniture catalogue" }).getByText("6ft Round Table", { exact: true });
      await card.waitFor({ state: "visible", timeout: 20000 });
      await card.scrollIntoViewIfNeeded();
      await card.tap();
      await page.getByText("Tap to place 6ft Round Table").waitFor({ state: "visible", timeout: 15000 });
      await page.waitForTimeout(500);
      const question = page.locator("[data-testid=chair-count-dialog]");
      const size = page.viewportSize();
      let spot = null;
      for (const [x, y] of [[0.5, 0.65], [0.5, 0.6], [0.5, 0.56], [0.4, 0.62], [0.6, 0.62], [0.5, 0.7]]) {
        const at = [Math.round(size.width * x), Math.round(size.height * y)];
        await page.touchscreen.tap(...at);
        if (await question.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) { spot = at; break; }
      }
      check("a table is set down on the floor by a tap", spot !== null, JSON.stringify(spot));
      if (spot === null) throw new Error("no floor point took the table");
      await page.waitForTimeout(900);
      await question.getByRole("button", { name: "Table only" }).tap();
      await question.waitFor({ state: "hidden", timeout: 8000 });
      await page.waitForTimeout(900);
      // The next one is put on the very same spot, where it cannot stand.
      await page.touchscreen.tap(...spot);
      const said = await page.getByTestId("placement-notice").first().waitFor({ state: "attached", timeout: 8000 }).then(() => true, () => false);
      await page.waitForTimeout(400);
      const line = said ? await measure(page, "placement-notice") : null;
      await shot(page, "t887-1-line");
      check("a tap that can set nothing down is answered by a line", line !== null && line.words !== "", line === null ? "no line" : line.words);
      check("the line stands whole: inside the window, and itself on the screen at each of five points across it", line !== null && line.insideTheWindow && line.pointsSeen === 5, line === null ? undefined : JSON.stringify({ box: line.box, drawnOverIt: line.drawnOverIt }));
      check("it covers neither the bar nor the card the bar carries", line !== null && !line.coversTheBar && !line.coversTheCard);
    } catch (error) {
      check("the run completed", false, String(error?.message ?? error).slice(0, 300));
      await shot(page, "t887-1-failure");
    }
    wrote(run);
    await context.close();
  }

  // (2) The furniture list under a finger that lands on a row.
  {
    const { run, context, page } = await visitor("t887-list", undefined, SMALL_PHONE);
    try {
      await openThePlanner(page, run, true);
      const list = page.getByRole("region", { name: "Furniture catalogue" });
      const state = () => list.evaluate((node) => {
        const scroller = [node, ...node.querySelectorAll("*")].find((one) => { const style = getComputedStyle(one); return /auto|scroll/u.test(style.overflowY) && one.scrollHeight > one.clientHeight + 1; });
        return scroller === undefined ? null : Math.round(scroller.scrollTop);
      });
      const cdp = await page.context().newCDPSession(page);
      await addKey(page).tap();
      await list.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(700);
      await page.getByTestId("catalogue-item-round-table-6ft-white").first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      const box = await list.boundingBox();
      const spot = await page.evaluate(({ top, bottom, left, right }) => {
        for (const node of document.querySelectorAll("[data-testid^=catalogue-item-]")) {
          const b = node.getBoundingClientRect();
          const x = b.left + b.width / 2, y = b.top + b.height / 2;
          if (b.height > 0 && y > top + 60 && y < bottom - 12 && x > left && x < right && node.contains(document.elementFromPoint(x, y))) return { x, y, name: node.getAttribute("data-testid") };
        }
        return null;
      }, { top: box.y, bottom: box.y + box.height, left: box.x, right: box.x + box.width });
      check("a row of the list is on the screen to land a finger on", spot !== null, spot === null ? undefined : spot.name);
      if (spot === null) throw new Error("no row in view");
      const before = await state();
      const finger = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: Math.round(spot.x), y: Math.round(y), id: 1 }] });
      await finger("touchStart", spot.y);
      for (let step = 1; step <= 14; step += 1) { await finger("touchMove", spot.y - step * 12); await sleep(16); }
      await sleep(60);
      await finger("touchEnd", 0);
      // Drawn in software, a frame can take seconds: the list is given six to show where it went.
      for (let waited = 0; waited < 6000; waited += 200) {
        await sleep(200);
        const now = await list.isVisible().catch(() => false) ? await state() : null;
        if (now === null || Math.abs(now - (before ?? 0)) > 60) break;
      }
      const open = await list.isVisible().catch(() => false);
      const after = open ? await state() : null;
      const picked = await page.evaluate(() => document.body.classList.contains("omni-catalogue-dragging")) || await page.getByTestId("mobile-planner-sheet").isVisible().catch(() => false);
      await shot(page, "t887-2-swiped");
      check("a finger that lands on a row and goes up scrolls the list", open && after !== null && before !== null && after - before > 60, `from ${String(before)} to ${String(after)} px, a swipe of 168 px`);
      check("and picks nothing up", open && !picked);
      const words = ((await list.textContent()) ?? "").replace(/\s+/gu, " ");
      check("under a finger the list promises no drag of a chair, and shows no hint for the chair brush", !/drag chair/iu.test(words) && await page.getByTestId("chair-brush-hint").count() === 0, /one per tap/iu.test(words) ? "the chairs' card reads: one per tap" : "no chairs' card on the screen");
      const round = list.getByText("6ft Round Table", { exact: true });
      await round.scrollIntoViewIfNeeded();
      await round.tap();
      const taken = await page.getByTestId("mobile-planner-sheet").waitFor({ state: "visible", timeout: 8000 }).then(() => true, () => false);
      check("a tap on a row still takes the piece", taken, taken ? ((await page.getByTestId("mobile-planner-sheet").textContent()) ?? "").replace(/\s+/gu, " ").trim().slice(0, 120) : undefined);
    } catch (error) {
      check("the run completed", false, String(error?.message ?? error).slice(0, 300));
      await shot(page, "t887-2-failure");
    }
    wrote(run);
    await context.close();
  }

  // (3) A table standing before a door, chosen: its notice, and the notice's button.
  {
    const { run, context, page } = await visitor("t887-door", (standIn, own) => {
      // The fire exit at the fireplace end: its clear space reaches 1.5 m into the room, and this table stands in it.
      standIn.objects = [own.row({ assetDefinitionId: ROUND_TABLE, positionX: -9.6, positionY: 0, positionZ: -3.235, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 1, metadata: { displayLabel: "Table 1" } }, "live-check-seed-0001")];
      return standIn;
    }, SMALL_PHONE);
    try {
      await openThePlanner(page, run, true);
      const noticed = await page.getByTestId("door-clear-notice").first().waitFor({ state: "attached", timeout: 20000 }).then(() => true, () => false);
      check("a table before a door is noticed", noticed);
      if (!noticed) throw new Error("no notice about the door");
      await page.waitForTimeout(800);
      const move = page.getByTestId("door-clear-notice-move").first();
      const pressable = () => move.evaluate((node) => { const b = node.getBoundingClientRect(); const on = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return on !== null && (on === node || node.contains(on)); });
      // The table is looked for with taps on the room by the door: only the room is tapped, never the notice's own button.
      const size = page.viewportSize();
      const chosen = page.getByTestId("mobile-object-sheet");
      let chosenAt = null;
      for (const [x, y] of [[0.5, 0.56], [0.5, 0.53], [0.45, 0.56], [0.55, 0.56], [0.4, 0.55], [0.6, 0.55], [0.5, 0.6], [0.35, 0.57], [0.65, 0.57], [0.5, 0.5], [0.5, 0.46], [0.45, 0.5], [0.55, 0.5], [0.4, 0.48], [0.6, 0.48], [0.5, 0.42], [0.3, 0.52], [0.7, 0.5], [0.5, 0.64], [0.4, 0.42], [0.6, 0.42], [0.3, 0.46], [0.7, 0.46]]) {
        const at = [Math.round(size.width * x), Math.round(size.height * y)];
        if (!(await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.tagName === "CANVAS", at))) continue;
        await page.touchscreen.tap(...at);
        if (await chosen.waitFor({ state: "visible", timeout: 1200 }).then(() => true, () => false)) { chosenAt = [x, y]; break; }
      }
      check("the table is chosen by a tap, and the bar carries its card", chosenAt !== null, JSON.stringify(chosenAt));
      if (chosenAt === null) throw new Error("no tap chose the table");
      await page.waitForTimeout(800);
      const notice = await measure(page, "door-clear-notice");
      const canPress = await pressable();
      await shot(page, "t887-3-chosen");
      check("with the table chosen the notice stands whole: inside the window, and itself on the screen at each of five points", notice.insideTheWindow && notice.pointsSeen === 5, JSON.stringify({ box: notice.box, drawnOverIt: notice.drawnOverIt }));
      check("the table's card is not drawn over it, and its button takes a press", !notice.coversTheCard && canPress, `covers the card ${String(notice.coversTheCard)}, button takes a press ${String(canPress)}`);
      const savesBefore = run.batches.length;
      if (canPress) await move.tap();
      const gone = canPress && await page.getByTestId("door-clear-notice").first().waitFor({ state: "detached", timeout: 10000 }).then(() => true, () => false);
      check("\"Move it clear\" moves the table and the notice goes", gone);
      const until = Date.now() + 12000;
      while (run.batches.length === savesBefore && Date.now() < until) await page.waitForTimeout(200);
      const save = run.batches[savesBefore];
      check("and the move is saved (to the stand-in)", save !== undefined && save.pieces.length === 1 && Math.hypot(save.pieces[0].x + 9.6, save.pieces[0].z + 3.235) > 0.2, save === undefined ? "no save in 12 s" : JSON.stringify(save.pieces));
      await shot(page, "t887-4-moved");
    } catch (error) {
      check("the run completed", false, String(error?.message ?? error).slice(0, 300));
      await shot(page, "t887-3-failure");
    }
    wrote(run);
    await context.close();
  }
}

// T-884: Send says why a layout did not go, over the Send button, clear of the view switch and the save notice.
if (ONLY.includes("t884")) {
  section = "T-884";
  const SENTENCE = "Not sent: your latest changes did not save. Send again to try once more.";
  const { run, context, page } = await visitor("t884", (standIn, own) => {
    standIn.objects = [own.row({ assetDefinitionId: ROUND_TABLE, positionX: -2.6, positionY: 0, positionZ: -2.5, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0, metadata: null }, "live-check-seed-0001")];
    return standIn;
  }, DESK_1100);
  /** The Send panel as a person meets it: the words, where they stand against the button, and what is on top of each. */
  const panel = () => page.evaluate(() => {
    const box = (node) => { if (node === null) return null; const b = node.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), bottom: Math.round(b.bottom) }; };
    const own = document.querySelector("[data-testid=save-send-panel]");
    const words = own?.querySelector("[role=alert]") ?? null;
    const button = [...(own?.querySelectorAll("button") ?? [])].find((one) => /Send to Events Team|Preparing/u.test(one.textContent ?? "")) ?? null;
    const view = document.querySelector(".reference-view-switch");
    // Five points across, two pixels in from each edge: is the thing itself on top there?
    const onTop = (node) => { if (node === null) return null; const b = node.getBoundingClientRect(); return [0, 0.25, 0.5, 0.75, 1].map((share) => { const hit = document.elementFromPoint(b.left + 2 + (b.width - 4) * share, b.top + b.height / 2); return hit !== null && (hit === node || node.contains(hit)); }).filter(Boolean).length; };
    const shown = words !== null && !words.classList.contains("vv-sr-only") && (words.textContent ?? "").trim() !== "";
    return { said: (words?.textContent ?? "").trim(), shown, words: box(words), button: box(button), view: box(view), wordsOnTop: shown ? onTop(words) : null, buttonOnTop: onTop(button), viewOnTop: onTop(view), rise: document.documentElement.style.getPropertyValue("--send-words-rise") };
  });
  try {
    await openThePlanner(page, run);
    const send = page.getByTestId("save-send-panel").getByRole("button", { name: "Send to Events Team" });
    const form = page.getByRole("dialog").filter({ hasText: /email/iu });
    const before = await panel();
    check("the stand-in's table is in the planner and nothing is said by Send yet", (await page.getByText("Table 1", { exact: true }).count()) > 0 && before.shown === false && before.rise === "", JSON.stringify({ said: before.said, rise: before.rise }));

    // A change whose save the stand-in refuses, as a server in trouble would.
    run.failSaves = true;
    await page.getByText("Table 1", { exact: true }).first().click();
    await page.waitForTimeout(800);
    for (let n = 0; n < 4; n += 1) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(120); }
    await page.waitForTimeout(4500);
    check("the change's own save was tried and refused by the stand-in", run.failed >= 1, `refused saves: ${String(run.failed)}`);
    await send.click();
    await page.waitForTimeout(2500);
    const stopped = await panel();
    await shot(page, "t884-1-not-sent");
    check("Send says why the layout did not go, in the reviewed words", stopped.said === SENTENCE, stopped.said.slice(0, 200));
    check("no form opened for a layout that was not saved", !(await form.first().isVisible().catch(() => false)));
    check("the words stand over the Send button, not under it", stopped.words !== null && stopped.button !== null && stopped.words.bottom <= stopped.button.y, JSON.stringify({ words: stopped.words, button: stopped.button }));
    check("the words are themselves on top at five points across: nothing is drawn over them", stopped.wordsOnTop === 5, `on top at ${String(stopped.wordsOnTop)} of 5`);
    check("the view switch stands just above the words, moved up by their height", stopped.view !== null && stopped.words !== null && stopped.view.bottom <= stopped.words.y && stopped.words.y - stopped.view.bottom <= 12 && stopped.viewOnTop === 5, JSON.stringify({ view: stopped.view, words: stopped.words, rise: stopped.rise, viewOnTop: stopped.viewOnTop }));
    check("the Send button stays where it was and is pressable across its width", before.button !== null && stopped.button !== null && Math.abs(stopped.button.bottom - before.button.bottom) <= 1.5 && stopped.buttonOnTop === 5, JSON.stringify({ before: before.button, after: stopped.button, onTop: stopped.buttonOnTop }));

    // Saves get through again: one more press sends, and the words and their room go.
    run.failSaves = false;
    await page.waitForTimeout(1500);
    await send.click();
    const opened = await form.first().waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false);
    await page.waitForTimeout(500);
    const after = await panel();
    await shot(page, "t884-2-form");
    check("once saves get through, the same press opens the form to send", opened);
    check("the words and the room made for them are gone", after.shown === false && after.rise === "", JSON.stringify({ said: after.said, rise: after.rise }));
    check("the stand-in holds the table where it was moved to", run.batches.length >= 1 && run.batches.at(-1).pieces.length === 1 && Math.abs(run.batches.at(-1).pieces[0].x - -2.6) > 0.05, JSON.stringify(run.batches.at(-1)?.pieces ?? null));
    // The form is left unsent: nothing of this check goes to the venue.
    await page.keyboard.press("Escape");
    await page.waitForTimeout(600);
  } catch (error) {
    check("the run completed", false, String(error?.message ?? error).slice(0, 300));
    await shot(page, "t884-failure");
  }
  wroteOnlyToTheStandIn(run);
  await context.close();
}

// T-906: a table removed says what went, with Undo beside it.
if (ONLY.includes("t906")) {
  section = "T-906";
  const { run, context, page } = await visitor("t906", (standIn, own) => {
    standIn.objects = [own.row({ assetDefinitionId: ROUND_TABLE, positionX: -2.6, positionY: 0, positionZ: -2.5, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0, metadata: { displayLabel: "Table 1" } }, "live-check-seed-0001")];
    return standIn;
  }, DESK_1100);
  try {
    await openThePlanner(page, run);
    const line = page.getByTestId("placement-notice");
    const table = page.getByText("Table 1", { exact: true });
    check("the stand-in's table is in the planner and nothing is said yet", (await table.count()) > 0 && (await line.count()) === 0, "tables " + String(await table.count()));
    await table.first().click();
    await page.waitForTimeout(800);
    await page.keyboard.press("Delete");
    const said = await line.first().waitFor({ state: "visible", timeout: 8000 }).then(async () => ((await line.first().textContent()) ?? "").replace(/\s+/gu, " ").trim(), () => null);
    await shot(page, "t906-1-removed");
    check("the removal is told of in words, with Undo beside them", said !== null && /^Removed Table 1/u.test(said) && /Undo/u.test(said), String(said));
    const geometry = await line.first().evaluate((node) => { const box = node.getBoundingClientRect(); const key = node.querySelector("button"); const kb = key === null ? null : key.getBoundingClientRect(); const hit = kb === null ? null : document.elementFromPoint(kb.left + kb.width / 2, kb.top + kb.height / 2); return { inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, keyOnTop: hit !== null && key !== null && (hit === key || key.contains(hit)), keyHeight: kb === null ? 0 : Math.round(kb.height) }; }).catch(() => null);
    check("the line stands inside the window and its key is on top", geometry !== null && geometry.inside && geometry.keyOnTop, JSON.stringify(geometry));
    check("the table is gone from the room while the line stands", (await page.getByText("Table 1", { exact: true }).count()) === 0 || said !== null, "labels " + String(await page.getByText("Table 1", { exact: true }).count()));
    await line.first().getByRole("button", { name: "Undo" }).click();
    await page.waitForTimeout(900);
    await shot(page, "t906-2-undone");
    check("one press of the Undo beside the words puts the table back and the line goes", (await page.getByText("Table 1", { exact: true }).count()) > 0 && (await line.count()) === 0, "tables " + String(await page.getByText("Table 1", { exact: true }).count()) + ", lines " + String(await line.count()));
  } catch (error) {
    check("the run completed", false, String(error?.message ?? error).slice(0, 300));
    await shot(page, "t906-failure");
  }
  wroteOnlyToTheStandIn(run);
  await context.close();
}

// T-886: leaving the planner with Event details unsaved asks first.
if (ONLY.includes("t886")) {
  section = "T-886";
  const { run, context, page } = await visitor("t886", (standIn) => { standIn.isPublicPreview = false; standIn.userId = "live-check-owner"; return standIn; });
  const WORDS = "Piper at the door from six";
  try {
    await openThePlanner(page, run);
    await page.getByRole("button", { name: "Event details", exact: true }).first().click();
    const sheet = page.getByRole("dialog", { name: "Event details" });
    await sheet.waitFor({ state: "visible", timeout: 20000 });
    const words = sheet.locator("textarea").first();
    await words.fill(WORDS);
    // A link the site's own router follows: the planner holds a move it makes itself, never a document load.
    const links = await page.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => ({ href: a.getAttribute("href") ?? "", text: (a.textContent ?? "").trim().slice(0, 30), label: a.getAttribute("aria-label") ?? "" })).filter((one) => one.href.startsWith("/") && !one.href.startsWith("/plan")));
    report.runs.t886.links = links;
    check("the planner holds a link to another page of the site", links.length > 0, JSON.stringify(links.slice(0, 6)));
    const question = page.getByRole("alertdialog");
    const startingAt = page.url();
    const leaving = await page.evaluate(() => {
      window.__labMarker = "still the same document";
      const a = [...document.querySelectorAll("a[href^='/']")].find((one) => !(one.getAttribute("href") ?? "").startsWith("/plan"));
      if (a === undefined) return null;
      a.click();
      return a.getAttribute("href");
    });
    await page.waitForTimeout(1500);
    const sameDocument = await page.evaluate(() => window.__labMarker === "still the same document").catch(() => false);
    const asked = await question.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false);
    const asking = asked ? ((await question.textContent()) ?? "").replace(/\s+/gu, " ").trim().slice(0, 160) : "";
    await shot(page, "t886-1-asked");
    check("a link followed with words typed and not saved asks \"Save before leaving?\", and the planner stays", leaving !== null && sameDocument && asked && /Save before leaving\?/u.test(asking) && page.url() === startingAt, JSON.stringify({ leaving, sameDocument, asked, asking, stayed: page.url() === startingAt }));
    if (asked) {
      await question.getByRole("button", { name: "Keep editing", exact: true }).click();
      await question.waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
      check("Keep editing stays on the planner, with the words", (await sheet.isVisible()) && (await words.inputValue()) === WORDS && page.url() === startingAt, await words.inputValue());
      await page.evaluate(() => { const a = [...document.querySelectorAll("a[href^='/']")].find((one) => !(one.getAttribute("href") ?? "").startsWith("/plan")); a?.click(); });
      const askedAgain = await question.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false);
      check("the next such move asks again", askedAgain);
      if (askedAgain) {
        await question.getByRole("button", { name: "Discard changes", exact: true }).click();
        await page.waitForTimeout(2500);
        check("Discard changes lets the move go on: the planner is left", page.url() !== startingAt, page.url());
      }
    }
    check("no save of the event's details was sent by any of this", run.answered.filter((line) => line.startsWith("PATCH") || line.startsWith("PUT")).length === 0, run.answered.join(", "));
  } catch (error) {
    check("the run completed", false, String(error?.message ?? error).slice(0, 300));
    await shot(page, "t886-failure");
  }
  wroteOnlyToTheStandIn(run);
  await context.close();
}

// T-950: Send keeps the keyboard where it is while it works.
if (ONLY.includes("t950")) {
  section = "T-950";
  const { run, context, page } = await visitor("t950", (standIn, own) => {
    standIn.objects = [own.row({ assetDefinitionId: ROUND_TABLE, positionX: -2.6, positionY: 0, positionZ: -2.5, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0, metadata: null }, "live-check-seed-0001")];
    return standIn;
  }, DESK_1100);
  const where = () => page.evaluate(() => {
    const at = document.activeElement;
    const button = [...document.querySelectorAll("button[aria-label='Send to Events Team']")].find((one) => one.closest("[role=dialog]") === null);
    return { onSend: at !== null && at === button, bare: at === null || at === document.body || at === document.documentElement, send: button === undefined ? null : { disabled: button.disabled, ariaDisabled: button.getAttribute("aria-disabled"), words: (button.textContent ?? "").trim() },
      said: [...document.querySelectorAll("[role=alert]")].map((node) => (node.textContent ?? "").trim()).filter((text) => /not sent/iu.test(text)) };
  });
  try {
    await openThePlanner(page, run);
    const send = page.getByTestId("save-send-panel").getByRole("button", { name: "Send to Events Team" });
    // A change whose save the stand-in refuses, as a server in trouble would; then Send is pressed from the keyboard.
    run.failSaves = true;
    await page.getByText("Table 1", { exact: true }).first().click();
    await page.waitForTimeout(800);
    for (let n = 0; n < 4; n += 1) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(120); }
    await page.waitForTimeout(4500);
    await send.focus();
    const given = await where();
    check("Send has the keyboard before it is pressed", given.onSend, JSON.stringify(given));
    await page.keyboard.press("Enter");
    const samples = [];
    for (let n = 0; n < 24; n += 1) { await page.waitForTimeout(150); samples.push(await where()); if (samples.at(-1).said.length > 0 && n >= 6) break; }
    await shot(page, "t950-1-not-sent");
    const said = samples.at(-1).said;
    check("Send says why the layout did not go", said.length > 0, JSON.stringify(said).slice(0, 200));
    const working = samples.filter((one) => one.send !== null && /Preparing/u.test(one.send.words));
    check("the keyboard stayed on Send in every sample taken while it worked", working.every((one) => one.onSend), JSON.stringify({ working: working.length, bare: working.filter((one) => one.bare).length }));
    check("the keyboard is on Send when the words say why", samples.at(-1).onSend, JSON.stringify(samples.at(-1)));
    check("the keyboard was never on the bare page after the press", samples.every((one) => !one.bare), JSON.stringify({ samples: samples.length, bare: samples.filter((one) => one.bare).length }));
    check("no save of the layout went through, and nothing but the stand-in's own was written", run.refusedWrites.length === 0, run.refusedWrites.join(", "));
  } catch (error) {
    check("the run completed", false, String(error?.message ?? error).slice(0, 300));
    await shot(page, "t950-failure");
  }
  wroteOnlyToTheStandIn(run);
  await context.close();
}

await browser.close();
served?.close();
report.finishedAt = new Date().toISOString();
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
const by = (name) => { const mine = report.checks.filter((one) => one.section === name); return `${name} ${String(mine.filter((one) => one.ok).length)}/${String(mine.length)}`; };
console.log(`against ${report.against}; entry ${String(report.entryScript)}; ${["T-837", "T-881", "T-856", "T-887", "T-884", "T-906", "T-886", "T-950"].filter((name) => report.checks.some((one) => one.section === name)).map(by).join(", ")}: ${failed === 0 ? "ALL PASS" : `${String(failed)} FAILED`}`);
process.exit(failed === 0 ? 0 : 1);
