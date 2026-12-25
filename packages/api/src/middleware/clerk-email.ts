import {
  normalizeAuthEmail,
  resolveVerifiedClerkEmail,
  type VerifiedEmailResolution,
} from "./auth-email.js";
import { scrubErrorMessage } from "../observability/redact.js";
import {
  askProvider,
  PROVIDER_ANSWER_HELD_MS,
  PROVIDER_LIMIT_MS,
  providerFailure,
  SIGN_IN_UNAVAILABLE,
  SignInProviderUnreachable,
  waitForAnswer,
  withinLimit,
} from "./sign-in-provider.js";

// ---------------------------------------------------------------------------
// Verified-email resolution with a Backend-API fallback (Slice 4, T-518).
//
// A Clerk session token can be customised to carry `email` and an explicit
// verified flag, and then nobody is asked here. Clerk's DEFAULT session token
// carries neither, and production sends the default one: this way is the one
// that nearly every signed-in request takes there.
//
// When claims are missing, the user's primary email is resolved from Clerk's
// Backend API with the instance secret key — strictly more authoritative
// than token claims, and still fail-closed: only a primary address whose
// verification status is "verified" on a non-banned, non-locked account is
// accepted.
//
// A verdict is held for five minutes at most, counted from the moment it was
// asked for, and only a verdict that the provider confirmed is held at all.
// Five things keep it honest:
//  - The team's are asked for again every half minute (sign-in-ready.ts), all
//    in one question, so that nobody on it waits for the provider, and a
//    change there is known here within that time while the provider answers.
//  - The Clerk webhook (user.updated/deleted) evicts a person's verdict, and
//    an answer that was asked for before the notice is never held after it.
//  - Somebody who comes back after five minutes of silence is asked for anew.
//    They wait for that answer unless the verdict held is less than a minute
//    old; then they go in on that one, and on the new one once it has come.
//  - A live line stays open for hours, so what was learnt of the team lets
//    nobody open one: it takes an answer to a question about that person alone.
//  - Whoever was refused by such an answer is let in by another such answer
//    only, for requests and for lines: the list of the team may be behind it.
//    Five minutes after the refusal the list counts for them again.
// ---------------------------------------------------------------------------

/** Negative verdicts recover fast — a user who just verified their email
 *  should not stay locked out for the full positive TTL (review P2). */
const NEGATIVE_CACHE_TTL_MS = 60 * 1000;
/** How new a verdict must be to let somebody back in before the answer to
 *  the question asked for them at that moment. */
const NEW_ENOUGH_ON_RETURN_MS = 60 * 1000;
const CACHE_MAX_ENTRIES = 1_000;
/** The most people the provider takes in one question about a list of them. */
const PEOPLE_IN_ONE_QUESTION = 100;

interface CacheEntry {
  readonly resolution: VerifiedEmailResolution;
  readonly askedAt: number;
  readonly expiresAt: number;
  /** When the last answer about this person alone was asked for; 0 while there is none. */
  readonly askedAloneAt: number;
  /** When this person's own requests last used or asked for it; 0 while they have not come. */
  usedAt: number;
}

/** What a sign-in is told of its email address: the provider's verdict, or
 *  that the provider could not be asked. */
export type EmailVerdict = VerifiedEmailResolution
  | { readonly ok: false; readonly code: typeof SIGN_IN_UNAVAILABLE.code; readonly message: string };

const NOT_ASKED: EmailVerdict = { ok: false, code: SIGN_IN_UNAVAILABLE.code, message: SIGN_IN_UNAVAILABLE.error };

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<EmailVerdict>>();
/** When the provider last sent notice that this person had changed, or was last
 *  asked for them alone and refused them. */
const noticedAt = new Map<string, number>();
let lastStirAt = 0;

/** Test seam: the shape of the Clerk user lookup this module needs.
 *  Returns the user, null when Clerk CONFIRMS no such user, or
 *  "unavailable" for transport/API failures (never cached). */
export type ClerkUserFetcher = (clerkId: string) => Promise<ClerkUser | null | "unavailable">;

interface ClerkUser {
  readonly primaryEmailAddressId: string | null;
  readonly emailAddresses: readonly {
    readonly id: string;
    readonly emailAddress: string;
    readonly verification: { readonly status: string } | null;
  }[];
  readonly banned?: boolean;
  readonly locked?: boolean;
}

/** Test seam: whichever of these people the provider knows, by their ids.
 *  Rejects when it could not be asked. */
export type ClerkTeamFetcher = (clerkIds: readonly string[]) => Promise<ReadonlyMap<string, ClerkUser>>;

