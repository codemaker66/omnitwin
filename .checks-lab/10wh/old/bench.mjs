// The old planner, weighed: opening, one piece and many pieces moved, undo, typing, saving, resting (in front and hidden), leaving and coming back.
//   node bench.mjs --site=https://site.localhost:5700 --db=tenx_planner --label=x --dist=<built site> --plans=a2:22,a2:253 --parts=open,act,rest,memory [--cpu=4] [--runs=3] [--draw] [--profile] [--phone]
// a1 = the hall itself (0, 22, 231 pieces), a2 = a made-up very large room (0, 22, 253, 495, 1001). Times are the page's own processor time (thread ticks), not the clock.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { pageSide } from "./page-side.mjs"; import { weighGL } from "../page.mjs"; import { programs } from "../programs.mjs";
import { reader, weighProfile } from "./names.mjs";
const HOME = process.env.TENX_HOME.replaceAll("\\", "/"), TREE = (process.env.TENX_TREE ?? `${HOME}/wt/base`).replaceAll("\\", "/");
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.length === 0 ? "yes" : v.join("=")]; }));
const OUT = args.out ?? `${HOME}/results`; mkdirSync(OUT, { recursive: true });
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const { Client } = createRequire(`${TREE}/packages/api/package.json`)("pg");
const SITE = args.site ?? "https://site.localhost:5700", label = args.label ?? "planner", runs = Number(args.runs ?? 3), cpu = Number(args.cpu ?? 1);
const parts = new Set((args.parts ?? "open,act,rest").split(",")); const read = args.profile ? reader(TREE, args.dist) : null;
const spki = existsSync(`${HOME}/bench/cert/spki.txt`) ? readFileSync(`${HOME}/bench/cert/spki.txt`, "utf8") : "";
const planId = (room, pieces) => `7b0000${room}-0000-4000-80${room}-${String(pieces).padStart(12, "0")}`;
const pieceId = (room, pieces, n) => `7b0000${room}-0000-4000-80${room}-${String((pieces / 11) * 1100000 + n).padStart(12, "0")}`;
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const middle = (list) => { const s = list.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b); return s.length === 0 ? null : s[Math.floor(s.length / 2)]; };
const r1 = (x) => (typeof x === "number" ? Math.round(x * 10) / 10 : x);
const results = []; const save = () => { writeFileSync(`${OUT}/${label}.json`, JSON.stringify({ args, cpus: (createRequire(import.meta.url)("node:os")).cpus()[0].model, results }, null, 1)); };
const db = new Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${args.db ?? "tenx_planner"}` }); await db.connect();

const browser = await chromium.launch({ channel: "chromium", headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${spki}`,
  "--enable-precise-memory-info", "--js-flags=--expose-gc", ...(args.webgpu ? ["--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader", "--enable-features=Vulkan"] : [])] });

