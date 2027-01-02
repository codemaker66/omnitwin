// Writes the made-up sessions' requests and answers as files, one for each session, for the API's own suite to send to
// the real route: `pnpm --filter @omnitwin/studio-bridge traces:export <folder> [how many]`. The sessions are in
// src/__tests__/protocol/traces.test.ts, and are the same whether they are written down or only run. With a number it
// writes the made-up sessions up to that one, in place of the chosen few.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [folder, many = ""] = process.argv.slice(2);
if (folder === undefined) {
  process.stderr.write("Say which folder the files go to.\n");
  process.exit(2);
}
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vitest = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
const run = spawnSync(process.execPath, [vitest, "run", "src/__tests__/protocol/traces.test.ts"], {
  cwd: root, stdio: "inherit", env: { ...process.env, BRIDGE_TRACES_TO: resolve(folder), BRIDGE_TRACES: many },
});
process.exit(run.status ?? 1);
