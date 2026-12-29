import { ApiError } from "../../api/client.js";

/** Why the house refused, in its own words. Null when nobody can tell whether
 *  it did: a dropped connection, an answer that cannot be read and a fault of
 *  the house's own leave that open. */
export function refusalOf(cause: unknown): string | null {
  return cause instanceof ApiError && cause.status >= 400 && cause.status < 500 ? cause.message : null;
}

/** A refusal that follows a try left open speaks of itself alone. */
export function thisTryOnly(refusal: string, open: string): string {
  return `${refusal.replace(/[\s.]+$/u, "")}. ${open}`;
}
