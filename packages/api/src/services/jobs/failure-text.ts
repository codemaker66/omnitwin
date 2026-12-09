import { DrizzleQueryError } from "drizzle-orm";
import { jobErrorText } from "./kinds.js";

// ---------------------------------------------------------------------------
// The text of a failure (T-702): what the list stores on a job, logs and
// alerts when a statement fails, whether it is the worker's own or a
// handler's. The text names the server's SQLSTATE, or says in fixed words that
// the connection was ended, or, for an error that is neither, gives the
// error's own text through `jobErrorText`; it is never the statement, which
// can hold a guest's words as its values.
// ---------------------------------------------------------------------------

/** How far down an error's cause chain a SQLSTATE is looked for: drizzle wraps the driver's error once. */
const MAX_CAUSE_DEPTH = 5;
/** A SQLSTATE's shape: five digits or capitals. A code of this shape is taken only from the server's own error. */
const SQLSTATE_SHAPE = /^[0-9A-Z]{5}$/u;

/**
 * The SQLSTATE on one error, only when the error is the server's own: five digits or capitals, on an error that
 * also carries the server's severity ("ERROR", "FATAL"). The driver's parser sets both from the server's message,
 * in pg's own protocol package and in the Neon driver's copy of it. A socket's errno code can have the same shape
 * (EPIPE is five capitals) but comes with no severity, so it is not a SQLSTATE. Never throws.
 */
function serverCodeOn(value: unknown): string | null {
  try {
    if (typeof value !== "object" || value === null) return null;
    const code: unknown = Reflect.get(value, "code");
    const severity: unknown = Reflect.get(value, "severity");
    return typeof code === "string" && SQLSTATE_SHAPE.test(code) && typeof severity === "string" ? code : null;
  } catch {
    return null;
  }
}

/** The server's SQLSTATE anywhere in the error's cause chain, by the worker's rule (a code with a severity). */
export function serverCodeOf(error: unknown): string | null {
  let level: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && level !== undefined && level !== null; depth += 1) {
    const code = serverCodeOn(level);
    if (code !== null) return code;
    level = level instanceof Error ? level.cause : undefined;
  }
  return null;
}

/** True when the chain holds a `DrizzleQueryError` or a server code: a statement ran and failed. */
export function ranOwnStatement(error: unknown): boolean {
  let level: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && level !== undefined && level !== null; depth += 1) {
    if (serverCodeOn(level) !== null || level instanceof DrizzleQueryError) return true;
    level = level instanceof Error ? level.cause : undefined;
  }
  return false;
}

/**
 * Why one of the worker's own calls failed, as the fault's text: safe for an alert, a log line and a row, and
 * never the statement or its values.
 *
 * - The SQLSTATE, when the server's own error is the error or anything in its cause chain: a code, never a value
 *   ("55P03" a lock wait the server refused, "57014" a statement it ended). Drizzle keeps the driver's error on
 *   `cause`. A code the operating system put on a socket's error is not taken for one (`serverCodeOn`).
 * - Fixed words, when the driver ran a statement (drizzle's `DrizzleQueryError`) and no server code came back. That
 *   is how a session the server ended looks: the transaction reports its failed rollback, whose cause is the
 *   client's own ("not queryable", or the connection's end), and the server's code reached at most the pool's
 *   listener. The worker's own statements give the driver nothing it could refuse before sending them.
 * - Otherwise the error's own text, through `jobErrorText`.
 */
export function databaseFailureText(what: string, error: unknown): string {
  let ranStatement = false;
  let level: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && level !== undefined && level !== null; depth += 1) {
    const code = serverCodeOn(level);
    if (code !== null) return `${what} failed (SQLSTATE ${code}).`;
    if (level instanceof DrizzleQueryError) ranStatement = true;
    level = level instanceof Error ? level.cause : undefined;
  }
  if (ranStatement) return `${what} failed: the database connection was ended.`;
  return `${what} failed: ${jobErrorText(error)}`;
}

/**
 * What the worker stores, logs and alerts for a handler's error. A handler's statement that failed is told by the
 * same rule as the worker's own (a code, or fixed words), because drizzle's message for it quotes the statement.
 * Any other error is the error's own text, through `jobErrorText`.
 */
export function handlerFailureText(error: unknown): string {
  return ranOwnStatement(error) ? databaseFailureText("A statement of the handler's", error) : jobErrorText(error);
}
