// Checks lab: what a day of suites can leave in the platform test database. Many enquiries have come and gone, two are left,
// and the table has been looked over since: its indexes have all their pages still. Run inside packages/api.
import { createRequire } from "node:module";
import { join } from "node:path";
const { Client } = createRequire(join(process.cwd(), "package.json"))("pg");
const url = process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL ?? "", target = new URL(url);
if (process.env.GITHUB_ACTIONS !== "true" || target.hostname !== "127.0.0.1" || target.pathname !== "/venviewer_platform_test") throw new Error("only the runner's own disposable platform test database");
const db = new Client({ connectionString: url });
await db.connect();
await db.query("ALTER TABLE enquiries DISABLE TRIGGER ALL");
await db.query(`INSERT INTO enquiries (venue_id, space_id, state, name, email, created_at)
  SELECT gen_random_uuid(), gen_random_uuid(), 'submitted', 'Left ' || n, 'left@over.invalid', now() - n * interval '1 minute' FROM generate_series(1, 4000) AS n`);
await db.query("DELETE FROM enquiries WHERE name NOT IN ('Left 1', 'Left 2')");
await db.query("ALTER TABLE enquiries ENABLE TRIGGER ALL");
await db.query("ANALYZE enquiries");
const { rows } = await db.query("SELECT relname, reltuples::int AS tuples, relpages AS pages FROM pg_class WHERE relname IN ('enquiries', 'enquiries_venue_created_idx', 'enquiries_venue_state_created_idx') ORDER BY 1");
console.log(rows.map(({ relname, tuples, pages }) => `${relname}: ${String(tuples)} rows in ${String(pages)} pages`).join("\n"));
await db.end();
