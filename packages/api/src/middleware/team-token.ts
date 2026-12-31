import { verifyToken } from "@clerk/backend";
import { decodeJwt, verifyJwt } from "@clerk/backend/jwt";
import { clerkTokenVerificationOptions } from "./auth.js";
import { heldSigningKey } from "./clerk-keys.js";
import { teamUserId } from "./sign-in-ready.js";

// ---------------------------------------------------------------------------
// Whether a token belongs to somebody on the team, judged with what is in hand.
//
// The rate limiter needs to know before it counts (rate-limit-identity.ts), so
// nobody is asked here, neither the sign-in provider nor the database: the
// signing keys are those held (clerk-keys.ts) and the team is as it was last
// read (sign-in-ready.ts). Where either is missing nobody is found. It lets
// nobody in: the sign-in check judges the token afterwards, as it always does.
// ---------------------------------------------------------------------------

export interface TeamToken {
  /** Our own id of the person, the one that the sign-in check finds too. */
  readonly userId: string;
  /** Whether the token stands, by the very rules of the sign-in check. */
  readonly stands: () => Promise<boolean>;
}

/**
 * Whom on the team a token names, or null when it names nobody there, its key
 * is not held or its time is over. Only what the token says of itself is read,
 * which costs next to nothing and proves nothing: `stands` checks the
 * signature. Throws for words that are no token.
 */
export function readTeamToken(token: string, nowMs: number): TeamToken | null {
  const secretKey = process.env["CLERK_SECRET_KEY"];
  if (secretKey === undefined || secretKey === "") return null;
  const { header, payload } = decodeJwt(token);
  const userId = teamUserId(payload.sub);
  if (userId === undefined || payload.exp * 1000 <= nowMs) return null;

  const options = clerkTokenVerificationOptions(secretKey);
  const judged = (verdict: Promise<unknown>): Promise<boolean> => verdict.then(() => true, () => false);
  // With a key given in the settings (CLERK_JWT_KEY) none is held, and the
  // library asks nobody.
  if (options.jwtKey !== undefined) return { userId, stands: () => judged(verifyToken(token, options)) };
  const key = heldSigningKey(header.kid);
  return key === undefined ? null : { userId, stands: () => judged(verifyJwt(token, { ...options, key })) };
}
