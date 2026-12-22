// Bridge checks lab: what the release's own pre-deploy step does to a database that is reached the way production's is,
// with Neon's driver over a WebSocket, on this runner's own disposable PostgreSQL. The repository's test helper stands
// between the two and passes every byte on; the address the scripts are given is no loopback one, so they choose Neon's
// driver themselves. Run inside packages/api:
//   node --import tsx ../../.checks-lab/neon-deploy.mjs gate <port>      the read-only gate that comes first in a deploy
//   node --import tsx ../../.checks-lab/neon-deploy.mjs migrate <port>   every pending migration, twice
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");
const [mode, port] = process.argv.slice(2);
if (!["gate", "migrate"].includes(mode ?? "") || !["55476", "55477"].includes(port ?? "")) throw new Error("gate or migrate, and which of the runner's two ports");
const here = (path) => pathToFileURL(resolve(path)).href;
// The module the sources load, not a second copy of it: the driver's settings are its own globals.
const folder = dirname(createRequire(join(process.cwd(), "package.json")).resolve("@neondatabase/serverless"));
const driver = join(folder, "index.mjs");
if (!existsSync(driver)) throw new Error("no ESM build of Neon's driver");
const { neonConfig, Pool } = await import(pathToFileURL(driver).href);
const { openRefusingListener } = await import(here("src/__tests__/helpers/refusing-listener.ts"));

const target = `postgresql://postgres:postgres@127.0.0.1:${port}/venviewer_platform_test`;
const listener = await openRefusingListener(target);
let asked = 0;
neonConfig.wsProxy = () => { asked += 1; return listener.wsProxy; };
neonConfig.useSecureWebSocket = false;
neonConfig.pipelineConnect = false;
const address = new URL(target);
address.hostname = "production-is-reached-this-way.invalid";
process.env.DATABASE_URL = address.href;

const pool = new Pool({ connectionString: address.href });
const applied = async () => {
  try { return (await pool.query("SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations")).rows[0].n; } catch { return 0; }
};
console.log(`PostgreSQL ${(await pool.query("SHOW server_version")).rows[0].server_version}, ${String(await applied())} migrations applied before`);
let right = false;
if (mode === "gate") {
  // The script is started as the program it is: it runs itself when it is the file that was asked for.
  const script = resolve("src/scripts/verify-migration-tail-readiness.ts");
  process.argv = [process.argv[0], script, "--deploy-gate"];
  const said = [];
  const [log, error] = [console.log, console.error];
  const ended = new Promise((done) => {
    console.log = (text) => { said.push(String(text)); setTimeout(() => done(true), 3000); };
    console.error = (text) => { said.push(String(text)); done(false); };
  });
  await import(pathToFileURL(script).href);
  right = await ended;
  Object.assign(console, { log, error });
  const report = said.find((text) => text.trimStart().startsWith("{") && text.includes("journal"));
  if (report !== undefined) console.log(report.split("\n").filter((line) => /count|prefix|pending|passed/iu.test(line)).slice(0, 24).join("\n"));
  if (!right) console.log(said.at(-1));
  console.log(right ? "GATE: the deploy goes on" : "GATE: the deploy is refused");
} else {
  const { migratePending } = await import(here("src/scripts/migrate-before-deploy.ts"));
  const first = await migratePending(address.href);
  const second = await migratePending(address.href);
  console.log(`first ${JSON.stringify(first)}; second ${JSON.stringify(second)}`);
  const columns = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'configurations' AND column_name IN ('plan_format', 'removals', 'notes_removed_at') ORDER BY 1")).rows.map((row) => row.column_name);
  const guards = (await pool.query("SELECT tgname FROM pg_trigger WHERE tgrelid = 'placed_objects'::regclass AND tgname LIKE 'placed_objects_plan_rows_guard_%' AND tgenabled = 'O' ORDER BY 1")).rows.length;
  const wait = (await pool.query("SHOW lock_timeout")).rows[0].lock_timeout;
  console.log(`the plan's new columns: ${columns.join(", ")}; the guard's triggers: ${String(guards)}; the connection's lock wait afterwards: ${wait}`);
  right = first.appliedAfter === first.local && second.appliedBefore === first.local && second.appliedAfter === first.local
    && columns.length === 3 && guards === 3 && wait === "0";
  console.log(right ? "MIGRATED, and a second time to no effect" : "NOT RIGHT");
}
console.log(`the driver asked for its WebSocket ${String(asked)} times`);
if (asked === 0) right = false;
await pool.end();
await listener.close();
process.exit(right ? 0 : 1);
