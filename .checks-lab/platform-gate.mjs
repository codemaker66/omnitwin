// The repository's own platform database gate, which takes only 127.0.0.1:55477, on this runner's disposable service at
// 55476: a loopback forwarder stands at the first port for as long as the gate runs. Run inside packages/api.
import { spawn } from "node:child_process";
import net from "node:net";
if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");
const forwarder = net.createServer((one) => {
  const other = net.connect(55476, "127.0.0.1");
  one.pipe(other).pipe(one);
  for (const end of [one, other]) end.on("error", () => { one.destroy(); other.destroy(); });
  // What a client sends in pieces goes on at once: held back, each small answer waits for the last one's receipt.
  for (const end of [one, other]) end.setNoDelay(true);
});
await new Promise((ready) => { forwarder.listen(55477, "127.0.0.1", ready); });
const url = new URL(process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL);
url.port = "55477";
const gate = spawn(process.execPath, ["--import", "tsx", "src/scripts/run-platform-postgres-tests.ts", ...process.argv.slice(2)], { stdio: "inherit", env: { ...process.env, VENVIEWER_PLATFORM_TEST_DATABASE_URL: url.toString() } });
gate.on("exit", (code) => { process.exit(code ?? 1); });
