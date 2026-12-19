// Three merged fixes of the planner pass on the live site, read-only: T-837 (a plan that will not open says so and
// offers three ways on), T-881 (closing Event details asks before it throws away what was typed) and T-856 (a table
// moved in the 2D plan is saved without another change). The planner opens as a visitor's does. Its draft-create
// POST is answered here with a stand-in on Trades Hall's real venue id and the room it asked for; the stand-in's own
// reads and saves are answered here; every other write is refused before it leaves the browser. Nothing is written
// to production. Each check has its own fresh browser context.
//   node live-check-merged.mjs [--only t837,t881,t856]      the live site (OUT_DIR=<folder> for the report and frames)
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
 * A fresh visitor's browser at a laptop's window, with every write but the stand-in's own refused. `dress` changes the
 * stand-in once the planner has made it, before the planner is opened on it again: the pieces it holds, or whose it is.
 */
async function visitor(name, dress = () => undefined) {
  const run = { blocked: [], refusedWrites: [], answered: [], relayed: [], batches: [], reads: [], errors: [], standIn: null, writesSeen: 0, dress };
  report.runs[name] = run;
  const context = await browser.newContext({ viewport: { width: 1366, height: 641 }, deviceScaleFactor: 1 });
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
    if (!isApi(url)) return route.continue();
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

/** Waits for the planner's shell and for the arrival's curtain to go. */
async function plannerReady(page) {
  await page.getByTestId("cockpit-shell").waitFor({ state: "visible", timeout: 90000 });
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
async function openThePlanner(page, run) {
  await page.goto(`${ORIGIN}/plan`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await plannerReady(page);
  if (run.standIn !== null && run.dress(run.standIn, run) !== undefined) {
    await page.goto(`${ORIGIN}/plan/${run.id}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await plannerReady(page);
  }
  report.entryScript ??= await page.evaluate(() => [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src") ?? "").find((src) => src.includes("/assets/index-")) ?? null);
  check(`the planner opened on ${served === null ? "the live site" : "the local build"} on a stand-in draft`, run.standIn !== null, `entry ${String(report.entryScript)}`);
}
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) }).catch(() => undefined);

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
  // By the router above no write can reach the live service: each is answered by the stand-in or refused here. This counts them.
  check("no write reached the live service: each one the page tried was answered by the stand-in or refused in the browser", run.writesSeen === run.answered.length + run.refusedWrites.length, `tried ${String(run.writesSeen)}: answered ${run.answered.join(", ") || "none"}; refused ${run.refusedWrites.join(", ") || "none"}`);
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
  // By the router above no write can reach the live service: each is answered by the stand-in or refused here. This counts them.
  check("no write reached the live service: each one the page tried was answered by the stand-in or refused in the browser", run.writesSeen === run.answered.length + run.refusedWrites.length, `tried ${String(run.writesSeen)}: answered ${run.answered.join(", ") || "none"}; refused ${run.refusedWrites.join(", ") || "none"}`);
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
  // By the router above no write can reach the live service: each is answered by the stand-in or refused here. This counts them.
  check("no write reached the live service: each one the page tried was answered by the stand-in or refused in the browser", run.writesSeen === run.answered.length + run.refusedWrites.length, `tried ${String(run.writesSeen)}: answered ${run.answered.join(", ") || "none"}; refused ${run.refusedWrites.join(", ") || "none"}`);
  await context.close();
}

await browser.close();
served?.close();
report.finishedAt = new Date().toISOString();
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
const by = (name) => { const mine = report.checks.filter((one) => one.section === name); return `${name} ${String(mine.filter((one) => one.ok).length)}/${String(mine.length)}`; };
console.log(`against ${report.against}; entry ${String(report.entryScript)}; ${["T-837", "T-881", "T-856"].filter((name) => report.checks.some((one) => one.section === name)).map(by).join(", ")}: ${failed === 0 ? "ALL PASS" : `${String(failed)} FAILED`}`);
process.exit(failed === 0 ? 0 : 1);
