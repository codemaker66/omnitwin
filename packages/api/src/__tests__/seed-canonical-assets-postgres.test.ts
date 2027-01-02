import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { CANONICAL_ASSETS, defaultEventPhaseInputs } from "@omnitwin/types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { seedCanonicalAssets } from "../db/seed-canonical-assets.js";

// Explicit owned loopback cluster only. Each invocation creates and drops its
// own randomly named database; the existing browser/test databases are untouched.
const databaseUrl = process.env["VENVIEWER_TURINI_TEST_DATABASE_URL"];
if (databaseUrl !== undefined) {
  const url = new URL(databaseUrl);
  // Loopback and this exact name are the safety; any port (CI serves 55476).
  if (!["postgres:", "postgresql:"].includes(url.protocol)
    || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_turini_test" || url.search !== "" || url.hash !== "") {
    throw new Error("Canonical seed tests require their explicit isolated loopback database");
  }
}

const CHAIR_ID = "7f1fb7a2-5210-57b1-9108-11255c059520";
const GENERIC_CHAIR_ID = "4dfcae64-b6e3-54f8-817f-af041edab935";
const TABLE_ID = "a1ef4d89-7786-5878-bee1-87b3fac28200";

describe.skipIf(databaseUrl === undefined)("canonical seed after the complete migration chain", () => {
  const databaseName = `venviewer_turini_seed_${randomUUID().replaceAll("-", "")}`;
  let admin: Pool;
  let pool: Pool;
  let created = false;

  beforeAll(async () => {
    if (databaseUrl === undefined) throw new Error("Explicit local database URL required");
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    created = true;
    const target = new URL(databaseUrl);
    target.pathname = `/${databaseName}`;
    pool = new Pool({ connectionString: target.toString(), max: 4 });
    await migrate(drizzle(pool, { schema }), {
      migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)),
    });
  }, 60000);

  afterAll(async () => {
    if (pool !== undefined) await pool.end();
    if (admin !== undefined) {
      try { if (created) await admin.query(`DROP DATABASE "${databaseName}"`); }
      finally { await admin.end(); }
    }
  });

  it("reuses the migrated Turini row and registers all missing assets through the normal seed helper", async () => {
    const before = await pool.query("SELECT row_to_json(a) AS asset FROM asset_definitions a ORDER BY id");
    expect(before.rows).toEqual(expect.arrayContaining([{ asset: expect.objectContaining({ id: CHAIR_ID }) }]));
    const migrations = readMigrationFiles({ migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)) });
    // Future registrations may append to this chain; every applied hash and
    // timestamp must still match, including the original Turini registration.
    expect(migrations[65]?.folderMillis).toBe(1788717900000);
    const journal = await pool.query("SELECT hash, created_at::text AS timestamp FROM drizzle.__drizzle_migrations ORDER BY created_at");
    expect(journal.rows).toEqual(migrations.map((migration) => ({ hash: migration.hash, timestamp: String(migration.folderMillis) })));

    // This is the previous supported seed operation: it fails after migration
    // 0067, proving the integration regression without executing the broad seed.
    await expect(pool.query(`INSERT INTO asset_definitions (id, name, category, width_m, depth_m, height_m)
      VALUES ($1, 'Burgess Turini 18/3', 'chair', .42, .58, .88)`, [CHAIR_ID]))
      .rejects.toMatchObject({ code: "23505" });

    const seeded = await seedCanonicalAssets(drizzle(pool, { schema }));
    expect(seeded.map((asset) => asset.id)).toEqual(CANONICAL_ASSETS.map((asset) => asset.id));
    expect((await pool.query("SELECT row_to_json(a) AS asset FROM asset_definitions a WHERE id = ANY($1::uuid[]) ORDER BY id",
      [before.rows.map((row: { asset: { id: string } }) => row.asset.id)])).rows)
      .toEqual(before.rows);
    const allBeforeReplay = await pool.query("SELECT row_to_json(a) AS asset FROM asset_definitions a ORDER BY id");
    expect(await seedCanonicalAssets(drizzle(pool, { schema }))).toEqual(seeded);
    expect((await pool.query("SELECT row_to_json(a) AS asset FROM asset_definitions a ORDER BY id")).rows).toEqual(allBeforeReplay.rows);
    expect((await pool.query("SELECT count(*)::int AS count FROM venue_inventory_stock")).rows).toEqual([{ count: 0 }]);
  });

  it.each([
    ["name", "Different chair", "Banquet Chair"],
    ["category", "table", "chair"],
    ["width_m", "0.500", "0.450"],
    ["depth_m", "0.500", "0.450"],
    ["height_m", "0.950", "0.900"],
    ["seat_count", "2", "1"],
    ["collision_type", "cylinder", "box"],
    ["mesh_url", "/models/different.glb", null],
    ["thumbnail_url", "/models/different.webp", null],
  ] as const)("rejects conflicting %s without overwriting the record or partially inserting missing assets", async (column, conflicting, original) => {
    // Only synthetic rows in this invocation's disposable database are changed.
    // The migrated Turini record is never deleted or updated.
    await pool.query("DELETE FROM asset_definitions WHERE id = $1", [TABLE_ID]);
    await pool.query(`UPDATE asset_definitions SET ${column} = $1 WHERE id = $2`, [conflicting, GENERIC_CHAIR_ID]);
    const conflictBefore = await pool.query("SELECT row_to_json(a) AS asset FROM asset_definitions a WHERE id = $1", [GENERIC_CHAIR_ID]);
    try {
      await expect(seedCanonicalAssets(drizzle(pool, { schema }))).rejects.toThrow("CANONICAL_ASSET_CONFLICT");
      expect((await pool.query("SELECT row_to_json(a) AS asset FROM asset_definitions a WHERE id = $1", [GENERIC_CHAIR_ID])).rows)
        .toEqual(conflictBefore.rows);
      expect((await pool.query("SELECT id FROM asset_definitions WHERE id = $1", [TABLE_ID])).rows).toEqual([]);
    } finally {
      await pool.query(`UPDATE asset_definitions SET ${column} = $1 WHERE id = $2`, [original, GENERIC_CHAIR_ID]);
      await seedCanonicalAssets(drizzle(pool, { schema }));
    }
  });
});

