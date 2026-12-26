// Four timed cases of one test file, fifty goes of each in a process of its own, twelve processes at once so that every core is busy; the file before and after in turn.
// Then the whole file three times each, alone.   node goes.mjs <tree before> <tree after>
import { spawn } from "node:child_process";
import { cpus } from "node:os";
const trees = { before: process.argv[2], after: process.argv[3] };
const cases = "terminates a helper that exceeds|uses permit expiry as a hard|applies the one end-to-end deadline|returns after a deadline when terminate";
const run = (which, only) => new Promise((ok) => {
  const child = spawn("node", ["node_modules/vitest/vitest.mjs", "run", "src/__tests__/local-offline-normalization-preview.test.ts", ...(only ? ["-t", cases] : []), "--reporter=json"], { cwd: `${trees[which]}/tools/reconstruction-foundry` });
  let out = ""; child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { out += d; });
  child.on("close", () => { try { const [file] = JSON.parse(out.slice(out.indexOf("{\"numTotal"))).testResults; ok({ which, ms: file.endTime - file.startTime, all: file.assertionResults.filter((a) => a.status !== "skipped" && a.status !== "pending") }); } catch { ok({ which, ms: 0, all: [], said: out.slice(-300) }); } });
});
const queue = Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? "before" : "after")); const seen = {}; const began = performance.now();
await Promise.all(Array.from({ length: 12 }, async () => { while (queue.length > 0) { const { which, all, said } = await run(queue.shift(), true); if (said) console.log(`no report (${which}): ${said}`);
  for (const a of all) { const s = seen[a.title] ??= { before: [0, 0], after: [0, 0], said: new Set() }; s[which][0] += 1; if (a.status === "failed") { s[which][1] += 1; s.said.add(`${which}: ${String(a.failureMessages[0]).split("\n")[0].slice(0, 160)}`); } } } }));
console.log(`GOES on ${cpus().length} cores, twelve processes at once, ${Math.round((performance.now() - began) / 1000)} s`);
let bad = Object.keys(seen).length === 4 ? 0 : 1;
for (const [title, s] of Object.entries(seen)) { console.log(`GOES ${title}: before ${s.before[1]} red of ${s.before[0]}, after ${s.after[1]} red of ${s.after[0]}`); for (const one of s.said) console.log(`       ${one}`); if (s.after[1] > 0 || s.after[0] !== 50) bad = 1; }
const whole = { before: [], after: [] };
for (let i = 0; i < 3; i += 1) for (const which of ["before", "after"]) { const r = await run(which, false); whole[which].push(`${(r.ms / 1000).toFixed(1)} s (${r.all.filter((a) => a.status === "passed").length} of ${r.all.length} green)`); }
console.log(`FILE before ${whole.before.join(", ")} | after ${whole.after.join(", ")}`);
process.exit(bad);
