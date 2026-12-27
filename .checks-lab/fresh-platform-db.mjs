// Bridge checks lab: makes this runner's disposable platform test database again, empty, and brings it to the
// checkout's migrations as they stand: with a planted fault in them when one is planted, which is the only way a fault
// in a migration reaches a database (a migration that has been applied is never applied again). Run inside packages/api.
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const { Client, Pool } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");
const { migrate } = require("drizzle-orm/node-postgres/migrator");

const url = process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL ?? "";
const target = new URL(url);
if (process.env.GITHUB_ACTIONS !== "true" || target.hostname !== "127.0.0.1" || target.port !== "55476"
  || target.pathname !== "/venviewer_platform_test" || target.search !== "") {
  throw new Error("only the runner's own disposable platform test database");
}
const server = new URL(url);
server.pathname = "/postgres";
const admin = new Client({ connectionString: server.toString() });
await admin.connect();
await admin.query("DROP DATABASE IF EXISTS venviewer_platform_test WITH (FORCE)");
await admin.query("CREATE DATABASE venviewer_platform_test");
await admin.end();

const pool = new Pool({ connectionString: url, max: 1 });
await migrate(drizzle(pool), { migrationsFolder: join(process.cwd(), "drizzle") });
const applied = (await pool.query("SELECT count(*)::int AS applied FROM drizzle.__drizzle_migrations")).rows[0].applied;
const guard = (await pool.query(
  "SELECT tgname FROM pg_trigger WHERE tgrelid = 'placed_objects'::regclass AND NOT tgisinternal AND tgname LIKE 'placed_objects_plan_rows_guard_%' ORDER BY 1",
)).rows.map((row) => row.tgname.replace("placed_objects_plan_rows_guard_", ""));
console.log(`the platform test database was made again: ${String(applied)} migrations applied; the row guard's triggers: ${guard.join(", ") || "none"}`);
await pool.end();
