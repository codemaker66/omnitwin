import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getTableConfig } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { isPhoneNumberAlone } from "../services/enquiry-contact.js";

// ---------------------------------------------------------------------------
// Migration 0120 on isolated PostgreSQL (T-1024): an enquiry somebody rang in
// may have no email, and holds a phone number then.
//
// The table is built as the release before it defined it and filled with the
// rows that release wrote, then meets the migration exactly as it ships. No
// row of today may change; what neither an email nor a number reaches is
// refused by the database itself, whichever route wrote it; and one press is
// kept once at a venue.
//
// The night's join of old records is there as 0117 wrote it. The migration
// changes the three places it reads an enquiry's name and nothing else of it,
// and stops when the function is not the one it knows. What the join then
// names is read on a whole migrated database (log-a-call-postgres.test.ts).
//
// Opt-in, isolated PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("The phone enquiries migration test requires its explicit isolated loopback database");
  }
}

const FILE = "0120_phone_enquiries.sql";
/** The two columns 0120 adds, which the release before it did not have. */
const ADDED = ["logged_by_user_id", "idempotency_key"];

/** The functions the migration stands on, as the migrations that wrote them hold them. */
async function functionsBefore(pool: Pool): Promise<void> {
  const statements = (await Promise.all(["0098_people_book.sql", "0117_event_spine_links.sql"].map((file) => readFile(resolve("drizzle", file), "utf8"))))
    .flatMap((file) => file.split("--> statement-breakpoint"));
  for (const name of ["people_trim", "people_normalise_phone", '"spine_join_old_records"']) {
    const wrote = statements.filter((statement) => statement.includes(`CREATE OR REPLACE FUNCTION ${name}(`));
    expect(wrote, name).toHaveLength(1);
    await pool.query(wrote[0] ?? "");
  }
}

/** The night's join as the schema's database holds it. */
async function joinOf(pool: Pool): Promise<string> {
  const { rows } = await pool.query<{ body: string }>("SELECT pg_get_functiondef('\"spine_join_old_records\"(integer)'::regprocedure) AS body");
  return rows[0]?.body ?? "";
}

async function applyMigration(pool: Pool): Promise<void> {
  const migration = await readFile(resolve("drizzle", FILE), "utf8");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim() !== "") await client.query(statement);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

