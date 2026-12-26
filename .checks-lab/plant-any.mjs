// Plants the mistakes of planted.json one at a time, runs the tests that should notice, and puts the file back.
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
if (process.env.GITHUB_ACTIONS !== "true") process.exit(4);
const OUT = process.env.LAB_OUT, planted = JSON.parse(readFileSync(".checks-lab/planted.json", "utf8"));
const say = (line) => { console.log(line); appendFileSync(`${OUT}/results-planted.txt`, `${line}\n`); };
const env = { ...process.env, TZ: "UTC" }; delete env.NODE_TEST_CONTEXT;
/** Runs the tests of one mistake: { failed: names, ran } */
function run(tests, log) {
  let failed = [], ran = 0;
  for (const test of tests) {
    const [pkg, file] = test.includes(":") ? test.split(":") : ["", test];
    const [command, args, cwd] = test === "py" ? ["python3", ["-m", "unittest", "-v", "test_run_worker"], ".github/gpu"]
      : pkg !== "" ? [process.execPath, ["node_modules/vitest/vitest.mjs", "run", file, "--reporter=verbose"], `packages/${pkg}`]
      : [process.execPath, ["--test", "--test-reporter=tap", file], "."];
    const r = spawnSync(command, args, { cwd, env, encoding: "utf8", timeout: 240_000, maxBuffer: 1 << 28 });
    const text = `${r.stdout}\n${r.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
    writeFileSync(`${OUT}/${log}-${test.replaceAll(/[^A-Za-z0-9]+/g, "-")}.log`, text);
    const bad = test === "py" ? [...text.matchAll(/^(?:FAIL|ERROR): (\S+)/gmu)] : pkg !== "" ? [...text.matchAll(/^\s*[×✗] (.+)$/gmu)] : [...text.matchAll(/^\s*not ok \d+ - (.*)$/gmu)];
    const count = test === "py" ? /^Ran (\d+) tests?/mu : pkg !== "" ? /^\s*Tests .*\((\d+)\)/mu : /^# tests (\d+)$/mu;
    const n = Number(count.exec(text)?.[1] ?? 0);
    ran += n;
    if (n === 0) failed.push(`NO TEST RAN in ${test} (exit ${String(r.status)})`);
    else if (r.status !== 0 && bad.length === 0) failed.push(`exit ${String(r.status)} without a failing case in ${test}`);
    failed = failed.concat(bad.map((one) => one[1].slice(0, 110)));
  }
  return { failed, ran };
}
let worst = 0;
const all = [...new Set(planted.flatMap((one) => one.tests))], control = run(all, "control");
say(`control: ${String(control.ran)} ran, ${String(control.failed.length)} failed ${control.failed.join(" | ")}`);
if (control.failed.length > 0) process.exit(1);
for (const { name, file, from, to, tests } of planted) {
  const text = readFileSync(file, "utf8");
  if (text.split(from).length !== 2) { say(`${name} unclear the text stands there ${String(text.split(from).length - 1)} times`); worst = 1; continue; }
  writeFileSync(file, text.replace(from, () => to));
  const { failed, ran } = run(tests, name);
  writeFileSync(file, text);
  const real = failed.filter((one) => !one.startsWith("NO TEST RAN") && !one.startsWith("exit "));
  if (real.length > 0) say(`${name} killed ${String(real.length)} of ${String(ran)}: ${real.slice(0, 2).join(" | ")}`);
  else { say(`${name} ${failed.length === 0 ? `SURVIVED ${String(ran)}` : `unclear ${failed.join(" | ")}`}`); worst = 1; }
}
say("planted done");
process.exit(worst);
