// Memory over a long working day, in a real Chrome driven by its own wire. 10x win hunt, part background, second round ("day").
//   node day.mjs --mode=walk  --port=5690 --rounds=50 --until=560          50 rounds through the desks by the app's own links and buttons, never a reload
//   node day.mjs --mode=loop  --port=5690 --pages=diary,dayboard --times=20 one page alone, entered and left again and again
//   node day.mjs --mode=day   --port=5690 --pages=diary,dayboard --hours=8 --seconds=180   the page left open while its clock, its timers and the live line run a whole day
//   node day.mjs --mode=frames --port=5690 --pages=dayboard --hours=1 --seconds=90 --cpu=6  only the live line's quiet frames, sent quickly, on a slow processor
// No Network or Runtime domain is switched on: both keep things alive by themselves and would look like a leak of the page's.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.length === 0 ? "yes" : v.join("=")]; }));
const port = Number(args.port ?? 5690);
const label = args.label ?? args.mode;
const OUT = args.out ?? join(import.meta.dirname, "results");
mkdirSync(OUT, { recursive: true });
const { chromium } = createRequire(`${process.env.TENX_TREE}/packages/web/package.json`)("@playwright/test");
const spki = readFileSync(args.spki ?? join(import.meta.dirname, "cert", "spki.txt"), "utf8");
const V = "7a000000-0000-4000-8000-000000000001";
const USER = { id: "7a000000-0000-4000-8000-000000000011", email: "admin@example.test", name: "Made Up", role: "admin", platformRole: "none", venueId: V };
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const r1 = (x) => Math.round(x * 10) / 10;
const middle = (l) => { const s = [...l].sort((a, b) => a - b); return s.length === 0 ? null : r1(s[Math.floor(s.length / 2)]); };
const began = Date.now();
const secs = () => (Date.now() - began) / 1000;

// How to get to each page from any other, as a person does, and how to see that it has come.
const PLACES = {
  enquiries: { more: "Enquiries", seen: "[data-enquiry-id]" },
  pipeline: { more: "Pipeline", seen: '[data-testid^="opportunity-"]' },
  clients: { more: "Clients", seen: "[data-row-key]" },
  client: { click: "button[data-row-key]", seen: '.cl-line, .cl-panel[aria-busy="false"]' },
  proposals: { more: "Proposals", seen: '[data-testid^="proposal-row-"]' },
  diary: { click: 'nav a[href="/diary"]', seen: ".diary-block, .diary-overview-booking, .diary-agenda-booking" },
  dayboard: { click: 'nav a[href="/hallkeeper"]', seen: ".dayboard-room, .dayboard-rest" },
  rota: { button: "Rota", seen: ".rota-person" },
  // The Day Board's own link to a sheet hangs on what stands on today's board, so the address is given to the app's router as a link's press gives it; back is the browser's own back.
  sheet: { go: `/hallkeeper/${args.plan ?? ""}${args.event ? `?eventId=${args.event}` : ""}`, seen: ".hk-row, .hkf-footer, .hk-brand" },
};
const TOUR = ["pipeline", "clients", "client", "proposals", "diary", "dayboard", "rota", "sheet", "back", "enquiries"];

class Wire {
  constructor(ws) {
    this.ws = ws; this.n = 0; this.asked = new Map(); this.hears = [];
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id !== undefined) { const a = this.asked.get(d.id); this.asked.delete(d.id); if (d.error) a?.[1](new Error(`${a[2]}: ${d.error.message}`)); else a?.[0](d.result); } else for (const h of this.hears) h(d); };
    ws.onclose = () => { for (const [, a] of this.asked) a[1](new Error("the browser went away")); this.asked.clear(); };
  }
  send(method, params = {}, sessionId = undefined) { this.n += 1; const id = this.n; return new Promise((ok, no) => { const late = setTimeout(() => { if (this.asked.delete(id)) no(new Error(`${method}: no answer in 90 s`)); }, 90_000); late.unref(); this.asked.set(id, [(x) => { clearTimeout(late); ok(x); }, (x) => { clearTimeout(late); no(x); }, method]); this.ws.send(JSON.stringify({ id, method, params, sessionId })); }); }
}

