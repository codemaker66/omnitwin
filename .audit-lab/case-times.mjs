// Usage: node pw-times.mjs <results.json> [<title substring>]  — per-case durations, slowest first; attempts and errors of the named case.
import { readFileSync } from "node:fs";
const [file, want] = process.argv.slice(2);
const report = JSON.parse(readFileSync(file, "utf8"));
const rows = [];
const walk = (suite, path) => {
  for (const spec of suite.specs ?? []) for (const t of spec.tests ?? []) {
    rows.push({ file: spec.file, line: spec.line, title: spec.title, results: t.results ?? [], status: t.status });
  }
  for (const s of suite.suites ?? []) walk(s, [...path, s.title]);
};
for (const s of report.suites ?? []) walk(s, [s.title]);
rows.sort((a, b) => Math.max(...b.results.map((r) => r.duration)) - Math.max(...a.results.map((r) => r.duration)));
console.log(`cases ${rows.length}; workers ${report.config?.workers}; timeout ${report.config?.projects?.[0]?.timeout}`);
for (const r of rows.slice(0, 14)) console.log(`${r.results.map((x) => `${x.status}:${x.duration}`).join(" ")} | ${r.file}:${r.line} ${r.title.slice(0, 90)}`);
if (want) for (const r of rows.filter((x) => x.title.includes(want))) {
  console.log(`== ${r.title}`);
  for (const x of r.results) {
    console.log(`-- try ${x.retry}: ${x.status} ${x.duration} ms, worker ${x.workerIndex}, started ${x.startTime}`);
    for (const e of x.errors ?? []) console.log("   error: " + String(e.message ?? "").replace(/\u001b\[[0-9;]*m/g, "").split("\n").slice(0, 3).join(" / ").slice(0, 300));
    const steps = (list, d) => { for (const s of list ?? []) { if (s.duration > 400 || s.error) console.log(`   ${" ".repeat(d)}${s.duration} ms  ${String(s.title).slice(0, 110)}${s.error ? "  <-- error" : ""}`); steps(s.steps, d + 1); } };
    steps(x.steps, 0);
  }
}
