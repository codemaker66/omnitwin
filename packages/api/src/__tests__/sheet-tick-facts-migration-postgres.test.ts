import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hallkeeperProgress, hallkeeperUnticks } from "../db/schema.js";
import {
  event,
  openSpineDatabaseBefore,
  platformTarget,
  venue,
  type Queryable,
  type SpineDatabaseBefore,
  type SpineVenue,
} from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// The number a setup sheet's tick was pressed at, and who last took one off
// (migration *_sheet_tick_facts), on a database that holds ticks.
//
// The database is made up to the entry before the migration and filled with
// the rows the release before wrote. It then meets the migration with the real
// migrator: no tick may change, the file may be run again, and the statements
// of the release before, which goes on serving beside the new schema until
// traffic has moved, must still work word for word.
//
// The suite makes and drops a database of its own on the platform test cluster
// (openSpineDatabaseBefore); the shared platform database is only the door.
// ---------------------------------------------------------------------------

const target = platformTarget();
const TAG_END = "_sheet_tick_facts";

/** The migration, split as the migrator splits it; found by the end of its tag, never by its number. */
async function chunks(): Promise<string[]> {
  const folder = resolve(import.meta.dirname, "../../drizzle");
  const [file, ...others] = (await readdir(folder)).filter((name) => name.endsWith(`${TAG_END}.sql`));
  if (file === undefined || others.length > 0) throw new Error(`Exactly one *${TAG_END} migration is expected`);
  return (await readFile(join(folder, file), "utf8")).split("--> statement-breakpoint");
}

// The statements the release before sends for a tick, as its Drizzle writes them.
const OLD_TICK = `insert into "hallkeeper_progress" ("id", "config_id", "event_id", "row_key", "checked_by", "checked_at")
  values (default, $1, $2, $3, $4, default) on conflict ("config_id","event_id","row_key") do nothing`;
const OLD_UNTICK = `delete from "hallkeeper_progress"
  where (("hallkeeper_progress"."config_id" = $1 and "hallkeeper_progress"."event_id" = $2) and "hallkeeper_progress"."row_key" = $3)`;
const OLD_READ = `select "row_key", "checked_at" from "hallkeeper_progress"
  where ("hallkeeper_progress"."config_id" = $1 and "hallkeeper_progress"."event_id" = $2)`;

const TABLES = "furniture|Centre|Round table|0";

