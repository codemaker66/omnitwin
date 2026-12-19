// Reads the outcomes the generated sessions wrote, prints every session that ended oddly with what was odd in it, and
// exits 1 unless each is a session already known to end so for an older cause: the same seed, the same ground and the
// same kinds of ending. A table stored twice, a stray row or an unplanned failure is never excused, nor is a session
// odd only because a save changed a table its person had not acted on. In a known session such saves are printed
// beside it, to be read against its cause; the key was made by the judge before it judged saves, so the first run of
// this judge is read whole and the key then states them.
//   node odd-seeds.mjs <outcomes.jsonl> <the run's output>
import fs from "node:fs";
const [outcomesFile, runFile] = process.argv.slice(2);
const SHOW = "the question answered with the other version, its given-up work put back by a read";
const YIELD = "a table a colleague had just changed live, then removed by the other person, coming back (and Undo then naming it twice)";
const RELOAD = "a stored save whose answer was lost, undone, coming back after a reload";
// 7757, own ground: the person takes a table away, its save is stored with the answer lost, their page catches up and
// they press Undo, which since the repair of that Undo brings the table back; when they then choose the other version,
// that put-back is among the given-up work the read brings back, so the session ends odd for the same older cause with
// "nobody's back" where it showed "nobody's elsewhere" before.
const KNOWN = new Map([
  ["408|own ground|back", SHOW], ["1539|own ground|back,nobody's elsewhere,nobody's gone", SHOW],
  ["3063|one grid|gone", SHOW], ["3134|one grid|back,elsewhere,nobody's elsewhere,nobody's gone", SHOW],
  ["3324|one grid|back,gone", SHOW], ["3649|own ground|back,elsewhere", SHOW], ["4950|one grid|nobody's elsewhere", SHOW],
  ["5126|one grid|gone", SHOW], ["5549|one grid|back,elsewhere", SHOW], ["5700|one grid|elsewhere", SHOW],
  ["7016|own ground|back", SHOW], ["7676|one grid|nobody's elsewhere", SHOW], ["7757|own ground|back,gone,nobody's back", SHOW],
  ["9215|one grid|nobody's elsewhere", SHOW], ["9396|one grid|nobody's elsewhere", SHOW],
  ["1951|own ground|nobody's back", YIELD], ["2679|one grid|nobody's back", YIELD], ["3446|one grid|nobody's back", YIELD],
  ["5486|own ground|nobody's back", YIELD], ["3552|one grid|named twice", YIELD], ["6888|own ground|named twice", YIELD],
  ["8779|own ground|named twice", YIELD], ["9952|one grid|named twice", YIELD],
  ["3748|one grid|back", RELOAD], ["4920|one grid|back", RELOAD], ["5062|one grid|elsewhere", RELOAD], ["7940|one grid|elsewhere", RELOAD],
]);
const run = fs.existsSync(runFile) ? fs.readFileSync(runFile, "utf8") : "";
const summaryAt = run.split("\n").find((line) => line.includes("{\"variant\""));
const summary = summaryAt === undefined ? undefined : summaryAt.slice(summaryAt.indexOf("{\"variant\""));
console.log(summary ?? "no summary line: the sessions did not finish");
let unknown = summary === undefined ? 1 : 0;
if (summary !== undefined) {
  const read = JSON.parse(summary);
  const unplanned = Object.keys(read.unplannedFailures ?? {});
  if (unplanned.length > 0) { unknown += 1; console.log(`UNPLANNED: ${unplanned.join(" | ")}`); }
  if (typeof read.sessionsWithASceneMove !== "number" || read.sessionsWithASceneMove < Math.floor(read.sessions / 5)) {
    unknown += 1;
    console.log(`too few sessions moved a table through the scene: ${String(read.sessionsWithASceneMove)} of ${String(read.sessions)}`);
  }
}
const lines = fs.existsSync(outcomesFile) ? fs.readFileSync(outcomesFile, "utf8").split("\n").filter(Boolean) : [];
console.log(`${String(lines.length)} sessions read`);
const seen = new Set();
for (const line of lines) {
  const outcome = JSON.parse(line);
  const kind = (line) => line.replace(/ (t\d+|x\d+)\b.*$/u, "");
  const kinds = [...outcome.own.map(kind), ...outcome.nobodys.map((one) => `nobody's ${kind(one)}`)];
  const saves = [...new Set((outcome.unexplained ?? []).map((one) => one.replace(/ t\d+ by /u, " by ")))].sort();
  if (outcome.strays > 0) kinds.push("stray");
  if (outcome.namedTwice > 0) kinds.push("named twice");
  if (outcome.unsettled) kinds.push("unsettled");
  if (kinds.length === 0 && saves.length === 0) continue;
  const key = `${String(outcome.seed)}|${outcome.ground}|${[...new Set(kinds)].sort().join(",")}`;
  const never = kinds.length === 0 || kinds.some((one) => one === "twice" || one === "stray");
  const cause = never ? undefined : KNOWN.get(key);
  if (cause === undefined) unknown += 1;
  else seen.add(key);
  console.log(`${cause === undefined ? "NEW  " : "older"} ${key}${cause === undefined ? "" : ` (${cause})`}${saves.length === 0 ? "" : `; saves changing what their person had not: ${saves.join("; ")}`}`);
}
for (const key of KNOWN.keys()) if (!seen.has(key)) console.log(`no longer odd: ${key}`);
console.log(unknown === 0 ? "every odd session is a known one of an older cause" : `${String(unknown)} odd ending(s) not known`);
process.exit(unknown === 0 ? 0 : 1);
