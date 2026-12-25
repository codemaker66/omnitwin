// The new planner: what stays after leaving a room and coming back, and what it does while nobody touches it.
//   node keep.mjs --label=x --plan=dinner:195 --parts=rooms,page,rest --rounds=10 [--snapshot]
import { createWriteStream } from "node:fs"; import { createGzip } from "node:zlib"; import { programs } from "./programs.mjs";
import { chromium, args, OUT, label, cpu, wait, r1, results, save, browserArgs, newPage, SITE } from "./shared.mjs";
const plan = args.plan ?? "dinner:195", parts = (args.parts ?? "rooms,page,rest").split(","), rounds = Number(args.rounds ?? 10);
const browser = await chromium.launch({ channel: "chromium", headless: true, args: browserArgs });
const view = async (tab, name) => {
  await tab.sweep(); const w = await tab.weigh(); const p = await tab.page.evaluate(() => { const l = window.__lab, s = window.__studio ? l.state() : null; const left = {}; for (const k of Object.keys(l.made)) left[k] = l.made[k] - (l.gone[k] ?? 0); return { left, bytes: l.bytes, contexts: l.contexts(), canvases: document.querySelectorAll("canvas").length, info: s?.info, scene: s?.scene, items: s?.items, at: s ? `${s.mode}/${s.focus}` : "" }; });
  const mb = Object.fromEntries(Object.entries(p.bytes ?? {}).map(([k, v]) => [k, r1(v / 1048576)])); const one = { name, heap: r1(w.heap), nodes: w.nodes, listeners: w.listeners, ...p, bytes: mb, programs: await programs(browser) };
  console.log(`${label} ${name} (${p.at}): heap ${one.heap} MB, elements ${one.nodes}, listeners ${one.listeners}, shapes ${p.info?.geometries}, pictures ${p.info?.textures}, programs ${p.info?.programs}, scene ${p.scene}, graphics MB shapes ${mb.Buffer} pictures ${mb.Texture} targets ${mb.Renderbuffer}, contexts ${p.contexts}, browser MB ${JSON.stringify(one.programs)}`); return one;
};
const enter = async (tab, id) => { await tab.page.evaluate((to) => window.__studioUi.enter(to), id); await wait(1500); await tab.page.waitForFunction(() => document.getElementById("busy").hidden, undefined, { timeout: 90_000, polling: 250 }); await tab.quiet(15_000); };
const snapshot = async (tab, name) => { const gz = createGzip(); const file = createWriteStream(`${OUT}/${label}-${name}.heapsnapshot.gz`); gz.pipe(file); const on = ({ chunk }) => { gz.write(chunk); }; tab.cdp.on("HeapProfiler.addHeapSnapshotChunk", on); await tab.cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false }); gz.end(); await new Promise((done) => { file.on("close", done); }); };
for (const part of parts) {
  const row = { part, plan, cpu, steps: [] }; results.push(row); const tab = await newPage(browser, plan, {}, { weigh: part !== "rest" }); const { page } = tab;
  try {
    row.open = await tab.open(); console.log(`${label} ${part}: there after ${row.open.there} ms by the clock`);
    if (part === "rooms") {
      row.steps.push(await view(tab, "hall 0"));
      for (let i = 1; i <= rounds; i += 1) { const w0 = await tab.weigh(); await enter(tab, "saloon"); if (i === 1) row.steps.push(await view(tab, "saloon 1")); await enter(tab, "grand-hall"); const w1 = await tab.weigh(); const one = await view(tab, `hall ${i}`); one.script = r1(w1.script - w0.script); row.steps.push(one); save(); if (args.snapshot && i === 2) await snapshot(tab, "rooms-2"); }
      if (args.snapshot) await snapshot(tab, "rooms-last");
      for (let i = 1; i <= 3; i += 1) { await page.evaluate(() => { document.querySelector("[data-view=building]").click(); }); await wait(2500); await tab.quiet(20_000); if (i === 1) row.steps.push(await view(tab, "building 1")); await enter(tab, "grand-hall"); row.steps.push(await view(tab, `hall after building ${i}`)); save(); }
    }
    if (part === "page") {
      row.steps.push(await view(tab, "page 0"));
      for (let i = 1; i <= rounds; i += 1) { await page.goto(`${SITE}/__blank`); await wait(400); if (i === rounds) row.steps.push(await view(tab, "blank")); await tab.open(); if (i % 3 === 1 || i === rounds) row.steps.push(await view(tab, `page ${i}`)); save(); }
    }
    if (part === "rest") {
      const rest = async (name, ms) => { await tab.quiet(8000); const w = await tab.during(() => wait(ms)); const one = { name, seconds: ms / 1000, script: w.script, task: w.task, frames: w.raf, drawn: w.drawn.length, draws: w.draws, timers: w.timers, layout: w.layout, style: w.style }; row.steps.push(one); console.log(`${label} rest ${name}: in ${ms / 1000} s script ${one.script} ms, whole page ${one.task} ms, frame callbacks ${one.frames}, drawn ${one.drawn}, draw calls ${one.draws}, timers ${one.timers}`); save(); };
      const seconds = Number(args.seconds ?? 60) * 1000; await rest("in front, the hall as it opens", seconds);
      const set = (id, value) => page.evaluate(([i, v]) => { const e = document.getElementById(i); e.value = v; for (const k of ["input", "change"]) e.dispatchEvent(new Event(k, { bubbles: true })); }, [id, value]);
      await set("skyChoice", "grey"); await wait(1500); await rest("in front, grey sky", 20_000);
      // Another page in front. If the browser still calls the planner visible, the page is told that it is hidden, and the report says so.
      const other = await tab.context.newPage(); await other.goto(`${SITE}/__blank`); await other.bringToFront(); await tab.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => undefined); await wait(1500); let hidden = await page.evaluate(() => document.visibilityState); row.hiddenAsked = hidden;
      if (hidden !== "hidden") { await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); }); hidden = "told"; } row.hidden = hidden;
      await rest(`hidden (${hidden}), grey sky`, seconds);
      if (hidden === "told") await page.evaluate(() => { delete document.hidden; delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); }); await other.close(); await page.bringToFront();
      await set("skyChoice", "clear"); await set("minute", "1260"); await wait(1500); await rest("in front, 21:00", 20_000);
      row.state = await page.evaluate(() => window.__lab.state()); await page.screenshot({ path: `${OUT}/${label}-rest.png`, timeout: 60_000 }).catch(() => undefined);
    }
  } catch (error) { row.failed = String(error.stack ?? error).slice(0, 900); console.log(`${label} ${part} FAILED: ${row.failed.slice(0, 600)}`); await page.screenshot({ path: `${OUT}/${label}-${part}-failed.png`, timeout: 30_000 }).catch(() => undefined); }
  row.faults = tab.faults; if (tab.faults.length) console.log(`   said: ${tab.faults.join(" | ").slice(0, 700)}`); save(); await tab.context.close();
}
await browser.close(); save();
