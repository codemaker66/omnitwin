// What a page does while nobody touches it: in front, then with another tab in front, then looked at again. 10x win hunt, part background.
//   node idle.mjs --port=5690 --pages=diary,dayboard --front=180 --hidden=420 [--cpu=1] [--together=4] [--label=x] [--settle=25]
// It drives Chrome by its own wire (no test tool holds the page "in front" for ever), one browser for each page, so that processor time belongs to that page.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tokenFor } from "./bench/token.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.length === 0 ? "yes" : v.join("=")]; }));
const port = Number(args.port ?? 5690);
const TREE = process.env.TENX_TREE;
const OUT = args.out ?? join(import.meta.dirname, "results");
mkdirSync(OUT, { recursive: true });
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const spki = readFileSync(args.spki ?? join(import.meta.dirname, "cert", "spki.txt"), "utf8");
const V = "7a000000-0000-4000-8000-000000000001";
const ids = JSON.parse(args.ids ?? "{}");
const ADMIN = { id: "7a000000-0000-4000-8000-000000000011", email: "admin@example.test", name: "Made Up", role: "admin", platformRole: "none", venueId: V };
const who = args.who === undefined ? ADMIN : { ...ADMIN, ...JSON.parse(args.who) };
const PAGES = {
  blank: { path: null },
  front: { path: "/" }, login: { path: "/login" }, pricing: { path: "/pricing" }, quiz: { path: "/quiz" }, tradeshouse: { path: "/trades-house" }, fresh: { path: "/fresh" }, landing: { path: "/landing" }, livinghall: { path: "/living-hall" }, tour: { path: "/tour" },
  desk: { path: "/dashboard?view=enquiries", as: who }, pipeline: { path: "/dashboard?view=pipeline", as: who }, reviews: { path: "/dashboard?view=reviews", as: who }, review: { path: `/dashboard?view=reviews&review=${ids.review ?? ""}`, as: who },
  proposals: { path: "/dashboard?view=proposals", as: who }, rota: { path: "/dashboard?view=rota", as: who }, home: { path: "/dashboard", as: who },
  diary: { path: "/diary", as: who }, dayboard: { path: "/hallkeeper/today", as: who }, wall: { path: "/hallkeeper/today?register=wall", as: who },
  ops: { path: `/ops/events/${ids.event ?? ""}`, as: who }, sheet: { path: `/hallkeeper/${ids.plan ?? ""}?eventId=${ids.event ?? ""}`, as: who }, client: { path: `/events/${ids.event ?? ""}`, as: ids.client ?? who },
};
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

class Wire {
  constructor(ws) { this.ws = ws; this.n = 0; this.asked = new Map(); this.hears = []; ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id !== undefined) { const a = this.asked.get(d.id); this.asked.delete(d.id); if (d.error) a?.[1](new Error(d.error.message)); else a?.[0](d.result); } else for (const h of this.hears) h(d); }; }
  send(method, params = {}, sessionId = undefined) { this.n += 1; const id = this.n; return new Promise((ok, no) => { this.asked.set(id, [ok, no]); this.ws.send(JSON.stringify({ id, method, params, sessionId })); }); }
}

// --member=<n> --key=<port of the first server>: the page holds a really signed sign-in token of that member of the team, renewed as the provider's script renews it.
const signed = args.member === undefined ? null : () => tokenFor(Number(args.key), 1, Number(args.member));

