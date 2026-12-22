// Bridge checks lab: judges one Vitest JSON report.
//   node report.mjs <report> <files asked> <pass|fail>
// pass: right when every file asked ran, a case ran, and every case passed (none skipped).
// fail: right when every file asked ran, no case was skipped, and at least one case failed.
// Prints each case with its status. Exit 0 when right, 1 when not.
import { existsSync, readFileSync } from "node:fs";

const [report, asked, mode] = process.argv.slice(2);
if (report === undefined || !existsSync(report)) { console.log("no report was written"); process.exit(1); }
const suites = JSON.parse(readFileSync(report, "utf8")).testResults ?? [];
const cases = suites.flatMap((suite) => (suite.assertionResults ?? []).map((one) => ({ file: suite.name, ...one })));
for (const one of cases) console.log(`  ${one.status}: ${one.fullName}`);
const ran = suites.filter((suite) => (suite.assertionResults ?? []).length > 0).length;
const failed = cases.filter((one) => one.status === "failed").length;
const other = cases.filter((one) => one.status !== "passed" && one.status !== "failed").length;
const whole = ran === Number(asked) && cases.length > 0 && other === 0;
const right = mode === "fail" ? whole && failed > 0 : whole && failed === 0;
console.log(`files ${String(ran)} of ${String(asked)}, cases ${String(cases.length)}: ${String(failed)} failed, ${String(other)} other; ${mode} ${right ? "right" : "NOT RIGHT"}`);
process.exit(right ? 0 : 1);