async function defaultFetcher(clerkId: string): ReturnType<ClerkUserFetcher> {
  const secretKey = process.env["CLERK_SECRET_KEY"] ?? "";
  if (secretKey === "") return "unavailable";
  try {
    const { createClerkClient } = await import("@clerk/backend");
    const client = createClerkClient({ secretKey });
    return await askProvider(() => client.users.getUser(clerkId));
  } catch (error) {
    const status = (error as { status?: number }).status;
    // 404 is Clerk CONFIRMING the user does not exist — a cacheable verdict.
    if (status === 404) return null;
    // Anything else is transport/config trouble — fail closed for THIS
    // request but never cache it, and leave a trace (no request logger
    // exists at module scope).
    // eslint-disable-next-line no-console -- observability for a claims-fallback failure outside request scope
    console.error(
      "[clerk-email] Backend-API fallback unavailable:",
      scrubErrorMessage(error instanceof Error ? error.message : String(error)) || providerFailure(error),
    );
    return "unavailable";
  }
}

/** Asked once: nobody waits for it, and the next look asks anew. The library
 *  asks for the length of the list beside the list and gives up both when
 *  either is lost; it has no way to ask for the list alone. */
async function defaultTeamFetcher(clerkIds: readonly string[]): ReturnType<ClerkTeamFetcher> {
  const { createClerkClient } = await import("@clerk/backend");
  const client = createClerkClient({ secretKey: process.env["CLERK_SECRET_KEY"] ?? "" });
  const { data } = await withinLimit(PROVIDER_LIMIT_MS, () => client.users.getUserList({ userId: [...clerkIds], limit: clerkIds.length }));
  return new Map(data.map((user) => [user.id, user]));
}

/** Evict one identity — wired to the Clerk webhook so email/verification
 *  changes take effect immediately instead of after the TTL. An answer still
 *  on its way was asked for before the change: whoever comes from now on does
 *  not wait for it, and it is not held (hold). */
export function evictClerkEmailCacheEntry(clerkId: string): void {
  cache.delete(clerkId);
  inFlight.delete(clerkId);
  lastStirAt = Date.now();
  noticedAt.set(clerkId, lastStirAt);
}

/** Lets go of every verdict that has run out, and of every notice older than
 *  any question that could still be answered. Until then neither is of use to
 *  anybody, and both name a person. */
function letGoOfTheOld(now: number): void {
  for (const [clerkId, entry] of cache) if (entry.expiresAt <= now) cache.delete(clerkId);
  for (const [clerkId, at] of noticedAt) if (now - at >= PROVIDER_ANSWER_HELD_MS) noticedAt.delete(clerkId);
}

/** When somebody last came, or a notice about somebody did; 0 for never.
 *  Whatever changes who is on the team follows one of the two. */
export function lastStir(): number {
  return lastStirAt;
}

/** For tests: the people of whom anything is held. */
export function peopleHeld(): readonly string[] {
  return [...new Set([...cache.keys(), ...noticedAt.keys()])];
}

/** For tests: clear the module cache between cases. */
export function clearClerkEmailCache(): void {
  cache.clear();
  inFlight.clear();
  noticedAt.clear();
  lastStirAt = 0;
}

function resolutionFromUser(
  user: ClerkUser | null,
  fromClaims: VerifiedEmailResolution,
): VerifiedEmailResolution {
  if (user === null) return fromClaims;
  if (user.banned === true || user.locked === true) {
    // The Backend API is the source of truth — a banned/locked account
    // never gains access through the fallback.
    return {
      ok: false,
      code: "EMAIL_UNVERIFIED",
      message: "Email address must be verified before access is granted",
    };
  }
  const primary = user.emailAddresses.find((entry) => entry.id === user.primaryEmailAddressId);
  if (primary === undefined) return fromClaims;
  if (primary.verification?.status !== "verified") {
    return {
      ok: false,
      code: "EMAIL_UNVERIFIED",
      message: "Email address must be verified before access is granted",
    };
  }
  const email = normalizeAuthEmail(primary.emailAddress);
  if (email === null) return fromClaims;
  return { ok: true, email };
}

/** Holds a verdict that the provider confirmed, unless what is held is newer,
 *  or the person changed after it was asked for. */
