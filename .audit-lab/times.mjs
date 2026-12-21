// Reads the JSON reports of repeated runs of one test file (run-N.json in a folder, with wall-ms.txt beside them) and
// prints, for the named case, for the file, and for the whole vitest run, every run's time in milliseconds, then the
// median and the slowest.   node times.mjs <label> <part of the case's title, or -> <folder>
import fs from "node:fs";
import path from "node:path";

const [label, title, dir] = process.argv.slice(2);
const median = (values) => {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const show = (values) => values.map((value) => Math.round(value)).join(" ");

const cases = [], files = [];
let unread = 0;
const reports = fs.readdirSync(dir).filter((name) => /^run-\d+\.json$/u.test(name))
  .sort((a, b) => Number(a.match(/\d+/u)[0]) - Number(b.match(/\d+/u)[0]));
for (const name of reports) {
  let report;
  try { report = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")); } catch { unread += 1; continue; }
  const file = report.testResults?.[0];
  if (file === undefined) { unread += 1; continue; }
  files.push(file.endTime - file.startTime);
  if (title !== "-") {
    const named = file.assertionResults.filter((one) => one.fullName.includes(title));
    if (named.length !== 1) { console.log(`${label}: ${name} has ${named.length} cases matching "${title}", wanted one`); continue; }
    cases.push(named[0].duration ?? NaN);
  }
}
const wall = fs.existsSync(path.join(dir, "wall-ms.txt"))
  ? fs.readFileSync(path.join(dir, "wall-ms.txt"), "utf8").split("\n").filter(Boolean).map(Number) : [];

console.log(`${label}: ${reports.length - unread} reports read${unread > 0 ? `, ${unread} could not be read` : ""}`);
if (title !== "-") {
  console.log(`${label}: the case "${title}", ms per run: ${show(cases)}`);
  const limit = process.env.LIMIT_MS ? `, beside its limit of ${process.env.LIMIT_MS} ms` : "";
  console.log(`${label}: the case: median ${Math.round(median(cases))} ms, slowest ${Math.round(Math.max(...cases))} ms${limit}`);
}
console.log(`${label}: the file's tests, ms per run: ${show(files)}`);
console.log(`${label}: the file: median ${Math.round(median(files))} ms, slowest ${Math.round(Math.max(...files))} ms`);
console.log(`${label}: the whole vitest run, start to finish, ms per run: ${show(wall)}`);
console.log(`${label}: the whole run: median ${Math.round(median(wall))} ms, slowest ${Math.round(Math.max(...wall))} ms`);