describe.skipIf(testUrl === undefined)("migration 0120 on isolated PostgreSQL", () => {
  const fixtureSchema = `phone_enquiries_${randomUUID().replaceAll("-", "")}`;
  const venue = randomUUID();
  const elsewhere = randomUUID();
  const room = randomUUID();
  const colleague = randomUUID();
  let pool: Pool;
  let before: unknown[] = [];
  let joinBefore = "";

  async function everyRow(): Promise<unknown[]> {
    const { rows } = await pool.query<{ row: unknown }>(
      "SELECT to_jsonb(e) - 'logged_by_user_id' - 'idempotency_key' AS row FROM enquiries e ORDER BY id");
    return rows.map((entry) => entry.row);
  }

  async function add(row: {
    readonly email?: string | null; readonly phone?: string | null;
    readonly venueId?: string; readonly key?: string | null; readonly by?: string | null;
  }): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO enquiries (id, venue_id, space_id, name, email, guest_phone, logged_by_user_id, idempotency_key)
       VALUES ($1, $2, $3, 'Fixture guest', $4, $5, $6, $7)`,
      [id, row.venueId ?? venue, room, row.email ?? null, row.phone ?? null, row.by ?? null, row.key ?? null]);
    return id;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: testUrl, application_name: fixtureSchema, max: 2, options: `-c search_path=${fixtureSchema}` });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    await pool.query("CREATE TABLE users (id uuid PRIMARY KEY)");
    await pool.query("INSERT INTO users (id) VALUES ($1)", [colleague]);
    // The table as the release before 0120 defined it: every enquiry had to
    // have an email.
    const config = getTableConfig(schema.enquiries);
    expect(config.columns.map((column) => column.name)).toEqual(expect.arrayContaining(ADDED));
    const columns = config.columns.filter((column) => !ADDED.includes(column.name)).map((column) => {
      let rest = "";
      if (column.name === "id") rest = " primary key default gen_random_uuid()";
      else if (column.name === "created_at" || column.name === "updated_at") rest = " default now()";
      else if (column.name === "state") rest = " default 'submitted'";
      else if (column.name === "email") rest = " not null";
      return `"${column.name}" ${column.getSQLType()}${rest}`;
    });
    await pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    const written: readonly (readonly [string, string | null, string | null])[] = [
      ["guest@example.test", null, null],
      ["guest@example.test", "guest@example.test", "07700 900123"],
      ["office@example.test", "guest@example.test", ""],
    ];
    for (const [email, guestEmail, phone] of written) {
      await pool.query(
        "INSERT INTO enquiries (venue_id, space_id, name, email, guest_email, guest_phone) VALUES ($1, $2, 'Fixture guest', $3, $4, $5)",
        [venue, room, email, guestEmail, phone]);
    }
    before = await everyRow();
    await functionsBefore(pool);
    joinBefore = await joinOf(pool);
    await applyMigration(pool);
  }, 120_000);

  afterAll(async () => {
    if (pool !== undefined) {
      // Only the random schema created by this invocation is removed.
      await pool.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await pool.end();
    }
  });

  it("changes no row of today, and names nobody as having written one down", async () => {
    expect(before).toHaveLength(3);
    const { rows } = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM enquiries WHERE logged_by_user_id IS NOT NULL OR idempotency_key IS NOT NULL");
    expect(rows[0]?.n).toBe(0);
    expect(await everyRow()).toEqual(before);
  });

  it("keeps a caller with a number and no email, and still a guest with an email and no number", async () => {
    await add({ phone: "07700 900123" });
    await add({ email: "guest@example.test" });
    // The release before this one, serving until the new one is up, names
    // neither column.
    await pool.query("INSERT INTO enquiries (venue_id, space_id, name, email) VALUES ($1, $2, 'Previous release', 'guest@example.test')", [venue, room]);
  });

  it("refuses an enquiry nobody could answer: neither, or blanks for both, when made or later", async () => {
    const refusal = { code: "23514", constraint: "enquiries_reachable_check" };
    await expect(add({})).rejects.toMatchObject(refusal);
    await expect(add({ email: "", phone: "" })).rejects.toMatchObject(refusal);
    await expect(add({ email: "  ", phone: " " })).rejects.toMatchObject(refusal);
    const rang = await add({ phone: "07700 900124" });
    await expect(pool.query("UPDATE enquiries SET guest_phone = NULL WHERE id = $1", [rang])).rejects.toMatchObject(refusal);
    const wrote = await add({ email: "guest@example.test" });
    await expect(pool.query("UPDATE enquiries SET email = '' WHERE id = $1", [wrote])).rejects.toMatchObject(refusal);
  });

  it("keeps one press once at a venue, and any number of enquiries with none", async () => {
    const key = randomUUID();
    await add({ phone: "07700 900125", key });
    await expect(add({ phone: "07700 900125", key })).rejects.toMatchObject({ code: "23505", constraint: "enquiries_idempotency_idx" });
    await add({ phone: "07700 900125", key, venueId: elsewhere });
    await add({ email: "one@example.test" });
    await add({ email: "two@example.test" });
  });

  it("names only somebody with an account, and keeps the enquiry when that account goes", async () => {
    await expect(add({ phone: "07700 900126", by: randomUUID() })).rejects.toMatchObject({ code: "23503", constraint: "enquiries_logged_by_user_fk" });
    const logged = await add({ phone: "07700 900126", by: colleague });
    await pool.query("DELETE FROM users WHERE id = $1", [colleague]);
    const { rows } = await pool.query("SELECT guest_phone, logged_by_user_id FROM enquiries WHERE id = $1", [logged]);
    expect(rows).toEqual([{ guest_phone: "07700 900126", logged_by_user_id: null }]);
  });

  it("reads whether a name is only the caller's own number as the server does", async () => {
    const samples: readonly (readonly [name: string, phone: string | null])[] = [
      ["07700 900123", "07700 900123"], [" 07700900123 ", "07700 900123"], ["+44 7700 900123", "07700 900123"], ["0044 (0)7700-900.123", "+447700900123"],
      ["(0141) 552-2418", "0141 552 2418"], ["0141 552 2418 ext 4", "0141 552 2418 ext 4"], ["0141 552 2418", "0141 552 2418 ext 4"],
      ["01415522418 4", "0141 552 2418 ext 4"], ["07700 900124", "07700 900123"], ["Sarah Jones", "07700 900123"], ["Sarah 07700 900123", "07700 900123"],
      ["07700 900123 Sarah", "07700 900123"], ["", "07700 900123"], ["", ""], ["07700 900123", null], ["07700 900123", ""], ["(-)", "(-)"], ["+1 212 555 0100", "+12125550100"],
    ];
    const { rows } = await pool.query<{ alone: boolean | null }>(
      `SELECT "enquiry_named_by_its_number"(s.name, s.phone) AS alone FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS s(name, phone, at) ORDER BY s.at`,
      [samples.map(([name]) => name), samples.map(([, phone]) => phone)]);
    expect(rows.map((row) => row.alone)).toEqual(samples.map(([name, phone]) => isPhoneNumberAlone(name, phone)));
    expect(rows.filter((row) => row.alone === true).length).toBeGreaterThan(5);
    expect(rows.filter((row) => row.alone === false).length).toBeGreaterThan(5);
  });

  it("changes the night's join where it reads an enquiry's name, in three places, and nowhere else", async () => {
    const without = 'CASE WHEN "enquiry_named_by_its_number"(q."name", q."guest_phone") THEN NULL ELSE q."name" END';
    const after = await joinOf(pool);
    expect(after.split(without)).toHaveLength(4);
    expect(after.replaceAll(without, 'q."name"')).toBe(joinBefore);
  });

  it("leaves the table as the Drizzle schema declares it", async () => {
    const { rows } = await pool.query(
      `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'enquiries' AND column_name = ANY($2) ORDER BY column_name`,
      [fixtureSchema, [...ADDED, "email"]]);
    expect(rows).toEqual([
      { column_name: "email", data_type: "character varying", is_nullable: "YES", column_default: null },
      { column_name: "idempotency_key", data_type: "uuid", is_nullable: "YES", column_default: null },
      { column_name: "logged_by_user_id", data_type: "uuid", is_nullable: "YES", column_default: null },
    ]);
    const config = getTableConfig(schema.enquiries);
    for (const name of [...ADDED, "email"]) {
      expect(config.columns.find((column) => column.name === name)?.notNull, name).toBe(false);
    }
    expect(config.checks.map((check) => check.name)).toContain("enquiries_reachable_check");
    expect(config.foreignKeys.map((key) => key.getName())).toContain("enquiries_logged_by_user_fk");
    expect(config.foreignKeys.find((key) => key.getName() === "enquiries_logged_by_user_fk")?.onDelete).toBe("set null");
    const index = config.indexes.find((entry) => entry.config.name === "enquiries_idempotency_idx");
    expect(index?.config.unique).toBe(true);
    expect(index?.config.columns.map((column) => ("name" in column ? column.name : null))).toEqual(["venue_id", "idempotency_key"]);
  });

  it("stops with nothing changed when the night's join is not the one it knows", async () => {
    const other = `${fixtureSchema}_join`;
    const stop = new Pool({ connectionString: testUrl, max: 1, options: `-c search_path=${other}` });
    try {
      await stop.query(`CREATE SCHEMA "${other}"`);
      await stop.query("CREATE TABLE users (id uuid PRIMARY KEY)");
      await stop.query("CREATE TABLE enquiries (id uuid PRIMARY KEY, venue_id uuid NOT NULL, email varchar(255) NOT NULL, guest_phone varchar(50))");
      await functionsBefore(stop);
      const known = await joinOf(stop);
      await stop.query(known.replace('q."name", q."fixture_source"', 'q."email", q."fixture_source"'));
      const unknown = await joinOf(stop);
      expect(unknown).not.toBe(known);
      await expect(applyMigration(stop)).rejects.toThrow("reads an enquiry's name in 2 places, and this migration knows three");
      expect(await joinOf(stop)).toBe(unknown);
      const { rows } = await stop.query("SELECT is_nullable FROM information_schema.columns WHERE table_schema = $1 AND column_name = 'email'", [other]);
      expect(rows).toEqual([{ is_nullable: "NO" }]);
    } finally {
      await stop.query(`DROP SCHEMA IF EXISTS "${other}" CASCADE`);
      await stop.end();
    }
  });

  it("stops with nothing changed when a row could not be answered, rather than keep it", async () => {
    const other = `${fixtureSchema}_stop`;
    const stop = new Pool({ connectionString: testUrl, max: 1, options: `-c search_path=${other}` });
    try {
      await stop.query(`CREATE SCHEMA "${other}"`);
      await stop.query("CREATE TABLE users (id uuid PRIMARY KEY)");
      await stop.query("CREATE TABLE enquiries (id uuid PRIMARY KEY, venue_id uuid NOT NULL, email varchar(255) NOT NULL, guest_phone varchar(50))");
      await stop.query("INSERT INTO enquiries (id, venue_id, email) VALUES ($1, $2, '')", [randomUUID(), venue]);
      await expect(applyMigration(stop)).rejects.toMatchObject({ code: "23514", constraint: "enquiries_reachable_check" });
      const { rows } = await stop.query<{ column_name: string; is_nullable: string }>(
        "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'enquiries' ORDER BY column_name", [other]);
      expect(rows).toEqual([
        { column_name: "email", is_nullable: "NO" }, { column_name: "guest_phone", is_nullable: "YES" },
        { column_name: "id", is_nullable: "NO" }, { column_name: "venue_id", is_nullable: "NO" },
      ]);
    } finally {
      await stop.query(`DROP SCHEMA IF EXISTS "${other}" CASCADE`);
      await stop.end();
    }
  });
});