function hold(clerkId: string, resolution: VerifiedEmailResolution, askedAt: number, askedAloneAt: number): void {
  const before = cache.get(clerkId);
  if (askedAt <= (noticedAt.get(clerkId) ?? 0) || askedAt < (before?.askedAt ?? 0)) return;
  if (before === undefined && cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  const ttl = resolution.ok ? PROVIDER_ANSWER_HELD_MS : NEGATIVE_CACHE_TTL_MS;
  cache.set(clerkId, {
    resolution,
    askedAt,
    expiresAt: askedAt + ttl,
    askedAloneAt: Math.max(before?.askedAloneAt ?? 0, askedAloneAt),
    // Asked for alone: they came.
    usedAt: Math.max(before?.usedAt ?? 0, askedAloneAt),
  });
}

/** Holds the refusal of somebody who was asked for alone. Like a notice, it
 *  stands against what the list of the team says of them, asked for before it
 *  or after: only a newer answer about them alone replaces it. */
function holdRefusal(clerkId: string, refusal: VerifiedEmailResolution, askedAt: number): void {
  if ((cache.get(clerkId)?.askedAloneAt ?? 0) <= askedAt) cache.delete(clerkId);
  hold(clerkId, refusal, askedAt, askedAt);
  noticedAt.set(clerkId, Math.max(noticedAt.get(clerkId) ?? 0, askedAt));
}

/** Asks the provider for one person. Everybody who needs the same person
 *  meanwhile waits for the same answer. */
function askForOne(
  clerkId: string,
  fromClaims: VerifiedEmailResolution,
  fetchClerkUser: ClerkUserFetcher,
): Promise<EmailVerdict> {
  const pending = inFlight.get(clerkId);
  if (pending !== undefined) return pending;

  const askedAt = Date.now();
  const lookup = (async (): Promise<EmailVerdict> => {
    const user = await fetchClerkUser(clerkId);
    if (user === "unavailable") return NOT_ASKED;
    const resolution = resolutionFromUser(user, fromClaims);
    if (resolution.ok) hold(clerkId, resolution, askedAt, askedAt);
    else holdRefusal(clerkId, resolution, askedAt);
    return resolution;
  })().finally(() => {
    // After a notice another question may stand here (evictClerkEmailCacheEntry).
    if (inFlight.get(clerkId) === lookup) inFlight.delete(clerkId);
  });
  inFlight.set(clerkId, lookup);
  return lookup;
}

/** That verdict, or after five seconds that the provider could not be asked.
 *  The question goes on, and its answer is there for their next request. */
async function inTime(verdict: Promise<EmailVerdict>): Promise<EmailVerdict> {
  try {
    return await waitForAnswer(verdict);
  } catch (error) {
    if (error instanceof SignInProviderUnreachable) return NOT_ASKED;
    throw error;
  }
}

/** What a token without an email address says of itself. */
const NOTHING_CLAIMED = resolveVerifiedClerkEmail({});

/** Asks for these people in one question. Somebody the provider does not name,
 *  or for whom it has no primary address, is let go of. Of somebody it sent a
 *  notice about, or refused when asked for them alone, only an answer about them
 *  alone counts while that is remembered: nobody promises that its list is as
 *  new as that. */
async function askForSome(clerkIds: readonly string[], fetchTeam: ClerkTeamFetcher): Promise<void> {
  const askedAt = Date.now();
  const known = await fetchTeam(clerkIds);
  for (const clerkId of clerkIds) {
    if (noticedAt.has(clerkId)) continue;
    const resolution = resolutionFromUser(known.get(clerkId) ?? null, NOTHING_CLAIMED);
    if (resolution !== NOTHING_CLAIMED) hold(clerkId, resolution, askedAt, 0);
    else if ((cache.get(clerkId)?.askedAt ?? askedAt) < askedAt) cache.delete(clerkId);
  }
}

/**
 * Asks for everybody on the team, so that their verdicts are ready before
 * their next requests, and lets go of every verdict held too long. Whoever is
 * let go of is asked for alone when they come. The hundreds are asked for side
 * by side, so that a slow answer holds up no other. Rejects when one of the
 * questions fails: what is held stays, no longer good than before.
 */
export async function refreshTeamVerdicts(
  clerkIds: readonly string[],
  fetchTeam: ClerkTeamFetcher = defaultTeamFetcher,
): Promise<void> {
  letGoOfTheOld(Date.now());
  const questions: Promise<void>[] = [];
  for (let from = 0; from < clerkIds.length; from += PEOPLE_IN_ONE_QUESTION) {
    questions.push(askForSome(clerkIds.slice(from, from + PEOPLE_IN_ONE_QUESTION), fetchTeam));
  }
  await Promise.all(questions);
}

/**
 * Resolves a verified email for the token holder: claims first (no network),
 * then the Backend API (default-claims path). Confirmed verdicts are cached
 * per clerkId; concurrent misses share one lookup. `staysOpen`: this lets in
 * something that is not checked again at its next step, as a live line is not.
 */
export async function resolveVerifiedClerkEmailWithFallback(
  payload: Record<string, unknown>,
  clerkId: string,
  fetchClerkUser: ClerkUserFetcher = defaultFetcher,
  { staysOpen = false }: { readonly staysOpen?: boolean } = {},
): Promise<EmailVerdict> {
  const fromClaims = resolveVerifiedClerkEmail(payload);
  if (fromClaims.ok) return fromClaims;

  const now = Date.now();
  lastStirAt = now;
  const cached = cache.get(clerkId);
  if (cached !== undefined && cached.expiresAt > now) {
    if (now - (staysOpen ? cached.askedAloneAt : cached.usedAt) < PROVIDER_ANSWER_HELD_MS) {
      cached.usedAt = now;
      return cached.resolution;
    }
    // Back after a silence, or here for the first time. Not counted as here
    // (usedAt) before the answer has come: until then only a new verdict will do.
    if (!staysOpen && now - cached.askedAt < NEW_ENOUGH_ON_RETURN_MS) {
      void askForOne(clerkId, fromClaims, fetchClerkUser).catch(() => undefined); // whoever waits for one meets its failure
      return cached.resolution;
    }
  }
  return inTime(askForOne(clerkId, fromClaims, fetchClerkUser));
}
