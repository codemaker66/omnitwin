import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SQL } from "drizzle-orm";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { events } from "../db/schema.js";
import {
  openSpineDatabase,
  openSpineDatabaseBefore,
  platformTarget,
  venue as venueIn,
  type SpineDatabase,
} from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// What an event was made for (migration *_event_made_for): events gain
// made_for_kind and made_for_id, null together, the kind one of three, with a
// partial index on the id and no key. The migration locks events alone,
// first, in ACCESS EXCLUSIVE, and holds that to the end of the migrate run;
// no other table is locked more strongly than ROW EXCLUSIVE, and no row is
// written. These cases read that from pg_locks on a database with rows, pin
// the columns, the check and the index against the Drizzle model, and run the
// file again over itself.
//
// Each suite makes and drops a database of its own on the platform test
// cluster (openSpineDatabase); the shared platform database is only the door.
// ---------------------------------------------------------------------------

const target = platformTarget();
const TAG_END = "_event_made_for";

/** The migration, split as the migrator splits it; found by the end of its tag, never by its number. */
async function madeForChunks(): Promise<string[]> {
  const folder = resolve(import.meta.dirname, "../../drizzle");
  const [file, ...others] = (await readdir(folder)).filter((name) => name.endsWith(`${TAG_END}.sql`));
  if (file === undefined || others.length > 0) throw new Error(`Exactly one *${TAG_END} migration is expected`);
  return (await readFile(join(folder, file), "utf8")).split("--> statement-breakpoint");
}

// Every lock mode stronger than ROW EXCLUSIVE, weakest first, as pg_locks names them.
const STRONGER_THAN_ROW_EXCLUSIVE = ["ShareUpdateExclusiveLock", "ShareLock", "ShareRowExclusiveLock", "ExclusiveLock", "AccessExclusiveLock"];

