import { and, count, eq, ne, sql } from "drizzle-orm";
import { PlatformRoleSchema, VENUE_TEAM_ROLES, type PlatformRole, type VenueTeamRemovalRefusal } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { generalAuditLog, users } from "../db/schema.js";
import { lockAuthEmail } from "../middleware/auth.js";
import { canManageVenueTeam } from "../utils/query.js";
import {
  emailKey, releaseOwnedWork, removeMemberships, revokePendingInvitations, type OffboardingTransaction,
} from "./offboarding.js";
import { endWithAccount } from "./event-participation.js";

// ---------------------------------------------------------------------------
// Removing someone from a venue's team (T-802). The founder decided on 6
// December 2026 that it works as account deletion does: a venue
// administrator takes a person off the Team tab and they are offboarded the
// way deleting their Clerk account offboards them (routes/webhooks.ts, #499),
// with the steps in
// services/offboarding.ts, except that they keep their account:
//   - the row becomes a customer with no venue (role client). It keeps its
//     clerk_id, email and platform role, writes no deleted-account record,
//     and so still signs in, as a customer;
//   - every layout and enquiry it owns at this venue loses its owner and so
//     becomes the venue's (releaseOwnedWork says why). What it owns at any
//     other venue stays its own, with the customer access that brings: a
//     removal from one venue's team changes nothing at another venue. (A
//     person who was once another venue's staff may still own layouts made
//     there; that is older than this removal, which neither creates nor
//     fixes it.);
//   - this venue's pending invitations for the email are revoked, and the
//     row's active and invited memberships in this venue's workspaces, with
//     the email's never-connected invited ones there, removed. Another
//     venue's invitations and memberships stay;
//   - what let them, or their email, in to the page of an event here as a
//     client ends (event-participation.ts): the venue lets them in again if
//     they are now one;
//   - one general_audit_log record names the remover, the person and every
//     id taken, so whoever invites them back can return work deliberately.
// Only an invitation sent after the removal brings a venue role back.
// ---------------------------------------------------------------------------

export const MEMBER_REMOVED = { action: "venue_team.member_removed", targetType: "user" } as const;

/** Tries at taking the person's email lock before giving up: each further
 *  try follows an email changed between the read and the lock. */
const REMOVAL_ATTEMPTS = 3;

const TEAM_ROLES: ReadonlySet<string> = new Set(VENUE_TEAM_ROLES);

export interface TeamRemovalRequest {
  readonly venueId: string;
  readonly userId: string;
  readonly actorUserId: string;
}

/** What the removal took besides the row's role and venue. */
export interface TakenFromMember {
  readonly role: string;
  readonly layoutIds: readonly string[];
  readonly enquiryIds: readonly string[];
  readonly membershipIds: readonly string[];
  readonly invitationIds: readonly string[];
  readonly participantIds: readonly string[];
}

export type TeamRemovalResult =
  | { readonly kind: "removed"; readonly taken: TakenFromMember }
  | { readonly kind: "refused"; readonly code: VenueTeamRemovalRefusal };

const EMAIL_CHANGED = Symbol("email changed");

function refused(code: VenueTeamRemovalRefusal): TeamRemovalResult {
  return { kind: "refused", code };
}

/** Whether a users row is on this venue's team: the people its Team list shows. */
function onThisTeam(person: { readonly venueId: string | null; readonly role: string }, venueId: string): boolean {
  return person.venueId === venueId && TEAM_ROLES.has(person.role);
}

function platformRoleOf(raw: string): PlatformRole {
  const parsed = PlatformRoleSchema.safeParse(raw);
  return parsed.success ? parsed.data : "none";
}

/** Serialises every removal from one venue's team. Only removals take it,
 *  and each takes it first, before any other lock. */
