// Lab: are two runs of the show-poses probe the same show for show? Exits 0 when every digest matches.
//   node .audit-lab/same-poses.mjs <candidate digests> <digests before the change>
import fs from "node:fs";

const [candidateFile, beforeFile] = process.argv.slice(2);
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
let candidate;
let before;
try {
  candidate = read(candidateFile);
  before = read(beforeFile);
} catch (error) {
  console.log(`Error: the digests could not be read: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
let differ = 0;
const names = [...new Set([...Object.keys(candidate), ...Object.keys(before)])].sort();
for (const name of names) {
  const now = candidate[name];
  const then = before[name];
  const same = now !== undefined && then !== undefined && now.digest === then.digest && now.ticks === then.ticks;
  if (!same) differ += 1;
  console.log(`${same ? "same" : "Error: differs"} ${name}: ${now?.digest?.slice(0, 16) ?? "missing"} / ${then?.digest?.slice(0, 16) ?? "missing"}, ${String(now?.ticks)} / ${String(then?.ticks)} ticks`);
}
console.log(`${String(names.length)} shows, ${String(differ)} different`);
process.exit(differ === 0 && names.length > 0 ? 0 : 1);
