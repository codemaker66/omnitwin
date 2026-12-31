import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { Webhook } from "svix";
import { z } from "zod";
import { generalAuditLog, users } from "../db/schema.js";
import type { Database } from "../db/client.js";
import {
  CLERK_ACCOUNT_DELETED, clerkAccountDeleted, getUserByClerkId, lockAuthEmail, lockClerkAccount, normalizeAuthEmail,
} from "../middleware/auth.js";
import { evictClerkEmailCacheEntry } from "../middleware/clerk-email.js";
import { emit } from "../observability/event-bus.js";
import { endRememberedNotesWithAccount } from "../services/dietary-memory.js";
import { emailKey, releaseOwnedWork, removeMemberships, revokePendingInvitations } from "../services/offboarding.js";
import { endWithAccount } from "../services/event-participation.js";
import { isClientSideRole } from "../utils/query.js";

const ClerkEmailAddressSchema = z.object({
  email_address: z.email(),
  id: z.string().min(1),
  verification: z.object({ status: z.string().optional() }).nullable().optional(),
});

// A bound lets zod stop at an over-long list instead of reporting every bad
// entry in it (GHSA-mrhx-c7xc-m3w5); no Clerk account comes near it.
const CLERK_LIST_MAX = 100;

const ClerkUserDataSchema = z.object({
  id: z.string().min(1),
  email_addresses: z.array(ClerkEmailAddressSchema).max(CLERK_LIST_MAX),
  primary_email_address_id: z.string().nullable(),
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
  phone_numbers: z.array(z.object({ phone_number: z.string() })).max(CLERK_LIST_MAX),
  public_metadata: z.record(z.string(), z.unknown()),
  username: z.string().nullable().optional(),
});

const ClerkDeletedUserDataSchema = z.object({
  id: z.string().min(1),
  object: z.literal("user").optional(),
  deleted: z.boolean().optional(),
});

const SupportedClerkWebhookEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user.created"), data: ClerkUserDataSchema }),
  z.object({ type: z.literal("user.updated"), data: ClerkUserDataSchema }),
  z.object({ type: z.literal("user.deleted"), data: ClerkDeletedUserDataSchema }),
]);

const ClerkWebhookEnvelopeSchema = z.object({
  type: z.string().min(1),
  // Optional as under zod 3: an event type we ignore is ignored, data or not.
  data: z.unknown().optional(),
});

type ClerkUserData = z.infer<typeof ClerkUserDataSchema>;
export type SupportedClerkWebhookEvent = z.infer<typeof SupportedClerkWebhookEventSchema>;

export type ParsedClerkWebhookPayload =
  | { readonly kind: "supported"; readonly event: SupportedClerkWebhookEvent }
  | { readonly kind: "ignored"; readonly type: string }
  | { readonly kind: "invalid"; readonly issues: readonly z.core.$ZodIssue[] };

export interface ClerkUserUpdate {
  readonly email?: string;
  readonly name?: string;
  readonly displayName?: string;
  readonly phone?: string;
  readonly username?: string | null;
  readonly clerkId?: null;
  readonly updatedAt: Date;
}

export interface ClerkWebhookPersistence {
  readonly resolveCreatedUser: (clerkId: string, email: string) => Promise<{ readonly id: string } | null>;
  readonly updateUserById: (userId: string, values: ClerkUserUpdate) => Promise<void>;
  readonly updateUserByClerkId: (clerkId: string, values: ClerkUserUpdate) => Promise<void>;
  readonly unlinkUser: (clerkId: string, updatedAt: Date) => Promise<void>;
}

export type ClerkWebhookProcessingResult =
  | { readonly status: "processed"; readonly clerkId: string }
  | {
      readonly status: "ignored";
      readonly clerkId: string;
      // Never the address: this result is written to the server's log, and
      // the person signed up without being invited, so nothing else here
      // holds it. The Clerk id finds them at Clerk.
      readonly reason: "verified_email_required" | "invitation_required";
    };

const USERNAME_SHAPE = /^[a-z0-9]([a-z0-9-]{1,28}[a-z0-9])?$/;

function normaliseUsername(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const lower = raw.trim().toLowerCase();
  if (lower.length === 0) return null;
  return USERNAME_SHAPE.test(lower) ? lower : null;
}

function emailIsVerified(email: z.infer<typeof ClerkEmailAddressSchema>): boolean {
  return email.verification?.status === "verified";
}

