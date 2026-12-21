// Sets every odd session of this head beside the same session played again on master's planner (the same turns on
// the same named tables at the same times, each save's fate taken from this head's save of that person nearest in
// time, the same ids taken by other layouts), and says for each whether master shows it: the replay went as scripted
// (nothing diverged) and every line of this head's odd story is in master's. Prints a summary by kind of line.
//   node same-on-master.mjs <this head's outcomes.jsonl> <master's replayed outcomes.jsonl>
import fs from "node:fs";
const [headFile, masterFile] = process.argv.slice(2);
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
const storyOf = (o) => [...o.unexplained, ...o.own, ...o.nobodys.map((line) => `nobody's ${line}`)].sort();
const key = (o) => `${o.seed}|${o.ground}`;
const master = new Map(read(masterFile).map((o) => [key(o), o]));
const head = read(headFile).filter((o) => storyOf(o).length > 0 || o.strays > 0 || o.namedTwice > 0);
const tally = new Map();
let shown = 0;
for (const o of head) {
  const m = master.get(key(o));
  const story = storyOf(o);
  const there = m === undefined ? [] : storyOf(m);
  const replayed = m !== undefined && (m.diverged ?? []).length === 0;
  const same = replayed && story.every((line) => there.includes(line));
  if (same) shown += 1;
  for (const line of story) {
    const kind = line.replace(/ t\d+ by \S+/u, "").replace(/ (t\d+|x\d+)\b.*$/u, "");
    const t = tally.get(kind) ?? { head: 0, shown: 0 };
    t.head += 1;
    if (same) t.shown += 1;
    tally.set(kind, t);
  }
  console.log(`${same ? "SHOWN" : replayed ? "NOT  " : "DRIFT"} ${key(o)} | here: ${story.join("; ")} | master: ${m === undefined ? "not played" : there.join("; ") || "clean"}${m !== undefined && (m.diverged ?? []).length > 0 ? ` | diverged: ${m.diverged.slice(0, 3).join("; ")}` : ""}`);
}
console.log(`\n${String(shown)} of ${String(head.length)} odd sessions shown the same on master`);
for (const [kind, t] of [...tally].sort((a, b) => b[1].head - a[1].head)) console.log(`${kind}: ${String(t.head)} here, ${String(t.shown)} shown on master`);
