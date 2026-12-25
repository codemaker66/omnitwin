// Migrates the runner's own disposable platform database, as the platform gate does before its suites.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
const pool = new pg.Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test", max: 1 });
await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
await pool.end();
