// Picks the sessions to be told whole from a run's outcomes: the first few with a put-back taken away under each tag, the
// first few with a table written over by a bare put-back or by a step onto a standing table, the first few whose work on a
// put-back gave way after an unheard save, the first few that ever stored a table twice, the first few with a change left unexplained after a
// step back that a refusal took back, and the first few that came within one step of each long order. Prints them as the sessions file takes them ("589 own ground,1101 one grid").
//   node put-back-seeds.mjs <outcomes.jsonl> <how many of each>
import fs from "node:fs";
const [file, each] = process.argv.slice(2);
const outcomes = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
const picked = new Set();
/** The steps of each order told by its moments: a session that got all but the last of them came as close as can be. */
const STEPS = {
  "step onto a row a colleague put back": 8, "mark lent to a colleague's row": 9,
  "mark lent to a colleague's row, the mark changed": 9, "kept work stepped over while a save is out": 7,
};
const kinds = [
  (o) => (o.putBacksTaken ?? []).some((line) => line.endsWith("(after a put-back)")),
  (o) => (o.putBacksTaken ?? []).some((line) => line.endsWith("(after a put-back it had not seen)")),
  (o) => (o.putBacksTaken ?? []).some((line) => line.endsWith("by no act of theirs)")),
  (o) => (o.writtenOverBare ?? []).length > 0,
  (o) => (o.writtenOverByAStep ?? []).length > 0,
  (o) => (o.workGivenWay ?? []).length > 0,
  (o) => (o.workGoneLive ?? []).length > 0,
  (o) => (o.storedTwice ?? []).length > 0,
  (o) => (o.unexplained ?? []).some((line) => line.endsWith("(step back over a refused save)")),
  ...Object.entries(STEPS).map(([name, steps]) => (o) => (o.ordersReached?.[name] ?? 0) === steps - 1),
];
for (const kind of kinds) for (const o of outcomes.filter(kind).slice(0, Number(each ?? "6"))) picked.add(`${String(o.seed)} ${o.ground}`);
// None to tell: one ordinary session, so that the step still says something.
console.log([...picked].join(",") || "1 own ground");
