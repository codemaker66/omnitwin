// Opens a page the way a person does and says how long it took and what it cost. 10x win hunt, 24 Dec 2026.
//
//   node <bench>/visit.mjs --url=https://site.localhost:5660/ --ready="h1" --device=oldphone --runs=5 --visits=first,again --label=front
//     --ready=<selector>    the page counts as there in the first painted frame where this can be seen (a size, in the window, opaque, words or a picture in it)
//     --more=<selector>     a second thing to time in the same way (for example the list's first row)
//     --device=             office (1440x900, 50 Mbit/s, 20 ms) | phone (390x844, processor 4x slower, 9 Mbit/s, 60 ms) | oldphone (6x slower, 1.6 Mbit/s, 150 ms) | bare (nothing slowed)
//     --visits=first,again  each run is a new browser profile; "again" opens the address once more in the same one (cache kept, a new tab)
//     --as=admin            sign in the browser tests' way as the venue's admin (or --user='{"id":..,"email":..,"name":..,"role":..,"platformRole":"none","venueId":..}')
//     --live                a public page of the real site, read-only: the line's round trip is then put in by the browser, every other host but the site is refused unless --allow=host,host
//     --block=<regexp>      these addresses fail at once (what would the wait be without them?)
//     --after=<command file.mjs>  a module whose default export (page, cdp) runs after the page is there; what it returns is kept
//     --settle=1500         how long to go on listening after the page is there
// For a site from site.mjs, start that one with --rtt=20, 60 or 150 to match the device. Prints middle and worst; everything goes to results/visit-<label>.json.
// A copy of bench/visit.mjs with four more things to ask (part public): --wire (the line is slowed underneath the browser, not by it), --inject=<file> (runs at the very start of the page),
// Three more for the trace: --gap=<ms>|silent (how long after a visit is shut the next begins: 400 as before; "silent" = once nothing has waited on the line for two seconds), --trace=<file> (the last visit is recorded), --press=enquire|login (a real tap or click as soon as its words can be seen; and when what it leads to stands there).
// --alive=<selector> (first time it is in the page at all), --drop=<from ms>,<for ms>,<device> (the line goes dead and comes back), --refuse=<pattern,pattern> (these files are never asked for).
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { HOME, RESULTS, TREE, waitForNoQuiet } from "../bench/home.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.length === 0 ? "yes" : v.join("=")]; }));
waitForNoQuiet();
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36" };
const DEVICES = {
  bare: { page: { viewport: { width: 1440, height: 900 } }, cpu: 1, mbps: 0, rtt: 0 },
  office: { page: { viewport: { width: 1440, height: 900 } }, cpu: 1, mbps: 50, rtt: 20 },
  phone: { page: PHONE, cpu: 4, mbps: 9, rtt: 60 },
  oldphone: { page: PHONE, cpu: 6, mbps: 1.6, rtt: 150 },
};
const device = DEVICES[args.device ?? "office"];
if (device === undefined) throw new Error(`--device is one of ${Object.keys(DEVICES).join(", ")}`);
if (args.wire !== undefined) { device.mbps = 0; device.rtt = 0; }
const url = new URL(args.url);
const live = args.live !== undefined;
if (live && /^\/(plan|v\/|editor)/u.test(url.pathname)) throw new Error("Never the live planner: it stores a draft when it opens");
const allowed = [url.hostname, ...(live ? (args.allow ?? "").split(",").filter(Boolean) : ["*.localhost", "127.0.0.1"])];
const user = args.user !== undefined ? JSON.parse(args.user) : args.as === "admin"
  ? { id: "7a000000-0000-4000-8000-000000000011", email: "admin@example.test", name: "Made Up", role: "admin", platformRole: "none", venueId: "7a000000-0000-4000-8000-000000000001" } : null;
const runs = Number(args.runs ?? 5);
const visits = (args.visits ?? "first").split(",");
const settle = Number(args.settle ?? 1500);
const afterwards = args.after === undefined ? null : (await import(pathToFileURL(resolve(args.after)).href)).default;
const SCRATCH = `${HOME}/scratch`;
mkdirSync(SCRATCH, { recursive: true });
const spki = existsSync(`${HOME}/bench/cert/spki.txt`) ? readFileSync(`${HOME}/bench/cert/spki.txt`, "utf8") : "";

