import type { FastifyRequest, FastifyReply } from "fastify";
import { decodeJwt } from "@clerk/backend/jwt";
import { z } from "zod";
import { and, asc, eq, exists, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import { PlatformRoleSchema, USER_ROLES, type PlatformRole } from "@omnitwin/types";
import { eventParticipants, events, generalAuditLog, onboardingAuditEvents, userInvitations, users, venues, workspaceMemberships, workspaces } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { readsAsAName } from "../services/greetable-name.js";

// ---------------------------------------------------------------------------
// User type — attached to request after authentication
// ---------------------------------------------------------------------------

/** The shape available on request.user after authenticate(). */
export interface JwtUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: string;
  readonly platformRole: PlatformRole;
  readonly venueId: string | null;
}

// Punch list #7: Zod schema for validating mock tokens in test mode.
// The previous code did `JSON.parse(token) as JwtUser` which trusted
// any JSON shape, including objects with missing or wrong-typed fields.
// Downstream code (ownership checks, venue filtering) silently broke
// when fields were missing or had wrong types.
const MockTokenSchema = z.object({
  id: z.string().min(1),
  email: z.string().min(1),
  name: z.string().min(1).default("Test User"),
  role: z.string().min(1),
  platformRole: PlatformRoleSchema.default("none"),
  venueId: z.string().nullable(),
});

// The vocabulary is defined once in @omnitwin/types; this set only narrows an
// untrusted string to it. Keeping a second literal here is how a new role
// silently became "planner" on the invitation path (sanitizeRole below).
const ALLOWED_ROLES = USER_ROLES;
type AuthRole = typeof ALLOWED_ROLES[number];
const allowedRoleSet = new Set<string>(ALLOWED_ROLES);

// Verified-email primitives live in the auth-email.ts leaf (T-518: breaks the
// auth ↔ clerk-email import cycle); re-exported here so existing importers
// (webhooks, ws, tests) are unaffected.
export {
  normalizeAuthEmail,
  resolveVerifiedClerkEmail,
  type VerifiedEmailResolution,
} from "./auth-email.js";
import { normalizeAuthEmail } from "./auth-email.js";
import { resolveVerifiedClerkEmailWithFallback } from "./clerk-email.js";
import { verifySessionToken } from "./clerk-keys.js";
import { SIGN_IN_UNAVAILABLE, SignInProviderUnreachable } from "./sign-in-provider.js";

// Augment FastifyRequest to include user
declare module "fastify" {
  interface FastifyRequest {
    user: JwtUser;
  }
}

// ---------------------------------------------------------------------------
// Module-level DB reference — set once during server startup
// ---------------------------------------------------------------------------

let _db: Database | null = null;

/** Called once at startup to inject the database reference. */
export function setAuthDb(db: Database): void {
  _db = db;
}

// ---------------------------------------------------------------------------
// Clerk email + access policy helpers
// ---------------------------------------------------------------------------


function sanitizeRole(raw: string): AuthRole {
  return allowedRoleSet.has(raw) ? raw as AuthRole : "planner";
}

function sanitizePlatformRole(raw: unknown): PlatformRole {
  const parsed = PlatformRoleSchema.safeParse(raw);
  return parsed.success ? parsed.data : "none";
}

function getEmailDomain(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 0 || at === email.length - 1) return null;
  return email.slice(at + 1).toLowerCase();
}

function defaultNameFromEmail(email: string): string {
  const at = email.indexOf("@");
  const local = at > 0 ? email.slice(0, at) : "";
  return local.length > 0 ? local : "User";
}

function parseDomainList(raw: string | undefined): readonly string[] {
  if (raw === undefined) return [];
  return raw
    .split(",")
    .map((item) => item.trim().toLowerCase().replace(/^@/, ""))
    .filter((item) => item.length > 0);
}

interface AccessGrant {
  readonly role: AuthRole;
  readonly venueId: string | null;
}

export function getApprovedDomainGrant(
  email: string,
  env: NodeJS.ProcessEnv = process.env,
): AccessGrant | null {
  const domain = getEmailDomain(email);
  if (domain === null) return null;

  const approvedDomains = parseDomainList(env["VENVIEWER_APPROVED_AUTH_DOMAINS"]);
  if (!approvedDomains.includes(domain)) return null;

  return {
    role: sanitizeRole(env["VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE"] ?? "planner"),
    venueId: env["VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID"] ?? null,
  };
}

