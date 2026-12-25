import Fastify, { type FastifyInstance } from "fastify";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { is, SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, PgDialect, type Index } from "drizzle-orm/pg-core";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import * as schema from "../db/schema.js";
import { clientRoutes } from "../routes/clients.js";
import { configurationRoutes } from "../routes/configurations.js";
import { extractTargetConstraintNames, extractTargetIndexNames, extractTargetTableNames } from "../scripts/verify-migration-tail-readiness.js";
import {
  openSpineDatabase,
  openSpineDatabaseBefore,
  platformTarget,
  venue as venueIn,
  type SpineDatabase,
  type SpineVenue,
} from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// The indexes for finding a person (migration *_client_search_indexes): four
// look-ups that read a whole table for each person asked about, and eight word
// indexes on what a person is searched by.
//
// The real routes are asked over tables of a few thousand rows, and each
// statement they sent is run again under EXPLAIN ANALYZE to count the rows it
// read: with the four look-ups less than one whole table, without any of them
// at least that. What the search itself reads turns on how it asks, which is
// its own suite's to hold; here its answers stay the same. No clock is read.
// Each suite makes and drops a database of its own.
// ---------------------------------------------------------------------------

const target = platformTarget();
const TAG_END = "_client_search_indexes";
const FOLDER = resolve(import.meta.dirname, "../../drizzle");

const LOOKUPS = ["configurations_user_idx", "enquiries_guest_email_idx", "opportunities_primary_contact_idx", "guest_leads_converted_user_idx"];
const WORDS = [
  "users_search_trgm_idx", "guest_leads_search_trgm_idx", "contacts_search_trgm_idx", "contact_points_value_trgm_idx",
  "client_accounts_name_trgm_idx", "configurations_name_trgm_idx", "opportunities_title_trgm_idx", "proposals_title_trgm_idx",
];
const TABLES = [
  schema.users, schema.configurations, schema.enquiries, schema.guestLeads, schema.contacts, schema.contactPoints,
  schema.clientAccounts, schema.opportunities, schema.proposals,
];
const TABLE_NAMES = TABLES.map((table) => getTableConfig(table).name);

/** The migration, found by the end of its tag, never by its number. */
async function migration(): Promise<{ readonly tag: string; readonly sql: string }> {
  const [file, ...others] = (await readdir(FOLDER)).filter((name) => name.endsWith(`${TAG_END}.sql`));
  if (file === undefined || others.length > 0) throw new Error(`Exactly one *${TAG_END} migration is expected`);
  return { tag: file.slice(0, -".sql".length), sql: await readFile(join(FOLDER, file), "utf8") };
}

interface ModelIndex {
  readonly table: string;
  readonly name: string;
  readonly method: string;
  /** Each column or expression as SQL, and the operator class after it. */
  readonly parts: readonly { readonly expression: string; readonly opClass: string }[];
  readonly where: string;
}

/** One of the migration's indexes as the Drizzle schema declares it. */
function modelIndex(table: string, index: Index): ModelIndex {
  const dialect = new PgDialect();
  const written = (value: SQL): string => dialect.sqlToQuery(value).sql.replaceAll(`"${table}".`, "");
  const { name = "", method = "btree", columns, where } = index.config;
  return {
    table, name, method, where: where === undefined ? "" : written(where),
    parts: columns.map((column) => {
      if (is(column, SQL)) {
        const text = written(column);
        const opClass = text.endsWith(" gin_trgm_ops") ? "gin_trgm_ops" : "";
        return { expression: opClass === "" ? text : text.slice(0, -opClass.length - 1), opClass };
      }
      if (!("name" in column) || column.name === undefined) throw new Error(`${name} has a column with no name`);
      return { expression: `"${column.name}"`, opClass: column.indexConfig?.opClass ?? "" };
    }),
  };
}

const MODEL: readonly ModelIndex[] = TABLES.flatMap((table) => {
  const { name, indexes } = getTableConfig(table);
  return indexes.filter((index) => [...LOOKUPS, ...WORDS].includes(index.config.name ?? "")).map((index) => modelIndex(name, index));
});

