// Lab: compare two runs of the show-poses probe.
//   node .audit-lab/same-poses.mjs <candidate digests> <digests before the change>
//     exits 0 when every show that came to rest before has the same digest, ticks and windows now, and every show
//     that never came to rest before comes to rest now (its windows and starts may differ: the plan flies a piece let
//     out of the window's limit as it really flies, so its start, and the choices of the pieces after it, can move).
//   node .audit-lab/same-poses.mjs --exact <digests> <other digests>
//     exits 0 only when every show is the same in both, digest, ticks and windows.
import fs from "node:fs";

const exact = process.argv[2] === "--exact";
const [candidateFile, beforeFile] = process.argv.slice(exact ? 3 : 2);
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
  const same = now.digest === then.digest && now.ticks === then.ticks && windows;
  const changed = windows ? "" : `; windows now ${JSON.stringify(now.windows)}, before ${JSON.stringify(then.windows)}`;
  if (exact || then.ended) {
    if (!same) wrong += 1;
    console.log(`${same ? "same" : "Error: differs"} ${name}${exact ? "" : " (came to rest before)"}: ${now.digest.slice(0, 16)} / ${then.digest.slice(0, 16)}, ${String(now.ticks)} / ${String(then.ticks)} ticks${changed}`);
  } else {
    if (!now.ended) wrong += 1;
    console.log(`${now.ended ? "now ends" : "Error: still never ends"} ${name} (never came to rest before): now ${String(now.ticks)} ticks${changed}`);
  }
}
console.log(`${String(names.length)} shows, ${String(wrong)} wrong`);
process.exit(wrong === 0 && names.length > 0 ? 0 : 1);
