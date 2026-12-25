// asked.mjs <result part>: cases that are red today for a reason of the save machine's own, with its made-up records.
// Each is put among its cases, played, and taken away. A line says whether it is still red; neither answer fails the step.
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
if (process.env.GITHUB_ACTIONS !== "true") { console.log("this runs only on a hosted runner"); process.exit(4); }
const OUT = process.env.LAB_OUT ?? "";
const say = (line) => { console.log(line); appendFileSync(join(OUT, `results-${process.argv[2]}.txt`), `${line}\n`); };
let worst = 0;
for (const name of readdirSync(".checks-lab").filter((file) => /^asked-.*\.txt$/.test(file)).sort()) {
  const short = name.slice(6, -4), file = `src/__tests__/protocol/asked-${short}.test.ts`, report = join(OUT, `asked-${short}.json`);
  writeFileSync(join("packages/studio-bridge", file), readFileSync(join(".checks-lab", name), "utf8"));
  const { stdout, stderr } = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", file, "--reporter=default", "--reporter=json", `--outputFile.json=${report}`], { cwd: "packages/studio-bridge", encoding: "utf8", env: { ...process.env, TZ: "UTC" } });
  rmSync(join("packages/studio-bridge", file));
  writeFileSync(join(OUT, `asked-${short}.log`), stdout + stderr);
  const cases = JSON.parse(readFileSync(report, "utf8")).testResults.flatMap((suite) => suite.assertionResults), red = cases.filter(({ status }) => status === "failed");
  if (cases.length === 0) worst = 1;
  say(`asked ${short}: ${red.length === 0 ? "GREEN" : "red"}, ${String(red.length)} of ${String(cases.length)}${red.map(({ title }) => ` | ${title}`).join("")}`);
}
process.exit(worst);
