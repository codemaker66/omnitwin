import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as planSchema from "../db/plan-schema.js";
import * as schema from "../db/schema.js";
import { openSpineDatabase, type SpineDatabase } from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// schema.ts is what people read to learn what a delete takes with it, which
// two rows cannot both exist and what a column holds when nobody gives it a
// value. The migrations are what PostgreSQL does. This holds the first against
// a database the second made, so a difference between them is found by a test
// and not by the person whose rows went.
//
// It does not compare the CHECK constraints: the migrations hold several
// hundred, and schema.ts names only those it needs (its head says so).
// ---------------------------------------------------------------------------

const hasDatabase = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"] !== undefined;

const tables = Object.values({ ...schema, ...planSchema } as Record<string, unknown>).filter((value): value is PgTable => is(value, PgTable)).map((table) => getTableConfig(table));
const declared = new Set(tables.map((table) => table.name));

/** `ON DELETE SET NULL (event_id)`: said by schema.ts in EMPTIED_ALONE, since Drizzle 0.45 cannot say it at the key. */
const emptiedAlone = (column: string): string => `set null of ${column} alone`;

/** Drizzle has no word for an exclusion: two confirmed bookings never share a room and a time. The comment above `bookings` says so. */
const EXCLUSIONS = ["bookings: bookings_ink_no_overlap"];

/** What the table fills in and schema.ts does not say it does, so that TypeScript refuses an insert that leaves it out. */
const FILLED_BUT_ASKED_FOR = ["event_scenarios.assumptions", "pricing_rules.amount", "pricing_rules.type"];

/** Migration 0058 made these for a way of running reconstructions that was never switched on; no code reads or writes them. */
const NEVER_SWITCHED_ON = { names: /^foundry_derivative_\w+_v1$/u, count: 24 };

const ACTIONS: Readonly<Record<string, string>> = { a: "no action", r: "restrict", c: "cascade", n: "set null", d: "set default" };

const key = (table: string, columns: readonly string[], to: string, foreign: readonly string[]): string => `${table} (${columns.join(", ")}) -> ${to} (${foreign.join(", ")})`;

