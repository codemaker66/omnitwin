import { sql } from "drizzle-orm";
import type { Database } from "../db/client.js";

// ---------------------------------------------------------------------------
// The row guard's two ends in the API (migration 0115; contract 8.5, step 3).
//
// The database refuses any insert, change or deletion of a document plan's
// rows on placed_objects unless the transaction has declared itself as one of
// three writers. The guard is three statement triggers, one for each event,
// each reading the rows its statement touched: a save writes up to a thousand
// rows, and a row trigger would look the plan up once for each of them, where
// a statement trigger looks up the plans it touched once. Their refusal is
// SQLSTATE VP001, the guard's own.
//
// This module is the only place the setting's name is written in TypeScript.
// The declaration lasts for its transaction only (set_config's third
// argument), so it never reaches the next user of a pooled connection.
// ---------------------------------------------------------------------------

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The transaction-local setting the guard reads. */
export const PLAN_ROWS_WRITER_SETTING = "venviewer.plan_rows_writer" as const;

/** The three writers the guard lets through: the document writer, the note-keeping pass and the erasure service. */
export type PlanRowsWriter = "document" | "retention" | "erasure";

const PLAN_ROWS_WRITERS: readonly PlanRowsWriter[] = ["document", "retention", "erasure"];

/** The SQLSTATE of the guard's refusal (RAISE ... USING ERRCODE in migration 0115). */
const PLAN_ROWS_GUARD_SQLSTATE = "VP001";

/**
 * Declares this transaction to the row guard. Only writePlanDocument, the
 * note-retention pass and the erasure service call it; an inventory test
 * holds the list of callers.
 */
export async function declarePlanRowsWriter(tx: Transaction, writer: PlanRowsWriter): Promise<void> {
  // The type already says so; this refuses a value that reached here past it.
  if (!PLAN_ROWS_WRITERS.includes(writer)) throw new Error(`Not a writer the row guard knows: ${JSON.stringify(writer)}`);
  await tx.execute(sql`SELECT set_config(${PLAN_ROWS_WRITER_SETTING}, ${writer}, true)`);
}

function codeOf(value: unknown): unknown {
  return typeof value === "object" && value !== null ? (value as { readonly code?: unknown }).code : undefined;
}

/** True for the guard's own refusal (SQLSTATE VP001), on the error or on its cause. */
export function isPlanRowsGuardRefusal(error: unknown): boolean {
  if (codeOf(error) === PLAN_ROWS_GUARD_SQLSTATE) return true;
  const cause = typeof error === "object" && error !== null ? (error as { readonly cause?: unknown }).cause : undefined;
  return codeOf(cause) === PLAN_ROWS_GUARD_SQLSTATE;
}
