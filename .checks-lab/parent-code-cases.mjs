// House checks lab: reads the report of the new test files run on the code as the public parent has it, and says for
// each case named in new-cases.txt whether it failed there. A new case that passes on the parent's code proves
// nothing about the change. One summary line, and one line for each case that did not fail, are added to the part's
// results. A case that fails only because the parent has no such read (it answers 404) or no such function fails
// whatever the change does, and is counted apart.
//   node .checks-lab/parent-code-cases.mjs <the report> <the part's results file>
import { appendFileSync, readFileSync } from "node:fs";

const [report = "", results = ""] = process.argv.slice(2);
const say = (line) => { console.log(line); if (results !== "") appendFileSync(results, `${line}\n`); };
let suites = [];
try { suites = JSON.parse(readFileSync(report, "utf8")).testResults ?? []; } catch { say("parent code: the report of the run could not be read"); process.exit(1); }
const cases = suites.flatMap((suite) => suite.assertionResults ?? []);
const wanted = readFileSync(new URL("./new-cases.txt", import.meta.url), "utf8").split("\n").map((line) => line.trim()).filter((line) => line !== "");
const NO_SUCH_READ = /expected 404 to be/u;
const NO_SUCH_PART = /is not a function|is not defined|is not a constructor/u;
let passed = 0;
let absent = 0;
let noRead = 0;
let noPart = 0;
for (const title of wanted) {
  const found = cases.filter((one) => one.title === title);
  if (found.length === 0) { absent += 1; say(`parent code: NOT RUN "${title}"`); continue; }
  for (const one of found) {
    const why = (one.failureMessages ?? []).join(" ").replace(/\s+/gu, " ").slice(0, 200);
    if (one.status !== "failed") { passed += 1; say(`parent code: PASSED "${title}"`); continue; }
    if (NO_SUCH_READ.test(why)) noRead += 1;
    else if (NO_SUCH_PART.test(why)) noPart += 1;
    console.log(`failed: "${title}" :: ${why}`);
  }
}
const others = cases.filter((one) => one.status === "failed" && !wanted.includes(one.title));
for (const one of others) console.log(`also failed, not a new case: ${one.fullName}`);
const failed = wanted.length - passed - absent;
say(`parent code: ${String(wanted.length)} new cases, ${String(failed)} failed (${String(failed - noRead - noPart)} on what the code answered, ${String(noRead)} because the read is not there, ${String(noPart)} for a function the parent lacks), ${String(passed)} passed, ${String(absent)} not run; ${String(others.length)} other cases failed`);
process.exit(passed + absent > 0 ? 1 : 0);