/** In the page, before its own scripts: looks at each frame whether the wanted things can be seen, and reads the clock once that frame is painted. */
function clock({ wanted, alive }) {
  const marks = {};
  window.__tenx = { marks, long: [], paints: {}, largest: null, shift: 0 };
  const watch = (type, take) => { try { new PerformanceObserver((list) => { for (const e of list.getEntries()) take(e); }).observe({ type, buffered: true }); } catch { /* not in this browser */ } };
  watch("longtask", (e) => window.__tenx.long.push([Math.round(e.startTime), Math.round(e.duration)]));
  watch("paint", (e) => { window.__tenx.paints[e.name] = Math.round(e.startTime); });
  watch("largest-contentful-paint", (e) => { window.__tenx.largest = { at: Math.round(e.startTime), size: e.size, what: (e.url || e.element?.tagName || "").slice(-80) }; });
  watch("layout-shift", (e) => { if (!e.hadRecentInput) window.__tenx.shift += e.value; });
  const seen = (element) => {
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) return false;
    if (getComputedStyle(element).visibility === "hidden") return false;
    let opacity = 1;
    for (let node = element; node instanceof Element; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
    if (opacity < 0.95) return false;
    if (element.tagName === "IMG") return element.complete && element.naturalWidth > 0;
    return element.tagName === "CANVAS" || (element.textContent ?? "").trim().length > 0 || element.querySelector("img,canvas,svg,input") !== null || element.tagName === "INPUT";
  };
  const look = () => {
    let left = false;
    for (const [name, selector] of Object.entries(wanted)) {
      if (marks[name] !== undefined) continue;
      if ([...document.querySelectorAll(selector)].some(seen)) {
        marks[name] = -1;
        const channel = new MessageChannel();
        channel.port1.onmessage = () => { marks[name] = Math.round(performance.now()); };
        channel.port2.postMessage(null);
      } else left = true;
    }
    if (left) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  window.__tenx.lost = 0; window.__tenx.frames = 0;
  const watchOn = () => {
    if (marks.ready > 0) { window.__tenx.frames += 1; if (![...document.querySelectorAll(wanted.ready)].some(seen)) window.__tenx.lost += 1; }
    if (alive !== null && window.__tenx.alive === undefined && document.querySelector(alive) !== null) window.__tenx.alive = Math.round(performance.now());
    requestAnimationFrame(watchOn);
  };
  requestAnimationFrame(watchOn);
}

/** What waits: on the line itself (tc's own count) and in the server's sockets, not yet on the line. In bytes. */
const run = (file, list) => new Promise((done) => { execFile(file, list, (error, out) => { done(error ? "" : out); }); });
async function waiting() {
  const [line, sockets] = await Promise.all([run("sudo", ["tc", "-s", "qdisc", "show", "dev", "lo"]), run("ss", ["-tnH", "state", "established", "sport", "=", `:${url.port}`])]);
  const m = /backlog (\d+)([KM]?)b/u.exec(line);
  return { line: m === null ? null : Number(m[1]) * ({ K: 1024, M: 1048576 }[m[2]] ?? 1), server: sockets.split("\n").filter(Boolean).reduce((a, l) => a + Number(l.trim().split(/\s+/u)[1] ?? 0), 0) };
}
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
async function between() {
  const shut = await waiting();
  if (args.gap !== "silent") { await pause(Number(args.gap ?? 400)); return { shut, begins: await waiting() }; }
  let still = performance.now(); const from = still;
  while (performance.now() - still < 2000 && performance.now() - from < 40_000) { await pause(250); const w = await waiting(); if (w.line !== 0 || w.server !== 0) still = performance.now(); }
  return { shut, begins: await waiting(), after: Math.round(performance.now() - from) };
}
/** In the page: says when the link's words can be seen, when the press on it arrives, and when what it leads to stands still in the window. */
function presser(what) {
  const now = () => performance.timeOrigin + performance.now();
  const clear = (element) => { let o = 1; for (let n = element; n instanceof Element; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
  const inside = (element) => { const b = element.getBoundingClientRect(); return b.width > 2 && b.height > 2 && b.top >= -1 && b.bottom <= innerHeight + 1 && getComputedStyle(element).visibility === "visible"; };
  const link = what === "enquire" ? "nav a[href='#enquire']" : "nav a[href='/login']";
  let half = false, seen = false, top = null, still = 0, since = 0;
  window.__say("began", performance.timeOrigin, { path: location.pathname });
  addEventListener("pointerdown", () => { window.__say("down", now(), {}); }, { capture: true });
  addEventListener("click", (event) => { window.__say("click", now(), { on: (event.target.closest?.("a")?.textContent ?? "").trim(), standing: document.getElementById("vv-front-door") !== null }); }, { capture: true });
  const look = () => {
    if (location.pathname === "/" && !seen) {
      const a = [...document.querySelectorAll(link)].find(inside);
      if (a !== undefined) {
        const o = clear(a), b = a.getBoundingClientRect();
        if (!half && o >= 0.5) { half = true; window.__say("half", now(), {}); }
        if (o >= 0.95) { seen = true; const channel = new MessageChannel(); channel.port1.onmessage = () => { window.__say("seen", now(), { x: b.left + b.width / 2, y: b.top + b.height / 2 }); }; channel.port2.postMessage(null); }
      }
    }
    const end = document.querySelector(what === "enquire" ? "#root #rooms-enquiry-title" : ".auth-page__title");
    if (end !== null && inside(end) && clear(end) >= 0.95) {
      const t = end.getBoundingClientRect().top;
      if (top !== null && Math.abs(t - top) < 0.6) { still += 1; if (still === 3) window.__say("stands", since, { top: Math.round(t) }); } else { still = 0; since = now(); }
      top = t;
    } else { top = null; still = 0; }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** On a dead line a question to the page may never be answered: then the visit goes on without the answer, and says so. */
const soon = (ms, asked, instead) => Promise.race([asked.catch((error) => { console.log("no answer:", String(error.message).split("\n")[0].slice(0, 200)); return instead; }), new Promise((done) => { setTimeout(() => { done(instead); }, ms).unref(); })]);
async function one(context, which) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const files = new Map();
  cdp.on("Network.requestWillBeSent", (e) => { const before = e.redirectResponse === undefined ? undefined : files.get(e.requestId); if (before !== undefined) { before.asked ??= before.url; before.url = e.request.url; before.hops = (before.hops ?? 0) + 1; return; } files.set(e.requestId, { url: e.request.url, method: e.request.method, type: e.type, from: e.timestamp }); });
  cdp.on("Network.responseReceived", (e) => { const f = files.get(e.requestId); if (f) { f.status = e.response.status; f.kept = e.response.fromDiskCache === true || e.response.fromPrefetchCache === true; f.type = e.type; } });
  cdp.on("Network.requestServedFromCache", (e) => { const f = files.get(e.requestId); if (f) f.kept = true; });
  cdp.on("Network.loadingFinished", (e) => { const f = files.get(e.requestId); if (f) { f.bytes = e.encodedDataLength; f.to = e.timestamp; } });
  cdp.on("Network.loadingFailed", (e) => { const f = files.get(e.requestId); if (f) { f.failed = e.errorText; f.to = e.timestamp; } });
  await cdp.send("Network.enable");
  await cdp.send("Performance.enable");
  if (device.mbps > 0) await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: live ? device.rtt : 0, downloadThroughput: device.mbps * 125_000, uploadThroughput: device.mbps * 125_000 / 3 });
  if (device.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: device.cpu });
  if (args.block !== undefined) { const rule = new RegExp(args.block, "u"); await page.route((u) => rule.test(u.href), (route) => route.abort()); }
  if (args.refuse !== undefined) await cdp.send("Network.setBlockedURLs", { urls: args.refuse.split(",") }); // refused inside the browser, at no cost of its own
  const mistakes = [];
  page.on("pageerror", (e) => mistakes.push(String(e.message).slice(0, 200)));
  const told = {}, press = which === "login" || which === "enquire"; let pressing = null;
  if (press) {
    await page.exposeBinding("__say", (_, name, at, more) => {
      if (told[name] === undefined) told[name] = { at, ...more };
      if (name === "seen" && pressing === null) pressing = device.page.hasTouch ? page.touchscreen.tap(more.x, more.y) : page.mouse.click(more.x, more.y);
    });
    await page.addInitScript(presser, which);
  }
  const wanted = { ready: args.ready ?? "h1", ...(args.more === undefined ? {} : { more: args.more }) };
  await page.addInitScript(clock, { wanted, alive: args.alive ?? null });
  if (args.inject !== undefined) await page.addInitScript({ path: args.inject });
  if (user !== null) await page.addInitScript((who) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true });
    Object.defineProperty(window, "__OMNITWIN_E2E_LIVE__", { value: true });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: who });
    try { localStorage.setItem(`venviewer:diary-welcome-seen:${who.id}`, "1"); } catch { /* a blank page has no storage */ }
  }, user);
  const row = { visit: which };
  const pieces = [];
  const tracing = args.trace !== undefined && which === visits.at(-1);
  if (tracing) { cdp.on("Tracing.dataCollected", (e) => { pieces.push(...e.value); }); await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordAsMuchAsPossible", traceBufferSizeInKb: 1_000_000, includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "blink.user_timing", "loading", "v8", "blink"], excludedCategories: ["*"] } }); }
  if (args.drop !== undefined) {
    const [from, long, dev] = args.drop.split(",");
    const line = (loss) => { execFile("sudo", ["tc", "qdisc", "change", "dev", dev, "root", "netem", ...args.netem.split(" "), ...(loss ? ["loss", "100%"] : ["loss", "0%"])], (error) => { if (error) console.log("line:", String(error.message).slice(0, 160)); }); };
    setTimeout(() => { line(true); }, Number(from));
    setTimeout(() => { line(false); }, Number(from) + Number(long));
  }
  try {
    await page.goto(url.href, { waitUntil: "commit", timeout: Number(args.limit ?? 90_000) });
    if (press) { for (let i = 0; i < 600 && told.stands === undefined; i += 1) await new Promise((done) => { setTimeout(done, 100); }); if (told.stands === undefined) row.failed = "what the link leads to never stood there"; }
    else await page.waitForFunction(([names, alive]) => names.every((n) => window.__tenx?.marks[n] > 0) && (!alive || window.__tenx.alive !== undefined), [Object.keys(wanted), args.alive !== undefined], { polling: 100, timeout: Number(args.limit ?? 90_000) });
  } catch (error) { row.failed = String(error.message).split("\n")[0].slice(0, 200); }
  await new Promise((done) => { setTimeout(done, press ? 300 : settle); });
  if (tracing) { const over = new Promise((done) => { cdp.once("Tracing.tracingComplete", done); }); await cdp.send("Tracing.end"); await over; writeFileSync(args.trace, JSON.stringify({ traceEvents: pieces })); }
  if (told.began !== undefined) row.press = Object.fromEntries(Object.entries(told).map(([k, v]) => [k, { ...v, at: Math.round(v.at - told.began.at) }]));
  const seen = await soon(10_000, page.evaluate(() => (window.__tenx === undefined ? null : { ...window.__tenx, nodes: document.getElementsByTagName("*").length, title: document.title })), null) ?? { marks: {}, paints: {}, long: [], shift: 0, silent: true };
  if (seen.silent) row.failed = `${row.failed ?? ""} the page gave no answer`;
  const m = Object.fromEntries((await soon(5000, cdp.send("Performance.getMetrics"), { metrics: [] })).metrics.map((x) => [x.name, x.value]));
  const all = [...files.values()].filter((f) => !f.url.startsWith("data:") && !f.url.startsWith("blob:"));
  const fetched = all.filter((f) => f.kept !== true);
  const kinds = {};
  for (const f of fetched) { const k = /\/\/api\./u.test(f.url) || f.type === "Fetch" || f.type === "XHR" ? "answers" : { Script: "scripts", Stylesheet: "styles", Image: "pictures", Font: "fonts", Media: "films", Document: "page" }[f.type] ?? "other"; kinds[k] ??= { n: 0, kb: 0 }; kinds[k].n += 1; kinds[k].kb += (f.bytes ?? 0) / 1024; }
  for (const k of Object.values(kinds)) k.kb = Math.round(k.kb);
  const ready = seen.marks.ready > 0 ? seen.marks.ready : null;
  Object.assign(row, { ready, more: seen.marks.more, alive: seen.alive, lost: seen.lost, frames: seen.frames, type: all.filter((f) => f.type === "Font" && f.to !== undefined).reduce((a, f) => Math.max(a, Math.round((f.to - all[0].from) * 1000)), 0) || undefined, firstPaint: seen.paints["first-contentful-paint"], largest: seen.largest, shift: Math.round(seen.shift * 1000) / 1000,
    blocked: seen.long.reduce((a, [, d]) => a + d - 50, 0), blockedToReady: seen.long.filter(([s]) => ready !== null && s < ready).reduce((a, [, d]) => a + d - 50, 0), longest: Math.max(0, ...seen.long.map(([, d]) => d)), long: seen.long,
    requests: fetched.length, kept: all.length - fetched.length, kb: Math.round(fetched.reduce((a, f) => a + (f.bytes ?? 0), 0) / 1024), kinds, nodes: seen.nodes, heapMb: Math.round(m.JSHeapUsedSize / 104857.6) / 10,
    scriptMs: Math.round(m.ScriptDuration * 1000), layoutMs: Math.round(m.LayoutDuration * 1000), styleMs: Math.round(m.RecalcStyleDuration * 1000), taskMs: Math.round(m.TaskDuration * 1000), mistakes: mistakes.length ? mistakes : undefined,
    files: all.map((f) => ({ url: f.url.replace(url.origin, ""), asked: f.asked, hops: f.hops, type: f.type, status: f.status, kb: Math.round((f.bytes ?? 0) / 102.4) / 10, kept: f.kept, failed: f.failed, from: Math.round((f.from - all[0].from) * 1000), to: f.to === undefined ? undefined : Math.round((f.to - all[0].from) * 1000) })) });
  if (afterwards !== null) row.after = await soon(12_000, afterwards(page, cdp, row), null);
  if (args.shot !== undefined) await page.screenshot({ path: `${RESULTS}/${args.label ?? "visit"}-${which}.png` });
  await soon(5000, page.close(), undefined);
  return row;
}

