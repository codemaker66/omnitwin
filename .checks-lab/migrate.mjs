// Brings the disposable platform test database of this runner to the checkout's migrations. Run inside packages/api.
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const require = createRequire(join(process.cwd(), "package.json"));
const { Pool } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");
const { migrate } = require("drizzle-orm/node-postgres/migrator");
const url = process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL ?? "";
const target = new URL(url);
if (target.hostname !== "127.0.0.1" || target.pathname !== "/venviewer_platform_test" || process.env.GITHUB_ACTIONS !== "true") throw new Error("only the runner's own disposable database");
const pool = new Pool({ connectionString: url, max: 1 });
await migrate(drizzle(pool), { migrationsFolder: join(process.cwd(), "drizzle") });
console.log((await pool.query("SELECT count(*)::int AS applied FROM drizzle.__drizzle_migrations")).rows[0], pathToFileURL(process.cwd()).href.length > 0);
await pool.end();