describe("the client search's indexes: the migration", () => {
  it("creates the twelve indexes the Drizzle schema declares and nothing else, and can be run again", async () => {
    const { sql } = await migration();
    expect(extractTargetTableNames([{ sql }])).toEqual([]);
    expect(extractTargetConstraintNames([{ sql }])).toEqual([]);
    expect([...extractTargetIndexNames([{ sql }])].sort()).toEqual([...LOOKUPS, ...WORDS].sort());
    expect(MODEL.map((index) => index.name).sort()).toEqual([...LOOKUPS, ...WORDS].sort());
    const statements = sql.replace(/--[^\n]*/gu, "");
    expect(statements.match(/CREATE INDEX IF NOT EXISTS/gu)).toHaveLength(12);
    // Drizzle runs pending migrations in one transaction, which CONCURRENTLY cannot join.
    expect(statements).not.toMatch(/\b(DROP|ALTER|DELETE|UPDATE|INSERT|TRUNCATE|CONCURRENTLY)\b/iu);
  });

  it("stands in the journal after the entry before it, with a later timestamp", async () => {
    const { tag } = await migration();
    const { entries } = z.object({ entries: z.array(z.object({ idx: z.number(), when: z.number(), tag: z.string() })) })
      .parse(JSON.parse(await readFile(join(FOLDER, "meta/_journal.json"), "utf8")));
    const at = entries.findIndex((entry) => entry.tag === tag);
    expect(at).toBeGreaterThan(0);
    expect(entries[at]?.idx).toBe((entries[at - 1]?.idx ?? Number.NaN) + 1);
    expect(entries[at]?.when).toBeGreaterThan(entries[at - 1]?.when ?? Number.POSITIVE_INFINITY);
  });
});

describe.skipIf(target === undefined)("the client search's indexes: the migration's locks", () => {
  it("holds SHARE, which lets every read go on, on its nine tables and nothing stronger on any, and waits five seconds at most for each", async () => {
    const before = await openSpineDatabaseBefore("client_search_locks", TAG_END);
    const client = await before.pool.connect();
    let open = false;
    try {
      const held = async (): Promise<Record<string, string[]>> => {
        const rows = (await client.query<{ name: string; mode: string }>(`SELECT c.relname AS name, l.mode FROM pg_locks l
          JOIN pg_class c ON c.oid = l.relation JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE l.pid = pg_backend_pid() AND l.granted AND n.nspname = 'public' AND c.relkind IN ('r', 'p')
            AND l.mode NOT IN ('AccessShareLock', 'RowShareLock', 'RowExclusiveLock') ORDER BY 1, 2`)).rows;
        const modes: Record<string, string[]> = {};
        for (const row of rows) modes[row.name] = [...(modes[row.name] ?? []), row.mode];
        return modes;
      };
      const limit = async (): Promise<string> =>
        (await client.query<{ value: string }>("SELECT current_setting('lock_timeout') AS value")).rows[0]?.value ?? "";
      const chunks = (await migration()).sql.split("--> statement-breakpoint");
      const locks = chunks.findIndex((chunk) => /^\s*LOCK TABLE/mu.test(chunk));
      const sessionLimit = await limit();
      const shares = Object.fromEntries(TABLE_NAMES.map((name) => [name, ["ShareLock"]]));

      await client.query("BEGIN");
      open = true;
      for (const chunk of chunks.slice(0, locks)) await client.query(chunk);
      expect(await held()).toEqual({});
      expect(await limit()).toBe("5s");
      await client.query(chunks[locks] ?? "");
      expect(await held()).toEqual(shares);
      for (const chunk of chunks.slice(locks + 1)) await client.query(chunk);
      expect(await held()).toEqual(shares);
      expect(sessionLimit).not.toBe("5s");
      expect(await limit()).toBe(sessionLimit);

      // Stopped before it commits, it leaves nothing behind; the migrator then makes all twelve.
      await client.query("ROLLBACK");
      open = false;
      const made = async (): Promise<number> => (await client.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1)", [[...LOOKUPS, ...WORDS]])).rows[0]?.count ?? -1;
      expect(await made()).toBe(0);
      await before.migrateToHead();
      expect(await made()).toBe(12);
      await client.query("BEGIN");
      open = true;
      for (const chunk of chunks) await client.query(chunk);
      await client.query("COMMIT");
      open = false;
      expect(await made()).toBe(12);
    } finally {
      if (open) await client.query("ROLLBACK");
      client.release();
      await before.close();
    }
  }, 180_000);
});

