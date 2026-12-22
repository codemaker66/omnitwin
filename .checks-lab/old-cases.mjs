// Bridge checks lab: judges, case by case, a Vitest JSON report of the older routes' tests run on the code as it was
// before the change.
//   node old-cases.mjs <report> <refuse|held|answers>
// Right only when each case that holds what that code answers today PASSED there, each case that holds something new
// FAILED there, and no case was skipped. Prints every case with its status. Exit 0 when right.
import { existsSync, readFileSync } from "node:fs";

const SETS = {
  refuse: {
    pass: ["a row plan saves through the public batch exactly as before"],
    fail: [
      "the public batch refuses a document plan",
      "an adoption that commits between the public batch's read and its write is refused by the write itself",
      "the refusal names the format before the lock and before the revision",
      "the locked read sees an adoption that committed while it waited",
      "the refusal's sentence is the one the older planner shows",
      "one allowance, not two",
      "given a limiter the public create draws on it, and given none it keeps its own sixty an hour",
    ],
  },
  held: {
    pass: ["a row plan is written, answered and announced exactly as before", "without a guest count a document plan's PATCH is not refused"],
    fail: [
      "each signed-in write of a plan's rows, and of its guest count, refuses a document plan",
      "an adoption that commits between a route's check and its write is refused by the write",
      "the format is named before the lock and before the revision, by the check and by the write",
    ],
  },
  answers: {
    pass: [
      "with an account: a plan made, listed, read and changed is answered with the keys it had",
      "without an account: a plan made, given its picture, read and then claimed is answered with the keys it had",
      "the public create and the public batch refuse a wrong or a too frequent request in the words they had",
    ],
    fail: [],
  },
};
const [report, name] = process.argv.slice(2);
const set = SETS[name ?? ""];
if (set === undefined) throw new Error("which cases?");
if (report === undefined || !existsSync(report)) { console.log("no report was written"); process.exit(1); }
const cases = (JSON.parse(readFileSync(report, "utf8")).testResults ?? []).flatMap((suite) => suite.assertionResults ?? []);
for (const one of cases) console.log(`CASE ${one.status}: ${one.title}: ${String(one.failureMessages?.[0] ?? "").split("\n")[0].slice(0, 200)}`);
let wrong = 0;
const check = (title, wanted) => {
  const found = cases.filter((one) => one.title === title);
  if (found.length === 1 && found[0].status === wanted) return;
  wrong += 1;
  console.log(`NOT RIGHT: "${title}" must have ${wanted} on the code before the change; it ${found.length === 1 ? found[0].status : `was found ${String(found.length)} times`}`);
};
for (const title of set.pass) check(title, "passed");
for (const title of set.fail) check(title, "failed");
const other = cases.filter((one) => one.status !== "passed" && one.status !== "failed").length;
if (other > 0) { wrong += 1; console.log(`NOT RIGHT: ${String(other)} cases neither passed nor failed`); }
console.log(`cases ${String(cases.length)}: ${String(set.pass.length)} must pass, ${String(set.fail.length)} must fail; ${wrong === 0 ? "right" : "NOT RIGHT"}`);
process.exit(wrong === 0 ? 0 : 1);
