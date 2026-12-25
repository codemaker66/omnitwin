// ---------------------------------------------------------------------------
// What a database error says about itself, safely: its SQLSTATE, never its
// message (drizzle builds that from the query's parameters, which can hold a
// guest's name or email).
// ---------------------------------------------------------------------------

/** A SQLSTATE (five digits or capitals) on a value, or null. */
function codeOn(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("code" in value)) return null;
  const code = value.code;
  return typeof code === "string" && /^[0-9A-Z]{5}$/u.test(code) ? code : null;
}

/**
 * The SQLSTATE of a database error: on the error itself (the driver's), or on
 * its cause (drizzle wraps the driver's error); null when there is none.
 */
export function sqlStateOf(error: unknown): string | null {
  return codeOn(error) ?? (error instanceof Error ? codeOn(error.cause) : null);
}

/**
 * Whether an error is PostgreSQL refusing a row that a unique index already
 * has. It does not say which index. Where a write can meet more than one and
 * the answer is true of only one of them, ask for that constraint by its name
 * as well (violatesPhaseTemplateUnique in routes/events.ts).
 */
export function isUniqueViolation(error: unknown): boolean {
  return sqlStateOf(error) === "23505";
}

/** The lock conflicts PostgreSQL ends by rolling one transaction back whole:
 *  a deadlock, or a serialisation failure. The same write may then succeed. */
export type LockConflictCode = "40P01" | "40001";

/** The lock conflict an error is, or null for any other error. */
export function lockConflictOf(error: unknown): LockConflictCode | null {
  const code = sqlStateOf(error);
  return code === "40P01" || code === "40001" ? code : null;
}

/** Data exceptions that name a value the statement was given: text with a null
 *  character (22021; in jsonb 22P05), a date outside the calendar PostgreSQL
 *  keeps (22008, 22009), a number its column cannot hold (22003). */
const VALUE_CODES: ReadonlySet<string> = new Set(["22021", "22P05", "22008", "22009", "22003"]);

/** An overflow in a statement's own sums. It names no value, and it is ours. */
const OWN_SUM = /^(?:smallint|integer|bigint) out of range$/u;

function valueRefusalOn(value: unknown): string | null {
  const code = codeOn(value);
  if (code === null || typeof value !== "object" || value === null) return null;
  // 22P02 is mostly a malformed id, which a route must refuse itself; from the
  // JSON reader it is half an emoji (a lone surrogate), which jsonb cannot hold.
  if (code === "22P02") return "routine" in value && typeof value.routine === "string" && value.routine.startsWith("json_") ? code : null;
  if (code === "22003" && "message" in value && typeof value.message === "string" && OWN_SUM.test(value.message)) return null;
  return VALUE_CODES.has(code) ? code : null;
}

/**
 * The SQLSTATE when PostgreSQL refused a value it was given because it cannot
 * keep such a value at all, else null. The person's request is at fault, not
 * the server. The message is read only to tell the kinds apart; never log it.
 */
export function valueRefusalOf(error: unknown): string | null {
  return valueRefusalOn(error) ?? (error instanceof Error ? valueRefusalOn(error.cause) : null);
}

/** The answer to a value PostgreSQL cannot keep (400), true of a search as of a save. */
export const VALUE_REFUSAL =
  "This can't be used as it stands: a number or a date in it is out of range, or its text has a character that can't be kept.";

/** The answer to a write PostgreSQL rolled back for a lock conflict (409). */
export const RETRY_ANSWER = {
  error: "Someone else changed this at the same moment. Please try again.",
  code: "RETRY",
} as const;
