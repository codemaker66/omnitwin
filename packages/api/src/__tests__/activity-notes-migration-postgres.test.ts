import { randomUUID } from "node:crypto";
import { getTableConfig } from "drizzle-orm/pg-core";
import { Pool, type QueryResultRow } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activities } from "../db/schema.js";
import { migrationText } from "./migration-text.js";

// ---------------------------------------------------------------------------
// Migration activity_notes_anywhere on isolated PostgreSQL (T-1023).
//
// The table it widens has rows on the live system: every note and call the
// office has typed on a deal. Here it runs on a table with rows, at two
// venues, and each comes out as it went in with one thing added: the venue
// its deal names, which nothing else in the row could say. Then what the
// database refuses afterwards, whoever writes: a note on nothing, a link to
// another venue's record, a second row for one press, and losing a note's
// last link.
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
    throw new Error("Activity notes migration tests require their explicit isolated loopback database");
  }
}

/** The tables a note's new links point at, with the pair each is found by. The deals have theirs since 0117. */
const PARENTS = ["contacts", "client_accounts", "enquiries", "bookings", "events"] as const;
const LINKS = [
  ["contact_id", "contacts", "activities_contact_venue_fk"],
  ["client_account_id", "client_accounts", "activities_account_venue_fk"],
  ["enquiry_id", "enquiries", "activities_enquiry_venue_fk"],
  ["event_id", "events", "activities_event_venue_fk"],
  ["booking_id", "bookings", "activities_booking_venue_fk"],
] as const;

/** The table as 0034 made it, as it stands before this migration, and what it needs around it. */
const LEGACY = `
CREATE TABLE venues (id uuid PRIMARY KEY);
CREATE TABLE users (id uuid PRIMARY KEY);
CREATE TABLE opportunities (id uuid PRIMARY KEY, venue_id uuid NOT NULL REFERENCES venues(id), title text NOT NULL,
  CONSTRAINT opportunities_id_venue_unique UNIQUE (id, venue_id));
${PARENTS.map((table) => `CREATE TABLE ${table} (id uuid PRIMARY KEY, venue_id uuid NOT NULL REFERENCES venues(id), CONSTRAINT ${table}_id_venue_unique UNIQUE (id, venue_id));`).join("\n")}
CREATE TABLE activities (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "opportunity_id" uuid NOT NULL REFERENCES "opportunities"("id") ON DELETE CASCADE,
  "type" varchar(30) NOT NULL DEFAULT 'note',
  "body" text NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT NOW(),
  CONSTRAINT "activities_type_check" CHECK ("type" IN ('note', 'call', 'email', 'meeting', 'proposal', 'system'))
);
CREATE INDEX "activities_opportunity_created_idx" ON "activities" ("opportunity_id", "created_at");`;

