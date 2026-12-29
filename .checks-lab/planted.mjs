// planted.mjs <part> <shards>: every <shards>-th fault of faults.json from the <part>-th on, each against the case files
// it names, and against every quick case file of the records if those let it pass. Run from the repository's root on a
// hosted runner. A case that is red with nothing planted is told, and catches no fault. One line for each fault in $LAB_OUT/results-<LAB_PART>.txt; it ends 1 if any survived or was not planted.
import { spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
if (process.env.GITHUB_ACTIONS !== "true") { console.log("this runs only on a hosted runner"); process.exit(4); }
const [part, shards, results] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]];
const OUT = process.env.LAB_OUT ?? "", PKG = "packages/studio-bridge", HERE = ".checks-lab";
const say = (line) => { console.log(line); appendFileSync(join(OUT, `results-${results}.txt`), `${line}\n`); };
const all = Object.entries(JSON.parse(readFileSync(join(HERE, "faults.json"), "utf8"))).filter(([, fault]) => fault.by !== undefined);
const mine = all.filter((_, index) => index % shards === part);
const quick = readFileSync(join(HERE, "new.txt"), "utf8").split("\n").filter((line) => line !== "");
const file = (name) => `src/__tests__/${name}.test.ts`;

function played(files, name, first = false) {
  const report = join(OUT, `${name}.json`), log = openSync(join(OUT, `${name}.log`), "a");
  rmSync(report, { force: true });
  const { status } = spawnSync("timeout", ["--kill-after=10", "300", process.execPath, "node_modules/vitest/vitest.mjs", "run", ...files, "--maxWorkers=4", ...(first ? ["--bail=1"] : []), "--reporter=default", "--reporter=json", `--outputFile.json=${report}`],
    { cwd: PKG, stdio: ["ignore", log, log], env: { ...process.env, TZ: "UTC", BRIDGE_SESSIONS: "600" } });
  closeSync(log);
  if (status === 124 || status === 137) return { stopped: true, ran: 0, failed: 0, first: "" };
  if (!existsSync(report)) return { stopped: false, ran: 0, failed: 0, first: "no report was written" };
  const suites = JSON.parse(readFileSync(report, "utf8")).testResults ?? [];
  const cases = suites.flatMap((suite) => suite.assertionResults ?? []), bad = cases.filter((one) => one.status === "failed");
  return { stopped: false, ran: cases.length, failed: bad.length, red: bad.map((one) => one.fullName), broken: suites.filter((suite) => suite.status === "failed" && (suite.assertionResults ?? []).length === 0).map((suite) => suite.name.split("/").at(-1)), first: bad.map((one) => one.fullName.slice(0, 110)).slice(0, 2).join(" | ") || String(suites.find((suite) => suite.status === "failed")?.message ?? "").slice(0, 200) };
}

// Each text to change is found exactly once in this very commit, and none is left out.
const times = (text, part_) => text.split(part_).length - 1;
const unmatched = all.filter(([, fault]) => { const text = readFileSync(fault.file, "utf8"); return times(text, fault.from) !== 1 || (fault.also ?? []).some(([from]) => times(text, from) !== 1) || (fault.others ?? []).some((other) => times(readFileSync(other.file, "utf8"), other.from) !== 1); }).map(([name]) => name);
say(`matched ${String(all.length - unmatched.length)} of ${String(all.length)} faults, each found exactly once${unmatched.length === 0 ? "" : `; NOT: ${unmatched.join(", ")}`}`);
const against = [...new Set(mine.flatMap(([, fault]) => fault.by.map(file)))].sort();
const control = played(against, `planted-control-${results}`);
if (control.ran === 0 || control.stopped || control.broken.length > 0) { say(`planted control FAILED: ${String(control.ran)} ran, ${String(control.failed)} failed, not run: ${(control.broken ?? []).join(", ")} ${control.first}`); process.exit(1); }
const redBefore = new Set(control.red);
say(control.failed === 0 ? `planted control passed ${String(control.ran)} cases of ${String(against.length)} files` : `planted control RED: ${String(control.failed)} of ${String(control.ran)} cases, which catch nothing below: ${control.red.join(" | ")}`);
const left_ = [];
let caught = 0, worst = unmatched.length === 0 && control.failed === 0 ? 0 : 1;
const found = (met) => (met.red ?? []).filter((one) => !redBefore.has(one)).length;
for (const [name, fault] of mine) {
  if (unmatched.includes(name)) continue;
  if (process.uptime() > 2000) { left_.push(name); continue; }
  const text = readFileSync(fault.file, "utf8");
  writeFileSync(fault.file, (fault.also ?? []).reduce((now, [from, to]) => now.replace(from, () => to), text.replace(fault.from, () => fault.to)));
  // A mistake that stands in more than one file.
  const others = (fault.others ?? []).map((other) => ({ ...other, text: readFileSync(other.file, "utf8") }));
  for (const other of others) writeFileSync(other.file, other.text.replace(other.from, () => other.to));
  let met = played(fault.by.map(file), `planted-${name}`, control.failed === 0), where = "";
  if (!met.stopped && found(met) === 0 && met.ran > 0 && (met.broken ?? []).length === 0) { met = played(quick, `planted-${name}`, control.failed === 0); where = " by the other files"; }
  writeFileSync(fault.file, text);
  for (const other of others) writeFileSync(other.file, other.text);
  if (met.stopped) { caught += 1; say(`${name} killed by the time limit (300 s)`); }
  else if (found(met) > 0) { caught += 1; say(`${name} killed${where} ${String(found(met))} of ${String(met.ran)}: ${met.first}`); }
  else if (met.ran === 0 || (met.broken ?? []).length > 0) { worst = 1; say(`${name} unclear ${met.first}`); }
  else { worst = 1; say(`${name} SURVIVED ${String(met.ran)}`); }
}
const left = spawnSync("git", ["status", "--porcelain", "--", "packages"], { encoding: "utf8" }).stdout.trim();
if (left !== "") { say(`!!! the checkout was not put back: ${left.slice(0, 200)}`); worst = 1; }
say(`planted part ${String(part + 1)} of ${String(shards)}: ${String(caught)} of ${String(mine.length - left_.length)} caught; ${String(left_.length)} not tried for want of time${left_.length === 0 ? "" : `: ${left_.join(", ")}`}`);
process.exit(worst);