describe.skipIf(target === undefined)("what a setup sheet's tick was pressed at, and who took one off: the migration", () => {
  let base: SpineDatabaseBefore;
  let v: SpineVenue;
  let configId: string;
  let eventId: string;
  let ticksBefore: unknown[] = [];

  async function layout(client: Queryable): Promise<string> {
    const id = randomUUID();
    await client.query(`INSERT INTO configurations (id, venue_id, space_id, name, slug, layout_style)
      VALUES ($1, $2, $3, 'TEST ONLY plan', $4, 'custom')`, [id, v.venueId, v.rooms.hall, `plan-${id}`]);
    return id;
  }

  /** Every tick, without the column the migration adds. */
  async function ticks(): Promise<unknown[]> {
    return (await base.pool.query<{ row: unknown }>(
      "SELECT to_jsonb(p) - 'quantity' AS row FROM hallkeeper_progress p ORDER BY id")).rows.map((entry) => entry.row);
  }

  /** What the migration makes, as the database holds it. */
  async function shape(): Promise<Record<string, unknown[]>> {
    return {
      columns: (await base.pool.query(`SELECT table_name, column_name, data_type, character_maximum_length, is_nullable, column_default
        FROM information_schema.columns WHERE table_schema = 'public'
          AND (table_name = 'hallkeeper_unticks' OR (table_name = 'hallkeeper_progress' AND column_name = 'quantity'))
        ORDER BY table_name, column_name`)).rows,
      constraints: (await base.pool.query(`SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'hallkeeper_unticks'::regclass AND contype <> 'n' ORDER BY conname`)).rows,
      indexes: (await base.pool.query(`SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'hallkeeper_unticks' ORDER BY indexname`)).rows,
    };
  }

  beforeAll(async () => {
    base = await openSpineDatabaseBefore("sheet_tick_facts", TAG_END);
    v = await venue(base.pool, "sheet ticks");
    configId = await layout(base.pool);
    eventId = await event(base.pool, v.venueId, "TEST ONLY dinner");
    // Ticks as the release before wrote them: with their event, and with none.
    for (const [scope, row] of [[eventId, TABLES], [eventId, "dress|Centre|Tablecloth|1"], [null, TABLES]] as const) {
      await base.pool.query(OLD_TICK, [configId, scope, row, v.admin.id]);
    }
    ticksBefore = await ticks();
    await base.migrateToHead();
  }, 180_000);
  afterAll(async () => { await base?.close(); }, 120_000);

  it("leaves every tick as it was, with no number: it counts as set whatever the row says now", async () => {
    expect(ticksBefore).toHaveLength(3);
    expect(await ticks()).toEqual(ticksBefore);
    expect((await base.pool.query("SELECT DISTINCT quantity FROM hallkeeper_progress")).rows).toEqual([{ quantity: null }]);
    expect((await base.pool.query("SELECT count(*)::int AS count FROM hallkeeper_unticks")).rows).toEqual([{ count: 0 }]);
  });

  it("holds the column and the table the Drizzle model declares", async () => {
    expect(await shape()).toEqual({
      columns: [
        { table_name: "hallkeeper_progress", column_name: "quantity", data_type: "integer", character_maximum_length: null, is_nullable: "YES", column_default: null },
        { table_name: "hallkeeper_unticks", column_name: "config_id", data_type: "uuid", character_maximum_length: null, is_nullable: "NO", column_default: null },
        { table_name: "hallkeeper_unticks", column_name: "event_id", data_type: "uuid", character_maximum_length: null, is_nullable: "YES", column_default: null },
        { table_name: "hallkeeper_unticks", column_name: "id", data_type: "uuid", character_maximum_length: null, is_nullable: "NO", column_default: "gen_random_uuid()" },
        { table_name: "hallkeeper_unticks", column_name: "recorded_at", data_type: "timestamp with time zone", character_maximum_length: null, is_nullable: "NO", column_default: "now()" },
        { table_name: "hallkeeper_unticks", column_name: "row_key", data_type: "character varying", character_maximum_length: 300, is_nullable: "NO", column_default: null },
        { table_name: "hallkeeper_unticks", column_name: "unticked_at", data_type: "timestamp with time zone", character_maximum_length: null, is_nullable: "NO", column_default: null },
        { table_name: "hallkeeper_unticks", column_name: "unticked_by", data_type: "uuid", character_maximum_length: null, is_nullable: "YES", column_default: null },
      ],
      constraints: [
        { conname: "hallkeeper_unticks_config_event_row_unique", definition: "UNIQUE NULLS NOT DISTINCT (config_id, event_id, row_key)" },
        { conname: "hallkeeper_unticks_config_id_fkey", definition: "FOREIGN KEY (config_id) REFERENCES configurations(id) ON DELETE CASCADE" },
        { conname: "hallkeeper_unticks_event_id_fkey", definition: "FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE" },
        { conname: "hallkeeper_unticks_pkey", definition: "PRIMARY KEY (id)" },
        { conname: "hallkeeper_unticks_unticked_by_fkey", definition: "FOREIGN KEY (unticked_by) REFERENCES users(id) ON DELETE SET NULL" },
      ],
      indexes: [
        { indexname: "hallkeeper_unticks_config_event_row_unique" },
        { indexname: "hallkeeper_unticks_event_idx" },
        { indexname: "hallkeeper_unticks_pkey" },
      ],
    });
    const model = getTableConfig(hallkeeperUnticks);
    expect(model.columns.map((column) => [column.name, column.getSQLType(), column.notNull]).sort()).toEqual([
      ["config_id", "uuid", true], ["event_id", "uuid", false], ["id", "uuid", true], ["recorded_at", "timestamp with time zone", true],
      ["row_key", "varchar(300)", true], ["unticked_at", "timestamp with time zone", true], ["unticked_by", "uuid", false],
    ]);
    expect(model.uniqueConstraints.map((unique) => [unique.name, unique.nullsNotDistinct])).toEqual([["hallkeeper_unticks_config_event_row_unique", true]]);
    expect(model.indexes.map((index) => index.config.name)).toEqual(["hallkeeper_unticks_event_idx"]);
    expect(model.foreignKeys.map((key) => key.onDelete).sort()).toEqual(["cascade", "cascade", "set null"]);
    const quantity = getTableConfig(hallkeeperProgress).columns.find((column) => column.name === "quantity");
    expect([quantity?.getSQLType(), quantity?.notNull]).toEqual(["integer", false]);
  });

  it("runs a second time over itself and changes nothing", async () => {
    const [once, rows] = [await shape(), await ticks()];
    const client = await base.pool.connect();
    try {
      await client.query("BEGIN");
      const limit = async (): Promise<string> =>
        (await client.query<{ value: string }>("SELECT current_setting('lock_timeout') AS value")).rows[0]?.value ?? "";
      const sessionLimit = await limit();
      for (const chunk of await chunks()) await client.query(chunk);
      // The ten seconds are the file's own: what runs after it waits as before.
      expect(await limit()).toBe(sessionLimit);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    expect(await shape()).toEqual(once);
    expect(await ticks()).toEqual(rows);
  });

  it("takes the event, the layout and the accounts before the ticks, so that reads of them go on and no writer waits on it both ways", async () => {
    const client = await base.pool.connect();
    const named = ["configurations", "events", "hallkeeper_progress", "users"];
    try {
      // The strongest mode this connection holds on each of the four, when it is stronger than a writer's own.
      const held = async (): Promise<Record<string, string>> => Object.fromEntries((await client.query<{ name: string; mode: string }>(
        `SELECT c.relname AS name, l.mode FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
          WHERE l.pid = pg_backend_pid() AND l.locktype = 'relation' AND l.granted AND c.relname = ANY($1)
            AND l.mode IN ('ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock') ORDER BY 1`, [named])).rows.map((row): [string, string] => [row.name, row.mode]));
      await client.query("BEGIN");
      const steps: Record<string, string>[] = [];
      for (const chunk of await chunks()) {
        await client.query(chunk);
        const now = await held();
        if (JSON.stringify(now) !== JSON.stringify(steps.at(-1) ?? {})) steps.push(now);
      }
      const three = { configurations: "ShareRowExclusiveLock", events: "ShareRowExclusiveLock", users: "ShareRowExclusiveLock" };
      expect(steps).toEqual([three, { ...three, hallkeeper_progress: "AccessExclusiveLock" }]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("runs beside the API of the release before: its tick, its tick again, its read and its untick work as they did", async () => {
    const plan = await layout(base.pool);
    expect((await base.pool.query(OLD_TICK, [plan, eventId, TABLES, v.admin.id])).rowCount).toBe(1);
    expect((await base.pool.query(OLD_TICK, [plan, eventId, TABLES, v.admin.id])).rowCount).toBe(0);
    expect((await base.pool.query<{ row_key: string }>(OLD_READ, [plan, eventId])).rows.map((row) => row.row_key)).toEqual([TABLES]);
    expect((await base.pool.query("SELECT quantity FROM hallkeeper_progress WHERE config_id = $1", [plan])).rows).toEqual([{ quantity: null }]);
    // Over a tick with a number it does what it did over any tick: nothing, and it takes it off when asked.
    await base.pool.query("UPDATE hallkeeper_progress SET quantity = 2 WHERE config_id = $1", [plan]);
    expect((await base.pool.query(OLD_TICK, [plan, eventId, TABLES, v.admin.id])).rowCount).toBe(0);
    expect((await base.pool.query("SELECT quantity FROM hallkeeper_progress WHERE config_id = $1", [plan])).rows).toEqual([{ quantity: 2 }]);
    expect((await base.pool.query(OLD_UNTICK, [plan, eventId, TABLES])).rowCount).toBe(1);
    expect((await base.pool.query("SELECT count(*)::int AS count FROM hallkeeper_unticks WHERE config_id = $1", [plan])).rows).toEqual([{ count: 0 }]);
  });

  it("keeps one untick for each row in each place, the eventless one included, and lets it go with its event, its layout and nothing else", async () => {
    const plan = await layout(base.pool);
    const dinner = await event(base.pool, v.venueId, "TEST ONLY second dinner");
    const [by] = (await base.pool.query<{ id: string }>(
      "INSERT INTO users (email, name, role, venue_id) VALUES ($1, 'Fixture porter', 'hallkeeper', $2) RETURNING id", [`${randomUUID()}@sheet.invalid`, v.venueId])).rows;
    if (by === undefined) throw new Error("The fixture wrote no account");
    const untick = (scope: string | null): Promise<unknown> => base.pool.query(
      "INSERT INTO hallkeeper_unticks (config_id, event_id, row_key, unticked_by, unticked_at) VALUES ($1, $2, $3, $4, now())", [plan, scope, TABLES, by.id]);
    await untick(dinner);
    await untick(null);
    for (const scope of [dinner, null]) {
      await expect(untick(scope), String(scope)).rejects.toMatchObject({ code: "23505", constraint: "hallkeeper_unticks_config_event_row_unique" });
    }
    const left = async (): Promise<unknown[]> => (await base.pool.query<{ event_id: string | null; unticked_by: string | null }>(
      "SELECT event_id, unticked_by FROM hallkeeper_unticks WHERE config_id = $1 ORDER BY event_id NULLS LAST", [plan])).rows;
    // An account taken away leaves when it was, and no longer who.
    await base.pool.query("DELETE FROM users WHERE id = $1", [by.id]);
    expect(await left()).toEqual([{ event_id: dinner, unticked_by: null }, { event_id: null, unticked_by: null }]);
    await base.pool.query("DELETE FROM events WHERE id = $1", [dinner]);
    expect(await left()).toEqual([{ event_id: null, unticked_by: null }]);
    await base.pool.query("DELETE FROM configurations WHERE id = $1", [plan]);
    expect(await left()).toEqual([]);
  });
});
