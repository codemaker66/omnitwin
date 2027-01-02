import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { PLAN_VIEW_LINK_LIMIT, PlatformRoleSchema, type MakePlanLink, type PlanViewLink } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { configurationViewTokens, spaces, users, venues } from "../db/schema.js";
import { canShare, openPlanFor, type PlanCaller, type PlanOpening, type PlanRecord, type Transaction } from "./plan-access.js";
import { linkExpiry, linkOf, storedToken, workingLinksOf } from "./plan-view-links.js";
import { loadSharedPlan } from "./visitor-plan-pdf.js";

// ---------------------------------------------------------------------------
// Links that only show a plan, for whoever the plan belongs to
//
// The public three (services/plan-view-links.ts) ask for a plan's id and
// nothing else, which is right while the plan is nobody's: its id is what
// changes it. A plan with an owner is found here the way a load finds it, and
// whether the caller may give out links to it is one rule, canShare
// (services/plan-access.ts), which the load answers too.
//
// Making one holds the plan's row, so that two presses are counted one after
// the other, and so are a press and the plan being saved to an account, given
// up or removed at that moment. The page chooses the link's id and its token
// and asks with the same two until it is answered, so a link has one address
// from its first asking to its last, in whatever order they get here. An id
// with another token is refused: nothing changes the address of a link that
// somebody may have been sent.
//
// Whoever is signed in is judged by their row as it stands while the link is
// made, and not as it stood when the request began: their account can be
// deleted, or they can be taken off the venue's team, in between, and both stop
// the links there are at that moment (services/offboarding.ts). Their row is
// held before the plan's, as those two hold them.
//
// A link made here goes on when a visitor's plan is saved to an account. One
// of the public route does not, as the page that made it said, so the owner is
// shown none of those: they do not work.
// ---------------------------------------------------------------------------

/** A plan that was not opened to the caller, or is not theirs to share. */
export type NotShared = Exclude<PlanOpening, { readonly kind: "open" }> | { readonly kind: "not-yours-to-share" };

export type MakePlanLinkResult =
  | { readonly kind: "made"; readonly link: PlanViewLink }
  | { readonly kind: "limit" | "room-gone" | "id-taken" }
  | NotShared;

/** The plan, for whoever may give it out: by a link, or on paper (services/plan-paper.ts). */
export async function planToShare(
  tx: Transaction, planId: string, caller: PlanCaller, options: { readonly forUpdate: boolean },
): Promise<{ readonly kind: "open"; readonly plan: PlanRecord } | NotShared> {
  const opening = await openPlanFor(tx, { id: planId }, caller, options);
  if (opening.kind !== "open") return opening;
  return canShare(opening.plan, caller.user, opening.reader) ? { kind: "open", plan: opening.plan } : { kind: "not-yours-to-share" };
}

/** Whoever asks, as their row stands now, held so that it stays so to the end; null once their account is gone. */
async function asTheyAreNow(tx: Transaction, caller: PlanCaller): Promise<PlanCaller | null> {
  if (caller.user === null) return caller;
  const [row] = await tx.select({ clerkId: users.clerkId, role: users.role, platformRole: users.platformRole, venueId: users.venueId })
    .from(users).where(eq(users.id, caller.user.id)).limit(1).for("share");
  if (row === undefined || row.clerkId === null) return null;
  // A platform role that this version does not know gives nothing, as at the sign-in (middleware/auth.ts).
  const platformRole = PlatformRoleSchema.catch("none").parse(row.platformRole);
  return { ...caller, user: { ...caller.user, role: row.role, platformRole, venueId: row.venueId } };
}

