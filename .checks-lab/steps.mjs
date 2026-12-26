// What the browser's main thread did between a press and the page: styles, layout, paint and our own code, in order, and summed up.
import { readFileSync, readdirSync } from "node:fs";
const dir = process.argv[2];
for (const file of readdirSync(dir).filter((name) => name.endsWith(".json")).sort()) {
  const { traceEvents: events } = JSON.parse(readFileSync(`${dir}/${file}`, "utf8"));
  const press = events.find((e) => e.name === "EventDispatch" && e.args?.data?.type === "pointerdown"); if (press === undefined) { console.log(`${file}: no press`); continue; }
  const mine = events.filter((e) => e.pid === press.pid && e.tid === press.tid && e.ph === "X" && e.ts >= press.ts).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const at = (e) => Math.round((e.ts - press.ts) / 1000); const ms = (e) => e.dur / 1000;
  const native = new Set(["UpdateLayoutTree", "RecalculateStyles", "Layout", "PrePaint", "Paint", "Layerize", "Commit", "HitTest", "IntersectionObserverController::computeIntersections", "ParseHTML", "Decode Image", "UpdateLayer"]);
  const ours = new Set(["FunctionCall", "RunMicrotasks", "EvaluateScript", "TimerFire", "FireAnimationFrame", "EventDispatch", "v8.compile", "V8.GC_MC_BACKGROUND_MARKING", "MinorGC", "MajorGC", "RunTask"]);
  const sums = {}; let line = "";
  for (const e of mine) { if (at(e) > 900) break; if (native.has(e.name)) { sums[e.name] = (sums[e.name] ?? 0) + ms(e); if (ms(e) >= 2) line += ` ${at(e)}+${Math.round(ms(e))} ${e.name}${e.args?.elementCount !== undefined ? `(${e.args.elementCount})` : ""}${e.args?.beginData !== undefined ? `(${e.args.beginData.dirtyObjects}/${e.args.beginData.totalObjects})` : ""};`; } else if ((e.name === "FunctionCall" || e.name === "RunMicrotasks" || e.name === "EvaluateScript" || e.name === "EventDispatch" || e.name === "MinorGC" || e.name === "MajorGC") && ms(e) >= 8) line += ` ${at(e)}+${Math.round(ms(e))} ${e.name === "FunctionCall" ? `fn ${e.args?.data?.functionName ?? ""}` : e.name === "EventDispatch" ? e.args?.data?.type : e.name};`; }
  const marks = events.filter((e) => e.cat?.includes("blink.user_timing") && e.pid === press.pid && /paint|probe/iu.test(e.name)).map((e) => `${e.name}@${at(e)}`);
  console.log(`${file}:${line}\n   sums ${Object.entries(sums).map(([k, v]) => `${k} ${Math.round(v)}`).join(", ")}${marks.length > 0 ? `; ${marks.join(" ")}` : ""}`);
}
