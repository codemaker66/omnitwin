import {
  EventPlanAudienceRoleSchema,
  type EventPlanAudienceRole,
  type EventPlanNotificationSeverity,
} from "@omnitwin/types";
import { and, eq, gte, isNull } from "drizzle-orm";
import { eventPlanNotificationReads, eventPlanNotifications } from "../db/schema.js";
import type { Database } from "../db/client.js";

/** The pool, or a transaction the notice is written inside. */
export type NoticeConn = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

// ---------------------------------------------------------------------------
// Commercial notifications — the ones that fire without an event.
//
// `recordEventPlanChange` is the operational spine: it writes an
// `event_plan_changes` row first, and that table's `event_id` is NOT NULL.
// So every notification the product could raise had to hang off an event.
// A public enquiry has no event. A proposal with no linked configuration has
// no event either. Both used to fall silently through
// `recordProposalLifecycleChange`'s `if (context === null) return;`, which is
// how "a client accepted the proposal" reached nobody.
//
// `event_plan_notifications` already allows a null `change_id` and `event_id`
// (schema.ts), and the notification list route already admits event-less rows
// through `notificationEventScope`'s `personal` branch while still requiring
// the reader's venue and role to match. So a venue-scoped, event-less
// notification is representable today — no migration, no schema change.
// ---------------------------------------------------------------------------

/**
 * Who hears about commercial events: every role that works the pipeline
 * (canManageCommercial), so a manager hears of a new enquiry as sales does.
 * Filtered against the live audience-role vocabulary at module load, so this
 * list can name a role the deployed role set does not have yet without
 * throwing: the role simply starts being notified the moment it exists.
 */
const COMMERCIAL_AUDIENCE_ROLE_NAMES: readonly string[] = ["staff", "admin", "sales", "manager"];

export const COMMERCIAL_AUDIENCE_ROLES: readonly EventPlanAudienceRole[] =
  COMMERCIAL_AUDIENCE_ROLE_NAMES.filter(
    (name): name is EventPlanAudienceRole => EventPlanAudienceRoleSchema.safeParse(name).success,
  );

export interface CommercialNotificationInput {
  readonly venueId: string;
  readonly title: string;
  readonly body: string;
  readonly severity: EventPlanNotificationSeverity;
  /** Where the notification takes the reader. Dashboard `?view=` URLs only —
   *  the same deep-link vocabulary the reviewer email uses. */
  readonly actionPath: string | null;
  /** The person at the venue whose own press this tells the others about:
   *  it is not news to them, so their copy is already read. */
  readonly alreadyReadBy?: string;
  /** What the notice is about was written then. When the venue has had this
   *  very notice since, about the same page, it is not written again. Two
   *  callers must take turns, or each finds none. */
  readonly unlessToldSince?: Date;
}

/** Trim to the column's limit rather than letting a long client note fail the
 *  insert and take the enquiry or the acceptance down with it. */
function bounded(value: string, max: number, fallback: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) return fallback;
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

/**
 * Raise one venue-scoped notification per commercial audience role.
 * Returns the number of rows written so callers can log a real count.
 */
export async function notifyCommercialTeam(
  db: NoticeConn,
  input: CommercialNotificationInput,
): Promise<number> {
  return (await notifyVenueRoles(db, { ...input, audienceRoles: COMMERCIAL_AUDIENCE_ROLES })).length;
}

/**
 * Raise one venue-scoped, event-less notification per audience role: the
 * same shape as the commercial team's, for any venue team a change concerns
 * (a supplier's response goes to the people running the day). Returns the ids
 * of the rows written, for a caller that announces them to open pages; none
 * where nothing new was told.
 */
export async function notifyVenueRoles(
  db: NoticeConn,
  input: CommercialNotificationInput & { readonly audienceRoles: readonly EventPlanAudienceRole[] },
): Promise<readonly string[]> {
  if (input.audienceRoles.length === 0) return [];

  const rows = input.audienceRoles.map((audienceRole) => ({
    changeId: null,
    eventId: null,
    venueId: input.venueId,
    audienceRole,
    recipientUserId: null,
    title: bounded(input.title, 180, "Commercial update"),
    body: bounded(input.body, 1000, "A commercial record changed."),
    severity: input.severity,
    actionPath: input.actionPath === null ? null : bounded(input.actionPath, 500, "/dashboard"),
  }));

  const [first] = rows;
  if (input.unlessToldSince !== undefined && first !== undefined) {
    const [told] = await db.select({ id: eventPlanNotifications.id }).from(eventPlanNotifications)
      .where(and(
        eq(eventPlanNotifications.venueId, first.venueId),
        gte(eventPlanNotifications.createdAt, input.unlessToldSince),
        eq(eventPlanNotifications.title, first.title),
        eq(eventPlanNotifications.body, first.body),
        first.actionPath === null ? isNull(eventPlanNotifications.actionPath) : eq(eventPlanNotifications.actionPath, first.actionPath),
      )).limit(1);
    if (told !== undefined) return [];
  }

  const reader = input.alreadyReadBy;
  const written = await db.insert(eventPlanNotifications).values(rows).returning({ id: eventPlanNotifications.id });
  if (reader !== undefined) {
    await db.insert(eventPlanNotificationReads)
      .values(written.map((row) => ({ notificationId: row.id, userId: reader })))
      .onConflictDoNothing();
  }
  return written.map((row) => row.id);
}
