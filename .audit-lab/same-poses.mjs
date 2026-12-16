// Lab: the show-poses probe on the candidate against the sources before the change. Exits 0 when every show that came
// to rest before has the same digest (and the same windows chosen) now, and every show that never did comes to rest.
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
let wrong = 0;
const names = [...new Set([...Object.keys(candidate), ...Object.keys(before)])].sort();
for (const name of names) {
  const now = candidate[name];
  const then = before[name];
  if (now === undefined || then === undefined) {
    wrong += 1;
    console.log(`Error: ${name} is missing from one run`);
    continue;
  }
  const windows = JSON.stringify(now.windows) === JSON.stringify(then.windows);
  if (then.ended) {
    const same = now.digest === then.digest && now.ticks === then.ticks && windows;
    if (!same) wrong += 1;
    console.log(`${same ? "same" : "Error: differs"} ${name} (came to rest before): ${now.digest.slice(0, 16)} / ${then.digest.slice(0, 16)}, ${String(now.ticks)} / ${String(then.ticks)} ticks, windows ${windows ? "the same" : `now ${JSON.stringify(now.windows)}, before ${JSON.stringify(then.windows)}`}`);
  } else {
    if (!now.ended || !windows) wrong += 1;
    console.log(`${now.ended && windows ? "now ends" : "Error: still never ends, or chose other windows"} ${name} (never came to rest before): now ${String(now.ticks)} ticks; windows ${windows ? "the same" : `now ${JSON.stringify(now.windows)}, before ${JSON.stringify(then.windows)}`}`);
  }
}
console.log(`${String(names.length)} shows, ${String(wrong)} wrong`);
process.exit(wrong === 0 && names.length > 0 ? 0 : 1);
