// House checks lab: reads the report of the new and changed test files run on the code as the public parent has it,
// and says for each case named in the list given whether it failed there. A case that passes on the old code proves
// nothing about the change. One summary line, and one line for each case that did not fail, are added to the results.
//   node .checks-lab/old-code-cases.mjs <the report> <the part's results file> <the list of cases>
import { appendFileSync, readFileSync } from "node:fs";

const [report = "", results = "", names = ""] = process.argv.slice(2);
const say = (line) => { console.log(line); if (results !== "") appendFileSync(results, `${line}\n`); };
let suites = [];
try { suites = JSON.parse(readFileSync(report, "utf8")).testResults ?? []; } catch { say("old code: the report of the run could not be read"); process.exit(1); }
const cases = suites.flatMap((suite) => suite.assertionResults ?? []);
const wanted = readFileSync(new URL(`./${names}`, import.meta.url), "utf8").split("\n").map((line) => line.trim()).filter((line) => line !== "");
// A case that fails because the old code lacks the part it asks for fails whatever that part does: a function that is
// not there, or the calendar's word for a refusal, which the old calendar does not give at all.
const MISSING = /is not a function|is not defined|is not a constructor|expected undefined to be (?:null|40[13])/u;
let passed = 0;
let absent = 0;
let missing = 0;
for (const title of wanted) {
  const found = cases.filter((one) => one.title === title);
  if (found.length === 0) { absent += 1; say(`old code: NOT RUN "${title}"`); continue; }
  for (const one of found) {
    const why = (one.failureMessages ?? []).join(" ").replace(/\s+/gu, " ").slice(0, 200);
    if (one.status !== "failed") { passed += 1; say(`old code: PASSED "${title}"`); continue; }
    if (MISSING.test(why)) missing += 1;
    console.log(`failed: "${title}" :: ${why}`);
  }
}
const others = cases.filter((one) => one.status === "failed" && !wanted.includes(one.title));
for (const one of others) console.log(`also failed, not a new case: ${one.fullName}`);
say(`old code: ${String(wanted.length)} new cases, ${String(wanted.length - passed - absent)} failed (${String(missing)} of them for a part the old code lacks), ${String(passed)} passed, ${String(absent)} not run; ${String(others.length)} other cases failed`);
process.exit(passed + absent > 0 ? 1 : 0);
