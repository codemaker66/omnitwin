// many.mjs <result part> <label> <case file> <first> <chunks> <in a chunk> <processes> [mended]: made-up sessions by the
// thousand. A chunk stops at its fifth wrong one. Every wrong number has to be in known.json, where each names the case
// that shows it with the made-up records too; with `mended` the two smallest changes of mends.json are planted in the
// save machine first, and only what those do not put right may be wrong. A session on devices that work which is not in
// known.json is played once more with the made-up records: wrong there too, it is the machine's and no failure here.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
if (process.env.GITHUB_ACTIONS !== "true") { console.log("this runs only on a hosted runner"); process.exit(4); }
const [results, label, file, first, chunks, size, processes, mended] = process.argv.slice(2);
const OUT = process.env.LAB_OUT ?? "";
const say = (line) => { console.log(line); appendFileSync(join(OUT, `results-${results}.txt`), `${line}\n`); };
const known = JSON.parse(readFileSync(".checks-lab/known.json", "utf8"));
const mends = mended === undefined ? [] : JSON.parse(readFileSync(".checks-lab/mends.json", "utf8"));
const before = new Map();
for (const { file: path, from, to } of mends) {
  const text = readFileSync(path, "utf8");
  if (text.split(from).length !== 2) { say(`${label} unclear: a mend was not found exactly once`); process.exit(1); }
  if (!before.has(path)) before.set(path, text);
  writeFileSync(path, text.replace(from, () => to));
}
const wrong = new Map(), others = [];
let played = 0;
const plays = (which, from, count) => new Promise((done) => {
  const run = spawn(process.execPath, ["--max-old-space-size=4096", "node_modules/vitest/vitest.mjs", "run", which, "--reporter=default"], { cwd: "packages/studio-bridge", env: { ...process.env, TZ: "UTC", BRIDGE_SESSIONS_FROM: String(from), BRIDGE_SESSIONS: String(count) } });
  let out = "";
  for (const stream of [run.stdout, run.stderr]) stream.on("data", (some) => { out += String(some); });
  run.on("close", (status) => { done({ status, out, bad: new Map([...out.matchAll(/session (\d+): ([^\n]*)/g)].reverse().map(([, number, what]) => [number, what.slice(0, 160)])) }); });
});
async function one(from) {
  const { status, out, bad } = await plays(file, from, size);
  writeFileSync(join(OUT, `${label}-${String(from)}.log`), out);
  const count = Number(/(\d+) of \d+ sessions from number/.exec(out)?.[1] ?? 0);
  played += count;
  for (const [number, what] of bad) wrong.set(number, what);
  if (status !== 0 && bad.size === 0) others.push(`from ${String(from)}: ended ${String(status)} with no session named`);
  const told = Number(/(\d+) of them wrong/.exec(out)?.[1] ?? 0);
  if (told !== bad.size) others.push(`from ${String(from)}: ${String(told)} wrong and ${String(bad.size)} named`);
  if (count !== Number(size) && bad.size < 5) others.push(`from ${String(from)}: only ${String(count)} of ${size} were played`);
}
const next = Array.from({ length: Number(chunks) }, (_, index) => Number(first) + index * Number(size));
await Promise.all(Array.from({ length: Number(processes) }, async () => { for (let from = next.shift(); from !== undefined; from = next.shift()) await one(from); }));
if (file.endsWith("machine.sessions.test.ts")) for (const number of wrong.keys()) if (known[number] === undefined) {
  const { bad } = await plays("src/__tests__/protocol/sessions.test.ts", number, 1);
  if (bad.has(number)) known[number] = `wrong with the made-up records too: ${bad.get(number)}`;
}
for (const [path, text] of before) writeFileSync(path, text);
const unexplained = [...wrong].filter(([number]) => known[number] === undefined);
say(`${label}: ${String(played)} sessions from ${first}${mended === undefined ? "" : ", the machine mended"}; ${String(wrong.size)} wrong${wrong.size === 0 ? "" : ` (${[...wrong].map(([number, what]) => `${number}: ${known[number] ?? `NOT EXPLAINED: ${what}`}`).join(" | ")})`}`);
for (const other of others) say(`${label} ${other}`);
if (spawnSync("git", ["status", "--porcelain", "--", "packages"], { encoding: "utf8" }).stdout.trim() !== "") { say("!!! the checkout was not put back"); process.exit(1); }
process.exit(unexplained.length + others.length > 0 ? 1 : 0);