function getVerifiedPrimaryEmail(data: ClerkUserData): string | null {
  const primary = data.email_addresses.find((email) => email.id === data.primary_email_address_id);
  const candidate = primary ?? data.email_addresses[0] ?? null;
  if (candidate === null || !emailIsVerified(candidate)) return null;
  return normalizeAuthEmail(candidate.email_address);
}

/** The name Clerk holds, or null when it holds none (a person who signed up with an email and a code has neither part). */
function getFullName(data: ClerkUserData): string | null {
  const parts = [data.first_name, data.last_name]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join(" ") : null;
}

/** The phone number Clerk holds, or null when it holds none. */
function getPhone(data: ClerkUserData): string | null {
  const phone = data.phone_numbers[0]?.phone_number.trim() ?? "";
  return phone.length > 0 ? phone : null;
}

export function parseClerkWebhookPayload(payload: unknown): ParsedClerkWebhookPayload {
  const envelope = ClerkWebhookEnvelopeSchema.safeParse(payload);
  if (!envelope.success) return { kind: "invalid", issues: envelope.error.issues };

  if (envelope.data.type !== "user.created" &&
      envelope.data.type !== "user.updated" &&
      envelope.data.type !== "user.deleted") {
    return { kind: "ignored", type: envelope.data.type };
  }

  const supported = SupportedClerkWebhookEventSchema.safeParse(payload);
  return supported.success
    ? { kind: "supported", event: supported.data }
    : { kind: "invalid", issues: supported.error.issues };
}

function profileUpdate(data: ClerkUserData, updatedAt: Date, email?: string): ClerkUserUpdate {
  // With no name at Clerk the account keeps the name it has: the one made at
  // first sign-in, or an earlier Clerk name. A placeholder is never written
  // over it. The same for a phone number: Venviewer's sign-in asks nobody for
  // one, so none at Clerk says nothing about the person, and the number the
  // venue recorded (a supplier is given it to ring) stays.
  const name = getFullName(data);
  const phone = getPhone(data);
  return {
    ...(email === undefined ? {} : { email }),
    ...(name === null ? {} : { name, displayName: name }),
    ...(phone === null ? {} : { phone }),
    username: normaliseUsername(data.username),
    updatedAt,
  };
}

export async function processClerkWebhookEvent(
  event: SupportedClerkWebhookEvent,
  persistence: ClerkWebhookPersistence,
  updatedAt: Date = new Date(),
): Promise<ClerkWebhookProcessingResult> {
  // The fallback email cache (middleware/clerk-email.ts) must never outlive
  // a Clerk-side identity change — evict before any processing outcome.
  evictClerkEmailCacheEntry(event.data.id);
  if (event.type === "user.deleted") {
    await persistence.unlinkUser(event.data.id, updatedAt);
    return { status: "processed", clerkId: event.data.id };
  }

  const email = getVerifiedPrimaryEmail(event.data);
  if (email === null) {
    return { status: "ignored", clerkId: event.data.id, reason: "verified_email_required" };
  }

  // Email verification can complete after user.created. Resolve both event
  // types so that a newly verified invitation creates its local account and
  // receives the supplied name rather than waiting for another profile edit.
  const localUser = await persistence.resolveCreatedUser(event.data.id, email);
  if (localUser === null) {
    return { status: "ignored", clerkId: event.data.id, reason: "invitation_required" };
  }
  await persistence.updateUserById(localUser.id, profileUpdate(event.data, updatedAt, email));
  return { status: "processed", clerkId: event.data.id };
}

/** What a users row keeps once its Clerk account is deleted: a customer's
 *  role with no venue and no platform role. */
const OFFBOARDED_ACCESS = { role: "client", venueId: null, platformRole: "none" } as const;

/** Tries at taking the deleted account's email lock before giving up: each
 *  further try follows an email changed between the read and the lock. */
const OFFBOARDING_ATTEMPTS = 3;

type WebhookTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The linked row as the deletion found it, under both locks. */
interface DeletedAccountRow {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly venueId: string | null;
  readonly platformRole: string;
}

/** What the deletion took besides the row's role, venue and platform role. */
interface TakenAway {
  readonly layoutIds: readonly string[];
  readonly enquiryIds: readonly string[];
  readonly membershipIds: readonly string[];
  readonly invitationIds: readonly string[];
  /** What let the account, or its address, in to an event's own page. */
  readonly participantIds: readonly string[];
}

const NOTHING_TAKEN: TakenAway = { layoutIds: [], enquiryIds: [], membershipIds: [], invitationIds: [], participantIds: [] };

