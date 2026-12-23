// House checks lab: notes written by the release before this change, and what the change makes of them.
//   write <round>    with the code of the release before in place: its own two routes that write a note (a deal's note,
//                    and the first line of a deal made from an enquiry) write at two venues of their own; every row is
//                    then kept as the database holds it, with a digest of every record round the notes.
//   compare <round>  with the change in place: the same rows again. Each is as it was in every column it had, to the
//                    microsecond, has the venue its deal names, and nothing in the other new columns; and no record
//                    round them has changed.
//   from packages/api: node --import tsx ../../.checks-lab/rows-from-before.mjs <write|compare> <round> <results file>
// Round "old-tables": the rows are written before the migration, which then runs on them. Round "new-tables": they are
// written after it, as the release before goes on doing until the new one is up.
// Hosted runner only, on the disposable platform database; everything it writes is made up.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

if (process.env.GITHUB_ACTIONS !== "true") { console.log("this runs only on a hosted runner"); process.exit(4); }
const TARGET = process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL ?? "";
if (TARGET !== "postgresql://postgres:postgres@127.0.0.1:55477/venviewer_platform_test") { console.log("this needs the disposable platform database"); process.exit(5); }
const [mode = "", round = "", results = ""] = process.argv.slice(2);
const say = (line) => { console.log(line); if (results !== "") appendFileSync(results, `${line}\n`); };
const kept = join(process.env.LAB_OUT ?? ".", `rows-${round}.json`);

