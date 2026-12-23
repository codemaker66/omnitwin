import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

// ---------------------------------------------------------------------------
// A stored time, kept to the microsecond. PostgreSQL holds six digits of a
// second and a JavaScript Date three, so a time that must come back as it was
// (a merge undone, the place a page of notes stopped) travels as this text.
// ---------------------------------------------------------------------------

/** A stored time as UTC text to the microsecond, "2026-10-01T09:00:00.123456Z";
 *  null where the column is. */
export function exactTime(column: AnyPgColumn): SQL<string | null> {
  return sql<string | null>`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

/** The time exactTime read, written back exactly. */
export function timeOf(text: string): SQL {
  return sql`${text}::timestamptz`;
}