async function newPage() {
  const context = await browser.newContext(args.phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const page = await context.newPage(); const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable", { timeDomain: "threadTicks" }).catch(() => cdp.send("Performance.enable")); await cdp.send("HeapProfiler.enable");
  const faults = []; page.on("pageerror", (e) => faults.push(String(e.message).slice(0, 200)));
  page.on("console", (m) => { if (m.type() === "error" && faults.length < 12) faults.push(`said: ${m.text().slice(0, 160)}`); });
  await page.addInitScript(() => { try { localStorage.setItem("omnitwin_onboarding_seen", "1"); localStorage.setItem("venviewer.planner.eventKind", JSON.stringify({ version: 1, entries: [], quiet: true })); } catch { /* a blank page */ } });
  await page.addInitScript(pageSide, { noDraw: args.draw === undefined });
  if (args.weigh) await page.addInitScript({ content: `(${weighGL})();` }); // bytes of shapes, pictures and drawing targets
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  const weigh = async () => {
    const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
    const lab = await page.evaluate(() => { const l = window.__lab; return { commits: l.commits, sceneCommits: l.sceneCommits, rendered: l.rendered, raf: l.raf, rafMs: l.rafMs, drawCalls: l.drawCalls, moves: l.moves, timers: l.timers, requests: l.posts.length, longs: l.long.length, at: performance.now() }; });
    return { script: m.ScriptDuration * 1000, task: m.TaskDuration * 1000, layout: m.LayoutDuration * 1000, style: m.RecalcStyleDuration * 1000, layouts: m.LayoutCount, heap: m.JSHeapUsedSize / 1048576, nodes: m.Nodes, listeners: m.JSEventListeners, ...lab };
  };
  const between = (a, b) => Object.fromEntries(Object.keys(a).filter((k) => !["heap", "nodes", "listeners"].includes(k)).map((k) => [k, r1(b[k] - a[k])]));
  const during = async (what) => { const a = await weigh(); const got = await what(); const b = await weigh(); return { ...between(a, b), got }; };
  const profiled = async (what) => { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 250 }); await cdp.send("Profiler.start"); try { await what(); } finally { /* read below */ } const { profile } = await cdp.send("Profiler.stop"); await cdp.send("Profiler.disable"); return weighProfile(profile, read); };
  const sweep = async () => { for (let i = 0; i < 3; i += 1) { await cdp.send("HeapProfiler.collectGarbage"); await wait(150); } };
  return { context, page, cdp, faults, weigh, during, profiled, sweep };
}
/** Opens a plan and waits until it is drawn and rests: no frame for 2 seconds. */
async function open(tab, room, pieces) {
  const from = Date.now(); await tab.page.goto(`${SITE}/plan/${planId(room, pieces)}`, { waitUntil: "commit", timeout: 60_000 });
  return { ...(await ready(tab, pieces)), wall: Date.now() - from };
}
async function ready(tab, pieces, limit = 150_000) {
  const from = Date.now();
  await tab.page.waitForFunction((n) => document.querySelector('[data-testid="cockpit-shell"]') !== null && window.__r3f != null && (window.__lab.pieces() ?? 0) === n && window.__lab.drawCalls > 0, pieces, { timeout: limit, polling: 200 });
  const there = Date.now() - from; const calm = await rests(tab); return { there, calm };
}
async function rests(tab, limit = 60_000) {
  const from = Date.now(); let last = -1, still = 0;
  while (Date.now() - from < limit) { const now = await tab.page.evaluate(() => window.__lab.drawCalls); if (now === last) { still += 1; if (still >= 8) return Date.now() - from; } else still = 0; last = now; await wait(250); }
  return null;
}
const mouse = (tab, type, x, y, pressed) => tab.cdp.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !pressed ? "none" : "left", buttons: pressed ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 });
/** Moves sent on a 60 Hz clock whatever the page's pace, there and back so that the pieces stay in the room. */
async function slide(tab, x, y, moves, pressed, reach = 90) {
  const sent = []; const began = Date.now();
  for (let i = 1; i <= moves; i += 1) { const turn = i / moves * Math.PI * 2; sent.push(mouse(tab, "mouseMoved", x + Math.sin(turn) * reach, y + (1 - Math.cos(turn)) * reach * 0.25, pressed)); const left = began + i * 16.7 - Date.now(); if (left > 0) await wait(left); }
  await Promise.all(sent); await tab.page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(done); }); })); return Date.now() - began;
}
const perMove = (row) => ({ ...row, msPerMove: r1(row.script / Math.max(1, row.moves)), taskPerMove: r1(row.task / Math.max(1, row.moves)), commitsPerMove: r1(row.commits / Math.max(1, row.moves)), sceneCommitsPerMove: r1(row.sceneCommits / Math.max(1, row.moves)), renderedPerMove: r1(row.rendered / Math.max(1, row.moves)) });
async function drag(tab, id, moves, how = {}) {
  const at = await tab.page.evaluate((one) => window.__lab.where(one), id); if (at === null || !at.open) throw new Error(`the piece cannot be pressed: ${JSON.stringify(at)}`);
  await mouse(tab, "mouseMoved", at.x, at.y, false); await wait(150);
  const press = await tab.during(async () => { await mouse(tab, "mousePressed", at.x, at.y, true); await wait(60); });
  let away = null; let row;
  const go = async () => { row = await tab.during(() => slide(tab, at.x, at.y, moves, true)); };
  const look = async () => { away = (await tab.page.evaluate((one) => window.__lab.where(one), id))?.room; };
  // Half way round, the piece stands somewhere else: that is the proof that it moved.
  const half = (async () => { await wait(moves * 16.7 * 0.3); await look(); })();
  const profile = how.profile ? await tab.profiled(go) : (await go(), null); await half;
  const drop = await tab.during(async () => { await mouse(tab, "mouseReleased", at.x, at.y, false); await wait(400); });
  return { ...perMove(row), moved: JSON.stringify(away) !== JSON.stringify(at.room), press: { script: press.script, task: press.task }, drop: { script: drop.script, task: drop.task, commits: drop.commits }, profile };
}
const key = async (tab, combo) => { await tab.page.keyboard.press(combo); };
const chosen = (tab) => tab.page.evaluate(() => document.querySelectorAll('[data-furniture-id][aria-pressed="true"]').length);

