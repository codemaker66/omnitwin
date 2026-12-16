// Reads the outcomes the generated sessions wrote, prints every session that ended oddly with what was odd in it, and
// exits 1 only when one of them is not among the sessions already known to end so for older causes.
//   node odd-seeds.mjs <outcomes.jsonl> <the run's output>
import fs from "node:fs";
const [outcomesFile, runFile] = process.argv.slice(2);
const KNOWN = {
  "the question answered with the other version, its given-up work put back by a read": [408, 1539, 3063, 3134, 3324, 3649, 4950, 5126, 5549, 5700, 7016, 7676, 7757, 9215, 9396],
  "a table a colleague had just changed live, then removed by the other person, coming back (and Undo then naming it twice)": [1951, 2679, 3446, 5486, 3552, 6888, 8779, 9952],
  "a stored save whose answer was lost, undone, coming back after a reload": [3748, 4920, 5062, 7940],
};
const causeOf = new Map(Object.entries(KNOWN).flatMap(([cause, seeds]) => seeds.map((seed) => [seed, cause])));
const run = fs.existsSync(runFile) ? fs.readFileSync(runFile, "utf8") : "";
const summaryAt = run.split("\n").find((line) => line.includes("{\"variant\""));
const summary = summaryAt === undefined ? undefined : summaryAt.slice(summaryAt.indexOf("{\"variant\""));
console.log(summary ?? "no summary line: the sessions did not finish");
let unknown = summary === undefined ? 1 : 0;
if (summary !== undefined) {
  const unplanned = Object.keys(JSON.parse(summary).unplannedFailures ?? {});
  if (unplanned.length > 0) { unknown += 1; console.log(`UNPLANNED: ${unplanned.join(" | ")}`); }
}
const lines = fs.existsSync(outcomesFile) ? fs.readFileSync(outcomesFile, "utf8").split("\n").filter(Boolean) : [];
console.log(`${String(lines.length)} sessions read`);
for (const line of lines) {
  const outcome = JSON.parse(line);
  const kinds = [...outcome.own, ...outcome.nobodys.map((one) => `nobody's ${one}`)];
  if (outcome.strays > 0) kinds.push(`strays ${String(outcome.strays)}`);
  if (outcome.namedTwice > 0) kinds.push(`a row named twice x${String(outcome.namedTwice)}`);
  if (outcome.unsettled) kinds.push("unsettled");
  if (kinds.length === 0) continue;
  const cause = causeOf.get(outcome.seed);
  if (cause === undefined) unknown += 1;
  console.log(`${cause === undefined ? "NEW  " : "older"} seed ${String(outcome.seed)} ${outcome.ground}: ${kinds.join("; ")}${cause === undefined ? "" : ` (${cause})`}`);
}
console.log(unknown === 0 ? "every odd session is of an older, known cause" : `${String(unknown)} odd ending(s) not of a known cause`);
process.exit(unknown === 0 ? 0 : 1);
