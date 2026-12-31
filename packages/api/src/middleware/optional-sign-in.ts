import type { FastifyRequest } from "fastify";
import { verifySignIn, type JwtUser, type SignInOutcome } from "./auth.js";

// ---------------------------------------------------------------------------
// A route that people open with an account and without one.
//
// A request with no Authorization header is nobody signed in. One that sends
// the header, whatever is in it, is somebody saying who they are: if that does
// not stand it is refused, and never answered as a stranger's. A stranger's
// answer would hide the person's own plan from them and say nothing of why.
//
// Every refusal here speaks for the sign-in and not for what was asked for, so
// the client offers two ways on: sign in, or send the same request with no
// token. An ended or false token has a code of its own for that, and the
// refusals of a token that stands (no email address, one not verified, no
// account here) keep theirs, as does a token that nobody could judge (503).
// ---------------------------------------------------------------------------

export type OptionalSignIn =
  | { readonly kind: "nobody" }
  | { readonly kind: "somebody"; readonly user: JwtUser }
  | { readonly kind: "refused"; readonly refusal: Extract<SignInOutcome, { readonly ok: false }> };

export const SIGN_IN_ENDED = {
  error: "Your sign-in has ended. Sign in again, or open this without signing in.",
  code: "SIGN_IN_ENDED",
} as const;

export async function optionalSignIn(request: FastifyRequest): Promise<OptionalSignIn> {
  if (request.headers.authorization === undefined) return { kind: "nobody" };
  const signIn = await verifySignIn(request);
  if (!signIn.ok) {
    return { kind: "refused", refusal: signIn.status === 401 ? { ...signIn, body: SIGN_IN_ENDED } : signIn };
  }
  // As authenticate() leaves it, so the rate limiter counts this person's later
  // requests as theirs (middleware/rate-limit-identity.ts).
  request.user = signIn.user;
  return { kind: "somebody", user: signIn.user };
}
