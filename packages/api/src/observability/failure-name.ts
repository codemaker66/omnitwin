import { sqlStateOf } from "../utils/sql-state.js";

// ---------------------------------------------------------------------------
// What a failure may be called where many can read it: the nightly job's
// public log, and the answer to POST /admin/cleanup. Its class and its
// SQLSTATE, never its message: a database error's message carries the query's
// parameters, which are the notes, names and addresses a pass was removing.
// ---------------------------------------------------------------------------

/** The SQLSTATE a failure carries: its own (the retention errors keep it on
 *  `sqlState`), the driver's, or its cause's. */
function stateOf(failure: unknown): string | null {
  if (typeof failure === "object" && failure !== null && "sqlState" in failure && typeof failure.sqlState === "string") {
    return failure.sqlState;
  }
  return sqlStateOf(failure);
}

/** Each error's name and SQLSTATE, never its message; an AggregateError's, one after another. */
export function describeFailure(failure: unknown): string {
  const failures: readonly unknown[] = failure instanceof AggregateError ? (failure.errors as unknown[]) : [failure];
  return failures.map((one) => {
    const name = one instanceof Error ? one.name : typeof one;
    const state = stateOf(one);
    return state === null ? name : `${name} (SQLSTATE ${state})`;
  }).join("; ");
}
