import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig, type AnyPgColumn, type PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  bookings,
  bookingStatusHistory,
  spaces,
  turnaroundRules,
} from "../db/schema.js";

// ---------------------------------------------------------------------------
// Diary Slice 1 schema contract (T-487; Canon §2; architecture doc §1).
//
// Pins the three new tables to migration 0050 column-for-column,
// and the tenant-integrity composite FKs.
// ---------------------------------------------------------------------------

const MIGRATION_TAG = "0050_diary_bookings";

function extractCreatedTableColumns(sql: string, tableName: string): string[] {
  const createPattern = new RegExp(
    `CREATE TABLE(?: IF NOT EXISTS)? "${tableName}" \\(([\\s\\S]*?)\\r?\\n\\);`,
  );
  const body = createPattern.exec(sql)?.[1];
  if (body === undefined) throw new Error(`Migration does not create table ${tableName}`);
  return [...body.matchAll(/^\s{2}"([^"]+)"\s/gm)].map((match) => match[1] ?? "");
}

function drizzleColumnNames(table: PgTable): string[] {
  const columns = Object.values(getTableColumns(table)) as AnyPgColumn[];
  return columns.map((column) => column.name);
}

function drizzleForeignKeyShape(
  table: PgTable,
  name: string,
): { readonly columns: readonly string[]; readonly foreignColumns: readonly string[] } {
  const key = getTableConfig(table).foreignKeys.find((candidate) => candidate.getName() === name);
  if (key === undefined) throw new Error(`Drizzle table is missing foreign key ${name}`);
  const reference = key.reference();
  return {
    columns: reference.columns.map((column) => column.name),
    foreignColumns: reference.foreignColumns.map((column) => column.name),
  };
}

async function readDiaryMigration(): Promise<string> {
  return readFile(resolve("drizzle", `${MIGRATION_TAG}.sql`), "utf8");
}

describe("diary schema contract", () => {
  it("keeps migration 0050 table columns identical to the Drizzle diary schema", async () => {
    const sql = await readDiaryMigration();
    // bookings gained enquiry_id via the additive 0051 ALTER (Slice 3),
    // fixture_source via 0073's seed marker and lost_reason via 0100 (the
    // enquiry funnel) — physical column order is 0050's CREATE followed by
    // each additive ALTER in migration order.
    expect(drizzleColumnNames(bookings)).toEqual([
      ...extractCreatedTableColumns(sql, getTableName(bookings)),
      "enquiry_id",
      "fixture_source",
      "lost_reason",
    ]);
    // turnaround_rules gained confirmed_at and updated_by via 0076's ALTER
    // (T-637: staff set the rules), after 0050's CREATE.
    expect(drizzleColumnNames(turnaroundRules)).toEqual([
      ...extractCreatedTableColumns(sql, getTableName(turnaroundRules)),
      "confirmed_at",
      "updated_by",
    ]);
    const statusHistoryName = getTableName(bookingStatusHistory);
    expect(extractCreatedTableColumns(sql, statusHistoryName), statusHistoryName).toEqual(
      drizzleColumnNames(bookingStatusHistory),
    );
  });

  it("pins tenant integrity with composite foreign keys (Mission Control pattern)", () => {
    expect(drizzleForeignKeyShape(bookings, "bookings_event_venue_fk")).toEqual({
      columns: ["event_id", "venue_id"],
      foreignColumns: ["id", "venue_id"],
    });
    expect(drizzleForeignKeyShape(bookings, "bookings_space_venue_fk")).toEqual({
      columns: ["space_id", "venue_id"],
      foreignColumns: ["id", "venue_id"],
    });
    const spacesUniques = getTableConfig(spaces).uniqueConstraints.map((u) => u.name);
    expect(spacesUniques).toContain("spaces_id_venue_unique");
  });
});