/** Before the page's own scripts: sign-in, and counters for timers, frames and React's draws. */
function counters(user, token) {
  if (user && token) {
    // The browser tests' sign-in gives the page its person as text (main.tsx); here the page is given the signed token in its place.
    window.__token = token; const text = JSON.stringify; const said = text(Object.fromEntries(["id", "email", "role", "platformRole", "venueId"].map((k) => [k, user[k]])));
    JSON.stringify = (...a) => { const s = text(...a); return s === said ? window.__token : s; };
  }
  if (user) {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_E2E_LIVE__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user });
    try { localStorage.setItem(`venviewer:diary-welcome-seen:${user.id}`, "1"); } catch { /* none */ }
  }
  const c = { timers: 0, frames: 0, draws: 0, long: 0, longest: 0, by: {}, hiddenAt: 0 };
  window.__bg = c;
  const name = (f) => { const s = typeof f === "function" ? Function.prototype.toString.call(f).replace(/\s+/gu, " ").slice(0, 90) : "words"; return s; };
  const st = window.setTimeout, si = window.setInterval, ra = window.requestAnimationFrame;
  const tell = (f, what) => function told(...rest) { c[what] += 1; const n = `${what}: ${name(f)}`; c.by[n] = (c.by[n] ?? 0) + 1; return f.apply(this, rest); };
  window.setTimeout = (f, ms, ...r) => st.call(window, typeof f === "function" ? tell(f, "timers") : f, ms, ...r);
  window.setInterval = (f, ms, ...r) => si.call(window, typeof f === "function" ? tell(f, "timers") : f, ms, ...r);
  window.requestAnimationFrame = (f) => ra.call(window, tell(f, "frames"));
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { renderers: new Map(), supportsFiber: true, checkDCE() {}, inject(r) { const id = this.renderers.size + 1; this.renderers.set(id, r); return id; }, onScheduleFiberRoot() {}, onCommitFiberRoot() { c.draws += 1; }, onPostCommitFiberRoot() {}, onCommitFiberUnmount() {} };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { c.long += 1; c.longest = Math.max(c.longest, Math.round(e.duration)); } }).observe({ type: "longtask" }); } catch { /* none */ }
}

