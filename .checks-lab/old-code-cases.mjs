// House checks lab: reads the report of the new and changed test files run on the code as the public parent has it,
// and says for each case named in the list given whether it failed there. A case that passes on the old code proves
// nothing about the change. A case is named with its group ("group > case"), because two groups here hold a case of
// the same words. One summary line, and one line for each case that did not fail, are added to the results.
//   node .checks-lab/old-code-cases.mjs <the report> <the part's results file> <the list of cases>
import { appendFileSync, readFileSync } from "node:fs";

const [report = "", results = "", names = ""] = process.argv.slice(2);
const say = (line) => { console.log(line); if (results !== "") appendFileSync(results, `${line}\n`); };
let suites = [];
try { suites = JSON.parse(readFileSync(report, "utf8")).testResults ?? []; } catch { say("old code: the report of the run could not be read"); process.exit(1); }
const named = (one) => [...(one.ancestorTitles ?? []), one.title].filter((each) => each !== "").join(" > ");
const cases = suites.flatMap((suite) => suite.assertionResults ?? []);
const wanted = readFileSync(new URL(`./${names}`, import.meta.url), "utf8").split("\n").map((line) => line.trim()).filter((line) => line !== "");
// A case that fails because the old code lacks the part it asks for fails whatever that part does: a function that is
// not there.
const MISSING = /is not a function|is not defined|is not a constructor/u;
let passed = 0;
let absent = 0;
let missing = 0;
for (const name of wanted) {
  const found = cases.filter((one) => named(one) === name);
  if (found.length === 0) { absent += 1; say(`old code: NOT RUN "${name}"`); continue; }
  for (const one of found) {
    const why = (one.failureMessages ?? []).join(" ").replace(/\s+/gu, " ").slice(0, 200);
    if (one.status !== "failed") { passed += 1; say(`old code: PASSED "${name}"`); continue; }
    if (MISSING.test(why)) missing += 1;
    console.log(`failed: "${name}" :: ${why}`);
  }
}
const others = cases.filter((one) => one.status === "failed" && !wanted.includes(named(one)));
for (const one of others) say(`old code: also failed, not named: ${named(one)}`);
say(`old code: ${String(wanted.length)} new cases, ${String(wanted.length - passed - absent)} failed (${String(missing)} of them for a part the old code lacks), ${String(passed)} passed, ${String(absent)} not run; ${String(others.length)} other cases failed`);
process.exit(passed + absent > 0 ? 1 : 0);
