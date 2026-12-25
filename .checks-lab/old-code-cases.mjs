// House checks lab: reads the report of the new and changed test files run on the code as the public parent has it,
// and says for each case named in the list given whether it failed there. A case that passes on the old code proves
// nothing about the change. A case is named with its groups ("group > case"). One summary line, and one line for each
// case that did not fail, are added to the results. A line that begins with "... > " names a case by its ending alone.
//   node .checks-lab/old-code-cases.mjs <the report> <the part's results file> <the list of cases> [only]
// With "only", another case that failed is a fault too: the old code is to go on working on the new database.
import { appendFileSync, readFileSync } from "node:fs";

const [report = "", results = "", names = "", mode = ""] = process.argv.slice(2);
const say = (line) => { console.log(line); if (results !== "") appendFileSync(results, `${line}\n`); };
let suites = [];
try { suites = JSON.parse(readFileSync(report, "utf8")).testResults ?? []; } catch { say("old code: the report of the run could not be read"); process.exit(1); }
const named = (one) => [...(one.ancestorTitles ?? []), one.title].filter((each) => each !== "").join(" > ");
const cases = suites.flatMap((suite) => suite.assertionResults ?? []);
const wanted = readFileSync(new URL(`./${names}`, import.meta.url), "utf8").split("\n").map((line) => line.trim()).filter((line) => line !== "");
// A case that fails because the old code lacks the part it asks for fails whatever that part does: here a column that
// the old schema or the old database does not have, or the migration that makes it.
const MISSING = /is not a function|is not defined|is not a constructor|No such column|column "[a-z_]+"[^:]* does not exist|undefined or null to object|the schema has no check|exactly one journal entry|Failed query|expected 500 to be/u;
const isNamed = (one, name) => (name.startsWith("... > ") ? named(one).endsWith(name.slice(3)) : named(one) === name);
let passed = 0;
let absent = 0;
let missing = 0;
for (const name of wanted) {
  const found = cases.filter((one) => isNamed(one, name));
  if (found.length === 0) { absent += 1; say(`old code: NOT RUN "${name}"`); continue; }
  for (const one of found) {
    const why = (one.failureMessages ?? []).join(" ").replace(/\s+/gu, " ");
    if (one.status !== "failed") { passed += 1; say(`old code: ${one.status.toUpperCase()} "${name}"`); continue; }
    if (MISSING.test(why)) missing += 1;
    console.log(`failed: "${name}" :: ${why.slice(0, 200)}`);
  }
}
const others = cases.filter((one) => one.status === "failed" && !wanted.some((name) => isNamed(one, name)));
for (const one of others) say(`old code: also failed, not named: ${named(one)}`);
say(`old code: ${String(wanted.length)} cases named, ${String(wanted.length - passed - absent)} failed (${String(missing)} of them for a part the old code lacks), ${String(passed)} did not, ${String(absent)} not run; ${String(others.length)} other cases failed of ${String(cases.length)} in all`);
process.exit(passed + absent > 0 || (mode === "only" && others.length > 0) ? 1 : 0);