/** Before the page's own scripts: the sign-in; how many reads are under way; how often React draws; and long timers and the clock, which can be told to run faster. */
function before(user, clock) {
  Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_E2E_LIVE__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user });
  try { localStorage.setItem(`venviewer:diary-welcome-seen:${user.id}`, "1"); } catch { /* none */ }
  const c = { reads: 0, under: 0, failed: 0, draws: 0, ms: null, fired: 0 };
  window.__day = c;
  const asked = window.fetch;
  window.fetch = async (...a) => { c.under += 1; c.reads += 1; try { const r = await asked.apply(window, a); if (r.status >= 400) c.failed += 1; return r; } catch (e) { c.failed += 1; throw e; } finally { c.under -= 1; } };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { renderers: new Map(), supportsFiber: true, checkDCE() {}, inject(r) { const id = this.renderers.size + 1; this.renderers.set(id, r); return id; }, onScheduleFiberRoot() {}, onCommitFiberRoot() { c.draws += 1; }, onPostCommitFiberRoot() {}, onCommitFiberUnmount() {} };
  // Timers of 4 s and more belong to the day and can be hurried; the short ones (motion, typing) are left as they are.
  const st = window.setTimeout.bind(window), si = window.setInterval.bind(window), ct = window.clearTimeout.bind(window), RealDate = Date;
  const long = new Map(); let next = 1_000_000_000; let speed = 1; let from = clock === null ? 0 : clock.from; let at = clock === null ? 0 : clock.at;
  const now = () => at + (RealDate.now() - from) * speed;
  const arm = (id) => { const t = long.get(id); t.real = st(() => { c.fired += 1; if (t.again) { t.due += t.ms; if (t.due < now()) t.due = now() + t.ms; arm(id); } else long.delete(id); t.f(...t.rest); }, Math.max(0, (t.due - now()) / speed)); };
  const set = (again) => (f, ms, ...rest) => {
    if (typeof f !== "function" || !(ms >= 4000) || ms > 2_000_000_000) return (again ? si : st)(f, ms, ...rest);
    next += 1; long.set(next, { f, ms, rest, again, due: now() + ms }); arm(next); return next;
  };
  const clear = (id) => { const t = long.get(id); if (t === undefined) { ct(id); return; } ct(t.real); long.delete(id); };
  window.setTimeout = set(false); window.setInterval = set(true); window.clearTimeout = clear; window.clearInterval = clear;
  class HurriedDate extends RealDate { constructor(...a) { if (a.length === 0) super(now()); else super(...a); } static now() { return Math.round(now()); } }
  if (clock !== null) window.Date = HurriedDate;
  c.hurry = (by, fromReal) => { at += (fromReal - from) * speed; from = fromReal; speed = by; for (const [id, t] of long) { ct(t.real); arm(id); } return { timers: long.size, clock: new Date().toISOString() }; };
  c.longTimers = () => long.size;
  // One press or key: from the browser's own time stamp to the frame that answers it.
  const paint = (done) => { requestAnimationFrame(() => { const m = new MessageChannel(); m.port1.onmessage = () => { done(performance.now()); }; m.port2.postMessage(null); }); };
  c.key = () => { c.heard = new Promise((ok) => { st(() => { ok(null); }, 20_000); window.addEventListener("keydown", (e) => { const t = e.timeStamp; paint((n) => { ok(n - t); }); }, { capture: true, once: true, passive: true }); }); };
  c.seen = (selector, path) => new Promise((ok) => {
    let t = null; const stop = performance.now() + 20_000;
    const mark = (e) => { t = e.timeStamp; };
    if (path === undefined) window.addEventListener("click", mark, { capture: true, once: true, passive: true }); else t = performance.now();
    const look = () => {
      if (t !== null && document.querySelector(selector) !== null) { paint((n) => { ok(n - t); }); return; }
      if (performance.now() > stop) { window.removeEventListener("click", mark, { capture: true }); ok(null); return; }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

async function browser(work, clock = null) {
  const profile = mkdtempSync(join(OUT, "profile-"));
  const chrome = spawn(chromium.executablePath(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--mute-audio", "--no-sandbox",
    `--ignore-certificate-errors-spki-list=${spki}`, "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", "--window-size=1440,900", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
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
    await s("Page.enable"); await s("Performance.enable"); await s("Emulation.setFocusEmulationEnabled", { enabled: true }); // without it a page that nobody has pressed yet hears no key
    await s("Page.addScriptToEvaluateOnNewDocument", { source: `(${before})(${JSON.stringify(USER)}, ${JSON.stringify(clock)})` });
    const look = async (expression, hold = true) => { const r = await s("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: hold }); if (r.exceptionDetails) throw new Error(`in the page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`.slice(0, 300)); return r.result.value; };
    const quiet = async (ms = 200, cap = 6000) => { const stop = Date.now() + cap; let since = null; while (Date.now() < stop) { const n = await look("window.__day.under"); if (n > 0) since = null; else { since ??= Date.now(); if (Date.now() - since >= ms) return; } await wait(25); } };
    /** A real press in the middle of the thing. */
    const press = async (find) => {
      const at = await look(`(() => { const e = ${find}; if (!e) return null; e.scrollIntoView({ block: "nearest" }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
      if (at === null) return false;
      await s("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", clickCount: 1 });
      await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", clickCount: 1 });
      return true;
    };
    const button = (words, inside = "document") => `[...${inside}.querySelectorAll("nav button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(words)}))`;
    let cameFrom = null;
    /** To a page, and the milliseconds from the press to the frame that shows it. */
    const go = async (name) => {
      if (name === "back") { const t = look(`window.__day.seen(${JSON.stringify(PLACES[cameFrom].seen)}, "back")`); await look("history.back()"); const ms = await t; if (ms === null) throw new Error(`back to ${cameFrom} never came`); await quiet(); return ms; }
      const p = PLACES[name];
      // The bar with the desks slides away while a page is scrolled down, and the keys that are timed scroll it: up again first, as a person does.
      if (p.go === undefined) { await look("window.scrollTo(0, 0)"); await wait(450); }
      if (p.more !== undefined) { if (!(await press(button("More")))) throw new Error(`no More button on the way to ${name}`); await wait(60); }
      const t = look(`window.__day.seen(${JSON.stringify(p.seen)}${p.go === undefined ? "" : ', "go"'})`);
      if (p.go !== undefined) await look(`history.pushState({ idx: (history.state?.idx ?? 0) + 1, key: Math.random().toString(36).slice(2, 10), usr: null }, "", ${JSON.stringify(p.go)}); window.dispatchEvent(new PopStateEvent("popstate", { state: history.state })); 1`);
      else {
        const find = p.more !== undefined ? `[...document.querySelectorAll(".dashboard-layout-menu-link")].find((b) => b.textContent.trim() === ${JSON.stringify(p.more)})` : p.button !== undefined ? button(p.button) : `document.querySelector(${JSON.stringify(p.click)})`;
        if (!(await press(find))) throw new Error(`nothing to press for ${name}`);
      }
      const ms = await t;
      if (ms === null) throw new Error(`${name} never came; the page says: ${await look("document.body.innerText.slice(0, 200)")}`);
      if (name === "sheet") cameFrom = args.mode === "walk" ? "rota" : "enquiries";
      await quiet();
      return ms;
    };
    /** What the page holds once everything that can be thrown away has been. */
    const held = async () => {
      await quiet(400); await wait(500);
      await s("HeapProfiler.collectGarbage"); await wait(100); await s("HeapProfiler.collectGarbage"); await wait(100);
      const heap = await s("Runtime.getHeapUsage"); const dom = await s("Memory.getDOMCounters");
      const p = (await wire.send("SystemInfo.getProcessInfo")).processInfo.filter((x) => x.type === "renderer").sort((a, b) => b.cpuTime - a.cpuTime)[0];
      let ownMb = null; // Linux: the memory that is this page's process's alone
      try { const w = readFileSync(`/proc/${String(p.id)}/smaps_rollup`, "utf8"); ownMb = r1([...w.matchAll(/^(?:Private_Dirty|Private_Clean): +(\d+)/gmu)].reduce((a, m) => a + Number(m[1]), 0) / 1024); } catch { /* not Linux */ }
      return { heapKb: Math.round(heap.usedSize / 1024), domKb: Math.round((heap.embedderHeapUsedSize ?? 0) / 1024), bufferKb: Math.round((heap.backingStorageSize ?? 0) / 1024), documents: dom.documents, nodes: dom.nodes, listeners: dom.jsEventListeners, longTimers: await look("window.__day.longTimers()"), ownMb };
    };
    const cost = async () => { const m = Object.fromEntries((await s("Performance.getMetrics")).metrics.map((x) => [x.name, x.value])); const d = await look("({ draws: window.__day.draws, reads: window.__day.reads, failed: window.__day.failed, fired: window.__day.fired })"); return { at: Date.now(), task: m.TaskDuration, script: m.ScriptDuration, layout: m.LayoutDuration + m.RecalcStyleDuration, ...d }; };
    const slow = async (rate) => { await s("Emulation.setCPUThrottlingRate", { rate }); };
    const open = async (path, seen) => { await s("Page.navigate", { url: `https://site.localhost:${port}${path}` }); const stop = Date.now() + 40_000; while (!(await look(`document.querySelector(${JSON.stringify(seen)}) !== null`).catch(() => false))) { if (Date.now() > stop) throw new Error(`${path} never opened: ${await look("document.body?.innerText.slice(0, 300)")}`); await wait(100); } await quiet(400); await wait(800); };
    const shot = async (name) => { const { data } = await s("Page.captureScreenshot", { format: "jpeg", quality: 55 }); writeFileSync(join(OUT, `${label}-${name}.jpg`), Buffer.from(data, "base64")); };
    const snapshot = async () => {
      const parts = []; const hear = (d) => { if (d.method === "HeapProfiler.addHeapSnapshotChunk") parts.push(d.params.chunk); };
      wire.hears.push(hear); await s("HeapProfiler.takeHeapSnapshot", { reportProgress: false }); wire.hears.splice(wire.hears.indexOf(hear), 1);
      return read(JSON.parse(parts.join("")));
    };
    const keys = async (count) => { const all = []; for (let i = 0; i < count; i += 1) { await look("window.__day.key()"); const k = { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 }; await s("Input.dispatchKeyEvent", { type: "rawKeyDown", ...k }); await s("Input.dispatchKeyEvent", { type: "keyUp", ...k }); const ms = await look("window.__day.heard"); if (ms === null) throw new Error("a key was not heard in 20 s"); all.push(ms); await wait(30); } return all; };
    return await work({ s, look, go, held, cost, slow, open, shot, snapshot, keys, quiet, wire });
  } finally {
    chrome.kill(); await wait(500);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* left for the machine */ }
  }
}

// ---- A heap snapshot as something that can be asked: what there is of each kind, and who holds the new ones.
function read(raw) {
  const { node_fields: nf, node_types: nt, edge_fields: ef, edge_types: et } = raw.snapshot.meta;
  const N = nf.length, E = ef.length; const f = Object.fromEntries(nf.map((x, i) => [x, i])); const e = Object.fromEntries(ef.map((x, i) => [x, i]));
  const nodes = Float64Array.from(raw.nodes), edges = Float64Array.from(raw.edges); const names = raw.strings; const count = nodes.length / N;
  const firstEdge = new Float64Array(count + 1); for (let i = 0; i < count; i += 1) firstEdge[i + 1] = firstEdge[i] + nodes[i * N + f.edge_count];
  const type = (i) => nt[0][nodes[i * N + f.type]]; const name = (i) => names[nodes[i * N + f.name]].slice(0, 90); const id = (i) => nodes[i * N + f.id]; const size = (i) => nodes[i * N + f.self_size];
  const detached = f.detachedness === undefined ? () => false : (i) => nodes[i * N + f.detachedness] === 2;
  const kind = (i) => { const t = type(i); return t === "string" || t === "concatenated string" || t === "sliced string" ? "(words)" : t === "code" ? "(code)" : t === "hidden" || t === "object shape" ? "(engine)" : t === "closure" ? `function ${name(i)}` : `${detached(i) ? "DETACHED " : ""}${name(i)}`; };
  const kinds = new Map(); const ids = new Set(); let total = 0;
  for (let i = 0; i < count; i += 1) { const k = kind(i); const x = kinds.get(k) ?? { n: 0, bytes: 0 }; x.n += 1; x.bytes += size(i); kinds.set(k, x); ids.add(id(i)); total += size(i); }
  const edgeName = (k) => { const t = et[0][edges[k * E + e.type]]; const v = edges[k * E + e.name_or_index]; return t === "element" || t === "hidden" ? `[${String(v)}]` : names[v]; };
  const weak = (k) => { const t = et[0][edges[k * E + e.type]]; return t === "weak" || (t === "internal" && /part of key .* WeakMap|^\d+ \/ part of/u.test(names[edges[k * E + e.name_or_index]] ?? "")); };
  /** From the roots outwards, nearest first: who holds each thing on the shortest way. */
  const holders = () => {
    const by = new Int32Array(count).fill(-1), through = new Int32Array(count).fill(-1); by[0] = 0; let line = [0];
    while (line.length > 0) { const nextLine = []; for (const i of line) for (let k = firstEdge[i]; k < firstEdge[i + 1]; k += 1) { if (weak(k)) continue; const to = edges[k * E + e.to_node] / N; if (by[to] !== -1) continue; by[to] = i; through[to] = k; nextLine.push(to); } line = nextLine; }
    return (i) => { const steps = []; for (let at = i; at !== 0 && by[at] !== -1 && steps.length < 40; at = by[at]) steps.push(`${edgeName(through[at])} of ${type(by[at]) === "closure" ? "function " : ""}${name(by[at]) || type(by[at])}`); return steps; };
  };
  return { kinds, ids, total, count, kind, id, holders };
}
/** What there is more of in the second than in the first, and the way in which the new ones are held. */
function grown(a, b, times) {
  const rows = [];
  for (const [k, x] of b.kinds) { const was = a.kinds.get(k) ?? { n: 0, bytes: 0 }; if (x.n - was.n >= Math.max(5, times * 0.5) || x.bytes - was.bytes > 20_000) rows.push({ kind: k, was: was.n, is: x.n, more: x.n - was.n, moreKb: r1((x.bytes - was.bytes) / 1024) }); }
  rows.sort((p, q) => q.moreKb - p.moreKb);
  const wanted = [...rows.filter((r) => !r.kind.startsWith("(")).slice(0, 14), ...rows.filter((r) => r.kind.startsWith("DETACHED")).slice(0, 6)];
  const way = b.holders(); const found = new Map(wanted.map((r) => [r.kind, new Map()]));
  for (let i = 0; i < b.count; i += 1) { const m = found.get(b.kind(i)); if (m === undefined || a.ids.has(b.id(i))) continue; const w = way(i).slice(0, 14).join(" < "); m.set(w, (m.get(w) ?? 0) + 1); if (m.size > 4000) break; }
  for (const r of wanted) r.held = [...found.get(r.kind)].sort((p, q) => q[1] - p[1]).slice(0, 2).map(([w, n]) => `${String(n)}x ${w}`);
  return { totalMoreKb: r1((b.total - a.total) / 1024), rows: rows.slice(0, 30) };
}
const tell = (g, what) => { console.log(`GROWN ${what}: ${String(g.totalMoreKb)} kB in all`); for (const r of g.rows.slice(0, 18)) { console.log(`   ${r.kind}: ${String(r.was)} -> ${String(r.is)} (+${String(r.more)}, ${String(r.moreKb)} kB)`); for (const h of r.held ?? []) console.log(`      held: ${h.slice(0, 700)}`); } };
const words = (h) => `heap ${r1(h.heapKb / 1024)} MB, page parts ${r1(h.domKb / 1024)} MB, buffers ${r1(h.bufferKb / 1024)} MB, nodes ${h.nodes}, documents ${h.documents}, listeners ${h.listeners}, long timers ${h.longTimers}, the page's process ${h.ownMb ?? "?"} MB`;
/** The straight line through the points: so much more for each round, and whether the second half still rises like the first. */
const slope = (points, key) => { const n = points.length; if (n < 2) return 0; const mx = points.reduce((a, p) => a + p.round, 0) / n, my = points.reduce((a, p) => a + p[key], 0) / n; return points.reduce((a, p) => a + (p.round - mx) * (p[key] - my), 0) / points.reduce((a, p) => a + (p.round - mx) ** 2, 0); };
const rising = (points, what) => { const half = points.filter((p) => p.round >= points[points.length - 1].round / 2 - 1); for (const k of ["heapKb", "domKb", "nodes", "listeners", "documents", "ownMb"]) if (points[0][k] !== null) console.log(`RISING ${what} ${k}: ${String(points[0][k])} -> ${String(points[points.length - 1][k])}; all ${slope(points, k).toFixed(2)} a round, second half ${slope(half, k).toFixed(2)} a round`); };

const result = { at: new Date().toISOString(), args, rows: [] };
const save = () => { writeFileSync(join(OUT, `day-${label}.json`), JSON.stringify(result, null, 1)); };

async function walk() {
  await browser(async (b) => {
    const rounds = Number(args.rounds ?? 50), until = Number(args.until ?? 600); const marks = new Set([0, 5, 10, 20, 30, 40, rounds]);
    const points = []; const times = []; let firstLook = null; let done = 0;
    await b.open("/dashboard?view=enquiries", PLACES.enquiries.seen);
    const never = new Set(); // a page that does not come is told once and left out, so that the rest of the walk still counts
    const tour = async (speed) => {
      const row = { round: done + 1, speed };
      for (const n of TOUR) {
        if (never.has(n) || (n === "back" && never.has("sheet"))) continue;
        try { row[n] = r1(await b.go(n)); if (done === 0) await b.shot(`page-${n}`); }
        catch (error) { never.add(n); console.log(`LEFT OUT ${n}: ${String(error.message).slice(0, 400)}`); await b.shot(`missing-${n}`); if (n === "sheet") { await b.look("history.back()"); await wait(1500); } if (n === "enquiries") throw error; }
      }
      done += 1; times.push(row);
    };
    const mark = async (why) => {
      const h = await b.held(); await b.look(`document.querySelector("[data-enquiry-id]").focus()`); const k = await b.keys(12);
      const p = { round: done, ...h, keyMs: middle(k), keyWorst: r1(Math.max(...k)) }; points.push(p); result.rows.push(p);
      console.log(`WALK after ${String(done)} rounds${why ?? ""} (${String(Math.round(secs()))} s): ${words(h)}; one arrow key ${String(p.keyMs)} ms, worst ${String(p.keyWorst)}`); save();
    };
    const old = async (when) => { await b.slow(6); await b.look(`document.querySelector("[data-enquiry-id]").focus()`); const k = await b.keys(8); await tour(6); await tour(6); await b.slow(1); console.log(`OLD ${when}: arrow key ${String(middle(k))} ms; page changes ${TOUR.map((n) => `${n} ${times.slice(-2).map((t) => Math.round(t[n] ?? 0)).join("/")}`).join(", ")}`); return { key: middle(k) }; };
    await mark(); await b.shot("enquiries");
    result.oldFirst = await old("at the start (processor 6 times slower)");
    while (done < rounds && secs() < until) {
      await tour(1);
      if (marks.has(done)) { await mark(); if (done === 10) { firstLook = await b.snapshot(); firstLook.round = done; } }
    }
    if (points[points.length - 1].round !== done) await mark(" (time was up)");
    if (firstLook !== null && done > 10) { const g = grown(firstLook, await b.snapshot(), done - 10); result.grown = g; tell(g, `between round 10 and round ${String(done)}`); }
    result.oldLast = await old(`after ${String(done)} rounds (processor 6 times slower)`);
    await mark(" with the snapshots taken");
    const quick = times.filter((t) => t.speed === 1);
    for (const n of TOUR.filter((x) => quick[0]?.[x] !== undefined)) { const a = quick.slice(0, 10).map((t) => t[n]), z = quick.slice(-10).map((t) => t[n]); console.log(`CHANGE ${n}: middle of the first ten rounds ${String(middle(a))} ms, of the last ten ${String(middle(z))} ms; worst ${String(Math.max(...a))} / ${String(Math.max(...z))}`); }
    const c = await b.cost(); console.log(`READS ${String(c.reads)}, refused or failed ${String(c.failed)}`);
    rising(points.filter((p) => p.round >= 5 || points.length < 4), "walk"); result.times = times; save();
  });
}

async function loop(name) {
  await browser(async (b) => {
    const times = Number(args.times ?? 20); const points = []; const ms = [];
    await b.open("/dashboard?view=enquiries", PLACES.enquiries.seen);
    const leave = async () => { await b.go(name === "sheet" ? "back" : "enquiries"); };
    const once = async () => { if (name === "client") await b.go("clients"); ms.push(await b.go(name)); await leave(); };
    for (let i = 0; i < 3; i += 1) await once(); // what is loaded once and kept is loaded now
    points.push({ round: 0, ...(await b.held()) }); const a = await b.snapshot();
    for (let i = 1; i <= times; i += 1) { await once(); if (i % 5 === 0) points.push({ round: i, ...(await b.held()) }); }
    result.rows.push({ page: name, points, ms }); console.log(`LOOP ${name}: before ${words(points[0])}\nLOOP ${name}: after ${String(times)} times ${words(points[points.length - 1])}`); rising(points, name);
    const per = (points[points.length - 1].heapKb - points[0].heapKb) / times;
    if (per > 1 || points[points.length - 1].nodes - points[0].nodes >= times || points[points.length - 1].listeners - points[0].listeners >= times * 0.9) { const g = grown(a, await b.snapshot(), times); result.rows[result.rows.length - 1].grown = g; tell(g, `${name}, left and entered ${String(times)} times`); }
    save();
  });
}

const line = async (q) => (await fetch(`http://127.0.0.1:${String(port + 2)}/line?${q}`)).json();
const PATHS = { diary: "/diary", dayboard: "/hallkeeper/today", enquiries: "/dashboard?view=enquiries" };
async function day(name) {
  // The day begins at eight in the morning, for the page and for the line alike, whenever this runs.
  const clock = { at: new Date().setUTCHours(8, 0, 0, 0), from: Date.now() };
  await line(`speed=1&at=${String(clock.at)}&from=${String(clock.from)}`);
  await browser(async (b) => {
    const hours = Number(args.hours ?? 8), seconds = Number(args.seconds ?? 180), speed = hours * 3600 / seconds, parts = 4;
    await b.open(PATHS[name], PLACES[name].seen); await wait(3000);
    const points = [{ round: 0, ...(await b.held()) }]; const a = await b.snapshot(); const spent = { reads: 0, failed: 0, fired: 0, draws: 0, task: 0, script: 0, layout: 0 };
    // The page's clock and the line's clock run faster together; they are held still while the page is measured.
    for (let i = 1; i <= parts; i += 1) {
      const c0 = await b.cost(); const from = Date.now(); const h = await b.look(`window.__day.hurry(${String(speed)}, ${String(from)})`); await line(`speed=${String(speed)}&from=${String(from)}`);
      if (i === 1) console.log(`DAY ${name}: ${String(speed)} times faster from ${h.clock}, ${String(h.timers)} long timers`);
      await wait(seconds * 1000 / parts);
      const back = Date.now(); await b.look(`window.__day.hurry(1, ${String(back)})`); await line(`speed=1&from=${String(back)}`); const c1 = await b.cost(); for (const k of Object.keys(spent)) spent[k] += c1[k] - c0[k];
      await wait(1500); const p = { round: hours * i / parts, ...(await b.held()) }; points.push(p); console.log(`DAY ${name} after ${String(p.round)} hours: ${words(p)}`);
    }
    const l = await line("speed=1"); await b.shot(name);
    console.log(`DAY ${name}: in ${String(hours)} hours, now ${await b.look("new Date().toISOString()")}: ${String(spent.reads)} reads (${String(spent.failed)} refused), ${String(spent.fired)} long timers fired, ${String(spent.draws)} draws, main thread ${String(Math.round(spent.task * 1000))} ms (script ${String(Math.round(spent.script * 1000))}, layout ${String(Math.round(spent.layout * 1000))}); the line sent ${String(l.sent)}, heard ${String(l.heard)}, changes ${String(l.changes)}`);
    rising(points, `day ${name}, an hour`);
    const z = points[points.length - 1]; result.rows.push({ page: name, points, spent });
    if (z.heapKb - points[0].heapKb > 300 || z.nodes - points[0].nodes > 200 || z.listeners - points[0].listeners > 50) { const g = grown(a, await b.snapshot(), hours * 20); result.rows[result.rows.length - 1].grown = g; tell(g, `${name}, open for ${String(hours)} hours`); }
    save();
  }, clock);
}

async function frames(name) {
  await browser(async (b) => {
    const hours = Number(args.hours ?? 1), seconds = Number(args.seconds ?? 90), cpu = Number(args.cpu ?? 6);
    await b.open(PATHS[name], PLACES[name].seen); await wait(4000); await b.slow(cpu); await line("burst=-1&speed=1"); await wait(1500);
    const q0 = await b.cost(); await wait(30_000); const q1 = await b.cost();
    // One line's quiet hour: 3 pings of the server's and 7 pongs a minute. Each ping is answered and gets a pong of its own, so the server's share here is 3 pings and 4 pongs.
    const perSecond = hours * 60 * 7 / seconds; const l0 = await line(`burst=${String(perSecond)}&speed=1`); const f0 = await b.cost(); await wait(seconds * 1000); const f1 = await b.cost(); const l1 = await line("burst=-1&speed=1");
    const still = (q1.at - q0.at) / 1000, busy = (f1.at - f0.at) / 1000; const rate = (k) => (f1[k] - f0[k]) - (q1[k] - q0[k]) / still * busy;
    const got = (l1.sent - l0.sent) / hours;
    console.log(`FRAMES ${label} ${name}, processor ${String(cpu)} times slower: ${String(l1.lines)} live lines, ${String(Math.round(got))} frames an hour sent to the page; draws ${String(Math.round(rate("draws") / hours))} an hour; main thread ${String(Math.round(rate("task") / hours * 10) / 10)} s an hour (script ${String(r1(rate("script") / hours))}, layout ${String(r1(rate("layout") / hours))}); a still page beside it: ${String(q1.draws - q0.draws)} draws and ${String(Math.round((q1.task - q0.task) * 1000))} ms in ${String(Math.round(still))} s`);
    result.rows.push({ page: name, still: [q0, q1], busy: [f0, f1], line: [l0, l1] }); save();
  });
}

const names = (args.pages ?? "").split(",").filter((x) => x !== "");
const work = { walk: async () => { await walk(); }, loop, day, frames }[args.mode];
const queue = args.mode === "walk" ? ["walk"] : [...names];
const next = async () => { for (let n = queue.shift(); n !== undefined; n = queue.shift()) { if (args.until !== undefined && args.mode !== "walk" && secs() > Number(args.until)) { console.log(`no time left for ${n}`); continue; } try { await work(n); } catch (error) { console.log(`FAILED ${label} ${n}: ${String(error.message).slice(0, 500)}`); result.rows.push({ page: n, failed: String(error.message) }); save(); } } };
await Promise.all(Array.from({ length: Number(args.together ?? 1) }, next));
save();