const rows = [];
for (let run = 0; run < runs; run += 1) {
  const profile = mkdtempSync(join(SCRATCH, "profile-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, ...device.page, timezoneId: "Europe/London", locale: "en-GB", serviceWorkers: "block",
    args: [`--host-resolver-rules=${args.map ? `MAP ${url.hostname} ${args.map}, ` : ""}MAP * ~NOTFOUND, ${(args.map ? ["127.0.0.1"] : allowed).map((h) => `EXCLUDE ${h}`).join(", ")}`, `--ignore-certificate-errors-spki-list=${spki}`, "--disable-background-networking", ...(args.card !== undefined ? ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] : [])],
  });
  try {
    let before = null;
    for (const which of visits) {
      const row = await one(context, which);
      rows.push({ run, ...row, line: before });
      before = await between(); // Chromium writes what it keeps to the disk a little later, too.
    }
  } finally { await soon(8000, context.close(), undefined); try { rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the machine is thrown away */ } }
}
for (const r of rows.filter((x) => x.press !== undefined)) console.log(`${args.label} ${args.device} press ${r.visit}: ${JSON.stringify(r.press)} ${r.failed ?? ""}`);
const middle = (list) => { const s = list.filter((x) => typeof x === "number").sort((a, b) => a - b); return s.length === 0 ? null : s[Math.floor(s.length / 2)]; };
const worst = (list) => { const s = list.filter((x) => typeof x === "number"); return s.length === 0 ? null : Math.max(...s); };
for (const which of visits) {
  const of = rows.filter((r) => r.visit === which);
  const show = (key) => `${String(middle(of.map((r) => r[key])))}/${String(worst(of.map((r) => r[key])))}`;
  const last = of[of.length - 1];
  console.log(`${args.label ?? url.pathname} ${args.device ?? "office"} ${which} (${of.length} goes, middle/worst): there ${show("ready")} ms${args.more ? `, more ${show("more")} ms` : ""}, type ${show("type")}${args.alive ? `, alive ${show("alive")}, lost frames ${show("lost")}` : ""}, first paint ${show("firstPaint")}, largest ${String(middle(of.map((r) => r.largest?.at)))} (${last.largest?.what}), blocked ${show("blocked")} ms, longest ${show("longest")} ms, script ${show("scriptMs")} ms, ${show("requests")} requests, ${show("kb")} kB, elements ${show("nodes")}, memory ${show("heapMb")} MB${of.some((r) => r.failed) ? `, FAILED ${of.filter((r) => r.failed).length}: ${of.find((r) => r.failed).failed}` : ""}`);
  console.log(`   by kind (last go): ${Object.entries(last.kinds).map(([k, v]) => `${k} ${v.n} in ${v.kb} kB`).join(", ")}${last.mistakes ? `; mistakes: ${last.mistakes.join(" | ")}` : ""}`);
}
writeFileSync(`${args.out ?? RESULTS}/visit-${args.label ?? "visit"}-${args.device ?? "office"}${args.go === undefined ? "" : `.${args.go}`}.json`, JSON.stringify({ at: new Date().toISOString(), args, rows }, null, 1));
process.exit(0); // a line that was to come back later is not waited for
