import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Database } from "../db/client.js";

// ---------------------------------------------------------------------------
// Several lists in one question to the database.
//
// Inside a transaction every question waits for the one before it, and each
// waits for the journey to the database and back. Lists that do not need each
// other's rows are asked for together: one statement, one column a list, its
// rows as JSON in the list's own order (PostgreSQL gathers them as the select
// under it hands them over, and nothing stands between the two). A list that
// needs only what another one found reads it by name (`from`, a WITH), in the
// same statement.
//
// JSON carries no types, so every row is checked against its schema: a list
// whose columns and schema have come apart fails, and never reaches a page as
// something it is not. That is the server's fault and not the reader's, so it
// is an error of its own: a ZodError would be answered as a bad request (400),
// and neither logged nor reported.
// ---------------------------------------------------------------------------

/** A select, as drizzle builds it or written out. */
export interface Listing { readonly getSQL: () => SQL }

/** One list: what a row of it is, and the question; null for a list that is not asked for, which is then empty. */
export interface AskedList<Row> { readonly row: z.ZodType<Row>; readonly query: Listing | null }

/** An instant in a row, which JSON writes as text. */
export const instantInJson = z.string().transform((text, context): Date => {
  const instant = new Date(text);
  if (Number.isNaN(instant.getTime())) context.addIssue({ code: "custom", message: "Not an instant" });
  return instant;
});

/** A select's fields, each under its own name in the statement too: a row read as JSON has no other. */
export function named<Fields extends Record<string, AnyPgColumn | SQL>>(fields: Fields): Record<Extract<keyof Fields, string>, SQL.Aliased> {
  const aliased: Partial<Record<string, SQL.Aliased>> = {};
  for (const [name, field] of Object.entries(fields)) aliased[name] = sql`${field}`.as(name);
  return aliased as Record<Extract<keyof Fields, string>, SQL.Aliased>;
}

/** The lists, read in one statement. `from` names the selects that several of the lists read. */
export async function listsTogether<Rows extends Record<string, unknown>>(
  db: Pick<Database, "execute">,
  lists: { readonly [Name in keyof Rows]: AskedList<Rows[Name]> },
  from: Readonly<Record<string, Listing>> = {},
): Promise<{ [Name in keyof Rows]: Rows[Name][] }> {
  const all = Object.entries<AskedList<unknown>>(lists);
  const asked = all.flatMap(([name, { query }]) => (query === null ? [] : [
    sql`(SELECT COALESCE(json_agg(row_to_json(listed)), '[]'::json) FROM (${query.getSQL()}) listed) AS ${sql.identifier(name)}`,
  ]));
  const shared = Object.entries(from).map(([name, query]) => sql`${sql.identifier(name)} AS (${query.getSQL()})`);
  const answer = asked.length === 0 ? undefined : (await db.execute(
    sql`${shared.length === 0 ? sql`` : sql`WITH ${sql.join(shared, sql`, `)} `}SELECT ${sql.join(asked, sql`, `)}`,
  )).rows[0];
  const read = all.map(([name, { row, query }]) => {
    if (query === null) return [name, []] as const;
    const rows = z.array(row).safeParse(answer?.[name]);
    if (!rows.success) throw new Error(`The rows of the list "${name}" are not what its schema says`, { cause: rows.error });
    return [name, rows.data] as const;
  });
  return Object.fromEntries(read) as { [Name in keyof Rows]: Rows[Name][] };
}
