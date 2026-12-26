// What the page's main thread did on a visit, from Chrome's own trace: node trace-sum.mjs <trace.json> <visit.json> <name>. One JSON line.
// Each kind of work counts its own time only (what runs inside it is counted by its own kind). Three stretches: from the document's arrival to the first paint, from there to "usable", and the second and a half after that.
import { readFileSync } from "node:fs";
const [file, visit, name] = process.argv.slice(2);
const events = JSON.parse(readFileSync(file, "utf8")).traceEvents;
const row = JSON.parse(readFileSync(visit, "utf8")).rows.at(-1);
const painted = events.find((e) => e.name === "firstContentfulPaint")?.args?.data?.navigationId;
const start = events.find((e) => e.name === "navigationStart" && e.args?.data?.navigationId === painted); // not the last one: every SVG picture is a small document with a start of its own
if (start === undefined) { console.log(JSON.stringify({ name, error: "no navigation in the trace", events: events.length })); process.exit(0); }
const main = events.find((e) => e.name === "thread_name" && e.args?.name === "CrRendererMain" && e.pid === start.pid)?.tid ?? start.tid;
const KINDS = [
  ["letters", /ShapeText|FontFace|FontCache|^NGInline|InlineNode/u], ["reading the document", /ParseHTML|HTMLDocumentParser|HTMLParserScriptRunner|HTMLTreeBuilder/u], ["reading style sheets", /StyleSheet|CSSParser/u],
  ["style", /^UpdateLayoutTree|RecalculateStyles|recalcStyle|updateStyle|Blink\.Style|RunStyleAndLayout|UpdateStyleAndLayout|ForcedStyle/iu], ["layout", /^Layout|::layout|performLayout|Blink\.Layout/u],
  ["pictures", /Decode|ImageResource|Raster/u], ["paint", /Paint|Layerize|UpdateLayer|Commit|Composit|ProxyMain|LayerTreeHost|Lifecycle|BeginMainFrame/u],
  ["compiling scripts", /compile|v8\.parse|produce|consume/iu], ["scripts", /^(EvaluateScript|v8\.|V8\.|FunctionCall|RunMicrotasks|Timer|FireAnimationFrame|EventDispatch|FireIdleCallback|AsyncTask|FrameRequestCallback|PageAnimator|MessagePort)/u],
];
const kind = (n) => (/GC/u.test(n) ? "clearing up" : KINDS.find(([, rule]) => rule.test(n))?.[0] ?? "the rest");
const list = events.filter((e) => e.ph === "X" && e.pid === start.pid && e.tid === main && e.ts + e.dur >= start.ts).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
const at = (ms) => start.ts + ms * 1000;
const arrival = row.files[0].to, paint = row.firstPaint, usable = row.alive;
const STRETCHES = [["before the document", 0, arrival], ["to the first paint", arrival, paint], ["to usable", paint, usable], ["1.5 s after", usable, usable + 1500]];
const out = STRETCHES.map(([label, from, to]) => {
  const a = at(from), b = at(to), own = {}, stack = [];
  const cut = (e) => Math.max(0, Math.min(e.ts + e.dur, b) - Math.max(e.ts, a)) / 1000;
  for (const e of list) {
    if (e.ts >= b || e.ts + e.dur <= a) continue;
    while (stack.length > 0 && stack.at(-1).ts + stack.at(-1).dur <= e.ts) stack.pop();
    const c = cut(e), k = kind(e.name); own[k] = (own[k] ?? 0) + c;
    if (stack.length > 0) { const p = kind(stack.at(-1).name); own[p] -= c; }
    stack.push(e);
  }
  const all = Object.values(own).reduce((x, y) => x + y, 0);
  return [label, { lasts: Math.round(to - from), busy: Math.round(all), ...Object.fromEntries(Object.entries(own).map(([k, v]) => [k, Math.round(v)]).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1])) }];
});
// Pictures read, on whichever thread: when, how long, what.
const pictures = events.filter((e) => e.ph === "X" && e.pid === start.pid && e.name === "Decode Image" && e.dur > 2000)
  .map((e) => `${e.name}${e.tid === main ? " (main)" : ""} at ${Math.round((e.ts - start.ts) / 1000)} for ${Math.round(e.dur / 1000)}`);
const longest = list.filter((e) => /RunTask$/u.test(e.name) && e.dur > 40_000 && e.ts < at(usable)).map((e) => [Math.round((e.ts - start.ts) / 1000), Math.round(e.dur / 1000)]);
console.log(JSON.stringify({ name, "the trace reaches to": Math.round((Math.max(...list.slice(-50).map((e) => e.ts + e.dur)) - start.ts) / 1000), arrival, paint, words: row.ready, usable, stretches: Object.fromEntries(out), pictures: pictures.slice(0, 14), "long tasks": longest }));
