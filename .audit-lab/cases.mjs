// Audit lab: each case of a browser run and how it ended, one line a case, from the run's own JSON report.
//   node .audit-lab/cases.mjs <results.json> <a name for the run>
import { existsSync, readFileSync } from "node:fs";

const [file, name] = process.argv.slice(2);
if (!existsSync(file)) {
  console.log(`${name}: the run wrote no report`);
  process.exit(0);
}
const report = JSON.parse(readFileSync(file, "utf8"));
const lines = [];
function walk(suite) {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests) {
      const last = test.results.at(-1);
      const status = last === undefined || (last.status === "skipped" && test.expectedStatus !== "skipped") ? "did not run" : last.status;
      const plain = String(last?.error?.message ?? "").replace(/\u001b\[[0-9;]*m/gu, "").split("\n")[0].slice(0, 160);
      lines.push(`${name} | ${status} | ${spec.title}${last === undefined ? "" : ` (${(last.duration / 1000).toFixed(1)} s)`}${plain === "" ? "" : `: ${plain}`}`);
    }
  }
  for (const inner of suite.suites ?? []) walk(inner);
}
for (const suite of report.suites ?? []) walk(suite);
console.log(lines.length === 0 ? `${name}: the report names no case` : lines.join("\n"));
