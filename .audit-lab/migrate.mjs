// Audit lab: bring the job's own disposable PostgreSQL service to this checkout's schema.
// Run with the working directory at packages/api (it resolves pg and drizzle-orm from there).
// It refuses any target but the job's service: 127.0.0.1:55477, database venviewer_platform_test.
import { createRequire } from "node:module";

const require = createRequire(`${process.cwd()}/`);
const { Pool } = require("pg");
const { drizzle } = require("drizzle-orm/node-postgres");
const { migrate } = require("drizzle-orm/node-postgres/migrator");

const target = process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL ?? "";
const url = new URL(target);
if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477" || url.pathname !== "/venviewer_platform_test") {
  throw new Error("The lab migrates only its own service: 127.0.0.1:55477/venviewer_platform_test");
}
const pool = new Pool({ connectionString: target, max: 1, application_name: "audit-lab-migrate" });
try {
  const started = Date.now();
  await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  const applied = await pool.query("select count(*)::int as n from drizzle.__drizzle_migrations");
  console.log(`migrated: ${String(applied.rows[0].n)} migrations applied, ${String(Date.now() - started)} ms`);
} finally {
  await pool.end();
}
