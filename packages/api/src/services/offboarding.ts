import { and, eq, inArray, isNull, or } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { configurations, configurationViewTokens, enquiries, userInvitations, workspaceMemberships, workspaces } from "../db/schema.js";
import { normalizeAuthEmail } from "../middleware/auth-email.js";

// ---------------------------------------------------------------------------
// The steps two offboardings share: deleting a person's Clerk account (the
// user.deleted webhook, routes/webhooks.ts, #499) and removing them from a
// venue's team (services/venue-team-removal.ts, T-802). Each runs inside the
// caller's transaction, under the email's lock (lockAuthEmail) and with the
// users row locked. The deletion takes every layout, enquiry, invitation and
// membership the row and email have; the removal keeps to one venue's, by
// passing `atVenue`. Without it each statement is exactly the deletion's
// (clerk-offboarding-persistence.test.ts pins their text).
// ---------------------------------------------------------------------------

export type OffboardingTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The key invitations, memberships and the email's lock use: users.email
 *  is written normalised, and this keeps any older row to the same key. */
export function emailKey(email: string): string {
  return normalizeAuthEmail(email) ?? email.trim().toLowerCase();
}

/** The layouts and enquiries a row gave up. */
export interface ReleasedWork {
  readonly layoutIds: readonly string[];
  readonly enquiryIds: readonly string[];
}

/**
 * Every layout and enquiry the row owns stops being its: at every venue for
 * the deletion, whose account is gone; with `atVenue`, at that venue only, for
 * a removal from its team, so the person keeps, as a customer, what they own
 * at any other venue (their own plans there and the events those admit them
 * to). Owning a layout linked to an event is what admits a customer to that event
 * (clientHoldsEventLink), so a layout made by a member of staff would
 * otherwise admit the person, as a customer, to the event's schedule, client
 * threads, room's day, window proposals and requests. Owned by nobody, a
 * layout is its venue's: every owner check (canAccessResource,
 * canJoinLayoutLive, the event link) passes only the venue's floor, and the
 * claim and guest paths read only public previews, which no owned layout is.
 * Its updated_at is left: nobody worked on it. The enquiries such a row made
 * (POST /enquiries, from a layout it owned) go the same way, since they hold
 * the details of a customer the venue gave the person: owned by nobody, an
 * enquiry opens only to the venue and platform administrators
 * (canWorkEnquiry, the upload check), is in no customer's list, and stays in
 * the venue's inbox and its recent and upcoming lists, which never read the
 * owner (it has no guest email, so it is on no lead profile).
 */
export async function releaseOwnedWork(tx: OffboardingTransaction, userId: string, atVenue?: string): Promise<ReleasedWork> {
  const layouts = await tx.update(configurations).set({ userId: null })
    .where(atVenue === undefined ? eq(configurations.userId, userId)
      : and(eq(configurations.userId, userId), eq(configurations.venueId, atVenue)))
    .returning({ id: configurations.id });
  const ownEnquiries = await tx.update(enquiries).set({ userId: null })
    .where(atVenue === undefined ? eq(enquiries.userId, userId)
      : and(eq(enquiries.userId, userId), eq(enquiries.venueId, atVenue)))
    .returning({ id: enquiries.id });
  return { layoutIds: layouts.map((layout) => layout.id), enquiryIds: ownEnquiries.map((enquiry) => enquiry.id) };
}

/**
 * Stops every working link that the person leaves behind. Those that show one of the row's plans: at every venue when the
 * account is deleted, a customer's too, because afterwards nobody is left who could stop them; with `atVenue`, at that
 * venue only, for a removal from its team, because the plans become the venue's and what it draws in them next is not for
 * whoever was sent a link before. And those that the person made to plans of the venue's own, whose addresses they may
 * have kept. Called before releaseOwnedWork, which takes the owner off, and with the person's own row held: whoever
 * makes a link holds that row first (services/plan-share-links.ts), so one being made at that moment is there by now and
 * is stopped too, or finds the person gone. The plans' rows are held FOR NO KEY UPDATE, as releaseOwnedWork's own write
 * holds them: whoever only needs a plan's row to exist does not wait.
 */
export async function stopLinksLeftBehind(tx: OffboardingTransaction, userId: string, stoppedAt: Date, atVenue?: string): Promise<void> {
  const plans = await tx.select({ id: configurations.id }).from(configurations)
    .where(atVenue === undefined ? eq(configurations.userId, userId)
      : and(eq(configurations.userId, userId), eq(configurations.venueId, atVenue)))
    .orderBy(configurations.id).for("no key update");
  if (plans.length > 0) {
    await tx.update(configurationViewTokens).set({ revokedAt: stoppedAt })
      .where(and(inArray(configurationViewTokens.configurationId, plans.map((plan) => plan.id)), isNull(configurationViewTokens.revokedAt)));
  }
  await tx.update(configurationViewTokens).set({ revokedAt: stoppedAt })
    .where(and(eq(configurationViewTokens.madeBy, userId), isNull(configurationViewTokens.revokedAt), atVenue === undefined ? undefined
      : inArray(configurationViewTokens.configurationId, tx.select({ id: configurations.id }).from(configurations).where(eq(configurations.venueId, atVenue)))));
}

/** Revokes the email's pending invitations (at one venue, with `atVenue`),
 *  so none is accepted after the offboarding. Returns their ids. */
export async function revokePendingInvitations(
  tx: OffboardingTransaction,
  email: string,
  updatedAt: Date,
  atVenue?: string,
): Promise<string[]> {
  const invitations = await tx.update(userInvitations).set({ status: "revoked", updatedAt })
    .where(and(eq(userInvitations.email, email), eq(userInvitations.status, "pending"), isNull(userInvitations.acceptedAt),
      atVenue === undefined ? undefined : eq(userInvitations.venueId, atVenue)))
    .returning({ id: userInvitations.id });
  return invitations.map((invitation) => invitation.id);
}

/**
 * Removes the row's active and invited memberships, and the email's invited
 * ones that never connected (a membership another user connected is theirs,
 * whatever address it was made under). With `atVenue`, only those in the
 * workspaces whose primary venue it is. Returns their ids.
 */
export async function removeMemberships(
  tx: OffboardingTransaction,
  userId: string,
  email: string,
  updatedAt: Date,
  atVenue?: string,
): Promise<string[]> {
  const theirs = or(
    and(eq(workspaceMemberships.userId, userId), inArray(workspaceMemberships.status, ["active", "invited"])),
    and(isNull(workspaceMemberships.userId), eq(workspaceMemberships.email, email), eq(workspaceMemberships.status, "invited")),
  );
  const memberships = await tx.update(workspaceMemberships).set({ status: "removed", updatedAt })
    .where(atVenue === undefined ? theirs : and(theirs, inArray(workspaceMemberships.workspaceId,
      tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.primaryVenueId, atVenue)))))
    .returning({ id: workspaceMemberships.id });
  return memberships.map((membership) => membership.id);
}
