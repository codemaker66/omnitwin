// node state.mjs <state file>: is every file that the change touches exactly as that state has it? A file that should be gone is taken away first
// (one that an earlier step fetched stays behind). Anything else that differs is an error.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
let bad = 0, taken = 0;
const rows = readFileSync(process.argv[2], "utf8").trim().split("\n").map((line) => [line.slice(0, line.indexOf(" ")), line.slice(line.indexOf(" ") + 1)]);
for (const [blob, path] of rows) if (blob === "gone" && existsSync(path)) { rmSync(path); taken += 1; }
const here = rows.filter(([blob]) => blob !== "gone");
for (const [blob, path] of here) if (!existsSync(path)) { bad += 1; console.log(`missing: ${path} ${blob}`); }
const there = here.filter(([, path]) => existsSync(path));
const ids = execFileSync("git", ["hash-object", "--stdin-paths"], { input: there.map(([, path]) => path).join("\n") + "\n", encoding: "utf8" }).trim().split("\n");
there.forEach(([blob, path], i) => { if (ids[i] !== blob) { bad += 1; console.log(`other: ${path} ${ids[i]} instead of ${blob}`); } });
console.log(`${rows.length} files looked at, ${taken} taken away, ${bad} not as they should be`);
process.exit(bad === 0 ? 0 : 1);