/**
 * Takes away everything the row held beyond a customer's access. The row
 * becomes a customer with no venue. The allergy notes it asked us to remember
 * end with it: they are kept with the account, and with the account gone
 * nobody could see or remove them. A row that held a venue or platform role
 * gives up the layouts and enquiries it owns (releaseOwnedWork says why);
 * a customer's own layouts and enquiries stay theirs. The email's pending
 * invitations are revoked and the row's active and invited memberships, and
 * the email's invited ones that never connected, removed, so no invitation
 * sent before the deletion is accepted by a new account with the same email.
 * What let the account or its email in to an event's page ends the same way:
 * whoever signs in with that address next is let in again only by the venue.
 * Removing someone from a venue's team (services/venue-team-removal.ts)
 * takes the same steps, kept to that venue's invitations and workspaces.
 */
async function takeAccessAway(tx: WebhookTransaction, row: DeletedAccountRow, updatedAt: Date): Promise<TakenAway> {
  const email = emailKey(row.email);
  await tx.update(users).set({ clerkId: null, ...OFFBOARDED_ACCESS, updatedAt }).where(eq(users.id, row.id));
  const heldAccess = !(isClientSideRole(row.role) && row.platformRole === "none");
  const work = heldAccess ? await releaseOwnedWork(tx, row.id) : { layoutIds: [], enquiryIds: [] };
  const invitationIds = await revokePendingInvitations(tx, email, updatedAt);
  const membershipIds = await removeMemberships(tx, row.id, email, updatedAt);
  await endRememberedNotesWithAccount(tx, row.id, updatedAt);
  const participantIds = await endWithAccount(tx, row.id, email, updatedAt);
  return { layoutIds: work.layoutIds, enquiryIds: work.enquiryIds, membershipIds, invitationIds, participantIds };
}

/** The record's summary, worded by what the deletion actually took. */
function deletionSummary(row: DeletedAccountRow | undefined, taken: TakenAway): string {
  if (row === undefined) return "Clerk deleted this account; no user was linked to it, and none can be.";
  const tookAccess = row.role !== OFFBOARDED_ACCESS.role || row.venueId !== null || row.platformRole !== OFFBOARDED_ACCESS.platformRole
    || taken.layoutIds.length > 0 || taken.enquiryIds.length > 0 || taken.membershipIds.length > 0 || taken.invitationIds.length > 0
    || taken.participantIds.length > 0;
  return tookAccess
    ? "Clerk deleted this account; its user was unlinked, lost the access this record lists, and cannot be linked to it again."
    : "Clerk deleted this account; its user was unlinked and cannot be linked to it again.";
}

/**
 * One try at the deletion, in its own transaction, holding the email's lock
 * (when the account was linked to a row with that email) and then the
 * account's: the order a first sign-in takes them (getUserByClerkId), so a
 * deletion never waits in a cycle with a sign-in, an invitation or a
 * cancellation for the same email. False, with nothing written, when the row
 * found under the locks has another email than the one locked.
 */
async function offboardDeletedAccount(
  tx: WebhookTransaction,
  clerkId: string,
  lockedEmail: string | null,
  updatedAt: Date,
): Promise<boolean> {
  if (lockedEmail !== null) await lockAuthEmail(tx, emailKey(lockedEmail));
  await lockClerkAccount(tx, clerkId);
  const [linked] = await tx.select({ id: users.id, email: users.email, role: users.role, venueId: users.venueId,
    platformRole: users.platformRole }).from(users).where(eq(users.clerkId, clerkId)).limit(1).for("update");
  if (linked !== undefined && linked.email !== lockedEmail) return false;
  const taken = linked === undefined ? NOTHING_TAKEN : await takeAccessAway(tx, linked, updatedAt);
  // A retried delivery finds the row unlinked and the record written.
  if (await clerkAccountDeleted(tx, clerkId)) return true;
  await tx.insert(generalAuditLog).values({ ...CLERK_ACCOUNT_DELETED, actorUserId: null, targetId: clerkId,
    summary: deletionSummary(linked, taken),
    // Every id taken, so whoever brings the person back can give them their work back deliberately.
    metadata: linked === undefined ? null : { userId: linked.id, role: linked.role, venueId: linked.venueId,
      platformRole: linked.platformRole, layoutIds: [...taken.layoutIds], enquiryIds: [...taken.enquiryIds], membershipIds: [...taken.membershipIds],
      invitationIds: [...taken.invitationIds], participantIds: [...taken.participantIds] } });
  return true;
}

