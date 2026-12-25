// Lab only. node plants.mjs, from packages/web: puts one mistake at a time into the guard and runs its tests with the project's own test runner. Each has to turn them red.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const guard = "src/lib/translated-page.ts", own = readFileSync(guard, "utf8"), all = JSON.parse(readFileSync("../../.github/fuzz-lab/plants.json", "utf8"));
// happy-dom gives a text's old words whether it is asked to or not: only a real browser shows this one (web.sh browsers).
const browsersOnly = new Set(["no-old-words-asked-of-the-browser"]);
let caught = 0; const missed = [];
for (const { name, old, new: other } of all) {
  if (browsersOnly.has(name)) continue;
  if (own.split(old).length !== 2) { missed.push(`${name}: stands ${String(own.split(old).length - 1)} times in the guard`); continue; }
  writeFileSync(guard, own.replace(old, () => other));
  const run = spawnSync("pnpm", ["exec", "vitest", "run", "src/lib/__tests__/translated-page.test.tsx"], { encoding: "utf8", timeout: 90_000 });
  const red = (run.stdout ?? "").replaceAll(/\u001b\[[0-9;]*m/gu, "").split("\n").filter((line) => /^ +(×|FAIL)/u.test(line)).length;
  if (run.status !== 0 && (red > 0 || run.status === null)) caught += 1; else missed.push(`${name}: exit ${String(run.status)}, ${String(red)} red`);
}
writeFileSync(guard, own);
console.log(`LAB planted mistakes: ${String(caught)} of ${String(all.length - browsersOnly.size)} caught${missed.length > 0 ? `; NOT: ${missed.join("; ")}` : ""}`);
process.exitCode = missed.length > 0 ? 1 : 0;