export async function makePlanLink(
  db: Database, planId: string, { id, token }: MakePlanLink, caller: PlanCaller, now: Date = new Date(),
): Promise<MakePlanLinkResult> {
  return db.transaction(async (tx): Promise<MakePlanLinkResult> => {
    const asker = await asTheyAreNow(tx, caller);
    if (asker === null) return { kind: "not-found" };
    const found = await planToShare(tx, planId, asker, { forUpdate: true });
    if (found.kind !== "open") return found;
    const isTheVenues = !found.plan.isPublicPreview && found.plan.ownerId === null;
    // A link never shows a plan that its page could not draw.
    const shown = await loadSharedPlan(tx, planId);
    if (shown === null) return { kind: "room-gone" };

    const stored = storedToken(token);
    const [before] = await tx.select().from(configurationViewTokens).where(eq(configurationViewTokens.id, id)).limit(1);
    if (before !== undefined) {
      const isThis = before.configurationId === planId && before.tokenHash === stored.tokenHash && before.outlivesClaim;
      // One that was stopped, or whose day has come, does not work again because an old request gets here late.
      return isThis && before.revokedAt === null && before.expiresAt > now ? { kind: "made", link: linkOf(before, shown.timezone) } : { kind: "id-taken" };
    }

    const [counted] = await tx.select({ live: sql<number>`count(*)::int` }).from(configurationViewTokens)
      .where(workingLinksOf(found.plan, now));
    if ((counted?.live ?? 0) >= PLAN_VIEW_LINK_LIMIT) return { kind: "limit" };
    const [made] = await tx.insert(configurationViewTokens)
      .values({ id, configurationId: planId, ...stored, outlivesClaim: true, madeBy: isTheVenues ? asker.user?.id ?? null : null, createdAt: now, expiresAt: linkExpiry(now) })
      .onConflictDoNothing().returning();
    // Made for another plan since it was looked for, or that plan's token.
    if (made === undefined) return { kind: "id-taken" };
    return { kind: "made", link: linkOf(made, shown.timezone) };
  });
}

/**
 * The plan's working links, newest first, whoever made them; and whether the venue uses the plan's room, because no link
 * opens anything while it does not (loadSharedPlan).
 */
export async function readPlanLinks(
  db: Database, planId: string, caller: PlanCaller, now: Date = new Date(),
): Promise<{ readonly kind: "read"; readonly links: readonly PlanViewLink[]; readonly roomInUse: boolean } | NotShared> {
  return db.transaction(async (tx) => {
    const found = await planToShare(tx, planId, caller, { forUpdate: false });
    if (found.kind !== "open") return found;
    const [venue] = await tx.select({ timezone: venues.timezone }).from(venues).where(eq(venues.id, found.plan.venue.id)).limit(1);
    const inUse = await tx.select({ id: spaces.id }).from(spaces).innerJoin(venues, eq(venues.id, spaces.venueId))
      .where(and(eq(spaces.id, found.plan.space.id), eq(venues.id, found.plan.venue.id), isNull(spaces.deletedAt), isNull(venues.deletedAt))).limit(1);
    const rows = await tx.select().from(configurationViewTokens)
      .where(workingLinksOf(found.plan, now))
      .orderBy(desc(configurationViewTokens.createdAt), desc(configurationViewTokens.id));
    return { kind: "read", links: rows.map((row) => linkOf(row, venue?.timezone ?? null)), roomInUse: inUse.length > 0 };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/** Stops one of the plan's links. One that has stopped already keeps the time it first stopped. */
export async function stopPlanLink(
  db: Database, planId: string, linkId: string, caller: PlanCaller, now: Date = new Date(),
): Promise<{ readonly kind: "stopped" | "no-such-link" } | NotShared> {
  return db.transaction(async (tx) => {
    const found = await planToShare(tx, planId, caller, { forUpdate: true });
    if (found.kind !== "open") return found;
    const stopped = await tx.update(configurationViewTokens)
      .set({ revokedAt: sql`coalesce(${configurationViewTokens.revokedAt}, ${now.toISOString()}::timestamptz)` })
      .where(and(eq(configurationViewTokens.id, linkId), eq(configurationViewTokens.configurationId, planId)))
      .returning({ id: configurationViewTokens.id });
    return { kind: stopped.length === 0 ? "no-such-link" : "stopped" };
  });
}
