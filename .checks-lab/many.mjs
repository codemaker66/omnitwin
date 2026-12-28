// many.mjs <result part> <label> <case file> <first> <chunks> <in a chunk> <processes> [part of a name]: made-up
// sessions by the thousand, several at a time. A chunk stops at its fifth wrong one, and every wrong number is told.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
if (process.env.GITHUB_ACTIONS !== "true") { console.log("this runs only on a hosted runner"); process.exit(4); }
const [results, label, file, first, chunks, size, processes, part = ""] = process.argv.slice(2);
const OUT = process.env.LAB_OUT ?? "";
const say = (line) => { console.log(line); appendFileSync(join(OUT, `results-${results}.txt`), `${line}\n`); };
const wrong = new Map(), others = [];
let played = 0, sent = 0, takenBack = 0;
const plays = (which, from, count) => new Promise((done) => {
  const run = spawn(process.execPath, ["--max-old-space-size=4096", "node_modules/vitest/vitest.mjs", "run", which, ...(part === "" ? [] : ["-t", part]), "--reporter=default"], { cwd: "packages/studio-bridge", env: { ...process.env, TZ: "UTC", BRIDGE_SESSIONS_FROM: String(from), BRIDGE_SESSIONS: String(count) } });
  let out = "";
  for (const stream of [run.stdout, run.stderr]) stream.on("data", (some) => { out += String(some); });
  run.on("close", (status) => { done({ status, out, bad: new Map([...out.matchAll(/session (\d+): ([^\n]*)/g)].reverse().map(([, number, what]) => [number, what.slice(0, 160)])) }); });
});
async function one(from) {
  const { status, out, bad } = await plays(file, from, size);
  writeFileSync(join(OUT, `${label}-${String(from)}.log`), out);
  // A file may play more than one kind of session, and prints a line for each.
  const lines = [...out.matchAll(/(\d+) of (\d+) sessions from number[^\n]*?(\d+) of them wrong/g)].map(([, some, all, bad]) => [Number(some), Number(all), Number(bad)]);
  const add = (which) => lines.reduce((sum, line) => sum + line[which], 0), count = add(0), asked = add(1);
  played += count;
  for (const [, some] of out.matchAll(/(\d+) sends sent/g)) sent += Number(some);
  for (const [, some] of out.matchAll(/(\d+) times taken back/g)) takenBack += Number(some);
  for (const [number, what] of bad) wrong.set(number, what);
  if (status !== 0 && bad.size === 0) others.push(`from ${String(from)}: ended ${String(status)} with no session named`);
  const told = add(2);
  if (told !== bad.size) others.push(`from ${String(from)}: ${String(told)} wrong and ${String(bad.size)} named`);
  if ((asked < Number(size) || count !== asked) && bad.size < 5) others.push(`from ${String(from)}: only ${String(count)} of ${String(Math.max(asked, Number(size)))} were played`);
}
const next = Array.from({ length: Number(chunks) }, (_, index) => Number(first) + index * Number(size));
await Promise.all(Array.from({ length: Number(processes) }, async () => { for (let from = next.shift(); from !== undefined; from = next.shift()) await one(from); }));
say(`${label}: ${String(played)} sessions from ${first}, ${String(sent)} plans sent, ${String(takenBack)} presses to take one back; ${String(wrong.size)} wrong${wrong.size === 0 ? "" : ` (${[...wrong].map(([number, what]) => `${number}: ${what}`).join(" | ")})`}`);
for (const other of others) say(`${label} ${other}`);
if (spawnSync("git", ["status", "--porcelain", "--", "packages"], { encoding: "utf8" }).stdout.trim() !== "") { say("!!! the checkout was not put back"); process.exit(1); }
process.exit(wrong.size + others.length > 0 ? 1 : 0);
