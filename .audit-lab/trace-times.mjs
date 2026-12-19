// Usage: node pw-trace-times.mjs <unzipped trace dir>  — each API call of the test with its offset and duration.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const dir = process.argv[2];
const calls = new Map();
let t0 = null;
for (const name of readdirSync(dir).filter((n) => n.endsWith(".trace"))) {
  for (const line of readFileSync(join(dir, name), "utf8").split("\n")) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.type === "before") { calls.set(e.callId, { file: name, start: e.startTime, title: e.title ?? `${e.class ?? ""}.${e.method ?? ""}`, params: e.params, parent: e.parentId }); if (t0 === null || e.startTime < t0) t0 = e.startTime; }
    else if (e.type === "after") { const c = calls.get(e.callId); if (c) { c.end = e.endTime; c.error = e.error?.message; } }
  }
}
const rows = [...calls.values()].sort((a, b) => a.start - b.start);
for (const c of rows) {
  const dur = c.end === undefined ? "  open" : String(Math.round(c.end - c.start)).padStart(6);
  const p = c.params ? JSON.stringify(c.params).replace(/\\"/g, "'").slice(0, 110) : "";
  if (c.file.startsWith("test") || (c.end ?? Infinity) - c.start > 300 || c.end === undefined) console.log(`${String(Math.round(c.start - t0)).padStart(6)} +${dur}  [${c.file.slice(0, 6)}] ${String(c.title).slice(0, 60)} ${p}${c.error ? "  <-- " + String(c.error).split("\n")[0].slice(0, 80) : ""}`);
}
