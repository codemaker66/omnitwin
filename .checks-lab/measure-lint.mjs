// Every part of the web app's and the API's lint, four at a time as CI runs them, with the heap given: its time, its largest memory, how it ended.
import { spawnSync, spawn } from "node:child_process";
import { resolve } from "node:path";
import { lintTasks } from "../.github/scripts/lint-in-parts.mjs";
const heap = process.argv[2], tasks = lintTasks(resolve(import.meta.dirname, "..")).filter(({ name }) => name.includes(", part "));
console.log(spawnSync("free", ["-m"], { encoding: "utf8" }).stdout, `heap ${heap} MB`);
let least = Infinity;
const watch = setInterval(() => { const free = Number(/Mem:.*\s(\d+)$/mu.exec(spawnSync("free", ["-m"], { encoding: "utf8" }).stdout)?.[1]); least = Math.min(least, free); }, 1000);
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let task = tasks.shift(); task !== undefined; task = tasks.shift()) {
    const { name, cwd, command } = task, args = command.slice(1).map((one) => (one.startsWith("--max-old-space-size=") ? `--max-old-space-size=${heap}` : one));
    let said = "";
    const code = await new Promise((done) => { const run = spawn("/usr/bin/time", ["-v", process.execPath, "--trace-gc", ...args], { cwd }); run.stdout.on("data", (piece) => { said += piece; }); run.stderr.on("data", (piece) => { said += piece; }); run.on("close", done); });
    const live = [...said.matchAll(/Mark-Compact[^\n]*?\) MB|Mark-Compact[^\n]*?([\d.]+) \([\d.]+\) -> ([\d.]+) \(/gu)].map((m) => Number(m[2])).filter(Number.isFinite);
    console.log(`${name}: ended ${code}; ${/Elapsed[^\n]*: ([\d:.]+)/u.exec(said)?.[1]}; largest ${Math.round(Number(/Maximum resident[^\n]*: (\d+)/u.exec(said)?.[1]) / 1024)} MB; most still in use after a full clean ${Math.round(Math.max(0, ...live))} MB of ${live.length} cleans`);
    if (code !== 0) console.log(said.split("\n").filter((line) => !/ms: (?:Scavenge|Mark-Compact)/u.test(line)).slice(-25).join("\n"));
  }
}));
clearInterval(watch);
console.log(`least memory free on the machine: ${least} MB`);