async function apply(pool: Pool): Promise<void> {
  const migration = await migrationText("_activity_notes_anywhere");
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

/** One run's own schema with the tables as they stood, and a pool that works in it. */
async function legacyDatabase(): Promise<{ readonly pool: Pool; readonly name: string; close(): Promise<void> }> {
  if (testUrl === undefined) throw new Error("Explicit test database required");
  const name = `activity_notes_${randomUUID().replaceAll("-", "")}`;
  const pool = new Pool({ connectionString: testUrl, max: 4, options: `-c search_path=${name} -c statement_timeout=30000` });
  await pool.query(`CREATE SCHEMA "${name}"`);
  await pool.query(LEGACY);
  return {
    pool,
    name,
    close: async () => {
      // Only the schema this run made is removed.
      await pool.query(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
      await pool.end();
    },
  };
}

interface OldRow { readonly id: string; readonly opportunity_id: string; readonly type: string; readonly body: string; readonly created_by: string | null; readonly created_at: Date }
const OLD = "id, opportunity_id, type, body, created_by, created_at";

describe.skipIf(testUrl === undefined)("migration activity_notes_anywhere on a table with rows", () => {
  let pool: Pool;
  let fixtureSchema = "";
  let close: () => Promise<void> = async () => {};
  const here = randomUUID();
  const elsewhere = randomUUID();
  const writer = randomUUID();
  const deal = randomUUID();
  const otherDeal = randomUUID();
  /** One record of each kind at each venue. */
  const records = Object.fromEntries(PARENTS.map((table) => [table, { here: randomUUID(), elsewhere: randomUUID() }])) as
    Record<typeof PARENTS[number], { here: string; elsewhere: string }>;
  let before: OldRow[] = [];

  const rows = async <T extends QueryResultRow>(text: string, values: unknown[] = []): Promise<T[]> => (await pool.query<T>(text, values)).rows;
  /** Writes one row, naming only the columns given, and hands back its id. */
  async function write(values: Record<string, unknown>): Promise<string> {
    const columns = Object.keys(values);
    const [row] = await rows<{ id: string }>(
      `INSERT INTO activities (body, ${columns.join(", ")}) VALUES ('TEST ONLY', ${columns.map((_, index) => `$${String(index + 1)}`).join(", ")}) RETURNING id`,
      Object.values(values),
    );
    if (row === undefined) throw new Error("No row written");
    return row.id;
  }

  beforeAll(async () => {
    const database = await legacyDatabase();
    ({ pool, name: fixtureSchema } = database);
    close = () => database.close();
    await pool.query("INSERT INTO venues VALUES ($1), ($2)", [here, elsewhere]);
    await pool.query("INSERT INTO users VALUES ($1)", [writer]);
    await pool.query("INSERT INTO opportunities VALUES ($1, $2, 'Ours'), ($3, $4, 'Theirs')", [deal, here, otherDeal, elsewhere]);
    for (const table of PARENTS) {
      await pool.query(`INSERT INTO ${table} VALUES ($1, $2), ($3, $4)`, [records[table].here, here, records[table].elsewhere, elsewhere]);
    }
    await pool.query(
      `INSERT INTO activities (opportunity_id, type, body, created_by, created_at) VALUES
        ($1, 'note', 'Rang about the Saloon', $3, '2026-10-01T09:00:00.123456Z'),
        ($1, 'call', E'They want the band until midnight\\nand the side door', NULL, '2026-10-02T09:00:00Z'),
        ($1, 'system', 'Opportunity created from enquiry.', $3, '2026-09-30T09:00:00Z'),
        ($2, 'email', 'Sent the menu', $3, '2026-10-03T09:00:00Z')`,
      [deal, otherDeal, writer],
    );
    before = await rows<OldRow>(`SELECT ${OLD} FROM activities ORDER BY created_at`);
    expect(before).toHaveLength(4);
    await apply(pool);
  }, 120_000);

  afterAll(async () => { await close(); });

  it("leaves every row as it was, and gives each the venue its deal names", async () => {
    // Read again before anything below adds a row of its own.
    expect(await rows<OldRow>(`SELECT ${OLD} FROM activities WHERE body <> 'TEST ONLY' ORDER BY created_at`)).toEqual(before);
    const after = await rows<{ venue_id: string; links: number; direction: string | null; idempotency_key: string | null }>(
      `SELECT venue_id, num_nonnulls(contact_id, client_account_id, enquiry_id, event_id, booking_id) AS links, direction, idempotency_key
         FROM activities WHERE body <> 'TEST ONLY' ORDER BY created_at`,
    );
    expect(after.map((row) => row.venue_id)).toEqual([here, here, here, elsewhere]);
    // A call from before says nothing of who rang: it is not guessed.
    expect(after.map((row) => [row.links, row.direction, row.idempotency_key])).toEqual(after.map(() => [0, null, null]));
  });

  it("stores the table the Drizzle schema declares", async () => {
    const stored = await rows<{ name: string; type: string; not_null: boolean }>(
      `SELECT column_name AS name, CASE WHEN data_type = 'character varying' THEN 'varchar(' || character_maximum_length || ')' ELSE data_type END AS type,
              is_nullable = 'NO' AS not_null
         FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'activities' ORDER BY ordinal_position`,
      [fixtureSchema],
    );
    const config = getTableConfig(activities);
    expect(stored).toEqual(config.columns.map((column) => ({ name: column.name, type: column.getSQLType(), not_null: column.notNull })));
    const indexes = await rows<{ name: string }>("SELECT indexname AS name FROM pg_indexes WHERE schemaname = $1 AND tablename = 'activities'", [fixtureSchema]);
    expect(indexes.map((row) => row.name).filter((name) => name !== "activities_pkey").sort()).toEqual(config.indexes.map((index) => index.config.name).sort());
  });

  it("keeps a deal's note written without its venue, as the release before this one writes it", async () => {
    const [kept] = await rows<{ venue_id: string }>("SELECT venue_id FROM activities WHERE id = $1", [await write({ opportunity_id: otherDeal })]);
    expect(kept).toEqual({ venue_id: elsewhere });
    // The venue that is sent is the one kept; and with no deal to ask there is none to give.
    await expect(write({ contact_id: records.contacts.here })).rejects.toMatchObject({ code: "23502", column: "venue_id" });
  });

  it("refuses a note on nothing, and a link to another venue's record", async () => {
    await expect(write({ venue_id: here })).rejects.toMatchObject({ code: "23514", constraint: "activities_linked_check" });
    await expect(write({ venue_id: here, opportunity_id: otherDeal })).rejects.toMatchObject({ code: "23503", constraint: "activities_opportunity_venue_fk" });
    await expect(write({ venue_id: here, opportunity_id: deal })).resolves.toMatch(/^[0-9a-f-]{36}$/u);
    for (const [column, table, key] of LINKS) {
      await expect(write({ venue_id: here, [column]: records[table].elsewhere }), column).rejects.toMatchObject({ code: "23503", constraint: key });
      await expect(write({ venue_id: here, [column]: records[table].here }), column).resolves.toMatch(/^[0-9a-f-]{36}$/u);
    }
  });

  it("takes a direction for a call alone", async () => {
    const on = { venue_id: here, contact_id: records.contacts.here };
    await write({ ...on, type: "call", direction: "in" });
    await write({ ...on, type: "call", direction: "out" });
    await write({ ...on, type: "call" });
    for (const wrong of [{ type: "note", direction: "in" }, { type: "email", direction: "out" }, { type: "call", direction: "up" }]) {
      await expect(write({ ...on, ...wrong })).rejects.toMatchObject({ code: "23514", constraint: "activities_direction_check" });
    }
  });

  it("holds one row for one press at a venue, and leaves presses without a key alone", async () => {
    const press = randomUUID();
    await write({ venue_id: here, contact_id: records.contacts.here, idempotency_key: press });
    await expect(write({ venue_id: here, enquiry_id: records.enquiries.here, idempotency_key: press }))
      .rejects.toMatchObject({ code: "23505", constraint: "activities_idempotency_idx" });
    await write({ venue_id: elsewhere, contact_id: records.contacts.elsewhere, idempotency_key: press });
    await write({ venue_id: here, contact_id: records.contacts.here });
    await write({ venue_id: here, contact_id: records.contacts.here });
  });

  it("keeps a note when one thing it is on is deleted, refuses to lose the last, and lets a deal take its own", async () => {
    for (const [column, table] of LINKS) {
      const gone = randomUUID();
      await pool.query(`INSERT INTO ${table} VALUES ($1, $2)`, [gone, here]);
      const alsoOnTheDeal = await write({ venue_id: here, opportunity_id: deal, [column]: gone });
      await pool.query(`DELETE FROM ${table} WHERE id = $1`, [gone]);
      const [left] = await rows<Record<string, string | null>>(`SELECT venue_id, opportunity_id, ${column} FROM activities WHERE id = $1`, [alsoOnTheDeal]);
      expect(left, column).toEqual({ venue_id: here, opportunity_id: deal, [column]: null });

      const last = randomUUID();
      await pool.query(`INSERT INTO ${table} VALUES ($1, $2)`, [last, here]);
      const only = await write({ venue_id: here, [column]: last });
      await expect(pool.query(`DELETE FROM ${table} WHERE id = $1`, [last]), column).rejects.toMatchObject({ code: "23514", constraint: "activities_linked_check" });
      expect(await rows("SELECT id FROM activities WHERE id = $1", [only]), column).toHaveLength(1);
    }
    const closing = randomUUID();
    await pool.query("INSERT INTO opportunities VALUES ($1, $2, 'Closing')", [closing, here]);
    const its = await write({ venue_id: here, opportunity_id: closing, contact_id: records.contacts.here });
    await pool.query("DELETE FROM opportunities WHERE id = $1", [closing]);
    expect(await rows("SELECT id FROM activities WHERE id = $1", [its])).toEqual([]);
  });

  it("fails after five seconds behind somebody else's lock, and leaves the table as it was", async () => {
    const other = await legacyDatabase();
    const holder = await other.pool.connect();
    try {
      await other.pool.query("INSERT INTO venues VALUES ($1)", [here]);
      await other.pool.query("INSERT INTO opportunities VALUES ($1, $2, 'Ours')", [deal, here]);
      await other.pool.query("INSERT INTO activities (opportunity_id, body) VALUES ($1, 'Rang about the Saloon')", [deal]);
      await holder.query("BEGIN");
      await holder.query("UPDATE activities SET body = body");
      const started = Date.now();
      await expect(apply(other.pool)).rejects.toMatchObject({ code: "55P03" });
      expect(Date.now() - started).toBeLessThan(20_000);
      await holder.query("ROLLBACK");
      const columns = await other.pool.query("SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'activities'", [other.name]);
      expect(columns.rows).toHaveLength(6);
      // Asked again once the lock has gone, it goes through.
      await apply(other.pool);
      expect((await other.pool.query<{ venue_id: string }>("SELECT venue_id FROM activities")).rows).toEqual([{ venue_id: here }]);
    } finally {
      holder.release();
      await other.close();
    }
  }, 60_000);
});
