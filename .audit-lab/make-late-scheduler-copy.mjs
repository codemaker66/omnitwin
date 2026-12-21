// Makes a copy of a test file, in the same folder, that runs with the scheduler React uses for updates made outside act
// taking its turn late, as it does when a busy machine has held it past its 5 ms slice and it gives the turn up before
// doing anything. The copy's first line imports a small module (written beside it) that moves the scheduler's turn 40 ms
// on; it comes first because React's scheduler keeps the timer functions it finds when it is loaded. Act's own wait
// uses a timer this does not touch. Run from packages/web:  node make-late-scheduler-copy.mjs <test file>
// Prints the name of the copy.
import fs from "node:fs";
import path from "node:path";

const source = process.argv[2];
if (source === undefined) throw new Error("name the test file to copy");
const folder = path.dirname(source);
const copy = path.join(folder, `zz-lab-late-${path.basename(source)}`);
const helper = path.join(folder, "zz-lab-late-scheduler.ts");
fs.writeFileSync(helper, [
  "// The scheduler React uses for updates made outside act takes its turn 40 ms late.",
  "const realSetTimeout = globalThis.setTimeout;",
  "globalThis.setImmediate = ((callback: (...args: unknown[]) => void, ...args: unknown[]) => realSetTimeout(callback, 40, ...args)) as unknown as typeof setImmediate;",
  "",
].join("\n"));
const text = fs.readFileSync(source, "utf8").split("\r\n").join("\n");
fs.writeFileSync(copy, `import "./zz-lab-late-scheduler.js";\n${text}`);
console.log(copy);