async function one(name) {
  const page = PAGES[name];
  const profile = mkdtempSync(join(OUT, "profile-"));
  const chrome = spawn(chromium.executablePath(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--mute-audio", "--no-sandbox",
    `--ignore-certificate-errors-spki-list=${spki}`, "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", args.size === "phone" ? "--window-size=390,844" : "--window-size=1440,900", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const row = { page: name, cpu: Number(args.cpu ?? 1) };
  try {
    const address = await new Promise((ok, no) => { let words = ""; chrome.stderr.on("data", (d) => { words += d; const m = /ws:\/\/\S+/u.exec(words); if (m) ok(m[0]); }); setTimeout(() => no(new Error(`the browser did not start: ${words.slice(0, 300)}`)), 30_000); });
    const ws = new WebSocket(address);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    const wire = new Wire(ws);
    // A browser that starts slowly answers before it has a page.
    const firstPage = async () => { for (let i = 0; i < 100; i += 1) { const f = (await wire.send("Target.getTargets")).targetInfos.find((t) => t.type === "page"); if (f) return f; await wait(200); } return (await wire.send("Target.createTarget", { url: "about:blank" })); };
    const first = await firstPage();
    const { sessionId } = await wire.send("Target.attachToTarget", { targetId: first.targetId, flatten: true });
    const s = (m, p) => wire.send(m, p, sessionId);
    const events = [];
    const kept = new Map();
    wire.hears.push((d) => {
      if (d.sessionId !== sessionId) return;
      const p = d.params;
      if (d.method === "Network.requestWillBeSent") kept.set(p.requestId, { at: Date.now(), kind: "ask", method: p.request.method, url: p.request.url });
      else if (d.method === "Network.responseReceived") { const k = kept.get(p.requestId); if (k) k.status = p.response.status; }
      else if (d.method === "Network.loadingFinished") { const k = kept.get(p.requestId); if (k) { k.bytes = p.encodedDataLength; events.push(k); kept.delete(p.requestId); } }
      else if (d.method === "Network.loadingFailed") { const k = kept.get(p.requestId); if (k) { k.failed = p.errorText; events.push(k); kept.delete(p.requestId); } }
      else if (d.method === "Network.webSocketFrameReceived") events.push({ at: Date.now(), kind: "heard", bytes: p.response.payloadData.length, type: /"type":"([^"]+)"/u.exec(p.response.payloadData)?.[1] });
      else if (d.method === "Network.webSocketFrameSent") events.push({ at: Date.now(), kind: "said", bytes: p.response.payloadData.length });
      else if (d.method === "Network.webSocketCreated") events.push({ at: Date.now(), kind: "socket", url: p.url });
      else if (d.method === "Runtime.exceptionThrown") events.push({ at: Date.now(), kind: "mistake", words: String(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 200) });
    });
    await s("Page.enable"); await s("Network.enable"); await s("Performance.enable"); await s("Runtime.enable");
    await s("Page.addScriptToEvaluateOnNewDocument", { source: `(${counters})(${JSON.stringify(page.as ?? null)}, ${JSON.stringify(signed?.() ?? null)})` });
    if (signed !== null) setInterval(() => { s("Runtime.evaluate", { expression: `window.__token = ${JSON.stringify(signed())}` }).catch(() => undefined); }, 25_000).unref();
    if (row.cpu > 1) await s("Emulation.setCPUThrottlingRate", { rate: row.cpu });
    if (page.path !== null) await s("Page.navigate", { url: `https://site.localhost:${port}${page.path}` });
    await wait(Number(args.settle ?? 25) * 1000);
    const look = async (expression) => (await s("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;
    const snap = async () => {
      const m = Object.fromEntries((await s("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
      const p = (await wire.send("SystemInfo.getProcessInfo")).processInfo;
      const of = (t) => p.filter((x) => x.type === t).reduce((a, x) => a + x.cpuTime, 0);
      return { at: Date.now(), task: m.TaskDuration, script: m.ScriptDuration, layout: m.LayoutDuration + m.RecalcStyleDuration, heapMb: Math.round(m.JSHeapUsedSize / 1e5) / 10, nodes: m.Nodes, page: of("renderer"), draw: of("GPU"), rest: of("browser") + of("utility"), bg: await look("JSON.parse(JSON.stringify(window.__bg ?? null))"), state: await look("document.visibilityState") };
    };
    const framesDrawn = async () => {
      let n = 0; let done;
      const over = new Promise((ok) => { done = ok; });
      const hear = (d) => { if (d.method === "Tracing.dataCollected") n += d.params.value.filter((e) => e.name === "DrawFrame").length; if (d.method === "Tracing.tracingComplete") done(); };
      wire.hears.push(hear);
      await wire.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["disabled-by-default-devtools.timeline.frame", "devtools.timeline.frame"] } });
      await wait(5000);
      await wire.send("Tracing.end");
      await Promise.race([over, wait(5000)]);
      wire.hears.splice(wire.hears.indexOf(hear), 1);
      return Math.round(n / 5 * 10) / 10;
    };
    const part = (from, to) => {
      const secs = (to.at - from.at) / 1000;
      const mine = events.filter((e) => e.at >= from.at && e.at < to.at);
      const asks = mine.filter((e) => e.kind === "ask" && e.method !== "OPTIONS");
      const by = {};
      for (const e of asks) { const u = new URL(e.url); const k = `${e.method} ${u.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gu, ":id")}`; by[k] ??= { n: 0, bytes: 0, failed: 0 }; by[k].n += 1; by[k].bytes += e.bytes ?? 0; if (e.failed || e.status >= 400) by[k].failed += 1; }
      const frames = {}; for (const e of mine.filter((x) => x.kind === "heard")) frames[e.type] = (frames[e.type] ?? 0) + 1;
      const perMin = (x) => Math.round(x / secs * 600) / 10;
      const ms = (x) => Math.round(x * 1000 / secs * 60);
      const counts = to.bg === null || from.bg === null ? null : Object.fromEntries(Object.entries(to.bg.by).map(([k, v]) => [k, v - (from.bg.by[k] ?? 0)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 8));
      return { seconds: Math.round(secs), state: to.state, askedPerMin: perMin(asks.length), kbPerMin: Math.round(asks.reduce((a, e) => a + (e.bytes ?? 0), 0) / 1024 / secs * 600) / 10, by, heardPerMin: perMin(mine.filter((e) => e.kind === "heard").length), frames, saidPerMin: perMin(mine.filter((e) => e.kind === "said").length), sockets: mine.filter((e) => e.kind === "socket").length,
        timersPerMin: perMin((to.bg?.timers ?? 0) - (from.bg?.timers ?? 0)), framesPerMin: perMin((to.bg?.frames ?? 0) - (from.bg?.frames ?? 0)), drawsPerMin: perMin((to.bg?.draws ?? 0) - (from.bg?.draws ?? 0)), long: (to.bg?.long ?? 0) - (from.bg?.long ?? 0), longest: to.bg?.longest, who: counts,
        taskMsPerMin: ms(to.task - from.task), scriptMsPerMin: ms(to.script - from.script), layoutMsPerMin: ms(to.layout - from.layout), pageCpuMsPerMin: ms(to.page - from.page), drawCpuMsPerMin: ms(to.draw - from.draw), restCpuMsPerMin: ms(to.rest - from.rest), heapMb: to.heapMb, nodes: to.nodes,
        mistakes: mine.filter((e) => e.kind === "mistake").map((e) => e.words).slice(0, 3) };
    };
    const a = await snap();
    row.title = await look("document.title"); row.words = await look("document.body?.innerText.slice(0, 160)");
    row.opening = part({ at: 0, bg: { by: {}, timers: 0, frames: 0, draws: 0, long: 0 }, task: 0, script: 0, layout: 0, page: 0, draw: 0, rest: 0 }, a).by;
    row.shownFrames = await framesDrawn();
    // --watch=<seconds>: a look every second, to see one bad moment from inside a page: draws, work, and the words about trouble.
    if (args.watch) {
      row.watch = [];
      let last = await snap(); let words = ""; let shot = false; let trouble = 0; let there = null; const from = Date.now();
      for (let n = 0; n < Number(args.watch); n += 1) {
        await wait(1000);
        const now = await snap();
        const said = await look(`[...new Set((document.body?.innerText ?? "").split("\\n").filter((l) => /couldn|could not|too many|not live|offline|reconnect|try again|unavailable|out of date|since /iu.test(l)))].slice(0, 6).join(" | ").slice(0, 500)`);
        const mine = events.filter((e) => e.at >= last.at && e.at < now.at);
        const refusedNow = mine.filter((e) => e.kind === "ask" && e.status === 429).length;
        const one = { t: new Date(now.at).toISOString().slice(11, 19), draws: (now.bg?.draws ?? 0) - (last.bg?.draws ?? 0), workMs: Math.round((now.task - last.task) * 1000), long: (now.bg?.long ?? 0) - (last.bg?.long ?? 0), presence: mine.filter((e) => e.type === "presence").length, asked: mine.filter((e) => e.kind === "ask").length, refused: refusedNow };
        if (said !== words) { one.words = said; words = said; }
        // --seek=<words> or --find=<selector>: when does it stand on the page?
        const has = args.seek ? await look(`(document.body?.innerText ?? "").includes(${JSON.stringify(args.seek)})`) : args.find ? await look(`document.querySelector(${JSON.stringify(args.find)}) !== null`) : null;
        if (has !== there) { one.has = has; there = has; one.after = Math.round((now.at - from) / 1000); }
        if (refusedNow > 0 && trouble === 0) trouble = n;
        if (args.shot && !shot && trouble > 0 && n >= trouble + 6) { shot = true; const { data } = await s("Page.captureScreenshot", { format: "jpeg", quality: 60 }); writeFileSync(join(OUT, `${args.label ?? "idle"}-${name}-trouble.jpg`), Buffer.from(data, "base64")); }
        if (one.draws + one.asked + one.presence > 0 || one.words !== undefined || one.has !== undefined) row.watch.push(one);
        last = now;
      }
    }
    const b0 = await snap();
    await wait(Number(args.front ?? 180) * 1000);
    const b = await snap();
    row.front = part(b0, b);
    if (Number(args.hidden ?? 0) > 0) {
      const other = await wire.send("Target.createTarget", { url: "about:blank" });
      await wire.send("Target.activateTarget", { targetId: other.targetId });
      await wait(1500);
      const h0 = await snap();
      row.hiddenFrames = await framesDrawn();
      const half = Number(args.hidden) * 1000;
      // The browser slows a hidden page's timers to one a minute after five minutes: the last part is told apart.
      const early = Math.min(half, 200_000);
      const h1 = await snap(); await wait(early);
      const h2 = await snap(); row.hidden = part(h1, h2);
      if (half > early) { await wait(half - early); const h3 = await snap(); row.hiddenLater = part(h2, h3); }
      const r0 = await snap();
      await wire.send("Target.activateTarget", { targetId: first.targetId });
      await wait(10_000);
      row.back = part(r0, await snap());
      void h0;
    }
    if (args.shot) { const { data } = await s("Page.captureScreenshot", { format: "jpeg", quality: 60 }); writeFileSync(join(OUT, `${args.label ?? "idle"}-${name}.jpg`), Buffer.from(data, "base64")); }
    if (args.events) row.events = events.map((e) => ({ ...e, at: e.at - a.at }));
    await wire.send("Browser.close").catch(() => undefined);
  } catch (error) { row.failed = String(error.message).slice(0, 300); }
  chrome.kill();
  await wait(800);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* left for the machine */ }
  return row;
}

const names = (args.pages ?? "diary").split(",");
const rows = [];
const next = async () => { for (let n = names.shift(); n !== undefined; n = names.shift()) { const r = await one(n); rows.push(r); say(r); } };
function say(r) {
  if (r.failed) { console.log(`${r.page}: FAILED ${r.failed}`); return; }
  const line = (w, p, f) => p && console.log(`${r.page} ${w} (${p.state}, ${p.seconds} s, processor x${r.cpu}): asks ${p.askedPerMin}/min, ${p.kbPerMin} kB/min; heard ${p.heardPerMin}, said ${p.saidPerMin}; timers ${p.timersPerMin}, frame calls ${p.framesPerMin}, draws ${p.drawsPerMin} /min; main thread ${p.taskMsPerMin} ms/min (script ${p.scriptMsPerMin}, layout ${p.layoutMsPerMin}); processor page ${p.pageCpuMsPerMin} + drawing ${p.drawCpuMsPerMin} + browser ${p.restCpuMsPerMin} ms/min${f === undefined ? "" : `; ${f} frames/s`}; ${p.heapMb} MB; ${Object.entries(p.by).map(([k, v]) => `${k} x${v.n}${v.failed ? ` (${v.failed} failed)` : ""}`).join(", ")}`);
  for (const w of r.watch ?? []) if (w.draws > 5 || w.refused > 0 || w.words !== undefined || w.long > 0 || w.has !== undefined) console.log(`${r.page} ${w.t}: draws ${w.draws}, work ${w.workMs} ms, long ${w.long}, presence frames ${w.presence}, asked ${w.asked}, refused ${w.refused}${w.has === undefined ? "" : `, ${w.has ? "NOW HAS" : "has not"} what is sought (${w.after} s of watching)`}${w.words === undefined ? "" : `, says "${w.words}"`}`);
  if (r.watch) { const sum = (k) => r.watch.reduce((n, w) => n + (w[k] ?? 0), 0); const words = r.watch.filter((w) => w.words !== undefined); const seen = r.watch.find((w) => w.has === true);
    console.log(`SUM ${args.label} ${r.page}: asked ${sum("asked")}, refused ${sum("refused")}; what was sought ${seen === undefined ? "NEVER came" : `stood there at ${seen.t}`}; words of trouble shown ${words.filter((w) => w.words !== "").length} times, at the end "${words.at(-1)?.words ?? ""}"`); }
  line("front", r.front, r.shownFrames); line("hidden", r.hidden, r.hiddenFrames); line("hidden, later", r.hiddenLater); line("looked at again", r.back);
}
await Promise.all(Array.from({ length: Number(args.together ?? 4) }, next));
writeFileSync(join(OUT, `idle-${args.label ?? "idle"}.json`), JSON.stringify({ at: new Date().toISOString(), args, rows }, null, 1));
