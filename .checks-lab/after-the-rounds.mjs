// House checks lab: one case of the repository's own, run in a database that has just held five rounds of other cases,
// as it is and then with PostgreSQL's just-in-time compiler off, to show what makes it slow there.
//   node .checks-lab/after-the-rounds.mjs <the part's results file>
// It ends 0 only when the case is slow or fails as it is and passes quickly with the compiler off.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const [results = ""] = process.argv.slice(2);
const say = (line) => { console.log(line); if (results !== "") appendFileSync(results, `${line}\n`); };
const address = process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL ?? "";
const sql = (text) => {
  const ran = spawnSync("psql", [address, "--no-psqlrc", "--quiet", "--tuples-only", "--no-align", "--set=ON_ERROR_STOP=1", "--command", text], { encoding: "utf8" });
  if (ran.status !== 0) { say(`after the rounds: the database refused "${text}": ${ran.stderr.trim()}`); process.exit(1); }
  return ran.stdout.trim();
};
const once = (label) => {
  const started = Date.now();
  const ran = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "src/__tests__/people-erasure-postgres.test.ts", "-t", "24 months after the last contact of any kind", "--reporter=json"], { cwd: "packages/api", encoding: "utf8", maxBuffer: 1 << 28 });
  let took = null; let status = "not run";
  try {
    const report = JSON.parse(ran.stdout.slice(ran.stdout.indexOf("{\"")));
    const found = report.testResults.flatMap((suite) => suite.assertionResults).filter((one) => one.status === "passed" || one.status === "failed");
    if (found.length === 1) { status = found[0].status; took = Math.round(found[0].duration ?? 0); if (status === "failed") console.log((found[0].failureMessages ?? []).join("\n").slice(0, 1500)); }
    else status = `${String(found.length)} cases ran`;
  } catch { console.log(ran.stdout.slice(-2000), ran.stderr.slice(-2000)); }
  say(`after the rounds, ${label}: ${status}, ${took === null ? "no time" : `${String(took)} ms`} (the whole run ${String(Math.round((Date.now() - started) / 1000))} s)`);
  return { status, took };
};

say(`after the rounds: jit available ${sql("SELECT pg_jit_available()")}, jit ${sql("SHOW jit")}, enquiries held ${sql("SELECT count(*) FROM enquiries")}`);
const asItIs = once("as it is");
sql("ALTER ROLE postgres SET jit = off");
say(`after the rounds: jit for a new connection ${sql("SHOW jit")}`);
const without = once("with the compiler off");
const slow = asItIs.status === "failed" || (asItIs.took ?? 0) > 10_000;
const quick = without.status === "passed" && (without.took ?? Infinity) < 10_000;
say(slow && quick ? "after the rounds: SHOWN, the compiler is what makes it slow" : "after the rounds: NOT SHOWN");
process.exit(slow && quick ? 0 : 1);