// ---------------------------------------------------------------------------
// The whole demo seed, started the way a person starts it: the real script in
// a process of its own, on a database this file has just made. Every case
// works on its own copy of one migrated, empty database.
// ---------------------------------------------------------------------------

const FIRST_WEEK_ANSWER = "Already seeded: Trades Hall Glasgow is here with the demo week's 22 bookings, "
  + "the first on 2026-09-14. Nothing was written.";

interface SeedRun { readonly code: number | null; readonly output: string }

/**
 * src/db/seed.ts as a child. It loads an env file through "dotenv/config":
 * the path given here lies beneath this file, so it can never be a file and
 * nothing is read. The seed's own settings are never inherited, only given.
 */
function runSeed(target: string, extra: Readonly<Record<string, string>> = {}): Promise<SeedRun> {
  const notInherited = ["DATABASE_URL", "SEED_WEEK_OF", "SEED_ALLOW_REMOTE"];
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !notInherited.includes(name.toUpperCase()))),
    DATABASE_URL: target,
    NODE_ENV: "test",
    DOTENV_CONFIG_PATH: join(fileURLToPath(import.meta.url), "no-env-file"),
    DOTENV_KEY: "",
    DOTENV_CONFIG_DOTENV_KEY: "",
    ...extra,
  };
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/db/seed.ts"], {
      cwd: fileURLToPath(new URL("../..", import.meta.url)),
      env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 60_000,
    });
    let output = "";
    const keep = (chunk: string): void => { output += chunk; };
    child.stdout.setEncoding("utf8").on("data", keep);
    child.stderr.setEncoding("utf8").on("data", keep);
    child.once("error", reject);
    child.once("close", (code) => { resolveRun({ code, output }); });
  });
}

interface TablePicture { readonly table: string; readonly rows: number; readonly digest: string }

