// Audit lab: a copy of the committed two-browser spec in which only the waits are longer.
//   node .audit-lab/longer-waits.mjs <the spec> <the copy>
// The runner has no graphics card: each page draws its hall on the processor, and one look at a page can take tens of
// seconds. What each case does and checks stays as committed. The budget for a change to be seen (400 ms) becomes the
// wait itself here, and the measured times are printed: they are compared between two clients on the same runner.
// Every line below must be found exactly as often as stated, or nothing is written.
import { readFileSync, writeFileSync } from "node:fs";

const [from, to] = process.argv.slice(2);
let text = readFileSync(from, "utf8").replaceAll("\r\n", "\n");
const changes = [
  ['test.describe.configure({ mode: "serial", timeout: 120_000 });', 'test.describe.configure({ mode: "serial", timeout: 600_000 });', 1],
  ["const LIVE_BUDGET_MS = 400;", "const LIVE_BUDGET_MS = 120_000;", 1],
  ["timeoutMs = 5_000", "timeoutMs = 120_000", 1],
  ["{ timeout: 60_000 }", "{ timeout: 180_000 }", 2],
  ["{ timeout: 20_000 }", "{ timeout: 180_000 }", 1],
  ["test.setTimeout(180_000);", "test.setTimeout(900_000);", 1],
  ["z: 0.5 }, 30_000)", "z: 0.5 }, 180_000)", 1],
  ["{ timeout: 15_000 }", "{ timeout: 120_000 }", 1],
  ["{ timeout: 5_000 }", "{ timeout: 120_000 }", 2],
  ["x: 6 }, 40_000)", "x: 6 }, 180_000)", 1],
  ["{ timeout: 10_000 }", "{ timeout: 120_000 }", 1],
];
for (const [old, longer, times] of changes) {
  const found = text.split(old).length - 1;
  if (found !== times) {
    console.log(`longer-waits: "${old}" stands ${String(found)} times in the spec, not ${String(times)}: no copy written`);
    process.exit(1);
  }
  text = text.replaceAll(old, longer);
}
writeFileSync(to, text);
console.log(`longer-waits: ${String(changes.length)} kinds of wait made longer, nothing else changed`);
