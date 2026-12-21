// Prints every test's time in a JSON report of one test file, slowest first, then the file's total.
//   node case-durations.mjs <label> <report file>
import fs from "node:fs";

const [label, reportFile] = process.argv.slice(2);
const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
for (const file of report.testResults) {
  const rows = file.assertionResults.map((one) => ({ ms: one.duration ?? 0, status: one.status, name: one.fullName }))
    .sort((a, b) => b.ms - a.ms);
  console.log(`${label}: ${rows.length} tests, file total ${Math.round(file.endTime - file.startTime)} ms, sum of the tests ${Math.round(rows.reduce((sum, row) => sum + row.ms, 0))} ms`);
  for (const row of rows) console.log(`${label}: ${String(Math.round(row.ms)).padStart(7)} ms  ${row.status}  ${row.name.slice(0, 150)}`);
}
