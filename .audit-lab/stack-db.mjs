// Audit lab: the two-browser stack's own database, in the job's PostgreSQL service.
// Run with the working directory at packages/api (it resolves pg from there):
//   node .audit-lab/stack-db.mjs create       drop and create venviewer_two_browsers on the job's service
//   node .audit-lab/stack-db.mjs migrations   the migrations applied there against the checkout's journal
//   node .audit-lab/stack-db.mjs seeded       whether the seed wrote what the cases need
//   node .audit-lab/stack-db.mjs ids          the ids the cases need, as export lines (stdout); what it found (stderr)
// It refuses any server but the job's own service at 127.0.0.1:55477, and any database but its own.
// It never prints an address of a person: people are named by id, role and initials.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(`${process.cwd()}/`);
const { Pool } = require("pg");

const NAME = "venviewer_two_browsers";
const SEEDED_VENUE = "trades-hall-glasgow";
const SEED_MARK = "seed:trades-hall-demo";
const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";

// What went wrong goes to stderr: `ids` keeps stdout for its export lines alone.
function stop(message) {
  console.error(message);
  process.exit(1);
}

function serviceUrl(raw, database) {
  let url;
  try {
    url = new URL(raw ?? "");
  } catch {
    stop("VENVIEWER_PLATFORM_TEST_DATABASE_URL is not a URL");
  }
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477") {
    stop("the lab uses only the job's own PostgreSQL service at 127.0.0.1:55477");
  }
  url.pathname = `/${database}`;
  return url.toString();
}

const admin = serviceUrl(process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL, "venviewer_platform_test");
const target = serviceUrl(process.env.VENVIEWER_PLATFORM_TEST_DATABASE_URL, NAME);
if (process.env.DATABASE_URL !== undefined && process.env.DATABASE_URL !== target) {
  stop(`DATABASE_URL names another database than the lab's own (${NAME} on the job's service)`);
}

async function withPool(url, work) {
  const pool = new Pool({ connectionString: url, max: 1, application_name: "two-browsers-stack", connectionTimeoutMillis: 10_000 });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

async function create() {
  await withPool(admin, async (pool) => {
    const version = (await pool.query("select current_setting('server_version') as v")).rows[0].v;
    const existed = (await pool.query("select 1 from pg_database where datname = $1", [NAME])).rowCount > 0;
    if (existed) await pool.query(`drop database ${NAME} with (force)`);
    await pool.query(`create database ${NAME}`);
    console.log(`PostgreSQL ${version}: database ${NAME} ${existed ? "dropped and created again" : "created"}`);
  });
}

async function migrations() {
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
  const expected = Array.isArray(journal.entries) ? journal.entries.length : -1;
  await withPool(target, async (pool) => {
    const present = (await pool.query("select to_regclass('drizzle.__drizzle_migrations') is not null as present")).rows[0].present;
    if (!present) stop("no migration journal table (drizzle.__drizzle_migrations) after the migrate command");
    const applied = (await pool.query("select count(*)::int as n from drizzle.__drizzle_migrations")).rows[0].n;
    if (applied !== expected) stop(`${String(applied)} migrations applied, but the checkout's journal lists ${String(expected)}`);
    console.log(`${String(applied)} migrations applied, as the checkout's journal lists`);
  });
}

async function seeded() {
  await withPool(target, async (pool) => {
    const venue = (await pool.query("select id from venues where slug = $1", [SEEDED_VENUE])).rows[0];
    if (venue === undefined) stop(`the seed wrote no venue ${SEEDED_VENUE}`);
    const count = async (sql, values) => (await pool.query(sql, values)).rows[0].n;
    const spaces = await count("select count(*)::int as n from spaces where venue_id = $1", [venue.id]);
    const hall = await count("select count(*)::int as n from spaces where venue_id = $1 and slug = 'grand-hall'", [venue.id]);
    const staff = await count("select count(*)::int as n from users where venue_id = $1 and role = 'staff'", [venue.id]);
    const clients = await count("select count(*)::int as n from users where venue_id is null and role = 'client'", []);
    const bookings = await count("select count(*)::int as n from bookings where venue_id = $1 and fixture_source = $2", [venue.id, SEED_MARK]);
    const table = await count("select count(*)::int as n from asset_definitions where id = $1", [ROUND_TABLE]);
    const found = `venue 1, rooms ${String(spaces)}, Grand Hall ${String(hall)}, staff ${String(staff)}, clients ${String(clients)}, `
      + `the seed's diary bookings ${String(bookings)}, the catalogue's round table ${String(table)}`;
    if (hall !== 1 || staff !== 2 || clients !== 1 || bookings === 0 || table !== 1) {
      stop(`the seed is not what the cases need (one Grand Hall, two staff, one client, its diary week, the round table): ${found}`);
    }
    console.log(found);
  });
}

function initials(name) {
  return String(name).split(/\s+/u).filter(Boolean).map((word) => word[0]).join("");
}

async function ids() {
  await withPool(target, async (pool) => {
    const venue = (await pool.query("select id from venues where slug = $1", [SEEDED_VENUE])).rows[0];
    if (venue === undefined) stop(`no venue ${SEEDED_VENUE}`);
    const hall = (await pool.query("select id from spaces where venue_id = $1 and slug = 'grand-hall'", [venue.id])).rows[0];
    if (hall === undefined) stop("no Grand Hall in the seeded venue");
    // The two coordinators the spec names, in the order of their names (the spec's first sorts first).
    const staff = (await pool.query("select id, name from users where venue_id = $1 and role = 'staff' order by name", [venue.id])).rows;
    if (staff.length !== 2) stop(`expected the seed's two staff, found ${String(staff.length)}`);
    const client = (await pool.query("select id, name from users where venue_id is null and role = 'client' order by name", [])).rows;
    if (client.length !== 1) stop(`expected the seed's one client, found ${String(client.length)}`);
    const [first, second] = staff;
    const lines = [
      `export E2E_VENUE_ID=${venue.id}`,
      `export E2E_SPACE_ID=${hall.id}`,
      `export E2E_FIONA_ID=${first.id}`,
      `export E2E_GRAHAM_ID=${second.id}`,
      `export E2E_CLIENT_ID=${client[0].id}`,
      `export LAB_FIRST_ID=${first.id}`,
      `export LAB_SECOND_ID=${second.id}`,
    ];
    console.log(lines.join("\n"));
    console.error(`venue ${venue.id}`);
    console.error(`Grand Hall ${hall.id}`);
    console.error(`first coordinator ${first.id} (staff, initials ${initials(first.name)})`);
    console.error(`second coordinator ${second.id} (staff, initials ${initials(second.name)})`);
    console.error(`client ${client[0].id} (no venue, initials ${initials(client[0].name)})`);
  });
}

const command = process.argv[2];
const commands = { create, migrations, seeded, ids };
if (!(command in commands)) stop("usage: node .audit-lab/stack-db.mjs create|migrations|seeded|ids");
try {
  await commands[command]();
} catch (error) {
  stop(`${command}: ${error instanceof Error ? error.message : String(error)}`);
}