const PlanSchema: z.ZodType<PlanNode> = z.lazy(() => z.object({
  "Relation Name": z.string().optional(),
  "Actual Rows": z.number(),
  "Actual Loops": z.number(),
  "Rows Removed by Filter": z.number().optional(),
  "Rows Removed by Index Recheck": z.number().optional(),
  Plans: z.array(PlanSchema).optional(),
}));

/** One node of a plan from EXPLAIN (ANALYZE, FORMAT JSON). */
interface PlanNode {
  readonly "Relation Name"?: string | undefined;
  readonly "Actual Rows": number;
  readonly "Actual Loops": number;
  readonly "Rows Removed by Filter"?: number | undefined;
  readonly "Rows Removed by Index Recheck"?: number | undefined;
  readonly Plans?: readonly PlanNode[] | undefined;
}

describe.skipIf(target === undefined)("the client search's indexes: what they save", () => {
  /** Rows in each looked-up table that have nothing to do with the person asked about. */
  const OTHERS = 3000;
  const GUESTS = 10;

  let spine: SpineDatabase;
  let pool: Pool;
  let server: FastifyInstance;
  let mine: SpineVenue;
  let person: { readonly user: string; readonly contact: string; readonly lead: string };
  let sent: { readonly query: string; readonly params: readonly unknown[] }[] = [];

  beforeAll(async () => {
    spine = await openSpineDatabase("client_search_indexes");
    pool = spine.pool;
    mine = await venueIn(pool, "client search indexes");
    const theirs = await venueIn(pool, "client search indexes, another venue");
    const id = async (text: string, values: readonly unknown[]): Promise<string> => {
      const [row] = (await pool.query<{ id: string }>(text, [...values])).rows;
      if (row === undefined) throw new Error("The fixture wrote no row");
      return row.id;
    };

    // Other people's rows: layouts, people and deals of this venue, enquiries of another, and guest leads, which name no venue.
    await pool.query("INSERT INTO users (email, name, role) SELECT 'other-' || g || '@lookups.invalid', 'Other person ' || g, 'client' FROM generate_series(1, 300) g");
    await pool.query(`INSERT INTO configurations (venue_id, space_id, user_id, name, layout_style)
      SELECT $1, $2, u.id, 'Other layout ' || g, 'dinner-rounds' FROM generate_series(1, $3::int) g
      JOIN users u ON u.email = 'other-' || (1 + g % 300) || '@lookups.invalid'`, [mine.venueId, mine.rooms.hall, OTHERS]);
    await pool.query(`INSERT INTO enquiries (venue_id, space_id, state, name, email, guest_name, guest_email)
      SELECT $1, $2, 'submitted', 'Other guest ' || g, 'guest-' || g || '@lookups.invalid', 'Other guest ' || g, 'guest-' || g || '@lookups.invalid'
      FROM generate_series(1, $3::int) g`, [theirs.venueId, theirs.rooms.hall, OTHERS]);
    await pool.query(`INSERT INTO guest_leads (email, name, converted_to_user_id)
      SELECT 'guest-' || g || '@lookups.invalid', 'Other guest ' || g, u.id FROM generate_series(1, $1::int) g
      JOIN users u ON u.email = 'other-' || (1 + g % 300) || '@lookups.invalid'`, [OTHERS]);
    await pool.query(`WITH people AS (INSERT INTO contacts (venue_id, name) SELECT $1, 'Other person ' || g FROM generate_series(1, $2::int) g RETURNING id)
      INSERT INTO opportunities (venue_id, title, primary_contact_id) SELECT $1, 'Other dinner', id FROM people`, [mine.venueId, OTHERS]);

    // Guests of this venue whose lead was written again after its first enquiry, so whose it is turns on their address.
    await pool.query(`INSERT INTO enquiries (venue_id, space_id, state, name, email, guest_name, guest_email, preferred_date, created_at)
      SELECT $1, $2, 'submitted', 'Guest Henderson ' || g, 'henderson-' || g || '@lookups.invalid', 'Guest Henderson ' || g,
        'henderson-' || g || '@lookups.invalid', current_date + 30 + g, now() - g * interval '1 minute'
      FROM generate_series(1, $3::int) g`, [mine.venueId, mine.rooms.hall, GUESTS]);
    await pool.query(`INSERT INTO guest_leads (email, name, first_enquiry_id, created_at, updated_at)
      SELECT guest_email, guest_name, id, now() - interval '2 days', now() - interval '1 day' FROM enquiries WHERE venue_id = $1`, [mine.venueId]);

    // One person with a layout, an enquiry, a lead that became their account, and a deal.
    const user = await id("INSERT INTO users (email, name, role, phone) VALUES ('morag@lookups.invalid', 'Morag Henderson', 'client', '+44 141 496 0123') RETURNING id", []);
    const contact = await id("INSERT INTO contacts (venue_id, name, email) VALUES ($1, 'Morag Henderson', 'morag@lookups.invalid') RETURNING id", [mine.venueId]);
    const enquiry = await id(`INSERT INTO enquiries (venue_id, space_id, state, name, email, guest_name, guest_email, user_id, contact_id)
      VALUES ($1, $2, 'submitted', 'Morag Henderson', 'morag@lookups.invalid', 'Morag Henderson', 'morag@lookups.invalid', $3, $4) RETURNING id`,
    [mine.venueId, mine.rooms.hall, user, contact]);
    const lead = await id(`INSERT INTO guest_leads (email, name, first_enquiry_id, converted_to_user_id, created_at, updated_at)
      VALUES ('morag@lookups.invalid', 'Morag Henderson', $1, $2, now() - interval '2 days', now() - interval '1 day') RETURNING id`, [enquiry, user]);
    await pool.query("INSERT INTO configurations (venue_id, space_id, user_id, name, layout_style) VALUES ($1, $2, $3, 'Henderson wedding', 'dinner-rounds')",
      [mine.venueId, mine.rooms.hall, user]);
    await pool.query("INSERT INTO opportunities (venue_id, title, primary_contact_id) VALUES ($1, 'Henderson wedding', $2)", [mine.venueId, contact]);
    person = { user, contact, lead };
    await pool.query("ANALYZE");

    const db = drizzle(pool, { schema, logger: { logQuery: (query, params) => { sent.push({ query, params }); } } });
    server = Fastify();
    await server.register(clientRoutes, { db, prefix: "/clients" });
    await server.register(configurationRoutes, { db, prefix: "/configurations" });
    await server.ready();
  }, 180_000);
  afterAll(async () => { await server?.close(); await spine?.close(); }, 120_000);

  /** The answer to one address, and how many rows of each table its statements read. */
  async function ask(url: string, as: { readonly id: string; readonly role: string; readonly venueId: string | null }): Promise<{ body: string; read: Record<string, number> }> {
    sent = [];
    const response = await server.inject({
      method: "GET", url, headers: { authorization: `Bearer ${JSON.stringify({ email: "asks@lookups.invalid", platformRole: "none", ...as })}` },
    });
    expect(response.statusCode, `${url}: ${response.body}`).toBe(200);
    const statements = sent.filter(({ query }) => /^\s*(select|with)\b/iu.test(query));
    expect(statements.length, url).toBeGreaterThan(0);
    const read: Record<string, number> = {};
    const count = (node: PlanNode): void => {
      const table = node["Relation Name"];
      if (table !== undefined) {
        const rows = node["Actual Rows"] + (node["Rows Removed by Filter"] ?? 0) + (node["Rows Removed by Index Recheck"] ?? 0);
        read[table] = (read[table] ?? 0) + rows * node["Actual Loops"];
      }
      for (const child of node.Plans ?? []) count(child);
    };
    for (const { query, params } of statements) {
      const [row] = (await pool.query<{ "QUERY PLAN": unknown }>(`EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) ${query}`, [...params])).rows;
      for (const { Plan } of z.array(z.object({ Plan: PlanSchema })).parse(row?.["QUERY PLAN"])) count(Plan);
    }
    return { body: response.body, read };
  }

  it("each are the Drizzle schema's own, and the word indexes answer what a person's words and digits are searched with", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // The scratch tables below are empty, so a plan is asked what it can do and not what it would rather do.
      await client.query("SET LOCAL enable_seqscan = off");
      const definition = async (name: string): Promise<string | undefined> =>
        (await client.query<{ text: string }>("SELECT pg_get_indexdef($1::regclass) AS text", [name])).rows[0]?.text.split(" USING ")[1];
      for (const { table, name, method, parts, where } of MODEL) {
        // The index as the schema has it, alone on an empty copy of its table: the same columns, expressions, operator classes and rows.
        await client.query(`CREATE TEMP TABLE "copy_${name}" (LIKE "${table}")`);
        await client.query(`CREATE INDEX "model_${name}" ON "copy_${name}" USING ${method}
          (${parts.map((part) => `${part.expression} ${part.opClass}`).join(", ")})${where === "" ? "" : ` WHERE ${where}`}`);
        expect(await definition(name), name).toBe(await definition(`model_${name}`));
        if (!WORDS.includes(name)) continue;
        for (const { expression } of parts) {
          for (const asked of [`${expression} ILIKE '%hender%'`, `${expression} LIKE '%1414960%'`, `'hender'::text <% ${expression}`]) {
            const [row] = (await client.query<{ "QUERY PLAN": unknown }>(`EXPLAIN (FORMAT JSON) SELECT 1 FROM "copy_${name}" WHERE ${asked}`)).rows;
            expect(JSON.stringify(row?.["QUERY PLAN"]), `${name}: ${asked}`).toContain(`"Index Name":"model_${name}"`);
          }
        }
      }
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("spare every page about a person the reading of a whole table, and change none of their answers", async () => {
    const staff = { id: mine.admin.id, role: "admin", venueId: mine.venueId };
    const pages: readonly { readonly url: string; readonly as: typeof staff | { id: string; role: string; venueId: null }; readonly lookUp: readonly string[] }[] = [
      { url: "/clients/recent", as: staff, lookUp: ["enquiries"] },
      { url: "/clients/upcoming", as: staff, lookUp: ["enquiries"] },
      { url: "/clients/search?q=Henderson", as: staff, lookUp: [] },
      { url: `/clients/leads/${person.lead}/profile`, as: staff, lookUp: ["enquiries"] },
      { url: `/clients/${person.user}/profile`, as: staff, lookUp: ["configurations"] },
      { url: "/configurations", as: { id: person.user, role: "client", venueId: null }, lookUp: ["configurations"] },
      { url: `/clients/contacts/${person.contact}/profile`, as: staff, lookUp: ["opportunities"] },
      { url: `/clients/file/user/${person.user}`, as: staff, lookUp: ["enquiries", "configurations", "opportunities", "guest_leads"] },
    ];
    const answers = new Map<string, string>();
    for (const { url, as, lookUp } of pages) {
      const { body, read } = await ask(url, as);
      expect(body, url).toContain("Henderson");
      answers.set(url, body);
      for (const table of lookUp) expect.soft(read[table] ?? 0, `${url} reads ${table}: ${JSON.stringify(read)}`).toBeLessThan(OTHERS / 3);
    }
    // The same pages without the four look-ups, in this suite's own database: the same answers, each table read whole.
    for (const name of LOOKUPS) await pool.query(`DROP INDEX "${name}"`);
    for (const { url, as, lookUp } of pages) {
      const { body, read } = await ask(url, as);
      expect.soft(body, url).toBe(answers.get(url));
      for (const table of lookUp) expect.soft(read[table] ?? 0, `${url} without the look-ups, ${table}: ${JSON.stringify(read)}`).toBeGreaterThanOrEqual(OTHERS);
    }
  }, 120_000);
});
