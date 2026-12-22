// Bridge checks lab: judges, case by case, a Vitest JSON report of the older routes' refusal tests run on the route
// code as it was before the change.
//   node old-cases.mjs <report>
// Right only when the one case that holds a row plan's save to what that code answers PASSED there, each case that
// holds the refusal FAILED there, and no case was skipped. Prints every case with its status. Exit 0 when right.
import { existsSync, readFileSync } from "node:fs";

const MUST_PASS = ["a row plan saves through the public batch exactly as before"];
const MUST_FAIL = [
  "the public batch refuses a document plan",
  "an adoption that commits between the public batch's read and its write is refused by the write itself",
  "the refusal names the format before the lock and before the revision",
  "the locked read sees an adoption that committed while it waited",
  "the refusal's sentence is the one the older planner shows",
  "one allowance, not two",
  "given a limiter the public create draws on it, and given none it keeps its own sixty an hour",
];
const report = process.argv[2];
if (report === undefined || !existsSync(report)) { console.log("no report was written"); process.exit(1); }
const cases = (JSON.parse(readFileSync(report, "utf8")).testResults ?? []).flatMap((suite) => suite.assertionResults ?? []);
for (const one of cases) console.log(`CASE ${one.status}: ${one.title}`);
let wrong = 0;
const check = (title, wanted) => {
  const found = cases.filter((one) => one.title === title);
  if (found.length === 1 && found[0].status === wanted) return;
  wrong += 1;
  console.log(`NOT RIGHT: "${title}" must have ${wanted} on the code before the change; it ${found.length === 1 ? found[0].status : `was found ${String(found.length)} times`}`);
};
for (const title of MUST_PASS) check(title, "passed");
for (const title of MUST_FAIL) check(title, "failed");
const other = cases.filter((one) => one.status !== "passed" && one.status !== "failed").length;
if (other > 0) { wrong += 1; console.log(`NOT RIGHT: ${String(other)} cases neither passed nor failed`); }
console.log(`cases ${String(cases.length)}: ${String(MUST_PASS.length)} must pass, ${String(MUST_FAIL.length)} must fail; ${wrong === 0 ? "right" : "NOT RIGHT"}`);
process.exit(wrong === 0 ? 0 : 1);
