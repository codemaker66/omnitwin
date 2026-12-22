// Runs packages/api's booking-mutations-postgres.test.ts against four versions of the Diary's rule, each built into the
// types package first, because the API reads the built package. The cases accept only 127.0.0.1:55477, so a loopback
// forwarder stands there for as long as this runs. Run inside packages/api, on a hosted runner only.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");
const require = createRequire(join(process.cwd(), "package.json"));
const { Pool } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");
const { migrate } = require("drizzle-orm/node-postgres/migrator");
const url = process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL ?? "";
const target = new URL(url);
if (target.hostname !== "127.0.0.1" || target.port !== "55476" || target.pathname !== "/venviewer_platform_test") throw new Error("only the runner's own disposable database");
const pool = new Pool({ connectionString: url, max: 1 });
await migrate(drizzle(pool), { migrationsFolder: join(process.cwd(), "drizzle") });
await pool.end();
const forwarder = new Worker(`const net = require("node:net"); net.createServer((one) => { const other = net.connect(55476, "127.0.0.1"); one.pipe(other).pipe(one);
  for (const end of [one, other]) end.on("error", () => { one.destroy(); other.destroy(); }); }).listen(55477, "127.0.0.1", () => { require("node:worker_threads").parentPort.postMessage("up"); });`, { eval: true });
await new Promise((ready) => { forwarder.once("message", ready); });

const RULE = "../types/src/booking.ts";
const asChanged = readFileSync(RULE, "utf8");
const JUDGED = "? !leavesBothHours : !leavesAsStored(field)";
const versions = [
  ["the rule as it was on master", (text) => text.replace(JUDGED, "? (leavesBothHours ? !leavesAsStored(field) : !leavesAsStored(field)) : !leavesAsStored(field)"), ["refuses a move over an evening someone else has shortened"]],
  ["no hour is ever let through", (text) => text.replace(JUDGED, "? leavesBothHours || !leavesBothHours : !leavesAsStored(field)"), ["takes the same move sent twice"]],
  ["the rule as changed", (text) => text, []],
];
let wrong = 0;
for (const [name, turn, mustFail] of versions) {
  const text = turn(asChanged);
  if (mustFail.length > 0 && text === asChanged) { console.log(`${name}: NOT PLANTED`); wrong += 1; continue; }
  writeFileSync(RULE, text);
  const built = spawnSync("node", ["./node_modules/typescript/bin/tsc", "--project", "tsconfig.build.json"], { cwd: "../types", encoding: "utf8" });
  if (built.status !== 0) { console.log(`${name}: the types did not build`, built.stdout); wrong += 1; continue; }
  const report = join(process.env.LAB_OUT ?? ".", `${name.replaceAll(" ", "-").replaceAll("'", "")}.json`);
  for (let run = 1; run <= (mustFail.length > 0 ? 1 : 3); run += 1) {
    spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", "src/__tests__/booking-mutations-postgres.test.ts", "--maxWorkers=1", "--reporter=json", `--outputFile=${report}`],
      { stdio: "ignore", env: { ...process.env, VENVIEWER_PLATFORM_TEST_DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test" } });
    const { numPassedTests: passed, numFailedTests: failed, numPendingTests: skipped, testResults } = JSON.parse(readFileSync(report, "utf8"));
    const bad = testResults.flatMap((file) => file.assertionResults.filter((one) => one.status === "failed"));
    const right = skipped === 0 && passed > 0 && bad.length === mustFail.length && mustFail.every((start) => bad.some((one) => one.title.startsWith(start)));
    if (!right) wrong += 1;
    console.log(`${name}, run ${run}: ${passed} passed, ${failed} failed, ${skipped} skipped: ${right ? "right" : "NOT RIGHT"}`);
    for (const one of bad) console.log(`   failed: ${one.title}\n      ${(one.failureMessages[0] ?? "").split("\n")[0].slice(0, 200)}`);
  }
}
writeFileSync(RULE, asChanged);
await forwarder.terminate();
console.log(wrong === 0 ? "on-postgres: every version did as it must" : `on-postgres: ${wrong} NOT RIGHT`);
process.exit(wrong === 0 ? 0 : 1);