for (const plan of (args.plans ?? "a2:22").split(",")) {
  const [room, count] = plan.split(":"); const pieces = Number(count); const base = { plan, pieces, cpu };
  for (let run = 0; run < (parts.has("open") || parts.has("act") ? runs : 1); run += 1) {
    const tab = await newPage(); const row = { ...base, run };
    try {
      let opened;
      if (parts.has("open") && read !== null && run === 0) { row.openProfile = await tab.profiled(async () => { opened = await open(tab, room, pieces); }); } else opened = await open(tab, room, pieces);
      const w = await tab.weigh(); await tab.sweep(); const clean = await tab.weigh();
      const lab = await tab.page.evaluate(() => ({ posts: window.__lab.posts, long: window.__lab.long, graphics: window.__lab.graphics(), made: window.__lab.made, resources: performance.getEntriesByType("resource").map((e) => [e.name.replace(/^https?:\/\/[^/]+/u, ""), e.encodedBodySize, e.decodedBodySize]) }));
      row.open = { ...opened, script: r1(w.script), task: r1(w.task), layout: r1(w.layout), style: r1(w.style), commits: w.commits, heapMb: r1(clean.heap), nodes: clean.nodes, listeners: clean.listeners, longest: Math.max(0, ...lab.long.map(([, d]) => d)), blocked: lab.long.reduce((a, [, d]) => a + d - 50, 0),
        requests: lab.posts.length, planKb: r1((lab.resources.find(([u]) => u.startsWith("/public/configurations/"))?.[2] ?? 0) / 1024), graphics: lab.graphics, made: lab.made, posts: lab.posts.map((p) => `${p.method} ${p.url} ${p.status}`) };
      if (args.shot && run === 0) { await tab.page.evaluate(() => { window.__lab.noDraw = false; window.__r3f?.getState().invalidate(); }); await wait(4000); await tab.page.screenshot({ path: `${OUT}/${label}-${room}-${pieces}.png` }); if (args.draw === undefined) await tab.page.evaluate(() => { window.__lab.noDraw = true; }); }
      console.log(`${label} ${plan} x${cpu} open ${run}: script ${row.open.script} ms, task ${row.open.task}, longest ${row.open.longest}, heap ${row.open.heapMb} MB, elements ${row.open.nodes}, requests ${row.open.requests}, plan ${row.open.planKb} kB, wall ${row.open.wall}, ${lab.graphics?.webgl ? "WebGL2" : "WebGPU"}`);
      if (parts.has("act") && pieces > 0) {
        const one = pieceId(room, pieces, 1); const other = pieceId(room, pieces, 12); // the middle table, which stands alone; the next one, in a group of eleven
        const canvas = await tab.page.evaluate(() => { const b = window.__r3f.getState().gl.domElement.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; }); row.canvas = canvas;
        const mid = await tab.page.evaluate((id) => window.__lab.where(id), one);
        await slide(tab, mid.x, mid.y, 20, false); // the first moves of all are not timed
        row.hover = perMove(await tab.during(() => slide(tab, mid.x, mid.y, 60, false)));
        await drag(tab, one, 30); await wait(500); // nor the first drag: it compiles
        await tab.page.evaluate(() => { window.__lab.counting = false; });
        row.one = await drag(tab, one, 90, { profile: read !== null && run === 0 });
        row.ten = await drag(tab, other, 90, { profile: read !== null && run === 0 });
        await tab.page.evaluate(() => { window.__lab.counting = true; window.__lab.names = {}; });
        const counted = await drag(tab, one, 40); row.oneCounted = { renderedPerMove: counted.renderedPerMove, commitsPerMove: counted.commitsPerMove, names: await tab.page.evaluate(() => Object.entries(window.__lab.names).sort((a, b) => b[1] - a[1]).slice(0, 25)) };
        await tab.page.evaluate(() => { window.__lab.counting = false; });
        // Undo and redo, five times each, half a second apart (before the save that waits three seconds).
        await tab.page.mouse.move(canvas.x + canvas.w / 2, canvas.y + 6); row.undo = [];
        for (let i = 0; i < 5; i += 1) for (const k of ["Control+z", "Control+Shift+z"]) row.undo.push({ key: k, ...(await tab.during(async () => { await key(tab, k); await wait(450); })) });
        // Choosing one and choosing everything (a box over the whole view), then moving everything.
        row.choose = await tab.during(async () => { await tab.page.evaluate((id) => document.querySelector(`[data-furniture-id="${id}"]`)?.click(), other); await wait(400); }); row.choose.chosen = await chosen(tab);
        // The widest box whose two corners lie on the view itself and not under a panel.
        const [from, to] = await tab.page.evaluate(() => { const view = window.__r3f.getState().gl.domElement; const b = view.getBoundingClientRect(); const free = []; for (let y = b.top + 6; y < b.bottom - 6; y += 12) for (let x = b.left + 6; x < b.right - 6; x += 12) { const hit = document.elementFromPoint(x, y); if (hit !== null && (hit === view || hit.contains(view))) free.push({ x, y }); } const by = (f) => free.reduce((a, c) => (f(c) < f(a) ? c : a)); return [by((c) => c.x + c.y), by((c) => -c.x - c.y)]; });
        await key(tab, "Escape"); await wait(200);
        row.box = perMove(await tab.during(async () => { await mouse(tab, "mousePressed", from.x, from.y, true); const n = 60; const began = Date.now(); for (let i = 1; i <= n; i += 1) { void mouse(tab, "mouseMoved", from.x + (to.x - from.x) * i / n, from.y + (to.y - from.y) * i / n, true); const left = began + i * 16.7 - Date.now(); if (left > 0) await wait(left); } await mouse(tab, "mouseMoved", to.x, to.y, true); await mouse(tab, "mouseReleased", to.x, to.y, false); await wait(400); })); row.box.chosen = await chosen(tab);
        // Half of the pieces moves and the other half stands: a box over the left half of the view, and the chosen table nearest its middle is taken.
        await key(tab, "Escape"); await wait(200);
        { const mx = mid.x - 2; await mouse(tab, "mousePressed", from.x, from.y, true); for (let i = 1; i <= 12; i += 1) { await mouse(tab, "mouseMoved", from.x + (mx - from.x) * i / 12, from.y + (to.y - from.y) * i / 12, true); } await mouse(tab, "mouseReleased", mx, to.y, false); await wait(500); }
        const halfOf = await chosen(tab);
        const grip = await tab.page.evaluate(({ x, y }) => { let best = null; for (const b of document.querySelectorAll('[data-furniture-id][aria-pressed="true"]')) { const at = window.__lab.where(b.dataset.furnitureId); if (at === null || !at.open) continue; const far = Math.hypot(at.x - x, at.y - y); if (best === null || far < best.far) best = { far, id: b.dataset.furnitureId }; } return best?.id ?? null; }, { x: (from.x + mid.x) / 2, y: mid.y });
        if (grip !== null && halfOf > 1 && halfOf < pieces) { row.half = await drag(tab, grip, 60, { profile: read !== null && run === 0 }); row.half.chosen = halfOf; }
        await key(tab, "Escape"); await wait(200); row.chooseAll = await tab.during(async () => { await key(tab, "Control+a"); await wait(400); }); row.chooseAll.chosen = await chosen(tab);
        if (row.chooseAll.chosen > 1) row.all = await drag(tab, one, 60, { profile: read !== null && run === 0 });
        // Typing: the note of the chosen table, then the search in the list of pieces.
        await key(tab, "Escape"); await tab.page.evaluate((id) => document.querySelector(`[data-furniture-id="${id}"]`)?.click(), one); await wait(500);
        const type = async (selector, words) => { const box = tab.page.locator(selector).first(); if (await box.count() === 0) return null; await box.focus(); const typed = await tab.during(async () => { for (const c of words) { await tab.page.keyboard.press(c === " " ? "Space" : c); await wait(70); } }); return { ...typed, perKey: r1(typed.script / words.length), taskPerKey: r1(typed.task / words.length) }; };
        await tab.page.evaluate(() => { for (const d of document.querySelectorAll('#reference-object-notes details')) d.open = true; }); await wait(200);
        row.note = await type('textarea[aria-labelledby="object-note-label"]', "keep the exit clear");
        const settled = tab.page.waitForResponse((a) => a.url().includes("/objects/batch") && a.request().method() === "POST", { timeout: 12_000 }).catch(() => null);
        // The save: three seconds after the last change the whole plan goes.
        await db.query("SELECT pg_stat_statements_reset()").catch(() => undefined);
        const saved = await tab.during(async () => { await tab.page.locator("canvas").first().evaluate(() => { document.activeElement?.blur(); }); const answer = await settled; await wait(900); return answer === null ? null : { status: answer.status(), sentKb: r1((answer.request().postData()?.length ?? 0) / 1024), gotKb: r1((await answer.body().catch(() => Buffer.alloc(0))).length / 1024), ms: r1(answer.request().timing().responseEnd - answer.request().timing().requestStart), pieces: JSON.parse(answer.request().postData() ?? "{}").objects?.length, says: answer.status() === 200 ? "" : (await answer.text().catch(() => "")).slice(0, 200) }; });
        const asked = await db.query("SELECT calls, rows, round(total_exec_time::numeric,1) AS ms, left(regexp_replace(query, '\\s+', ' ', 'g'), 90) AS q FROM pg_stat_statements WHERE query NOT ILIKE '%pg_stat_statements%' ORDER BY total_exec_time DESC LIMIT 25").catch(() => ({ rows: [] }));
        row.save = { ...saved, statements: asked.rows.reduce((a, q) => a + Number(q.calls), 0), dbMs: r1(asked.rows.reduce((a, q) => a + Number(q.ms), 0)), most: asked.rows.slice(0, 6), words: await tab.page.evaluate(() => [...document.querySelectorAll('[role="alert"],[role="status"]')].map((e) => e.textContent.trim()).filter(Boolean).slice(0, 6)) };
        row.search = await type('input[aria-label="Find a table or piece"]', "table 2");
        const u = row.undo.map((x) => x.script);
        console.log(`${label} ${plan} x${cpu} act ${run}: still hand ${row.hover.msPerMove} ms a move; one piece ${row.one.msPerMove} (task ${row.one.taskPerMove}, ${row.one.moves} moves, moved ${row.one.moved}, drop ${row.one.drop.script}); eleven ${row.ten.msPerMove} (moved ${row.ten.moved}); all ${row.all ? `${row.all.msPerMove} (${row.chooseAll.chosen} chosen, ${row.all.moves} moves, moved ${row.all.moved})` : `not tried (${row.chooseAll.chosen})`}; half ${row.half ? `${row.half.msPerMove} (${row.half.chosen} chosen, moved ${row.half.moved})` : `not tried (${halfOf})`}; undo ${middle(u)} (worst ${Math.max(...u)}); choose ${row.choose.script}; box ${row.box.msPerMove} (${row.box.chosen}); everything chosen ${row.chooseAll.script}; note ${row.note?.perKey} a key; search ${row.search?.perKey} a key; save ${row.save.got?.status} ${row.save.got?.sentKb} kB sent ${row.save.got?.gotKb} kB back ${row.save.got?.ms} ms, script ${row.save.script}, ${row.save.statements} statements ${row.save.dbMs} ms; parts drawn again per move ${row.oneCounted.renderedPerMove}`);
      }
      if (parts.has("rest")) {
        row.calm = await rests(tab); const secs = 10;
        const front = await tab.during(() => wait(secs * 1000)); const second = await tab.context.newPage(); await second.goto("about:blank"); await second.bringToFront(); await wait(1500);
        let hiddenNow = await tab.page.evaluate(() => document.visibilityState);
        // Playwright tells every page that it is looked at; without that, and with its window put away, it is truly hidden.
        if (hiddenNow !== "hidden") { await tab.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => undefined); const { windowId } = await tab.cdp.send("Browser.getWindowForTarget").catch(() => ({})); if (windowId !== undefined) await tab.cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } }).catch(() => undefined); await wait(1500); hiddenNow = await tab.page.evaluate(() => document.visibilityState); } const hidden = await tab.during(() => wait(secs * 1000)); await second.close(); await tab.page.bringToFront(); await wait(800);
        const back = await tab.during(() => wait(2000)); const each = (x) => ({ scriptPerSecond: r1(x.script / secs), taskPerSecond: r1(x.task / secs), raf: r1(x.raf / secs), drawCalls: x.drawCalls, timers: r1(x.timers / secs), requests: x.requests, commits: x.commits + x.sceneCommits });
        row.rest = { front: each(front), hiddenIs: hiddenNow, hidden: each(hidden), back: { script: back.script, drawCalls: back.drawCalls } };
        console.log(`${label} ${plan} x${cpu} rest: in front ${JSON.stringify(row.rest.front)}; ${hiddenNow} ${JSON.stringify(row.rest.hidden)}`);
      }
    } catch (error) { row.failed = String(error.stack ?? error).slice(0, 900); console.log(`${label} ${plan} run ${run} FAILED: ${row.failed.slice(0, 500)}`); await tab.page.screenshot({ path: `${OUT}/${label}-${room}-${pieces}-failed.png` }).catch(() => undefined); }
    row.faults = tab.faults.slice(0, 8); if (row.faults.length) console.log(`   faults: ${row.faults.join(" | ").slice(0, 400)}`);
    results.push(row); save(); await tab.context.close();
  }
  if (parts.has("memory")) {
    const tab = await newPage(); const goes = [];
    try {
      // One document all along: a light page first, then the planner and back again by the app's own history, as Back and Forward do.
      await tab.page.goto(`${SITE}/privacy`, { waitUntil: "load" }); await wait(2500); await tab.sweep();
      const note = async (what) => { await tab.sweep(); const w = await tab.weigh(); const c = await tab.cdp.send("Memory.getDOMCounters"); const more = await tab.page.evaluate(() => ({ alive: window.__lab.alive(), made: { ...window.__lab.made }, gone: { ...window.__lab.gone }, bytes: { ...window.__lab.bytes } })); more.programs = await programs(browser); const row = { what, heapMb: r1(w.heap), nodes: c.nodes, listeners: c.jsEventListeners, documents: c.documents, ...more }; goes.push(row); console.log(`${label} ${plan} memory ${what}: heap ${row.heapMb} MB, elements ${row.nodes}, listeners ${row.listeners}, alive ${JSON.stringify(row.alive)}, graphics MB ${JSON.stringify(Object.fromEntries(Object.entries(row.bytes ?? {}).map(([k, v]) => [k, r1(v / 1048576)])))}, browser MB ${JSON.stringify(row.programs)}`); };
      await note("before");
      await tab.page.evaluate((to) => { history.pushState({ usr: null, key: "made-up", idx: (history.state?.idx ?? 0) + 1 }, "", to); dispatchEvent(new PopStateEvent("popstate", { state: history.state })); }, `/plan/${planId(room, pieces)}`);
      const rounds = Number(args.rounds ?? 10);
      for (let i = 1; i <= rounds; i += 1) {
        if (i > 1) await tab.page.goForward({ waitUntil: "commit" }).catch(() => undefined);
        await ready(tab, pieces); if (i === 1 || i === rounds) await note(`in ${i}`);
        await tab.page.goBack({ waitUntil: "commit" }).catch(() => undefined); await tab.page.waitForFunction(() => document.querySelector('[data-testid="cockpit-shell"]') === null, undefined, { timeout: 20_000 }); await tab.page.evaluate(() => { window.__r3f = undefined; }); await wait(1500);
        await note(`left ${i}`);
      }
      if (args.wait) { await wait(Number(args.wait) * 1000); await note(`left, ${args.wait} s later`); }
      if (args.snapshot) { const chunks = []; tab.cdp.on("HeapProfiler.addHeapSnapshotChunk", (e) => chunks.push(e.chunk)); await tab.cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false }); writeFileSync(`${OUT}/${label}-${room}-${pieces}.heapsnapshot`, chunks.join("")); }
    } catch (error) { goes.push({ failed: String(error.stack ?? error).slice(0, 600) }); console.log(`${label} ${plan} memory FAILED: ${String(error).slice(0, 400)}`); await tab.page.screenshot({ path: `${OUT}/${label}-${room}-${pieces}-memory-failed.png` }).catch(() => undefined); }
    results.push({ ...base, memory: goes, faults: tab.faults.slice(0, 8) }); save(); await tab.context.close();
  }
}
await browser.close(); await db.end(); save();
