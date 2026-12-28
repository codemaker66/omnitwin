// Each planted fault in turn: the browser spec must fail for it, and the file is put back by the exact reverse.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
let bad = 0;
for (const f of JSON.parse(readFileSync(".checks-lab/browser-faults.json", "utf8"))) {
  const whole = readFileSync(f.file, "utf8");
  if (whole.split(f.from).length !== 2) { console.log(`${f.name} unclear: its text stands ${String(whole.split(f.from).length - 1)} times`); bad = 1; continue; }
  writeFileSync(f.file, whole.replace(f.from, () => f.to));
  const r = spawnSync("bash", ["-c", "E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm exec playwright test e2e/enquiries-hand-offs.spec.ts e2e/day-board-rooms-in-place.spec.ts --reporter=list --retries=0"], { cwd: "packages/web", encoding: "utf8", maxBuffer: 1 << 28 });
  writeFileSync(f.file, whole);
  const failed = [...new Set((r.stdout ?? "").split("\n").filter((l) => /^\s+✘/u.test(l)).map((l) => l.trim().slice(0, 160)))];
  const why = (r.stdout ?? "").split("\n").filter((l) => /Error:|Expected|Received/u.test(l)).slice(0, 3).map((l) => l.trim().slice(0, 160));
  console.log(`${f.name} ${r.status !== 0 && failed.length > 0 ? "killed by" : r.status === 0 ? "SURVIVED" : "unclear, no case failed"} ${failed.join(" | ")} ${why.join(" | ")}`);
  if (r.status === 0 || failed.length === 0) bad = 1;
}
process.exit(bad);
