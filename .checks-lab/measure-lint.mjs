// whole: the lint as CI runs it, with the least memory that the machine had left. parts: each big part, as many at a time as the script runs, with its time, its largest memory and what it still held after a full clean.
import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { lintTasks } from "../.github/scripts/lint-in-parts.mjs";
const root = resolve(import.meta.dirname, "..");
let least = Infinity;
const watch = setInterval(() => { least = Math.min(least, Number(/Mem:.*\s(\d+)$/mu.exec(spawnSync("free", ["-m"], { encoding: "utf8" }).stdout)?.[1])); }, 1000);
const run = (command, args, cwd) => new Promise((done) => { let said = ""; const one = spawn(command, args, { cwd }); for (const pipe of [one.stdout, one.stderr]) pipe.on("data", (piece) => { said += piece; }); one.on("close", (code) => { done({ code, said }); }); });
const started = Date.now();
if (process.argv[2] === "whole") {
  const { code, said } = await run(process.execPath, [".github/scripts/lint-in-parts.mjs"], root);
  console.log(said.split("\n").filter((line) => /Passed after|FAILED after|::error|heap out/u.test(line)).join("\n"));
  process.exitCode = code;
} else {
  const { parts } = lintTasks(root);
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let task = parts.shift(); task !== undefined; task = parts.shift()) {
      const { code, said } = await run("/usr/bin/time", ["-v", process.execPath, "--trace-gc", ...task.command.slice(1)], task.cwd);
      const live = [...said.matchAll(/Mark-Compact[^\n]*? ([\d.]+) \([\d.]+\) -> ([\d.]+) \([\d.]+\) MB/gu)].map((m) => Number(m[2]));
      console.log(`${task.name}: ended ${code}; ${/Elapsed[^\n]*: ([\d:.]+)/u.exec(said)?.[1]}; largest ${Math.round(Number(/Maximum resident[^\n]*: (\d+)/u.exec(said)?.[1]) / 1024)} MB; most still held after a full clean ${Math.round(Math.max(0, ...live))} MB (${live.length} cleans)`);
      if (code !== 0) process.exitCode = 1;
    }
  }));
}
clearInterval(watch);
console.log(`${Math.round((Date.now() - started) / 1000)} s; least memory left on the machine: ${least} MB`);
