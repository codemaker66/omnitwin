// Checks lab: the crowded-day suite leaves a few overdue requests in the disposable platform database. This makes them
// many, so that the app's own sweep is still at work on them while the closed-saving suite counts its log; and says how
// many of them the sweep has taken, or makes them all overdue again.
//   (in packages/api)  node ../../.checks-lab/overdue.mjs plant <copies of each> | count | again
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const { Pool } = require("pg");
const url = process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL ?? "";
const target = new URL(url);
if (process.env.GITHUB_ACTIONS !== "true" || target.hostname !== "127.0.0.1" || target.port !== "55476" || target.pathname !== "/venviewer_platform_test") {
  throw new Error("only the runner's own disposable platform test database");
}
const [what, copies] = process.argv.slice(2);
const OVERDUE = "state IN ('sent', 'reopened') AND escalation_due_at <= '2026-12-21T12:00:00Z'";
const pool = new Pool({ connectionString: url, max: 1 });
const count = async (more) => (await pool.query(`SELECT count(*)::int AS n FROM requests WHERE ${OVERDUE} AND ${more}`)).rows[0].n;
if (what === "plant") {
  const left = await count("escalated_at IS NULL");
  if (left === 0) throw new Error("the crowded-day suite left no overdue request: the proof cannot be made this way");
  await pool.query(`INSERT INTO requests SELECT (jsonb_populate_record(NULL::requests, to_jsonb(r) || jsonb_build_object(
    'id', gen_random_uuid(), 'idempotency_key', left(r.idempotency_key, 150) || ':copy:' || n::text))).*
    FROM requests r CROSS JOIN generate_series(1, $1::int) AS n WHERE r.escalated_at IS NULL AND ${OVERDUE.replaceAll("state", "r.state").replaceAll("escalation_due_at", "r.escalation_due_at")}`, [Number(copies)]);
  console.log(`overdue requests left by the crowded-day suite: ${String(left)}; with their copies: ${String(await count("escalated_at IS NULL"))}`);
} else if (what === "again") {
  const taken = await pool.query("UPDATE requests SET escalated_at = NULL, escalation_emailed_at = NULL WHERE escalated_at IS NOT NULL");
  await pool.query("DELETE FROM email_sends WHERE idempotency_key LIKE 'request-escalation:%'");
  console.log(`made overdue again: ${String(taken.rowCount)}`);
} else {
  console.log(`overdue requests the sweep has taken: ${String(await count("escalated_at IS NOT NULL"))}; still waiting: ${String(await count("escalated_at IS NULL"))}`);
}
await pool.end();
