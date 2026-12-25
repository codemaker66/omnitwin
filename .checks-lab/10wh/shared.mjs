// What the benches of this folder share.
import { createRequire } from "node:module"; import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { planner } from "./plans.mjs"; import { pageSide, weighGL } from "./page.mjs"; import { weighProfile } from "./old/names.mjs";
export const HOME = process.env.TENX_HOME.replaceAll("\\", "/"), TREE = (process.env.TENX_TREE ?? `${HOME}/wt/base`).replaceAll("\\", "/"), STUDIO = `${TREE}/packages/studio`;
export const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.length === 0 ? "yes" : v.join("=")]; }));
export const OUT = args.out ?? `${HOME}/results`; mkdirSync(OUT, { recursive: true });
export const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
export const SITE = args.site ?? "http://127.0.0.1:5700", label = args.label ?? "studio", cpu = Number(args.cpu ?? 1);
export const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
export const r1 = (x) => (typeof x === "number" ? Math.round(x * 10) / 10 : x);
export const middle = (list) => { const s = list.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b); return s.length === 0 ? null : s[Math.floor(s.length / 2)]; };
export const span = (list) => { const s = list.filter((x) => typeof x === "number" && Number.isFinite(x)); return s.length === 0 ? "-" : `${r1(middle(s))} (${r1(Math.min(...s))}-${r1(Math.max(...s))})`; };
export const made = await planner(STUDIO);
export const results = []; export const save = () => { writeFileSync(`${OUT}/${label}.json`, JSON.stringify({ args, cpu: createRequire(import.meta.url)("node:os").cpus()[0].model, results }, null, 1)); };
export const browserArgs = ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--enable-precise-memory-info", "--js-flags=--expose-gc"];
/** Everything put into the page before its own scripts, as one text each. */
export function before(name, extra = {}, options = {}) {
  const plan = made.make(name); const store = { [made.key]: JSON.stringify(plan.snapshot), "vv:trades-hall:18:visited": "1", ...extra };
  return { plan, scripts: [`(${pageSide})(${JSON.stringify({ noDraw: true, hardware: process.env.STUDIO_SOFT !== "1", ...options })});`, ...(options.weigh ? [`(${weighGL})();`] : []),
    `try { for (const [k, v] of Object.entries(${JSON.stringify(store)})) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); } catch { /* a blank page */ }`] };
}
const names = (frame) => { const file = frame.url.replace(/^https?:\/\/[^/]+\//u, "").replace(/\?.*$/u, ""); if (frame.url === "" || !file.endsWith(".js")) return { where: frame.functionName || "(engine)", what: "", own: false, kind: "engine" }; const lib = file.startsWith("vendor/"); return { where: `${file}:${frame.lineNumber + 1}`, what: frame.functionName || "(no name)", own: !lib, kind: lib ? "three" : "ours" }; };
export async function newPage(browser, name, extra, options) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }); const page = await context.newPage(); const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable", { timeDomain: "threadTicks" }).catch(() => cdp.send("Performance.enable")); await cdp.send("HeapProfiler.enable");
  const faults = []; const fault = (t) => { if (faults.length < 14 && !faults.includes(t)) faults.push(t); }; page.on("pageerror", (e) => fault(String(e.message).slice(0, 200)));
  page.on("console", (m) => { if (["error", "warning"].includes(m.type()) && !/404/u.test(m.text())) fault(`${m.type()}: ${m.text().slice(0, 200)}`); });
  const { scripts, plan } = before(name, extra, options); for (const s of scripts) await page.addInitScript({ content: s });
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  const weigh = async () => {
    const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
    const lab = await page.evaluate(() => { const l = window.__lab; return { raf: l.raf, frameMs: l.frames.reduce((a, f) => a + f[1], 0), draws: l.draws, triangles: l.triangles, moves: l.moves, timers: l.timers }; });
    return { script: m.ScriptDuration * 1000, task: m.TaskDuration * 1000, layout: m.LayoutDuration * 1000, style: m.RecalcStyleDuration * 1000, heap: m.JSHeapUsedSize / 1048576, nodes: m.Nodes, listeners: m.JSEventListeners, ...lab };
  };
  const between = (a, b) => Object.fromEntries(Object.keys(a).filter((k) => !["heap", "nodes", "listeners"].includes(k)).map((k) => [k, r1(b[k] - a[k])]));
  const frames = () => page.evaluate(() => window.__lab.frames.map((f) => [f[1], f[2], f[3]])); // milliseconds and draw calls of each frame since the last clearing
  const during = async (what) => { await page.evaluate(() => { window.__lab.frames.length = 0; }); const a = await weigh(); const got = await what(); const b = await weigh(); const drawn = (await frames()).filter((f) => f[1] > 0); return { ...between(a, b), got, drawn }; };
  const profiled = async (what) => { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 250 }); await cdp.send("Profiler.start"); await what(); const { profile } = await cdp.send("Profiler.stop"); await cdp.send("Profiler.disable"); return weighProfile(profile, names); };
  const sweep = async () => { for (let i = 0; i < 3; i += 1) { await cdp.send("HeapProfiler.collectGarbage"); await wait(150); } };
  /** Until the planner waits for nothing: no frame asked for, no still picture being refined. */
  const quiet = async (limit = 20_000) => { const from = Date.now(); let calm = 0; while (Date.now() - from < limit) { calm = await page.evaluate(() => window.__lab.quiet()) ? calm + 1 : 0; if (calm >= 3) return Date.now() - from; await wait(120); } return null; };
  const open = async (limit = 200_000) => { const from = Date.now(); await page.goto(`${SITE}/index.html?room=grand-hall`, { waitUntil: "commit", timeout: 60_000 }); await page.waitForFunction(() => window.__lab?.ready?.() === true, undefined, { timeout: limit, polling: 250 }); const there = Date.now() - from; return { there, calm: await quiet(30_000) }; };
  return { context, page, cdp, faults, plan, weigh, during, profiled, sweep, quiet, open };
}
export const mouse = (tab, type, x, y, pressed, button = "left") => tab.cdp.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !pressed ? "none" : button, buttons: pressed ? (button === "right" ? 2 : 1) : 0, clickCount: type === "mouseMoved" ? 0 : 1 });
/** Moves sent on a 60 Hz clock whatever the page's pace, round a loop and to `end`. */
export async function slide(tab, at, moves, pressed, end = at, button = "left", reach = 90) {
  const sent = []; const began = Date.now();
  for (let i = 1; i <= moves; i += 1) { const turn = i / moves * Math.PI * 2, u = i / moves; sent.push(mouse(tab, "mouseMoved", at.x + (end.x - at.x) * u + Math.sin(turn) * reach, at.y + (end.y - at.y) * u + (1 - Math.cos(turn)) * reach * 0.25, pressed, button)); const left = began + i * 16.7 - Date.now(); if (left > 0) await wait(left); }
  await Promise.all(sent); await tab.page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(done); }); })); return Date.now() - began;
}
/** The passes of the middle frame of a list: { name: [draw calls, thousand triangles, ms] }, and what is left for the camera's own pictures. */
export const passesOf = (list) => { const all = {}; const names = new Set(list.flatMap((f) => Object.keys(f[2] ?? {}))); for (const n of names) { const with_ = list.map((f) => f[2]?.[n]).filter(Boolean); all[n] = [middle(with_.map((p) => p[1])), Math.round(middle(with_.map((p) => p[2])) / 1000), r1(middle(with_.map((p) => p[3])))]; } return all; };
export const perMove = (row) => ({ ...row, each: row.drawn.map((f) => [f[0], f[1], Object.fromEntries(Object.entries(f[2] ?? {}).filter(([, p]) => p[1] > 0).map(([k, p]) => [k, p[1]]))]), passes: passesOf(row.drawn), drawn: undefined, frames: row.drawn.length, msPerMove: r1(row.script / Math.max(1, row.moves)), taskPerMove: r1(row.task / Math.max(1, row.moves)), handlerPerMove: r1((row.script - row.frameMs) / Math.max(1, row.moves)), msPerFrame: r1(middle(row.drawn.map((f) => f[0]))), drawsPerFrame: middle(row.drawn.map((f) => f[1])), trianglesPerFrame: Math.round(row.triangles / Math.max(1, row.drawn.length)) });
/** One act and what follows until the planner is still: the answer (the handler and the first frame) and the still pictures after it. */
export const settled = (row) => ({ script: row.script, task: row.task, layout: row.layout, style: row.style, handler: r1(row.script - row.frameMs), firstFrame: r1(row.drawn[0]?.[0] ?? 0), firstDraws: row.drawn[0]?.[1] ?? 0, firstPasses: passesOf(row.drawn.slice(0, 1)), laterPasses: passesOf(row.drawn.slice(1)), laterFrames: Math.max(0, row.drawn.length - 1), laterMs: r1(row.drawn.slice(1).reduce((a, f) => a + f[0], 0)) });