export function databasePersistence(db: Database): ClerkWebhookPersistence {
  return {
    resolveCreatedUser: async (clerkId, email) => {
      const user = await getUserByClerkId(db, clerkId, email);
      return user === null ? null : { id: user.id };
    },
    updateUserById: async (userId, values) => {
      await db.update(users).set(values).where(eq(users.id, userId));
    },
    updateUserByClerkId: async (clerkId, values) => {
      await db.update(users).set(values).where(eq(users.clerkId, clerkId));
    },
    unlinkUser: async (clerkId, updatedAt) => {
      // One transaction: the row is never unlinked without the record that
      // keeps the deleted account from linking it again (auth.ts), and never
      // keeps more than a customer's access. A person offboarded by deleting
      // their Clerk account leaves the venue's team, its emails, its
      // workspace and its events; a new account with the same email signs in
      // as a customer with no venue, and only an email invitation sent after
      // the deletion brings a venue role back (or a pending domain-wide
      // invitation for its domain, which nothing writes today). The email
      // is read unlocked to take its lock first, and checked again under
      // the locks.
      for (let attempt = 0; attempt < OFFBOARDING_ATTEMPTS; attempt += 1) {
        const [unlocked] = await db.select({ email: users.email }).from(users).where(eq(users.clerkId, clerkId)).limit(1);
        if (await db.transaction((tx) => offboardDeletedAccount(tx, clerkId, unlocked?.email ?? null, updatedAt))) return;
      }
      // Answered 503, so Clerk delivers the deletion again.
      throw new Error("The deleted account's email changed during each try; the deletion waits for Clerk's next delivery");
    },
  };
}

function headerValue(value: string | readonly string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export async function webhookRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const webhookSecret = process.env["CLERK_WEBHOOK_SECRET"];
  const persistence = databasePersistence(opts.db);

  server.post("/clerk", { config: { rawBody: true } }, async (request, reply) => {
    if (webhookSecret === undefined || webhookSecret === "") {
      server.log.error("CLERK_WEBHOOK_SECRET unset — refusing webhook to avoid accepting unsigned events");
      return reply.status(500).send({ error: "Webhook verification not configured", code: "INTERNAL_ERROR" });
    }

    const svixId = headerValue(request.headers["svix-id"]);
    const svixTimestamp = headerValue(request.headers["svix-timestamp"]);
    const svixSignature = headerValue(request.headers["svix-signature"]);
    if (svixId === undefined || svixTimestamp === undefined || svixSignature === undefined) {
      return reply.status(401).send({ error: "Missing svix headers", code: "UNAUTHORIZED" });
    }

    const body = request.rawBody;
    if (body === undefined) {
      return reply.status(500).send({ error: "Raw body not available", code: "INTERNAL_ERROR" });
    }
    try {
      const wh = new Webhook(webhookSecret);
      wh.verify(body.toString("utf-8"), {
        "svix-id": svixId,
        "svix-timestamp": svixTimestamp,
        "svix-signature": svixSignature,
      });
    } catch {
      return reply.status(401).send({ error: "Invalid webhook signature", code: "UNAUTHORIZED" });
    }

    const parsed = parseClerkWebhookPayload(request.body);
    if (parsed.kind === "invalid") {
      server.log.warn({ issues: parsed.issues }, "Rejected malformed Clerk webhook payload");
      return reply.status(400).send({
        error: "Invalid Clerk webhook payload",
        code: "VALIDATION_ERROR",
        details: parsed.issues,
      });
    }
    if (parsed.kind === "ignored") {
      return reply.status(200).send({ received: true, ignored: true });
    }

    try {
      const result = await processClerkWebhookEvent(parsed.event, persistence);
      if (result.status === "ignored") {
        server.log.warn(result, "Clerk user event ignored by access policy");
      } else {
        // An account deleted here is off every team: its open screens stop
        // hearing the venue now (ws/diary-access.ts).
        emit(server.log, "access.changed", { userId: null, clerkId: result.clerkId, at: new Date().toISOString() });
      }
      return reply.status(200).send({ received: true });
    } catch (err) {
      server.log.error({ err, type: parsed.event.type }, "Clerk webhook processing failed");
      return reply.status(503).send({
        error: "Webhook processing failed; retry delivery",
        code: "WEBHOOK_PROCESSING_FAILED",
        retryable: true,
      });
    }
  });
}
