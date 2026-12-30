import type { IncomingHttpHeaders } from "node:http";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { enquiries } from "../db/schema.js";

// ---------------------------------------------------------------------------
// One Send of a public enquiry form is one enquiry.
//
// An answer can be lost after the enquiry was kept: the signal goes, or the
// server restarts. The guest is told that nobody can say whether it arrived
// and sends it again, and the venue then had two enquiries, two notices and
// two emails for one guest. The web app gives a Send a key (Idempotency-Key)
// and gives the same key to the same words sent again without an answer
// (packages/web/src/api/enquiry-send-key.ts). The key is kept with the
// enquiry, once for each venue (enquiries_idempotency_idx, migration 0120).
//
// The key alone is never taken for the enquiry: what was sent must be what was
// kept. An enquiry whose key is known but whose words differ is kept as its
// own, since losing one is worse than keeping two. So is one whose date,
// occasion, guest count or message was changed between the two Sends. One that
// was only moved on, declined or archived meanwhile is still the same enquiry.
// A page that sends no key, or one that is no uuid, is served as before.
//
// An enquiry that brings the version of its plan is held to its key: the
// version is kept under it too (services/plan-enquiry.ts), so such a Send is
// answered with what it made or refused, and never kept beside its key.
// ---------------------------------------------------------------------------

/** What a guest sent, in the columns that keep it. */
export type EnquiryAsSent = Pick<
  typeof enquiries.$inferSelect,
  "guestEmail" | "guestPhone" | "guestName" | "preferredDate" | "eventType" | "estimatedGuests" | "message"
  | "configurationId" | "spaceId" | "roomChosen"
>;

export interface KeptEnquiry {
  readonly enquiry: typeof enquiries.$inferSelect;
  /** Whether it holds what was sent now. */
  readonly same: boolean;
  /** Whether it holds what the guest wrote now and the plan they sent, wherever it is filed: a room taken out of use
   *  between two Sends moves the second to another room, and that is not of the guest's making. */
  readonly words: boolean;
}

const SendKey = z.uuid();

/** The key a Send came with; null for none, or for one that is no uuid. */
export function sendKeyOf(headers: IncomingHttpHeaders): string | null {
  const key = SendKey.safeParse(headers["idempotency-key"]);
  return key.success ? key.data.toLowerCase() : null;
}

/** The enquiry this venue keeps under a Send's key, or null when it has none. */
export async function keptEnquiry(
  conn: Pick<Database, "select">,
  venueId: string,
  key: string,
  sent: EnquiryAsSent,
): Promise<KeptEnquiry | null> {
  const [enquiry] = await conn.select().from(enquiries)
    .where(and(eq(enquiries.venueId, venueId), eq(enquiries.idempotencyKey, key)))
    .limit(1);
  if (enquiry === undefined) return null;
  const words = enquiry.guestEmail === sent.guestEmail
    && enquiry.guestPhone === sent.guestPhone
    && enquiry.guestName === sent.guestName
    && enquiry.preferredDate === sent.preferredDate
    && enquiry.eventType === sent.eventType
    && enquiry.estimatedGuests === sent.estimatedGuests
    && enquiry.message === sent.message
    && enquiry.configurationId === (sent.configurationId?.toLowerCase() ?? null);
  return { enquiry, words, same: words && enquiry.spaceId === sent.spaceId && enquiry.roomChosen === sent.roomChosen };
}