const HAD = ["id", "opportunity_id", "type", "body", "created_by", "created_at"];
const LINKS = ["contact_id", "client_account_id", "enquiry_id", "event_id", "booking_id", "direction", "idempotency_key"];
const NOW = [...HAD, "venue_id", ...LINKS];
/** The columns the table must have when the release before writes its rows. */
const WRITTEN_IN = { "old-tables": HAD, "new-tables": NOW };
/** Everything a note points at, or could. */
const AROUND = { venues: "id", contacts: "venue_id", client_accounts: "venue_id", enquiries: "venue_id", bookings: "venue_id", events: "venue_id", opportunities: "venue_id" };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The notes on every deal of these venues as PostgreSQL writes them out, and the records round them. */
async function stored(pool, venues) {
  const { rows: columns } = await pool.query(
    "SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'activities'");
  const { rows: notes } = await pool.query(
    `SELECT to_jsonb(note)::text AS note, deal.venue_id::text AS venue FROM activities AS note
       JOIN opportunities AS deal ON deal.id = note.opportunity_id
      WHERE deal.venue_id = ANY($1::uuid[]) ORDER BY note.id`, [venues]);
  const around = {};
  for (const [table, key] of Object.entries(AROUND)) {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n, md5(coalesce(string_agg(to_jsonb(one)::text, '|' ORDER BY one.id), '')) AS digest
         FROM ${table} AS one WHERE one.${key} = ANY($1::uuid[])`, [venues]);
    around[table] = rows[0];
  }
  return { venues, columns: columns.map((row) => row.name).sort(), notes: notes.map((row) => ({ ...JSON.parse(row.note), its_deals_venue: row.venue })), around };
}

async function write() {
  const { openPeopleFixture } = await import("../packages/api/src/__tests__/support/people-platform-fixture.ts");
  const { opportunityRoutes } = await import("../packages/api/src/routes/opportunities.ts");
  const { crmRoutes } = await import("../packages/api/src/routes/crm.ts");
  const f = await openPeopleFixture(async (server, db) => {
    await server.register(opportunityRoutes, { db, prefix: "/opportunities" });
    await server.register(crmRoutes, { db, prefix: "/crm" });
  });
  const one = async (text, values) => {
    const { rows } = await f.pool.query(text, values);
    if (rows[0] === undefined) throw new Error(`no row for ${text}`);
    return rows[0].id;
  };
  const deal = (venueId, title) => one("INSERT INTO opportunities (venue_id, title, stage) VALUES ($1, $2, 'new') RETURNING id", [venueId, title]);
  const post = async (who, url, payload) => {
    const res = await f.server.inject({ method: "POST", url, headers: f.bearer(who), ...(payload === undefined ? {} : { payload }) });
    if (res.statusCode !== 201) throw new Error(`${url} as ${who} answered ${String(res.statusCode)}: ${res.body}`);
  };
  const note = (who, dealId, type, body) => post(who, `/opportunities/${dealId}/activities`, { type, body });

  const ours = await deal(f.venueId, "Murray dinner");
  const theirs = await deal(f.otherVenueId, "A dinner at the other venue");
  const calledOff = await deal(f.venueId, "Called off");
  await note("staff", ours, "note", "Prefers the Saloon");
  await note("manager", ours, "call", "Rang about the band");
  await note("staff", ours, "meeting", "Met at the side door");
  await note("sales", ours, "email", "Sent the menus");
  await note("otherStaff", theirs, "call", "Rang the other venue");
  await note("staff", calledOff, "note", "They have called it off");
  // A row with a time to the microsecond, two lines and nobody's name, as an older one can be.
  await f.pool.query(
    "INSERT INTO activities (opportunity_id, type, body, created_by, created_at) VALUES ($1, 'proposal', E'First line\\nand the second', NULL, '2026-10-01T09:00:00.123456Z')", [ours]);
  // A deal made from an enquiry writes its own first line.
  const room = await one(
    "INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES ($1, 'The Saloon', 'saloon', 10, 10, 3, '[]') RETURNING id", [f.venueId]);
  const enquiry = await one(
    "INSERT INTO enquiries (venue_id, space_id, name, email, state) VALUES ($1, $2, 'Aileen Murray', $3, 'submitted') RETURNING id", [f.venueId, room, `aileen-${f.venueId}@notes.invalid`]);
  await post("staff", `/crm/from-enquiry/${enquiry}`);
  // One writer's account has gone since, and one deal has been deleted.
  await f.pool.query("DELETE FROM users WHERE id = $1", [f.users.sales]);
  await f.pool.query("UPDATE opportunities SET deleted_at = now() WHERE id = $1", [calledOff]);

  const state = await stored(f.pool, [f.venueId, f.otherVenueId]);
  const wrong = [];
  if (!same(state.columns, [...(WRITTEN_IN[round] ?? [])].sort())) wrong.push(`the table has the columns ${state.columns.join(", ")}`);
  if (state.notes.length !== 8) wrong.push(`${String(state.notes.length)} notes were found, not 8`);
  if (state.notes.filter((row) => row.created_by === null).length !== 2) wrong.push("not two of them are without a writer");
  writeFileSync(kept, `${JSON.stringify(state, null, 1)}\n`);
  say(`rows from before (${round}): the release before wrote ${String(state.notes.length)} notes on ${String(new Set(state.notes.map((row) => row.opportunity_id)).size)} deals at ${String(new Set(state.notes.map((row) => row.its_deals_venue)).size)} venues, in a table of ${String(state.columns.length)} columns${wrong.length === 0 ? "" : `; WRONG: ${wrong.join("; ")}`}`);
  return wrong.length === 0;
}

async function compare() {
  const { Pool } = createRequire(new URL("../packages/api/package.json", import.meta.url))("pg");
  const was = JSON.parse(readFileSync(kept, "utf8"));
  const pool = new Pool({ connectionString: TARGET, max: 1 });
  const is = await stored(pool, was.venues);
  await pool.end();
  const found = new Map(is.notes.map((row) => [row.id, row]));
  const wrong = [];
  if (!same(is.columns, [...NOW].sort())) wrong.push(`the table has the columns ${is.columns.join(", ")}`);
  if (was.notes.length !== 8 || is.notes.length !== was.notes.length) wrong.push(`${String(was.notes.length)} notes before, ${String(is.notes.length)} now`);
  let unchanged = 0;
  let atTheirVenue = 0;
  let nothingElse = 0;
  for (const before of was.notes) {
    const after = found.get(before.id);
    if (after === undefined) { wrong.push(`note ${before.id} has gone`); continue; }
    const changed = HAD.filter((column) => !same(before[column], after[column]));
    if (changed.length === 0) unchanged += 1; else wrong.push(`note ${before.id} changed in ${changed.join(", ")}`);
    if (after.venue_id === before.its_deals_venue) atTheirVenue += 1; else wrong.push(`note ${before.id} is at ${String(after.venue_id)}`);
    const filled = LINKS.filter((column) => after[column] !== null);
    if (filled.length === 0) nothingElse += 1; else wrong.push(`note ${before.id} was given ${filled.join(", ")}`);
  }
  const moved = Object.keys(AROUND).filter((table) => !same(was.around[table], is.around[table]));
  if (moved.length > 0) wrong.push(`records round the notes changed: ${moved.join(", ")}`);
  say(`rows from before (${round}): of ${String(was.notes.length)} notes ${String(unchanged)} are as they were, ${String(atTheirVenue)} have their deal's venue, ${String(nothingElse)} have nothing else new; ${String(Object.keys(AROUND).length - moved.length)} of ${String(Object.keys(AROUND).length)} tables round them are as they were; the table has ${String(is.columns.length)} columns${wrong.length === 0 ? "" : `; WRONG: ${wrong.slice(0, 6).join("; ")}`}`);
  return wrong.length === 0;
}

if (!(round in WRITTEN_IN) || (mode !== "write" && mode !== "compare")) { console.log("usage: rows-from-before.mjs <write|compare> <old-tables|new-tables> <results file>"); process.exit(2); }
try {
  process.exit((await (mode === "write" ? write() : compare())) ? 0 : 1);
} catch (error) {
  say(`rows from before (${round}): ${mode} could not finish: ${(error instanceof Error ? error.message : String(error)).slice(0, 300)}`);
  console.error(error);
  process.exit(1);
}