type InvitationRow = typeof userInvitations.$inferSelect;
type AuthTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

function invitationIsActive(invitation: InvitationRow, now: Date): boolean {
  return invitation.status === "pending" &&
    (invitation.expiresAt === null || invitation.expiresAt > now) &&
    invitation.acceptedAt === null;
}

async function findPendingInvitation(db: AuthTransaction, email: string, now: Date): Promise<InvitationRow | null> {
  const [emailInvitation] = await db
    .select()
    .from(userInvitations)
    .where(and(
      eq(userInvitations.status, "pending"),
      eq(userInvitations.email, email),
      isNull(userInvitations.acceptedAt),
      or(isNull(userInvitations.expiresAt), gt(userInvitations.expiresAt, now)),
    ))
    .orderBy(asc(userInvitations.createdAt), asc(userInvitations.id))
    .limit(1).for("update");

  if (emailInvitation !== undefined && invitationIsActive(emailInvitation, now)) {
    return emailInvitation;
  }

  const domain = getEmailDomain(email);
  if (domain === null) return null;

  const [domainInvitation] = await db
    .select()
    .from(userInvitations)
    .where(and(
      eq(userInvitations.status, "pending"),
      eq(userInvitations.domain, domain),
      isNull(userInvitations.acceptedAt),
      or(isNull(userInvitations.expiresAt), gt(userInvitations.expiresAt, now)),
    ))
    .orderBy(asc(userInvitations.createdAt), asc(userInvitations.id))
    .limit(1).for("update");

  if (domainInvitation !== undefined && invitationIsActive(domainInvitation, now)) {
    return domainInvitation;
  }

  return null;
}

/** A row by which a venue let this address in to an event and which nobody has
 *  taken up, for a query that joins its event and its venue. It counts while
 *  it stands and both are still there, as letsIn() asks of one taken up
 *  (services/event-participation.ts). An event that was cancelled or lost
 *  counts too: whoever was let in to it can still open it. */
function waitsForThisAddress(email: string): SQL | undefined {
  return and(
    eq(eventParticipants.email, email),
    isNull(eventParticipants.removedAt),
    isNull(eventParticipants.userId),
    isNull(events.deletedAt),
    isNull(venues.deletedAt),
  );
}

/**
 * What an account is made with for somebody a venue has let in to an event, or
 * null where no such row waits for their address: a client's, at no venue,
 * whatever part the row gives them. Its name is the one a venue wrote with the
 * address, the last of them where there are several, or none where that does
 * not read as one.
 *
 * The rows are read under a share lock. A colleague who takes the person off,
 * an erasure and the 24-month pass each hold the row they end: this waits for
 * them and then finds it gone, or they wait until the account is made. The row
 * itself stays as it is: the person's own page takes it up.
 */
async function letInByAVenue(tx: AuthTransaction, email: string): Promise<AccessGrant & { readonly name: string | null } | null> {
  const rows = await tx.select({ name: eventParticipants.name, addedAt: eventParticipants.addedAt }).from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .innerJoin(venues, eq(venues.id, events.venueId))
    .where(waitsForThisAddress(email))
    .orderBy(asc(eventParticipants.id)).for("share", { of: eventParticipants });
  if (rows.length === 0) return null;
  const [last] = rows.filter((row) => row.name !== null && readsAsAName(row.name))
    .sort((one, other) => other.addedAt.getTime() - one.addedAt.getTime());
  return { role: "client", venueId: null, name: last?.name ?? null };
}

// ---------------------------------------------------------------------------
// getUserByClerkId — find or authorize local user from Clerk identity.
//
// This is the authoritative bridge from Clerk's opaque `sub` (the JWT
// `payload.sub` claim) to our local `users.id` UUID. Both HTTP and
// WebSocket auth paths MUST go through this so ownership checks against
// `configurations.userId` compare apples to apples.
//
// A new local user needs one of three things, asked in this order: a pending
// invitation, a domain approved by policy, or a row by which a venue let this
// very address in to an event. The last makes a client's account and nothing
// more, and never touches one that is there. A Clerk identity alone is not
// enough to become anybody.
// ---------------------------------------------------------------------------

