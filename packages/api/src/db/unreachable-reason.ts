// ---------------------------------------------------------------------------
// Why the database could not be reached, in words that may stand in the public
// answer of /health/db and /health/ready: what kind of failure it was, with
// the driver's own code. Never the driver's message, which can name the
// database's user, host or name.
// ---------------------------------------------------------------------------

/** A SQLSTATE or a socket's errno code; anything else could hold a value. */
const FAILURE_CODE = /^(?:[0-9A-Z]{5}|E[0-9A-Z_]{2,31})$/u;

/** The socket's codes, and PostgreSQL's by their class or whole. */
const REASONS: readonly (readonly [RegExp, string])[] = [
  [/^ECONNREFUSED$/u, "it refused the connection"],
  [/^(?:ENOTFOUND|EAI_AGAIN)$/u, "its address was not found"],
  [/^(?:ECONNRESET|EPIPE|08...)$/u, "the connection was cut"],
  [/^(?:ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)$/u, "the network did not reach it"],
  [/^28...$/u, "it refused the sign-in"],
  [/^3D000$/u, "it holds no database of the name it was asked for"],
  [/^53...$/u, "it has no room for another connection"],
  [/^57P0.$/u, "it is starting or stopping"],
];

/** Where a driver keeps the error behind its own: pg's cause, the Neon WebSocket event's error, a list of tried addresses. */
function behind(error: object): readonly unknown[] {
  const list: unknown = Reflect.get(error, "errors");
  return [Reflect.get(error, "cause"), Reflect.get(error, "error"), ...(Array.isArray(list) ? list as readonly unknown[] : [])];
}

function codeIn(error: unknown, depth: number): string | null {
  if (typeof error !== "object" || error === null || depth > 3) return null;
  const code: unknown = Reflect.get(error, "code");
  if (typeof code === "string" && FAILURE_CODE.test(code)) return code;
  for (const inner of behind(error)) {
    const found = codeIn(inner, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

/** One sentence for the health answer. `error` is the driver's, or undefined when nothing answered in time. */
export function unreachableWords(error: unknown, withinSeconds: number): string {
  if (error === undefined) return `The database could not be reached within ${String(withinSeconds)} s.`;
  let code: string | null = null;
  try {
    code = codeIn(error, 0);
  } catch {
    // An error whose own fields throw when read has nothing to say.
  }
  if (code === null) return "The database could not be reached.";
  const reason = REASONS.find(([pattern]) => pattern.test(code))?.[1];
  return reason === undefined ? `The database could not be reached (${code}).` : `The database could not be reached: ${reason} (${code}).`;
}