describe.skipIf(!hasDatabase)("schema.ts says what the migrated database does", () => {
  let database: SpineDatabase;
  const rows = async <T>(text: string): Promise<readonly T[]> => (await database.pool.query(text)).rows as T[];

  beforeAll(async () => { database = await openSpineDatabase("schema_says"); }, 300_000);
  afterAll(async () => { await database.close(); });

  it("about every foreign key: that it is there, and what a delete does", async () => {
    const found = await rows<{ table: string; columns: string[]; to: string; foreign: string[]; action: string; alone: string[] }>(`
      SELECT source.relname AS table, target.relname AS to, held.confdeltype AS action,
        ARRAY(SELECT attname::text FROM unnest(held.confdelsetcols) AS part(number) JOIN pg_attribute ON attrelid = held.conrelid AND attnum = part.number) AS alone,
        ARRAY(SELECT attname::text FROM unnest(held.conkey) WITH ORDINALITY AS part(number, place) JOIN pg_attribute ON attrelid = held.conrelid AND attnum = part.number ORDER BY part.place) AS columns,
        ARRAY(SELECT attname::text FROM unnest(held.confkey) WITH ORDINALITY AS part(number, place) JOIN pg_attribute ON attrelid = held.confrelid AND attnum = part.number ORDER BY part.place) AS foreign
      FROM pg_constraint AS held JOIN pg_class AS source ON source.oid = held.conrelid JOIN pg_class AS target ON target.oid = held.confrelid
      WHERE held.contype = 'f' AND held.connamespace = 'public'::regnamespace`);
    const inDatabase = new Map(found.filter((row) => declared.has(row.table)).map((row) => [
      key(row.table, row.columns, row.to, row.foreign),
      row.alone.length > 0 ? emptiedAlone(row.alone.join(", ")) : ACTIONS[row.action] ?? row.action,
    ]));
    const unmet = new Set(Object.keys(schema.EMPTIED_ALONE));
    const inSchema = new Map(tables.flatMap((table) => table.foreignKeys.map((held) => {
      const { columns, foreignColumns, foreignTable } = held.reference();
      const alone = schema.EMPTIED_ALONE[held.getName()];
      unmet.delete(held.getName());
      return [
        key(table.name, columns.map((column) => column.name), getTableConfig(foreignTable).name, foreignColumns.map((column) => column.name)),
        alone === undefined ? held.onDelete ?? "no action" : emptiedAlone(alone),
      ] as const;
    })));
    const said = (keys: ReadonlyMap<string, string>, other: ReadonlyMap<string, string>): string[] => [...keys]
      .filter(([name, action]) => other.get(name) !== action).map(([name, action]) => `${name}: ${action}`).sort();
    expect({ database: said(inDatabase, inSchema), schema: said(inSchema, inDatabase), "names in EMPTIED_ALONE that no key has": [...unmet] })
      .toEqual({ database: [], schema: [], "names in EMPTIED_ALONE that no key has": [] });
  });

  it("about every index and every unique constraint: its columns, whether two rows may share them, and whether it is for some rows alone", async () => {
    const found = await rows<{ table: string; name: string; unique: boolean; partial: boolean; excludes: boolean; columns: (string | null)[] }>(`
      SELECT held.relname AS table, made.relname AS name, listed.indisunique AS unique, listed.indpred IS NOT NULL AS partial, listed.indisexclusion AS excludes,
        ARRAY(SELECT (SELECT attname::text FROM pg_attribute WHERE attrelid = listed.indrelid AND attnum = part.number AND part.number <> 0)
              FROM unnest(listed.indkey::int2[]) WITH ORDINALITY AS part(number, place) WHERE part.place <= listed.indnkeyatts ORDER BY part.place) AS columns
      FROM pg_index AS listed JOIN pg_class AS made ON made.oid = listed.indexrelid JOIN pg_class AS held ON held.oid = listed.indrelid
      WHERE held.relnamespace = 'public'::regnamespace AND NOT listed.indisprimary`);
    // A unique constraint and a unique index of every row do the same, so neither is asked for by its kind or its name.
    const line = (table: string, held: { unique: boolean; partial: boolean; name: string; columns: readonly (string | null)[] }): string => {
      const columns = held.columns.map((column) => column ?? "an expression").join(", ");
      return held.unique && !held.partial ? `${table}: unique (${columns})` : `${table}: ${held.unique ? "unique " : ""}index${held.partial ? " of some rows" : ""} (${columns}) ${held.name}`;
    };
    expect(found.filter((row) => row.excludes).map((row) => `${row.table}: ${row.name}`)).toEqual(EXCLUSIONS);
    const inDatabase = found.filter((row) => declared.has(row.table) && !row.excludes).map((row) => line(row.table, row)).sort();
    const everyRow = { unique: true, partial: false, name: "" };
    const inSchema = tables.flatMap((table) => [
      ...table.columns.filter((column) => column.isUnique).map((column) => line(table.name, { ...everyRow, columns: [column.name] })),
      ...table.uniqueConstraints.map((held) => line(table.name, { ...everyRow, columns: held.columns.map((column) => column.name) })),
      ...table.indexes.map(({ config }) => line(table.name, {
        unique: config.unique, partial: config.where !== undefined, name: config.name ?? "without a name",
        columns: config.columns.map((column) => ("name" in column && typeof column.name === "string" ? column.name : null)),
      })),
    ]).sort();
    expect({
      database: inDatabase.filter((entry) => !inSchema.includes(entry)),
      schema: inSchema.filter((entry) => !inDatabase.includes(entry)),
    }).toEqual({ database: [], schema: [] });
  });

  it("about every column: that it is there, whether it may be empty, and whether it fills itself in", async () => {
    const found = await rows<{ table: string; column: string; required: boolean; fills: boolean }>(`
      SELECT held.relname AS table, part.attname AS column, part.attnotnull AS required, part.atthasdef OR part.attidentity <> '' AS fills
      FROM pg_attribute AS part JOIN pg_class AS held ON held.oid = part.attrelid
      WHERE held.relnamespace = 'public'::regnamespace AND held.relkind IN ('r', 'p') AND part.attnum > 0 AND NOT part.attisdropped`);
    const line = (table: string, column: string, required: boolean, fills: boolean): string => `${table}.${column}: ${required ? "required" : "may be empty"}${fills ? ", fills itself in" : ""}`;
    const inDatabase = found.filter((row) => declared.has(row.table)).map((row) => line(row.table, row.column, row.required, row.fills)).sort();
    const inSchema = tables.flatMap((table) => table.columns.map((column) => line(
      table.name, column.name, column.notNull,
      FILLED_BUT_ASKED_FOR.includes(`${table.name}.${column.name}`) || column.default !== undefined || column.generated !== undefined || column.generatedIdentity !== undefined || /serial$/u.test(column.getSQLType()),
    ))).sort();
    expect({
      database: inDatabase.filter((entry) => !inSchema.includes(entry)),
      schema: inSchema.filter((entry) => !inDatabase.includes(entry)),
    }).toEqual({ database: [], schema: [] });
  });

  it("about every table, but for the ones that no code reads or writes", async () => {
    const found = await rows<{ name: string }>("SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')");
    const undeclared = found.map((row) => row.name).filter((name) => !declared.has(name)).sort();
    expect(undeclared.filter((name) => !NEVER_SWITCHED_ON.names.test(name))).toEqual([]);
    expect(undeclared).toHaveLength(NEVER_SWITCHED_ON.count);
    expect([...declared].filter((name) => !found.some((row) => row.name === name)).sort()).toEqual([]);
  });
});
