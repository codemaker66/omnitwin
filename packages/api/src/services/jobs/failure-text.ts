import { DrizzleQueryError } from "drizzle-orm";
import { jobErrorText } from "./kinds.js";

// ---------------------------------------------------------------------------
// The text of a failure (T-702): what the list stores on a job, logs and
// alerts when a statement fails, whether it is the worker's own or a
// handler's. The text names the server's SQLSTATE, or says in fixed words what
// is known of a statement that ran and failed, or, for an error that holds no
// statement, gives the error's own text through `jobErrorText`; it is never the
// statement, which can hold a guest's words as its values. Every function here
// reads the error's cause chain through the one walk below, so none can reach
// a statement that another does not. None of them throws, whatever it is given.
// ---------------------------------------------------------------------------

/** How far down an error's cause chain a SQLSTATE is looked for: drizzle wraps the driver's error once. */
const MAX_CAUSE_DEPTH = 5;
/** A SQLSTATE's shape: five digits or capitals. A code of this shape is taken only from the server's own error. */
const SQLSTATE_SHAPE = /^[0-9A-Z]{5}$/u;
/** The last resort, when not even the error's own text can be read. */
const UNREADABLE_ERROR = "The error could not be read.";

/**
 * The error, then each `cause` below it, to a bounded depth: the one walk every function in this module makes.
 * A level whose `cause` cannot be read (a getter that throws, a revoked proxy) ends the walk; it never throws.
 */
function* causeChain(error: unknown): Generator<unknown, void, undefined> {
  let level: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && level !== undefined && level !== null; depth += 1) {
    yield level;
    level = causeOf(level);
  }
}

/** One level's `cause`, or `undefined` when it has none or it cannot be read. Never throws. */
function causeOf(level: unknown): unknown {
  try {
    return level instanceof Error ? level.cause : undefined;
  } catch {
    return undefined;
  }
}

/** The error's own text through `jobErrorText`, or fixed words should even that throw. Never throws. */
function ownTextOf(error: unknown): string {
  try {
    return jobErrorText(error);
  } catch {
    return UNREADABLE_ERROR;
  }
}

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

/**
 * The server's SQLSTATE anywhere in the error's cause chain, by the worker's rule (a code with a severity). Never
 * throws: a level that cannot be read holds no code.
 */
export function serverCodeOf(error: unknown): string | null {
  for (const level of causeChain(error)) {
    const code = serverCodeOn(level);
    if (code !== null) return code;
  }
  return null;
}

/**
 * True when the chain holds a drizzle `DrizzleQueryError`: the driver was given a statement, and it failed. Throws
 * on a level `instanceof` cannot read (a revoked proxy); its callers catch that.
 */
function holdsQueryError(error: unknown): boolean {
  for (const level of causeChain(error)) {
    if (level instanceof DrizzleQueryError) return true;
  }
  return false;
}

/**
 * Why one of the worker's own calls failed, as the fault's text: safe for an alert, a log line and a row, and
 * never the statement or its values. Only the worker's own calls use it; a handler's error goes through
 * `handlerFailureText`.
 *
 * - The SQLSTATE, when the server's own error is the error or anything in its cause chain: a code, never a value
 *   ("55P03" a lock wait the server refused, "57014" a statement it ended). Drizzle keeps the driver's error on
 *   `cause`. A code the operating system put on a socket's error is not taken for one (`serverCodeOn`).
 * - Fixed words, when the driver ran a statement (drizzle's `DrizzleQueryError`) and no server code came back. For
 *   the worker that is how a session the server ended looks: the transaction reports its failed rollback, whose
 *   cause is the client's own ("not queryable", or the connection's end), and the server's code reached at most
 *   the pool's listener. The worker's own statements give the driver nothing it could refuse before sending them,
 *   so those words are true of its calls and are not claimed for a handler's.
 * - Otherwise the error's own text, through `jobErrorText`.
 *
 * Never throws: an error whose chain cannot be read is given its own text, or fixed words if even that cannot be.
 */
export function databaseFailureText(what: string, error: unknown): string {
  try {
    const code = serverCodeOf(error);
    if (code !== null) return `${what} failed (SQLSTATE ${code}).`;
    if (holdsQueryError(error)) return `${what} failed: the database connection was ended.`;
  } catch {
    // A level of the chain could not be read: what is left to say is the error's own text.
  }
  return `${what} failed: ${ownTextOf(error)}`;
}

/**
 * What the worker stores, logs and alerts for a handler's error, decided here and in this order:
 *
 * - The server's SQLSTATE anywhere in the chain: "A statement of the handler's failed (SQLSTATE <code>).".
 * - Otherwise a `DrizzleQueryError` anywhere in the chain: fixed words that say only that the server gave no code.
 *   A handler's statement can fail with no code for reasons that are not an ended connection (a pool that could not
 *   connect in time, a value the driver could not prepare), so nothing is claimed of the cause.
 * - Otherwise the error's own text, through `jobErrorText`.
 *
 * Drizzle's message for a failed statement quotes the statement, so a chain that holds one is never given as its
 * own text. Never throws: an error whose chain cannot be read past some level (a `cause` behind a getter that
 * throws, a revoked proxy) is given its own text, or fixed words if even that cannot be read.
 */
export function handlerFailureText(error: unknown): string {
  try {
    const code = serverCodeOf(error);
    if (code !== null) return `A statement of the handler's failed (SQLSTATE ${code}).`;
    if (holdsQueryError(error)) return "A statement of the handler's failed without a code from the server.";
  } catch {
    // A level of the chain could not be read: what is left to say is the error's own text.
  }
  return ownTextOf(error);
}
