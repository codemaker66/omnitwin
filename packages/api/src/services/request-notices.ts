import { eq } from "drizzle-orm";
import { dayBoardRequestPath } from "@omnitwin/types";
import { eventPlanNotifications, events } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { clipName, clipWords } from "../utils/clip-name.js";

// ---------------------------------------------------------------------------
// The inbox copy of a request, one row per audience role, so the existing
// /notifications surface (and its unread count) carries requests without a
// second delivery mechanism. The request's own steps write it, and so does a
// client's message that nobody at the venue would otherwise hear
// (services/unheard-words.ts).
// ---------------------------------------------------------------------------

export interface NotificationSeed {
  /** The request it is about: the notice opens the Day Board on it. */
  readonly requestId: string;
  readonly venueId: string;
  readonly eventId: string | null;
  readonly audienceRole: typeof eventPlanNotifications.$inferInsert["audienceRole"];
  readonly recipientUserId: string | null;
  readonly title: string;
  readonly body: string;
  readonly severity: "info" | "attention" | "urgent";
}

/** event_plan_notifications.title is varchar(180), and insertNotifications is
 *  the request paths' one insert into it. A request's title holds its room's
 *  name, which may be 200 characters, and the escalation's adds "Still
 *  waiting: ". Unclipped, a room renamed past about 140 to 157 characters
 *  after a request was raised there refused that request's escalation at
 *  every pass (22001), so it stayed due for ever (#495's review, LN2, LR3). */
export const NOTIFICATION_TITLE_MAX = 180;

/** The most a notice says as it is read back (NotificationSchema). A client's
 *  message may be twice that, and one notice that said more would keep its
 *  reader's whole inbox from being shown. */
export const NOTIFICATION_BODY_MAX = 1000;

/** Takes the event a request is about before the request itself, for a writer
 *  that goes on to tell the inbox. Each inbox row names the event, so writing
 *  one takes the event; a writer that holds the request by then can meet one
 *  that took the event first and wants the request (the people's erasure
 *  does), and the database ends one of the two. The event first, as the day's
 *  other writers take it (services/event-day-ops.ts). */
export async function holdRequestEvent(tx: Pick<Database, "select">, eventId: string | null): Promise<void> {
  if (eventId === null) return;
  await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId)).for("key share");
}

export async function insertNotifications(
  tx: Pick<Database, "insert">,
  seeds: readonly NotificationSeed[],
): Promise<readonly string[]> {
  if (seeds.length === 0) return [];
  const inserted = await tx
    .insert(eventPlanNotifications)
    .values(seeds.map((seed) => ({
      eventId: seed.eventId,
      venueId: seed.venueId,
      audienceRole: seed.audienceRole,
      recipientUserId: seed.recipientUserId,
      title: clipName(seed.title, NOTIFICATION_TITLE_MAX),
      body: clipWords(seed.body, NOTIFICATION_BODY_MAX),
      severity: seed.severity,
      actionPath: dayBoardRequestPath(seed.requestId),
    })))
    .returning({ id: eventPlanNotifications.id });
  return inserted.map((row) => row.id);
}
