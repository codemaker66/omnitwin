// read-report.mjs <vitest json> <name> <expect: green | red | only> [text a failed case must hold ... | how many cases ran]
// Prints what ran, and exits 1 unless the run went as expected: green = every case passed and none was skipped,
// only = the named number of cases ran and passed (the rest were left out by name),
// red = each given text is in the name of a case that failed.
import { readFileSync } from "node:fs";
const [file, name, expected, ...texts] = process.argv.slice(2);
let report;
try { report = JSON.parse(readFileSync(file, "utf8")); } catch (error) { console.log(`LAB ${name}: NO REPORT (${error.message})`); process.exit(1); }
const cases = report.testResults.flatMap((suite) => suite.assertionResults.map((test) => ({ suite: suite.name.split("/").pop(), ...test })));
const by = (status) => cases.filter((test) => test.status === status);
const failed = by("failed");
const other = cases.length - by("passed").length - failed.length;
const brokenFiles = report.testResults.filter((suite) => suite.status === "failed" && !suite.assertionResults.some((test) => test.status === "failed"));
console.log(`LAB ${name}: ${report.testResults.length} files, ${cases.length} cases, ${by("passed").length} passed, ${failed.length} failed, ${other} not run`);
for (const suite of brokenFiles) console.log(`LAB   file failed: ${suite.name.split("/").pop()} ${(suite.message ?? "").split("\n")[0]}`);
for (const test of failed) {
  console.log(`LAB   red: ${test.suite} | ${test.fullName}`);
  for (const line of (test.failureMessages[0] ?? "").split("\n").slice(0, 3)) console.log(`LAB        ${line.slice(0, 260)}`);
}
let ok;
if (expected === "green") ok = cases.length > 0 && failed.length === 0 && other === 0 && brokenFiles.length === 0;
else if (expected === "only") ok = failed.length === 0 && brokenFiles.length === 0 && by("passed").length === Number(texts[0]);
else {
  const missing = texts.filter((text) => !failed.some((test) => test.fullName.includes(text)));
  for (const text of missing) console.log(`LAB   NOT red: ${text}`);
  ok = missing.length === 0 && brokenFiles.length === 0;
}
console.log(`LAB ${ok ? "AS EXPECTED" : "NOT AS EXPECTED"} (${expected}): ${name}`);
process.exit(ok ? 0 : 1);
