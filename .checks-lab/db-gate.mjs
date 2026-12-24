// One of the repository's own database gates, which take only 127.0.0.1:55477, on this runner's disposable service at
// 55476: a loopback forwarder stands at the first port for as long as the gate runs. Run inside packages/api.
//   node ../../.checks-lab/db-gate.mjs <gate script> <database> <variable>
// The gate migrates (and, for the integration suite, seeds) its own database, and refuses a skipped or partial run.
import { spawn } from "node:child_process";
import net from "node:net";
if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");
const [script, database, variable] = process.argv.slice(2);
if (!/^src\/scripts\/run-[a-z-]+-postgres-tests\.ts$/u.test(script ?? "") || !/^venviewer_[a-z_]+_test$/u.test(database ?? "")
  || !/^VENVIEWER_[A-Z_]+_TEST_DATABASE_URL$/u.test(variable ?? "")) {
  throw new Error("usage: db-gate.mjs <gate script> <database> <variable>");
}
const forwarder = net.createServer((one) => {
  const other = net.connect(55476, "127.0.0.1");
  one.pipe(other).pipe(one);
  for (const end of [one, other]) end.on("error", () => { one.destroy(); other.destroy(); });
  // What a client sends in pieces goes on at once: held back, each small answer waits for the last one's receipt.
  for (const end of [one, other]) end.setNoDelay(true);
});
await new Promise((ready) => { forwarder.listen(55477, "127.0.0.1", ready); });
const gate = spawn(process.execPath, ["--import", "tsx", script], {
  stdio: "inherit",
  env: { ...process.env, [variable]: `postgresql://postgres:postgres@127.0.0.1:55477/${database}` },
});
gate.on("exit", (code) => { process.exit(code ?? 1); });