// One lock-free read answers nearly every request, without the transaction
// below, its locks or a commit. An account already linked to this Clerk
// identity, with no invitation waiting for this email or its domain, is the
// person: the transaction would write nothing and return the same row. An
// event that waits for them changes none of that, and is looked for only where
// no account is on record. Where no account, no invitation and no such event
// is on record, and the domain is not approved, it is nobody: null, as the
// transaction would find. Everything else is undecided and takes the locks:
// first logins, unlinked rows, a row with this email that another identity
// holds, and invitations.
//
// It has to be one statement, which sees one moment. A first login takes up
// its invitation and writes its account in one commit: a request that read the
// accounts before that commit and the invitations after it would find neither.
async function answerInOneRead(
  db: Database,
  clerkId: string,
  email: string,
  now: Date,
): Promise<JwtUser | null | "undecided"> {
  const domain = getEmailDomain(email);
  const pendingInvitation = db.select({ id: userInvitations.id }).from(userInvitations).where(and(
    eq(userInvitations.status, "pending"),
    isNull(userInvitations.acceptedAt),
    or(isNull(userInvitations.expiresAt), gt(userInvitations.expiresAt, now)),
    domain === null
      ? eq(userInvitations.email, email)
      : or(eq(userInvitations.email, email), eq(userInvitations.domain, domain)),
  ));
  const waitingRow = db.select({ id: eventParticipants.id }).from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .innerJoin(venues, eq(venues.id, events.venueId))
    .where(waitsForThisAddress(email));
  // A row comes back also when no account is on record, to say whether an
  // invitation or an event waits. Two do when another account holds this
  // person's address.
  const found = await db.select({
    invited: sql<boolean>`${exists(pendingInvitation)}`,
    letIn: sql<boolean>`case when ${users.id} is null then ${exists(waitingRow)} else false end`,
    user: {
      id: users.id,
      clerkId: users.clerkId,
      email: users.email,
      name: users.name,
      role: users.role,
      platformRole: users.platformRole,
      venueId: users.venueId,
    },
  }).from(sql`(select 1) as asked`)
    .leftJoin(users, or(eq(users.clerkId, clerkId), eq(users.email, email)));
  if (found.some((row) => row.invited)) return "undecided";
  const user = found.find((row) => row.user?.clerkId === clerkId)?.user ?? null;
  if (user !== null) {
    return { id: user.id, email: user.email, name: user.name, role: user.role,
      platformRole: sanitizePlatformRole(user.platformRole), venueId: user.venueId };
  }
  const mayBecomeSomebody = found.some((row) => row.user !== null || row.letIn) || getApprovedDomainGrant(email) !== null;
  return mayBecomeSomebody ? "undecided" : null;
}

/**
 * The audit record of a Clerk account's deletion. Clerk never gives a
 * deleted account's id to another, so the deletion is final: the user.deleted
 * webhook unlinks the local row, takes its venue and platform access away and
 * writes this, and a token that account was issued before it was deleted
 * never links a row again (release audit events-diary-5: a Diary screen
 * reconnecting with such a token would otherwise re-link its row by email and
 * stay open for hours).
 */
export const CLERK_ACCOUNT_DELETED = { action: "clerk.user_deleted", targetType: "clerk_user" } as const;

/** Serialises everything that grants, accepts or takes away access by one
 *  normalised email: a first sign-in, a venue's invitation and its
 *  cancellation (workspace-invitations.ts, onboarding.ts take the same key),
 *  letting somebody in to an event and taking them off
 *  (event-participation.ts), and the user.deleted webhook. Taken before the
 *  account's lock, before any users row and before an event. */
export async function lockAuthEmail(db: Pick<Database, "execute">, normalizedEmail: string): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${normalizedEmail}))`);
}

/** Serialises linking and unlinking one Clerk account: a sign-in that would
 *  link it and the user.deleted webhook. Both take it after the email's lock
 *  (lockAuthEmail) and before any users row. */
export async function lockClerkAccount(db: Pick<Database, "execute">, clerkId: string): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`clerk-account:${clerkId}`}, 0))`);
}