async function lockVenueTeam(tx: OffboardingTransaction, venueId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`venue-team:${venueId}`}, 0))`);
}

/**
 * One try at the removal, in its own transaction. Nothing is written until
 * every check has passed, so a refusal commits nothing.
 *
 * The lock order, and why it cannot wait in a cycle:
 *   1. The venue's team lock. Only removals take it and each takes it before
 *      anything else, so no transaction holding another lock ever waits on
 *      it. Two removals at one venue run one after the other: two
 *      administrators removing each other at once cannot both pass the checks
 *      below on what the other has not yet committed (write skew), and the
 *      second finds its remover gone or the last administrator protected.
 *   2. The person's email (lockAuthEmail), then
 *   3. their users row FOR NO KEY UPDATE: the house order, the email before
 *      any users row, which a first sign-in (getUserByClerkId), a venue's
 *      invitation and its cancellation (workspace-invitations.ts,
 *      onboarding.ts) and the user.deleted webhook keep too. So a removal and
 *      an invitation, a cancellation or a deletion for the same email run one
 *      after the other, and an invitation sent after the removal stands.
 * The row lock is FOR NO KEY UPDATE, not FOR UPDATE, because the removal
 * changes no key column (it writes role, venue_id and updated_at). It still
 * waits for, and holds off, every writer that takes the row FOR UPDATE (a
 * first sign-in, the user.deleted webhook, an invitation) or FOR SHARE (the
 * Foundry rights triggers of migrations 0055 and 0057), but not a transaction
 * that only needs the row to exist: a foreign key to users takes FOR KEY
 * SHARE. The person's own layout save holds their layout and then records its
 * revision under their id (that foreign key); under FOR UPDATE it would wait
 * on the removal while the removal waits on that layout, a deadlock. Under FOR
 * NO KEY UPDATE the save finishes and the removal follows.
 * The Clerk account's lock (lockClerkAccount) is not taken. It serialises
 * linking and unlinking an account, and a removal does neither: the row keeps
 * its clerk_id. A sign-in under a newer email than the row's (profile sync
 * not yet caught up) takes that email's lock and then reads the row FOR
 * UPDATE, so it meets the removal at the row, which both take after their own
 * email, and decides on the row as the removal left it. A second email lock
 * is never taken: if the email changed between the unlocked read and its
 * lock, this try writes nothing and a new transaction starts again, because
 * waiting for the new email's lock while holding the row would wait in a
 * cycle with a sign-in under that email.
 * Anyone not on this venue's team is answered from the unlocked read, before
 * their email's lock or their row is touched, so a refusal for someone at
 * another venue holds nothing of theirs and takes as long as one for nobody.
 * The locked read judges it again.
 */
async function removeOnce(
  tx: OffboardingTransaction,
  request: TeamRemovalRequest,
  now: Date,
): Promise<TeamRemovalResult | typeof EMAIL_CHANGED> {
  const { venueId, userId, actorUserId } = request;
  await lockVenueTeam(tx, venueId);

  // The remover as the database holds them now, read after any removal before
  // this one committed: the session's role may predate it.
  const [actorRow] = await tx.select({ role: users.role, venueId: users.venueId, platformRole: users.platformRole })
    .from(users).where(eq(users.id, actorUserId)).limit(1);
  const actor = actorRow === undefined ? null
    : { role: actorRow.role, venueId: actorRow.venueId, platformRole: platformRoleOf(actorRow.platformRole) };
  if (actor === null || !canManageVenueTeam(actor, venueId)) return refused("FORBIDDEN");

  // The person read unlocked: anyone not on this venue's team gets the same
  // answer as nobody at all, here, before any lock of theirs is taken, so the
  // route says nothing about who is at another venue. The email is read to
  // take its lock first, and everything is checked again under it.
  const [unlocked] = await tx.select({ email: users.email, venueId: users.venueId, role: users.role })
    .from(users).where(eq(users.id, userId)).limit(1);
  if (unlocked === undefined || !onThisTeam(unlocked, venueId)) return refused("NOT_FOUND");
  await lockAuthEmail(tx, emailKey(unlocked.email));
  const [row] = await tx.select({ id: users.id, email: users.email, role: users.role, venueId: users.venueId,
    platformRole: users.platformRole }).from(users).where(eq(users.id, userId)).limit(1).for("no key update");
  // Off the team by now: NOT_FOUND, whatever became of the email. Still on it
  // under another email: this try writes nothing and the next takes that email's lock.
  if (row === undefined || !onThisTeam(row, venueId)) return refused("NOT_FOUND");
  if (row.email !== unlocked.email) return EMAIL_CHANGED;
  if (row.platformRole !== "none" && actor.platformRole !== "admin") return refused("PLATFORM_ROLE_HOLDER");
  if (row.role === "admin") {
    // Counted under the venue's lock, after every earlier removal committed.
    // A first sign-in only ever adds an administrator. Only removals are held
    // to this: deleting a Clerk account (#499) can still take a venue's last
    // administrator, as it could before.
    const [others] = await tx.select({ n: count() }).from(users)
      .where(and(eq(users.venueId, venueId), eq(users.role, "admin"), ne(users.id, row.id)));
    if ((others?.n ?? 0) === 0) return refused("LAST_ADMIN");
  }

  const email = emailKey(row.email);
  await tx.update(users).set({ role: "client", venueId: null, updatedAt: now }).where(eq(users.id, row.id));
  const work = await releaseOwnedWork(tx, row.id, venueId);
  const invitationIds = await revokePendingInvitations(tx, email, now, venueId);
  const membershipIds = await removeMemberships(tx, row.id, email, now, venueId);
  const participantIds = await endWithAccount(tx, row.id, email, now, venueId);
  const taken: TakenFromMember = { role: row.role, layoutIds: work.layoutIds, enquiryIds: work.enquiryIds, membershipIds, invitationIds, participantIds };
  await tx.insert(generalAuditLog).values({ ...MEMBER_REMOVED, actorUserId, targetId: row.id,
    summary: `Removed ${row.email} (${row.role}) from the venue's team`,
    // Every id taken, so whoever invites the person back can give them their work back deliberately.
    metadata: { venueId, role: row.role, layoutIds: [...work.layoutIds], enquiryIds: [...work.enquiryIds],
      membershipIds: [...membershipIds], invitationIds: [...invitationIds], participantIds: [...participantIds] } });
  return { kind: "removed", taken };
}

/**
 * Takes a person off a venue's team, or says why not. The route has already
 * checked the session's right to manage the team (canManageVenueTeam); the
 * remover is judged again from the database under the venue's lock. Refused:
 * the remover themselves, anyone not on this venue's team, a holder of a
 * platform role unless a platform administrator asks, and the venue's last
 * administrator.
 */
export async function removeVenueTeamMember(
  db: Database,
  request: TeamRemovalRequest,
  now: Date = new Date(),
): Promise<TeamRemovalResult> {
  if (request.userId === request.actorUserId) return refused("CANNOT_REMOVE_SELF");
  for (let attempt = 0; attempt < REMOVAL_ATTEMPTS; attempt += 1) {
    const outcome = await db.transaction((tx) => removeOnce(tx, request, now));
    if (outcome !== EMAIL_CHANGED) return outcome;
  }
  return refused("ACCOUNT_CHANGED");
}