/** Every row of every table: two equal pictures mean that no row anywhere differs. */
async function picture(pool: Pool): Promise<readonly TablePicture[]> {
  const tables = await pool.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
  );
  const pictures: TablePicture[] = [];
  for (const { tablename } of tables.rows) {
    const found = await pool.query<TablePicture>(
      `SELECT $1::text AS table, count(*)::int AS rows,
        md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS digest FROM "${tablename}" t`,
      [tablename],
    );
    pictures.push(...found.rows);
  }
  return pictures;
}

/** An instant as UTC text; seconds show only when there are any. */
function utc(at: Date | null): string | null {
  return at === null ? null : at.toISOString().replace("T", " ").replace(":00.000Z", "Z");
}

type BookingLine = readonly [
  title: string, kind: string, startsAt: string | null, endsAt: string | null,
  decisionAt: string | null, nextActionDueAt: string | null,
];

async function bookingLines(pool: Pool): Promise<readonly BookingLine[]> {
  const found = await pool.query<{
    title: string; kind: string; starts_at: Date; ends_at: Date; decision_at: Date | null; next_action_due_at: Date | null;
  }>(`SELECT title, kind, starts_at, ends_at, decision_at, next_action_due_at FROM bookings ORDER BY title COLLATE "C"`);
  return found.rows.map((row) => [
    row.title, row.kind, utc(row.starts_at), utc(row.ends_at), utc(row.decision_at), utc(row.next_action_due_at),
  ]);
}

/** The Saturday wedding's event, then the phases of its footprint in the Grand Hall. */
async function weddingLines(pool: Pool): Promise<readonly (readonly [name: string, startsAt: string | null, endsAt: string | null])[]> {
  const found = await pool.query<{ name: string; starts_at: Date; ends_at: Date }>(
    `SELECT name, starts_at, ends_at FROM events WHERE name = 'Mackenzie–Ross wedding'
     UNION ALL
     SELECT p.name, p.starts_at, p.starts_at + p.duration_minutes * interval '1 minute'
       FROM event_phases p JOIN events e ON e.id = p.event_id WHERE e.name = 'Mackenzie–Ross wedding'
     ORDER BY starts_at, ends_at DESC`,
  );
  return found.rows.map((row) => [row.name, utc(row.starts_at), utc(row.ends_at)]);
}

// Read from a database that the seed filled before it could be given a week.
// The live browser tests (packages/web/e2e) open this week by its date.
const DEFAULT_WEEK_BOOKINGS: readonly BookingLine[] = [
  ["Alumni dinner", "ink", "2026-09-15 11:30Z", "2026-09-15 16:00Z", null, null],
  ["Board strategy morning", "ink", "2026-09-15 07:00Z", "2026-09-15 11:00Z", null, null],
  ["Chamber of Commerce conference", "ink", "2026-09-14 08:00Z", "2026-09-14 16:00Z", null, null],
  ["Charity ceilidh", "ink", "2026-09-14 17:30Z", "2026-09-14 22:30Z", null, null],
  ["Conference drinks reception", "ink", "2026-09-14 16:30Z", "2026-09-14 18:30Z", null, null],
  ["Craft exhibition", "ink", "2026-09-17 08:00Z", "2026-09-19 07:00Z", null, null],
  ["Craft exhibition install", "ink", "2026-09-16 08:00Z", "2026-09-16 16:00Z", null, null],
  ["Design fair enquiry", "prospect", "2026-09-15 09:00Z", "2026-09-15 15:00Z", null, null],
  ["Floor maintenance", "internal_block", "2026-09-16 07:00Z", "2026-09-16 11:00Z", null, null],
  ["Kerr wedding", "hold", "2026-09-20 13:00Z", "2026-09-20 22:00Z", "2026-08-14 12:00Z", "2026-08-07 12:00Z"],
  ["MacLeod wedding", "hold", "2026-09-18 16:00Z", "2026-09-18 22:30Z", "2026-08-21 12:00Z", "2026-08-14 12:00Z"],
  ["Mackenzie–Ross wedding", "ink", "2026-09-19 08:00Z", "2026-09-20 01:00Z", null, null],
  ["Nairn wedding", "hold", "2026-09-20 13:00Z", "2026-09-20 22:00Z", "2026-08-14 12:00Z", "2026-08-07 12:00Z"],
  ["Photography backdrop", "hold", "2026-09-15 08:00Z", "2026-09-15 12:00Z", "2026-08-30 12:00Z", "2026-08-23 12:00Z"],
  ["Podcast recording enquiry", "prospect", "2026-09-16 09:30Z", "2026-09-16 11:30Z", null, null],
  ["Portrait workshop", "hold", "2026-09-16 09:00Z", "2026-09-16 12:00Z", "2026-09-04 12:00Z", "2026-08-28 12:00Z"],
  ["Robertson ceilidh", "hold", "2026-09-18 17:00Z", "2026-09-18 22:00Z", "2026-08-28 12:00Z", "2026-08-21 12:00Z"],
  ["Sinclair anniversary", "hold", "2026-09-17 17:00Z", "2026-09-17 22:00Z", "2026-09-01 12:00Z", "2026-08-25 12:00Z"],
  ["Trustees meeting", "ink", "2026-09-16 08:00Z", "2026-09-16 10:00Z", null, null],
  ["Wedding breakfast option", "hold", "2026-09-19 09:00Z", "2026-09-19 15:00Z", "2026-08-25 12:00Z", "2026-08-18 12:00Z"],
  ["Wedding photography overflow", "ink", "2026-09-19 11:00Z", "2026-09-19 22:00Z", null, null],
  ["Whisky tasting", "ink", "2026-09-18 18:00Z", "2026-09-18 21:00Z", null, null],
];