/** Whether the user.deleted webhook has recorded this Clerk account. */
export async function clerkAccountDeleted(db: Pick<Database, "select">, clerkId: string): Promise<boolean> {
  const [row] = await db.select({ id: generalAuditLog.id }).from(generalAuditLog).where(and(
    eq(generalAuditLog.targetType, CLERK_ACCOUNT_DELETED.targetType),
    eq(generalAuditLog.targetId, clerkId),
    eq(generalAuditLog.action, CLERK_ACCOUNT_DELETED.action),
  )).limit(1);
  return row !== undefined;
}

export async function getUserByClerkId(
  db: Database,
  clerkId: string,
  email: string,
): Promise<JwtUser | null> {
  const normalizedEmail = normalizeAuthEmail(email);
  if (normalizedEmail === null) return null;

  const answer = await answerInOneRead(db, clerkId, normalizedEmail, new Date());
  if (answer !== "undecided") return answer;

  return db.transaction(async (tx) => {
    // HTTP, WebSocket, webhook and administrator writes share this lock.
    // A second first-login request observes the committed account instead of
    // losing an invitation race or creating a duplicate local identity.
    await lockAuthEmail(tx, normalizedEmail);
    // A deletion of this account under way finishes first, or waits for us.
    await lockClerkAccount(tx, clerkId);
    const [byClerk] = await tx.select().from(users).where(eq(users.clerkId, clerkId)).limit(1).for("update");
    const [byEmail] = byClerk === undefined
      ? await tx.select().from(users).where(eq(users.email, normalizedEmail)).limit(1).for("update")
      : [];
    let user = byClerk ?? byEmail;
    if (user !== undefined && user.clerkId !== null && user.clerkId !== clerkId) return null;
    // Read under the account's lock: a deletion has either committed its
    // record, or waits until this sign-in has committed and then unlinks it.
    if (await clerkAccountDeleted(tx, clerkId)) return null;

    const now = new Date();
    let invitation = await findPendingInvitation(tx, normalizedEmail, now);
    const hadPendingInvitation = invitation !== null;
    if (invitation !== null) {
      const memberships = await tx.select().from(workspaceMemberships)
        .where(eq(workspaceMemberships.invitationId, invitation.id));
      if (memberships.length > 0) {
        const membership = memberships[0];
        const [workspace] = membership === undefined ? [] : await tx.select().from(workspaces)
          .where(and(eq(workspaces.id, membership.workspaceId), isNull(workspaces.deletedAt))).limit(1);
        // Managed invitations cannot outlive a removed/suspended membership
        // or move authority across a workspace/venue mismatch.
        if (memberships.length !== 1 || membership?.status !== "invited" ||
            membership.email !== normalizedEmail || workspace === undefined ||
            (workspace.status !== "active" && workspace.status !== "onboarding") ||
            workspace.primaryVenueId !== invitation.venueId || membership.venueRole !== invitation.role) invitation = null;
      }
      if (invitation?.venueId !== null && invitation !== null) {
        const [venue] = await tx.select({ id: venues.id }).from(venues)
          .where(and(eq(venues.id, invitation.venueId), isNull(venues.deletedAt))).limit(1);
        if (venue === undefined) invitation = null;
      }
    }

    // Existing users never change tenant through an invitation, and an
    // existing administrator cannot lose rights by accepting a lesser grant.
    if (invitation !== null && user !== undefined && user.venueId !== null &&
        (user.venueId !== invitation.venueId ||
          (user.role !== invitation.role && invitation.role !== "admin" && user.role !== "admin"))) invitation = null;
    const grant = invitation === null
      ? (user === undefined && !hadPendingInvitation ? getApprovedDomainGrant(normalizedEmail) : null)
      : { role: sanitizeRole(invitation.role), venueId: invitation.venueId };

    if (user === undefined) {
      const letIn = grant === null ? await letInByAVenue(tx, normalizedEmail) : null;
      const given = grant ?? letIn;
      if (given === null) return null;
      [user] = await tx.insert(users).values({
        clerkId, email: normalizedEmail, name: letIn?.name ?? defaultNameFromEmail(normalizedEmail),
        role: given.role, platformRole: "none", venueId: given.venueId,
      }).returning();
      if (user === undefined) throw new Error("User insert returned no row");
    } else if (user.clerkId === null || invitation !== null) {
      const role = user.role === "admin" ? "admin" : grant?.role ?? user.role;
      [user] = await tx.update(users).set({
        clerkId, role, venueId: grant?.venueId ?? user.venueId, updatedAt: now,
      }).where(and(eq(users.id, user.id), or(isNull(users.clerkId), eq(users.clerkId, clerkId)))).returning();
      if (user === undefined) throw new Error("Identity changed during account linking");
    }

    if (invitation !== null) {
      // The accepted marker is one write: the database CHECK requires both
      // acceptedAt and acceptedBy whenever status is accepted.
      const [accepted] = await tx.update(userInvitations).set({
        status: "accepted", acceptedAt: now, acceptedBy: user.id, updatedAt: now,
      }).where(and(eq(userInvitations.id, invitation.id), eq(userInvitations.status, "pending"),
        isNull(userInvitations.acceptedAt), or(isNull(userInvitations.expiresAt), gt(userInvitations.expiresAt, now))))
        .returning({ id: userInvitations.id });
      if (accepted === undefined) throw new Error("Invitation changed during account linking");
      const activated = await tx.update(workspaceMemberships).set({
        userId: user.id, status: "active", venueRole: user.role, acceptedAt: now, updatedAt: now,
      }).where(and(eq(workspaceMemberships.invitationId, invitation.id), eq(workspaceMemberships.status, "invited")))
        .returning();
      for (const membership of activated) {
        await tx.insert(onboardingAuditEvents).values({
          workspaceId: membership.workspaceId, eventType: "member_access_accepted",
          summary: `Verified account connected for ${normalizedEmail} with ${user.role} venue access`, actorUserId: user.id,
        });
      }
    }
    return { id: user.id, email: user.email, name: user.name, role: user.role,
      platformRole: sanitizePlatformRole(user.platformRole), venueId: user.venueId };
  });
}

