import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { configurations, eventConfigurationLinks, generalAuditLog, layoutVariants } from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { configLockedBody, lockHolds } from "../middleware/require-editable-config.js";
import { canWriteEvents } from "../utils/query.js";
import { RETRY_ANSWER, lockConflictOf } from "../utils/sql-state.js";

// ---------------------------------------------------------------------------
// Taking a layout out (T-1062). It is a soft delete: the row stays, and every
// read passes it over.
//
// Two people may. Whoever made the layout, while it is still theirs alone: the
// review lock does not hold it and no event of the venue uses it. And whoever
// may change events at the layout's venue, which is also how the office closes
// a client's door to an event (services/conversations.ts, clientHoldsEventLink:
// a client is admitted by a link to a plan that still exists). A hallkeeper
// works from a layout and takes none out but their own. The review lock holds
// everyone it holds from any other write: while the venue is judging a layout
// or has approved it, only the venue's own admin can take it out.
//
// The row is held FOR UPDATE before anything is judged. A review move and a
// second removal wait for that hold, and so does an event that is being tied
// to the layout, whose foreign key asks for the row: what is judged is what
// stands when it is written. The line that says who took it out is written with
// it, or neither is.
// ---------------------------------------------------------------------------

export type LayoutRemoval =
  | { readonly kind: "removed" }
  | { readonly kind: "refused"; readonly status: 403 | 404 | 409; readonly body: { readonly error: string; readonly code: string; readonly reviewStatus?: string } };

const refused = (status: 403 | 404 | 409, body: { readonly error: string; readonly code: string; readonly reviewStatus?: string }): LayoutRemoval =>
  ({ kind: "refused", status, body });

const NOT_FOUND = refused(404, { error: "Configuration not found", code: "NOT_FOUND" });
const NOT_ALLOWED = refused(403, { error: "Insufficient permissions", code: "FORBIDDEN" });
const AN_EVENT_USES_IT = refused(409, {
  error: "An event at the venue uses this layout. Ask the venue to take it out.",
  code: "LAYOUT_HAS_EVENT",
});

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Whether an event of the venue uses the layout: by a link of its own, or as one of the event's candidates. */
async function anEventUses(tx: Transaction, configurationId: string): Promise<boolean> {
  const [link] = await tx.select({ id: eventConfigurationLinks.id }).from(eventConfigurationLinks)
    .where(eq(eventConfigurationLinks.configurationId, configurationId)).limit(1);
  if (link !== undefined) return true;
  const [variant] = await tx.select({ id: layoutVariants.id }).from(layoutVariants)
    .where(eq(layoutVariants.configurationId, configurationId)).limit(1);
  return variant !== undefined;
}

/** Takes a layout out for this user, or says why it stays. */
export async function removeLayout(db: Database, configurationId: string, user: JwtUser): Promise<LayoutRemoval> {
  try {
    return await db.transaction(async (tx) => {
      const [layout] = await tx.select({ ownerId: configurations.userId, venueId: configurations.venueId, reviewStatus: configurations.reviewStatus })
        .from(configurations)
        .where(and(eq(configurations.id, configurationId), isNull(configurations.deletedAt)))
        .limit(1)
        .for("update");
      if (layout === undefined) return NOT_FOUND;

      const office = canWriteEvents(user, layout.venueId);
      if (!office && layout.ownerId !== user.id) return NOT_ALLOWED;
      if (lockHolds(user, layout.venueId, layout.reviewStatus)) return refused(409, configLockedBody(layout.reviewStatus));
      const used = await anEventUses(tx, configurationId);
      if (used && !office) return AN_EVENT_USES_IT;

      const now = new Date();
      await tx.update(configurations).set({ deletedAt: now, updatedAt: now }).where(eq(configurations.id, configurationId));
      await tx.insert(generalAuditLog).values({
        actorUserId: user.id,
        action: "configuration.removed",
        targetType: "configuration",
        targetId: configurationId,
        summary: "A layout was taken out",
        metadata: { venueId: layout.venueId, reviewStatus: layout.reviewStatus, eventUsedIt: used, byItsOwner: layout.ownerId === user.id },
      });
      return { kind: "removed" };
    });
  } catch (error) {
    if (lockConflictOf(error) === null) throw error;
    return refused(409, RETRY_ANSWER);
  }
}