describe.skipIf(databaseUrl === undefined)("the whole demo seed", () => {
  const made: string[] = [];
  const pools: Pool[] = [];
  let admin: Pool;
  let template: string;

  async function makeDatabase(copyOf = ""): Promise<{ readonly name: string; readonly url: string }> {
    if (databaseUrl === undefined) throw new Error("Explicit local database URL required");
    const name = `venviewer_turini_seed_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE DATABASE "${name}"${copyOf === "" ? "" : ` TEMPLATE "${copyOf}"`}`);
    made.push(name);
    const url = new URL(databaseUrl);
    url.pathname = `/${name}`;
    return { name, url: url.toString() };
  }

  /** A case's own database: migrated and empty, as a person has it before the first seed. */
  async function freshCopy(): Promise<{ readonly url: string; readonly pool: Pool }> {
    const { url } = await makeDatabase(template);
    const pool = new Pool({ connectionString: url, max: 1 });
    pools.push(pool);
    return { url, pool };
  }

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl });
    const migrated = await makeDatabase();
    template = migrated.name;
    const pool = new Pool({ connectionString: migrated.url, max: 4 });
    try {
      await migrate(drizzle(pool, { schema }), {
        migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)),
      });
    } finally {
      // A database can be copied only while nobody is connected to it.
      await pool.end();
    }
  }, 60000);

  afterAll(async () => {
    try {
      for (const pool of pools) await pool.end();
      for (const name of made) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  }, 60000);

  it("runs twice, and the second run writes nothing and says so", async () => {
    const { url, pool } = await freshCopy();
    const first = await runSeed(url);
    expect(first.code, first.output).toBe(0);
    expect(first.output).toContain("Seed complete.");
    const counts = await pool.query(`SELECT
      (SELECT count(*)::int FROM venues) AS venues,
      (SELECT count(*)::int FROM spaces) AS spaces,
      (SELECT count(*)::int FROM users) AS users,
      (SELECT count(*)::int FROM pricing_rules) AS pricing_rules,
      (SELECT count(*)::int FROM turnaround_rules) AS turnaround_rules,
      (SELECT count(*)::int FROM bookings) AS bookings,
      (SELECT count(*)::int FROM event_phases) AS event_phases,
      (SELECT count(*)::int FROM events) AS events`);
    // An event for each hold and confirmed booking, the wedding's own among
    // them. That one has the seed's three phases; the other eighteen start with
    // the parts of their own occasion, as every new event does (createEventFor).
    const started = await pool.query<{ event_type: string; phases: number }>(`SELECT e.event_type, (SELECT count(*)::int FROM event_phases p WHERE p.event_id = e.id) AS phases
      FROM events e WHERE e.id NOT IN (SELECT event_id FROM event_phases WHERE template_key IS NULL)`);
    expect(started.rows).toHaveLength(18);
    expect(started.rows.map((event) => event.phases)).toEqual(started.rows.map((event) => defaultEventPhaseInputs(event.event_type).length));
    expect(new Set(started.rows.map((event) => event.phases)).size).toBeGreaterThan(1);
    expect(counts.rows).toEqual([{
      venues: 1, spaces: 6, users: 7, pricing_rules: 25, turnaround_rules: 5,
      bookings: 22, event_phases: 3 + started.rows.reduce((sum, event) => sum + event.phases, 0), events: 19,
    }]);

    const seeded = await picture(pool);
    const second = await runSeed(url);
    expect(second.code, second.output).toBe(0);
    expect(second.output).toContain(FIRST_WEEK_ANSWER);
    expect(second.output).not.toContain("SEED_WEEK_OF");
    expect(await picture(pool)).toEqual(seeded);

    const third = await runSeed(url, { SEED_WEEK_OF: "2027-01-11" });
    expect(third.code, third.output).toBe(0);
    expect(third.output).toContain(FIRST_WEEK_ANSWER);
    expect(third.output).toContain("SEED_WEEK_OF was not used: the week is chosen when an empty database is seeded.");
    expect(await picture(pool)).toEqual(seeded);
  }, 90000);

  it("writes the week it always wrote when nobody names another", async () => {
    const { url, pool } = await freshCopy();
    const run = await runSeed(url);
    expect(run.code, run.output).toBe(0);
    expect(await bookingLines(pool)).toEqual(DEFAULT_WEEK_BOOKINGS);
    // The event has the times of its booking (syncEventStatus).
    expect(await weddingLines(pool)).toEqual([
      ["Mackenzie–Ross wedding", "2026-09-19 08:00Z", "2026-09-20 01:00Z"],
      ["Setup", "2026-09-19 08:00Z", "2026-09-19 12:00Z"],
      ["Ceremony & reception", "2026-09-19 12:00Z", "2026-09-19 23:30Z"],
      ["Teardown", "2026-09-19 23:30Z", "2026-09-20 01:00Z"],
    ]);
  }, 90000);

  it("leaves nothing behind when its last step fails, and the next run writes it all", async () => {
    const { url, pool } = await freshCopy();
    // The migrations have registered every catalogue piece by now. With one of
    // them missing the seed has a piece to write here too, and to take back.
    await pool.query("DELETE FROM asset_definitions WHERE id = $1", [TABLE_ID]);
    // Somebody else's venue is not Trades Hall: the seed goes on beside it.
    await pool.query("INSERT INTO venues (name, slug, address) VALUES ('Another hall', 'another-hall', '2 Example Street')");
    const before = await picture(pool);
    await pool.query(`CREATE FUNCTION refuse_bookings() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'the diary is refused by this test'; END $$`);
    await pool.query("CREATE TRIGGER refuse_bookings BEFORE INSERT ON bookings FOR EACH STATEMENT EXECUTE FUNCTION refuse_bookings()");
    const cut = await runSeed(url);
    expect(cut.code, cut.output).toBe(1);
    expect(cut.output).toContain("the diary is refused by this test");
    expect(await picture(pool)).toEqual(before);

    await pool.query("DROP TRIGGER refuse_bookings ON bookings");
    await pool.query("DROP FUNCTION refuse_bookings()");
    const next = await runSeed(url);
    expect(next.code, next.output).toBe(0);
    expect((await pool.query("SELECT count(*)::int AS bookings FROM bookings")).rows).toEqual([{ bookings: 22 }]);
    expect((await pool.query("SELECT id FROM asset_definitions WHERE id = $1", [TABLE_ID])).rows).toEqual([{ id: TABLE_ID }]);
  }, 90000);

  it("will not touch a database that holds the venue without its week", async () => {
    const { url, pool } = await freshCopy();
    await pool.query("INSERT INTO venues (name, slug, address) VALUES ('A hall made by hand', 'trades-hall-glasgow', '1 Example Street')");
    // A person's own booking is not the demo week.
    await pool.query("INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order) SELECT id, 'A room', 'a-room', 10, 8, 4, '[]'::jsonb, 0 FROM venues");
    await pool.query("INSERT INTO users (email, name, role, venue_id) SELECT 'planner@example.test', 'A planner', 'admin', id FROM venues");
    await pool.query(`INSERT INTO bookings (venue_id, space_id, kind, title, starts_at, ends_at, created_by)
      SELECT venues.id, spaces.id, 'prospect', 'A first look', '2026-09-14T09:00:00Z', '2026-09-14T10:00:00Z', users.id FROM venues, spaces, users`);
    const before = await picture(pool);
    const run = await runSeed(url);
    expect(run.code, run.output).toBe(1);
    expect(run.output).toContain("but not the demo week");
    expect(run.output).toContain("Nothing was written.");
    expect(await picture(pool)).toEqual(before);
  }, 90000);

  it("writes the week that is asked for, on the venue's own clock", async () => {
    const { url, pool } = await freshCopy();
    const run = await runSeed(url, { SEED_WEEK_OF: "2027-01-11" });
    expect(run.code, run.output).toBe(0);
    expect(run.output).toContain("(week of 2027-01-11)");
    const lines = await bookingLines(pool);
    expect(lines).toHaveLength(22);
    // The same hours on the venue's clock, which in January is UTC itself.
    expect(lines).toContainEqual(["Chamber of Commerce conference", "ink", "2027-01-11 09:00Z", "2027-01-11 17:00Z", null, null]);
    expect(lines).toContainEqual(
      ["MacLeod wedding", "hold", "2027-01-15 17:00Z", "2027-01-15 23:30Z", "2026-12-18 13:00Z", "2026-12-11 13:00Z"],
    );
    expect(await weddingLines(pool)).toEqual([
      ["Mackenzie–Ross wedding", "2027-01-16 09:00Z", "2027-01-17 02:00Z"],
      ["Setup", "2027-01-16 09:00Z", "2027-01-16 13:00Z"],
      ["Ceremony & reception", "2027-01-16 13:00Z", "2027-01-17 00:30Z"],
      ["Teardown", "2027-01-17 00:30Z", "2027-01-17 02:00Z"],
    ]);
  }, 90000);

  it("ends the teardown with the hall's booking in the week the clocks change", async () => {
    const { url, pool } = await freshCopy();
    const run = await runSeed(url, { SEED_WEEK_OF: "2027-03-22" });
    expect(run.code, run.output).toBe(0);
    // Clocks go forward on the Sunday at 01:00Z: 02:00 in the hall comes an hour sooner.
    const lines = await weddingLines(pool);
    expect(lines[0]).toEqual(["Mackenzie–Ross wedding", "2027-03-27 09:00Z", "2027-03-28 01:00Z"]);
    expect(lines.at(-1)).toEqual(["Teardown", "2027-03-28 00:30Z", "2027-03-28 01:00Z"]);
  }, 90000);

  it("refuses a week that does not begin on a Monday", async () => {
    const { url, pool } = await freshCopy();
    const before = await picture(pool);
    const run = await runSeed(url, { SEED_WEEK_OF: "2027-01-12" });
    expect(run.code, run.output).toBe(1);
    expect(run.output).toContain("SEED_WEEK_OF must be a Monday, written like 2026-09-14. Nothing was written.");
    expect(await picture(pool)).toEqual(before);
  }, 90000);

  it("still refuses a database that is not on this computer", async () => {
    const run = await runSeed("postgresql://db.example.test/none");
    expect(run.code, run.output).toBe(1);
    expect(run.output).toContain("Refusing to seed a non-local DATABASE_URL.");
  }, 90000);
});