/**
 * Clerk token verification options. With CLERK_JWT_KEY (the instance's PEM
 * public key from the Clerk dashboard) tokens verify locally; otherwise with
 * the keys Clerk publishes, which clerk-keys.ts reads over the network.
 */
export function clerkTokenVerificationOptions(
  secretKey: string,
  env: NodeJS.ProcessEnv = process.env,
): { readonly secretKey: string; readonly jwtKey?: string } {
  const jwtKey = env["CLERK_JWT_KEY"]?.trim();
  return jwtKey === undefined || jwtKey === "" ? { secretKey } : { secretKey, jwtKey };
}

/** Whether a bearer credential decodes as a token at all: verifyToken's own
 *  first step, with the same function, so whatever fails here it refuses too. */
function decodesAsToken(token: string): boolean {
  try {
    decodeJwt(token);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// verifySignIn: who a request's Authorization header says is asking
//
// The one place a token is judged. `authenticate` below answers its refusals
// as they are; a route that people also open without an account asks through
// middleware/optional-sign-in.ts.
// ---------------------------------------------------------------------------

/** A sign-in that stands, or the answer that refuses it. A 503 is one that
 *  nobody could judge, because the sign-in provider could not be asked. */
export type SignInOutcome =
  | { readonly ok: true; readonly user: JwtUser }
  | { readonly ok: false; readonly status: 401 | 403 | 500 | 503; readonly body: { readonly error: string; readonly code: string } };

function refusedSignIn(status: 401 | 403 | 500 | 503, error: string, code: string): SignInOutcome {
  return { ok: false, status, body: { error, code } };
}

export async function verifySignIn(request: Pick<FastifyRequest, "headers">): Promise<SignInOutcome> {
  const authHeader = request.headers.authorization;
  if (authHeader === undefined || !authHeader.startsWith("Bearer ")) {
    return refusedSignIn(401, "Authentication required", "UNAUTHORIZED");
  }

  const token = authHeader.slice(7);

  // In test mode ONLY, accept mock tokens (JSON-encoded user objects).
  // This MUST be gated behind NODE_ENV to prevent production exploitation.
  // Punch list #7: the parsed JSON is validated via Zod so malformed mock
  // tokens (missing fields, wrong types) are rejected with 401 instead of
  // silently producing a broken request.user.
  const isTest = process.env["NODE_ENV"] === "test";
  if (isTest && token.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(token);
      const result = MockTokenSchema.safeParse(parsed);
      if (result.success) return { ok: true, user: result.data };
      // Shape doesn't match — fall through to Clerk verification.
      // In practice this means the token was JSON but not a valid
      // mock user, so Clerk will also reject it (401).
    } catch {
      // Not valid JSON — fall through
    }
  }

  const secretKey = process.env["CLERK_SECRET_KEY"];
  if (secretKey === undefined || secretKey === "") {
    // No token can be verified without the secret (production refuses to
    // start without it, env.ts). One that does not even decode is refused
    // under any key, so it is answered 401, as a missing credential is; only
    // a decodable token, which a configured server would judge, answers 500.
    // Before T-794 this answered every bearer token 500, a malformed one too.
    if (!decodesAsToken(token)) return refusedSignIn(401, "Invalid or expired token", "UNAUTHORIZED");
    return refusedSignIn(500, "Clerk not configured", "SERVER_ERROR");
  }

  let payload: Awaited<ReturnType<typeof verifySessionToken>>;
  try {
    payload = await verifySessionToken(token, clerkTokenVerificationOptions(secretKey));
  } catch (error) {
    if (error instanceof SignInProviderUnreachable) return refusedSignIn(503, SIGN_IN_UNAVAILABLE.error, SIGN_IN_UNAVAILABLE.code);
    return refusedSignIn(401, "Invalid or expired token", "UNAUTHORIZED");
  }

  const clerkId = payload.sub;
  // Claims first (a customised session token); Backend-API fallback for
  // default tokens with no email claim, as production issues them — see
  // middleware/clerk-email.ts. Both paths fail closed on unverified.
  const emailResolution = await resolveVerifiedClerkEmailWithFallback(
    payload as Record<string, unknown>,
    clerkId,
  );
  if (!emailResolution.ok) {
    return refusedSignIn(emailResolution.code === SIGN_IN_UNAVAILABLE.code ? 503 : 403, emailResolution.message, emailResolution.code);
  }

  if (_db === null) return refusedSignIn(500, "Database not available", "SERVER_ERROR");

  // A failure to read the user (the database is down, or the account changed
  // under a first sign-in) is thrown on: the error handler logs it with its
  // cause, reports it and answers 500. Answering it here left a bare 500 that
  // no log line and no report explained.
  const user = await getUserByClerkId(_db, clerkId, emailResolution.email);
  if (user === null) return refusedSignIn(403, "Invitation required", "INVITATION_REQUIRED");
  return { ok: true, user };
}

// ---------------------------------------------------------------------------
// authenticate — verifies Clerk session token, attaches user to request
// ---------------------------------------------------------------------------

export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const signIn = await verifySignIn(request);
  if (!signIn.ok) {
    await reply.status(signIn.status).send(signIn.body);
    return;
  }
  request.user = signIn.user;
}

// ---------------------------------------------------------------------------
// authorize — role-based guard
//
// CRITICAL: returns the reply to halt the Fastify lifecycle so the actual
// route handler does NOT run after a 403. The previous version sent the
// 403 body but didn't return — Fastify then proceeded to invoke the
// downstream handler with `request.user` still set, silently bypassing
// the role check on every admin route.
//
// Pinned by the regression tests in __tests__/auth.test.ts that hit
// `POST /venues` (admin-only) with a planner token.
// ---------------------------------------------------------------------------

export function authorize(
  ...allowedRoles: readonly string[]
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  const roleSet = new Set(allowedRoles);

  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!roleSet.has(request.user.role)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
  };
}

export function isPlatformAdmin(user: Pick<JwtUser, "platformRole">): boolean {
  return user.platformRole === "admin";
}

export function authorizePlatformAdmin(): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!isPlatformAdmin(request.user)) {
      return reply.status(403).send({
        error: "Venviewer platform administrator access required",
        code: "FORBIDDEN",
      });
    }
  };
}
