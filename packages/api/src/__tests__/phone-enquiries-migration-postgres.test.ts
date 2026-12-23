import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getTableConfig } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";

// ---------------------------------------------------------------------------
// Migration 0119 on isolated PostgreSQL (T-1024): an enquiry somebody rang in
// may have no email, and holds a phone number then.
//
// The table is built as the release before it defined it and filled with the
// rows that release wrote, then meets the migration exactly as it ships. No
// row of today may change; what neither an email nor a number reaches is
// refused by the database itself, whichever route wrote it; and one press is
// kept once at a venue.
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

const FILE = "0119_phone_enquiries.sql";
/** The two columns 0119 adds, which the release before it did not have. */
const ADDED = ["logged_by_user_id", "idempotency_key"];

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

describe.skipIf(testUrl === undefined)("migration 0119 on isolated PostgreSQL", () => {
  const fixtureSchema = `phone_enquiries_${randomUUID().replaceAll("-", "")}`;
  const venue = randomUUID();
  const elsewhere = randomUUID();
  const room = randomUUID();
  const colleague = randomUUID();
  let pool: Pool;
  let before: unknown[] = [];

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
    // The table as the release before 0119 defined it: every enquiry had to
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
