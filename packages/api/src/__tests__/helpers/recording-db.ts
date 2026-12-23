import { Client } from "pg";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";

// ---------------------------------------------------------------------------
// The real query builder over a connection that is never opened: each statement
// is kept as PostgreSQL would have been sent it, and the test says what comes
// back. For the cases that are about what is asked of the database (which rows
// a list leaves out, which columns an answer reads). What PostgreSQL makes of a
// statement is for the *-postgres suites.
// ---------------------------------------------------------------------------

export interface Statement {
  readonly text: string;
  readonly params: readonly unknown[];
}

/** One row, its values in the order the statement names its columns. */
export type Row = readonly unknown[];

export interface RecordingDb {
  readonly db: Database;
  readonly statements: readonly Statement[];
  /** The statements whose text matches, in the order they were sent. */
  readonly matching: (pattern: RegExp) => readonly Statement[];
}

/** `answer` returns a statement's rows, or throws what the driver would. */
export function recordingDb(answer: (statement: Statement) => readonly Row[] = () => []): RecordingDb {
  const statements: Statement[] = [];
  const query = (config: { readonly text: string }, params: readonly unknown[] = []): Promise<{ rows: readonly Row[]; rowCount: number }> => {
    const statement = { text: config.text, params };
    statements.push(statement);
    return Promise.resolve().then(() => {
      const rows = answer(statement);
      return { rows, rowCount: rows.length };
    });
  };
  const client = Object.assign(new Client(), { query });
  return {
    db: drizzle(client, { schema }),
    statements,
    matching: (pattern) => statements.filter((statement) => pattern.test(statement.text)),
  };
}

/** A whole row of a table, as `select *` or `returning` reads it: the values
 *  given by the column's name in the schema, and null for the rest. */
export function rowOf(table: PgTable, values: Readonly<Record<string, unknown>>): Row {
  const names = Object.keys(getTableColumns(table));
  const unknown = Object.keys(values).filter((name) => !names.includes(name));
  if (unknown.length > 0) throw new Error(`No such column: ${unknown.join(", ")}`);
  return names.map((name) => values[name] ?? null);
}