describe.skipIf(target === undefined)("what an event was made for: the migration's locks on the tables it found", () => {
  it("locks events alone, ACCESS EXCLUSIVE, from its LOCK statement to the end, and no other table more strongly than ROW EXCLUSIVE", async () => {
    const before = await openSpineDatabaseBefore("made_for_locks", TAG_END);
    const client = await before.pool.connect();
    let open = false;
    try {
      const v = await venueIn(client, "made for locks");
      await client.query(`INSERT INTO events (venue_id, name, status) SELECT $1, 'TEST ONLY event ' || g, 'draft'
        FROM generate_series(1, 2000) g`, [v.venueId]);
      const found = new Map((await client.query<{ oid: string; name: string }>(`SELECT c.oid::text AS oid, c.relname AS name
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`))
        .rows.map((row): [string, string] => [row.oid, row.name]));
      // The strongest mode this connection holds on each table it found, when stronger than ROW EXCLUSIVE.
      const strongest = async (): Promise<Record<string, string>> => {
        const held: Record<string, string> = {};
        for (const row of (await client.query<{ oid: string; mode: string }>(`SELECT l.relation::text AS oid, l.mode
          FROM pg_locks l WHERE l.pid = pg_backend_pid() AND l.locktype = 'relation' AND l.granted`)).rows) {
          const name = found.get(row.oid);
          const rank = STRONGER_THAN_ROW_EXCLUSIVE.indexOf(row.mode);
          if (name === undefined || rank < 0) continue;
          const now = held[name];
          if (now === undefined || STRONGER_THAN_ROW_EXCLUSIVE.indexOf(now) < rank) held[name] = row.mode;
        }
        return held;
      };
      const chunks = await madeForChunks();
      const firstLock = chunks.findIndex((chunk) => /^\s*LOCK TABLE/mu.test(chunk));
      // The session's lock limit, which the file sets for itself before its LOCK and puts back at its end.
      const limit = async (): Promise<string> =>
        (await client.query<{ value: string }>("SELECT current_setting('lock_timeout') AS value")).rows[0]?.value ?? "";
      const sessionLimit = await limit();
      let limitAtTheLock: string | null = null;
      await client.query("BEGIN");
      open = true;
      let beforeTheLock: Record<string, string> | null = null;
      let afterTheLock: Record<string, string> | null = null;
      for (const [index, chunk] of chunks.entries()) {
        if (index === firstLock) {
          beforeTheLock = await strongest();
          limitAtTheLock = await limit();
        }
        await client.query(chunk);
        if (index === firstLock) afterTheLock = await strongest();
      }
      const atTheEnd = await strongest();
      const limitAtTheEnd = await limit();
      const written = (await client.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM events WHERE made_for_kind IS NOT NULL OR made_for_id IS NOT NULL")).rows;
      await client.query("ROLLBACK");
      open = false;
      // Nothing is held before its LOCK statement (the lock limit's SET takes none), events alone after it, and
      // the same at the end, after the check's scan and the index's build: no later statement takes a new lock.
      expect(beforeTheLock).toEqual({});
      expect(afterTheLock).toEqual({ events: "AccessExclusiveLock" });
      expect(atTheEnd).toEqual({ events: "AccessExclusiveLock" });
      expect(written).toEqual([{ count: 0 }]);
      // Its LOCK waits five seconds at most, and the session's own limit is back by the file's end.
      expect(sessionLimit).not.toBe("5s");
      expect(limitAtTheLock).toBe("5s");
      expect(limitAtTheEnd).toBe(sessionLimit);
    } finally {
      if (open) await client.query("ROLLBACK");
      client.release();
      await before.close();
    }
  }, 180_000);
});

describe.skipIf(target === undefined)("what an event was made for: the columns, the check and the index", () => {
  let spine: SpineDatabase;
  let pool: Pool;

  beforeAll(async () => {
    spine = await openSpineDatabase("made_for_schema");
    pool = spine.pool;
  }, 180_000);
  afterAll(async () => { await spine?.close(); }, 120_000);

  /** What the migration puts on events, as the database holds it. */
  async function shape(): Promise<Record<string, unknown[]>> {
    return {
      columns: (await pool.query(`SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
        FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'events'
          AND column_name IN ('made_for_kind', 'made_for_id') ORDER BY 1`)).rows,
      checks: (await pool.query(`SELECT conname, convalidated, pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'events'::regclass AND conname = 'events_made_for_check'`)).rows,
      keys: (await pool.query(`SELECT conname FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
        WHERE c.conrelid = 'events'::regclass AND c.contype = 'f' AND a.attname IN ('made_for_kind', 'made_for_id')`)).rows,
      indexes: (await pool.query(`SELECT indexname, indexdef FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'events' AND indexname = 'events_made_for_idx'`)).rows,
    };
  }

  it("holds the two columns, the check and the partial index the Drizzle model declares, and no key", async () => {
    const model = getTableConfig(events);
    const column = (name: string) => model.columns.find((candidate) => candidate.name === name);
    expect({ kind: column("made_for_kind")?.getSQLType(), kindNotNull: column("made_for_kind")?.notNull,
      id: column("made_for_id")?.getSQLType(), idNotNull: column("made_for_id")?.notNull })
      .toEqual({ kind: "varchar(20)", kindNotNull: false, id: "uuid", idNotNull: false });
    expect(model.checks.map((check) => check.name)).toContain("events_made_for_check");
    expect(model.indexes.map((index) => index.config.name)).toContain("events_made_for_idx");
    expect(model.foreignKeys.flatMap((key) => key.reference().columns.map((c) => c.name))).not.toContain("made_for_id");

    expect(await shape()).toEqual({
      columns: [
        { column_name: "made_for_id", data_type: "uuid", character_maximum_length: null, is_nullable: "YES", column_default: null },
        { column_name: "made_for_kind", data_type: "character varying", character_maximum_length: 20, is_nullable: "YES", column_default: null },
      ],
      checks: [{
        conname: "events_made_for_check", convalidated: true,
        definition: "CHECK ((((made_for_kind IS NULL) = (made_for_id IS NULL)) AND ((made_for_kind IS NULL) OR ((made_for_kind)::text = ANY ((ARRAY['enquiry'::character varying, 'opportunity'::character varying, 'proposal'::character varying])::text[])))))",
      }],
      keys: [],
      indexes: [{
        indexname: "events_made_for_idx",
        indexdef: "CREATE INDEX events_made_for_idx ON public.events USING btree (made_for_id) WHERE (made_for_id IS NOT NULL)",
      }],
    });

    // The model's CHECK and partial index by definition, not only by name: each is put on a scratch table and read
    // back as PostgreSQL writes it, beside the migration's own.
    const dialect = new PgDialect();
    const rendered = (value: SQL | undefined): string => (value === undefined ? "" : dialect.sqlToQuery(value).sql.replaceAll('"events".', ""));
    const modelCheck = model.checks.find((check) => check.name === "events_made_for_check");
    const modelIndex = model.indexes.find((index) => index.config.name === "events_made_for_idx");
    expect(modelIndex?.config.columns.map((column) => ("name" in column ? column.name : null))).toEqual(["made_for_id"]);
    const where = rendered(modelIndex?.config.where);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`CREATE TEMP TABLE made_for_model (made_for_kind varchar(20), made_for_id uuid,
        CONSTRAINT made_for_model_check CHECK (${rendered(modelCheck?.value)}))`);
      await client.query(`CREATE INDEX made_for_model_idx ON made_for_model (made_for_id)${where === "" ? "" : ` WHERE ${where}`}`);
      const checkOf = async (name: string): Promise<readonly string[]> => (await client.query<{ definition: string }>(
        "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = $1", [name])).rows.map((row) => row.definition);
      // An index's definition from its method on: the names before it are the table's and the index's own.
      const indexOf = async (name: string): Promise<readonly string[]> => (await client.query<{ definition: string }>(
        `SELECT pg_get_indexdef(i.indexrelid) AS definition FROM pg_index AS i JOIN pg_class AS c ON c.oid = i.indexrelid
          WHERE c.relname = $1`, [name])).rows.map((row) => row.definition.slice(row.definition.indexOf(" USING ")));
      expect(await checkOf("made_for_model_check")).toEqual(await checkOf("events_made_for_check"));
      expect(await indexOf("made_for_model_idx")).toEqual(await indexOf("events_made_for_idx"));
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("refuses a kind without an id, an id without a kind and a kind it does not know; takes both or neither", async () => {
    const v = await venueIn(pool, "made for check");
    const insert = (kind: string | null, id: string | null) => pool.query(
      "INSERT INTO events (venue_id, name, status, made_for_kind, made_for_id) VALUES ($1, 'TEST ONLY check', 'draft', $2, $3)",
      [v.venueId, kind, id]);
    const someId = "00000000-0000-4000-8000-0000000000aa";
    for (const [kind, id] of [["enquiry", null], [null, someId], ["booking", someId]] as const) {
      await expect(insert(kind, id), `${String(kind)} ${String(id)}`).rejects.toMatchObject({ code: "23514", constraint: "events_made_for_check" });
    }
    for (const [kind, id] of [[null, null], ["enquiry", someId], ["opportunity", someId], ["proposal", someId]] as const) {
      await expect(insert(kind, id), `${String(kind)} ${String(id)}`).resolves.toMatchObject({ rowCount: 1 });
    }
  });

  it("run again over a database that has it, changes nothing", async () => {
    const once = await shape();
    const chunks = await madeForChunks();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const chunk of chunks) await client.query(chunk);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    expect(await shape()).toEqual(once);
  });
});
