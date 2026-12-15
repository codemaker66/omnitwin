// Measuring only: writes a copy of the generated replay test that, instead of its own cases, takes one session that
// parted in the larger run, prints how it parts, removes steps while it still parts the same way (halves, then
// single steps), and prints the smallest session step by step: the pieces on screen, the undo timeline, the
// recorder's cursor, what was sent, and every change of a colleague's as the test recorded it. Its run loop gains a
// callback after every step; nothing else of the test changes. Run from packages/web. The first argument says
// whether to shrink ("shrink") or only to print the whole session ("whole").
import { readFileSync, writeFileSync } from "node:fs";

const source = "src/stores/__tests__/editor-store-history-replay.test.ts";
const probe = "src/stores/__tests__/zz-lab-hunt-history.test.ts";
const mode = process.argv[2] === "whole" ? "whole" : "shrink";
let text = readFileSync(source, "utf8").split("\r\n").join("\n");

function once(from, to) {
  const at = text.indexOf(from);
  if (at < 0 || text.indexOf(from, at + 1) >= 0) {
    console.error(`not found exactly once: ${from.slice(0, 80)}`);
    process.exit(3);
  }
  text = text.slice(0, at) + to + text.slice(at + from.length);
}

once(
  "async function run(ops: readonly Op[], options: { readonly saves: boolean }): Promise<Run> {",
  "async function run(ops: readonly Op[], options: { readonly saves: boolean; readonly onStep?: (index: number, op: Op) => void }): Promise<Run> {",
);
once("  let peak = 0;\n  for (const op of ops) {", "  let peak = 0;\n  let stepIndex = 0;\n  for (const op of ops) {");
once(
  "    }\n  }\n\n  // Everything that can be sent is sent: the coalescing window passes, and\n  // the layout closes.\n  await wait(2_000);\n",
  "    }\n    options.onStep?.(stepIndex, op);\n    stepIndex += 1;\n  }\n\n  // Everything that can be sent is sent: the coalescing window passes, and\n  // the layout closes.\n  await wait(2_000);\n  options.onStep?.(-1, { kind: \"pause\", ms: 2_000 });\n",
);
const cut = text.indexOf("describe(\"the change history, replayed, gives the layout on screen\"");
if (cut < 0) {
  console.error("the test's own cases were not found");
  process.exit(3);
}
const tail = readFileSync("../../.audit-lab/probes/hunt-tail.txt", "utf8").split("\r\n").join("\n").replace("__MODE__", mode);
writeFileSync(probe, text.slice(0, cut) + tail);
console.log(`wrote ${probe} (${mode})`);
