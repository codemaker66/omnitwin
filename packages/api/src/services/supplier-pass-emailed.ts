import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  EVENT_ENDED_STATUSES,
  type SupplierPassEmailRefusal,
  type SupplierPassEmailed,
  type SupplierPassEmailing,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { events, supplierCoordinationShareTokens, users, venues } from "../db/schema.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { ONCE_QUIET_SECONDS, isDefaultEmailFrom, isEmailDeliveryConfigured } from "./email.js";
import { emailStanding, readEmails } from "./email-standing.js";
import { answersTo } from "./enquiry-replies.js";
import { EMAILED_LINK_PREFIX, publicAddress } from "./proposal-link.js";

// ---------------------------------------------------------------------------
// What is known of the emails that carried suppliers' passes, and whether one
// can be sent from here. The link's row says that a pass went by email, who
// pressed and when; what became of the email is its own row
// (email-standing.ts), under a key made of the pass and the link. Nothing
// here holds the link.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

export const PASS_EMAIL_KIND = "supplier-pass-emailed";
const passEmailKey = (packId: string, linkId: string): string => `${PASS_EMAIL_KIND}:${packId}:${linkId}`;

export const wentByEmail = sql`starts_with(${supplierCoordinationShareTokens.tokenPrefix}, ${EMAILED_LINK_PREFIX})`;

export interface PassEmail {
  readonly packId: string;
  /** Its link was closed: by a later one, or with the pass. It is never handed over again. */
  readonly closed: boolean;
  readonly said: SupplierPassEmailed;
}

/** The emails of these passes, or of this one link, newest first. */
export async function readPassEmails(conn: Reader, of: { readonly packIds: readonly string[] } | { readonly linkId: string }): Promise<PassEmail[]> {
  if ("packIds" in of && of.packIds.length === 0) return [];
  const links = supplierCoordinationShareTokens;
  const rows = await conn.select({
    id: links.id,
    packId: links.packId,
    createdAt: links.createdAt,
    closed: sql<boolean>`${links.revokedAt} IS NOT NULL`,
    openedAt: links.lastViewedAt,
    byId: links.createdBy,
    byName: userDisplayName,
    justWritten: sql<boolean>`${links.createdAt} > now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`,
  }).from(links)
    .leftJoin(users, eq(users.id, links.createdBy))
    .where(and(wentByEmail, "linkId" in of ? eq(links.id, of.linkId) : inArray(links.packId, [...of.packIds])))
    .orderBy(sql`${links.createdAt} DESC`, sql`${links.id} DESC`);
  const emails = await readEmails(conn, rows.map((row) => passEmailKey(row.packId, row.id)));
  return rows.map((row) => {
    const record = emails.get(passEmailKey(row.packId, row.id));
    const standing = emailStanding(record, row.justWritten && !row.closed);
    // Nobody has the link but its letter's reader: once it was opened, the letter had arrived, whatever the service answered.
    const email = row.openedAt === null || standing.state === "sent" ? standing
      : { state: "sent" as const, sentAt: (record?.updatedAt ?? row.openedAt).toISOString(), why: null, canSendAgain: false };
    return {
      packId: row.packId,
      closed: row.closed,
      said: {
        id: row.id,
        to: record === undefined || record.to === "" ? null : record.to,
        sentByName: row.byId === null ? null : row.byName,
        writtenAt: row.createdAt.toISOString(),
        email: row.closed ? { ...email, canSendAgain: false } : email,
      },
    };
  });
}

const OWN_MAILBOX = "Copy the message and send it from the venue's own mailbox.";
const refuse = (code: SupplierPassEmailRefusal["code"], error: string): SupplierPassEmailRefusal => ({ code, error });

const ENDED: Readonly<Record<string, string>> = {
  cancelled: "This event was cancelled, so no pass is emailed for it.",
  lost: "This event was lost, so no pass is emailed for it.",
};

/** Why no pass is emailed for this event now; null while it goes ahead. */
export async function eventEnded(conn: Reader, event: { readonly id: string | null; readonly venueId: string }): Promise<SupplierPassEmailRefusal | null> {
  const [found] = event.id === null ? [] : await conn.select({ status: events.status }).from(events)
    .where(and(eq(events.id, event.id), eq(events.venueId, event.venueId), isNull(events.deletedAt))).limit(1);
  if (found === undefined) return refuse("EVENT_ENDED", "The event of this pass is no longer there, so no pass is emailed for it.");
  const status = EVENT_ENDED_STATUSES.find((ended) => ended === found.status);
  return status === undefined ? null : refuse("EVENT_ENDED", ENDED[status] ?? "This event is not going ahead, so no pass is emailed for it.");
}

/** Whether a pass can be emailed from an event's board, and why not, in words for the desk. */
export async function readPassEmailing(conn: Reader, event: { readonly id: string | null; readonly venueId: string }): Promise<SupplierPassEmailing> {
  const [venue] = await conn.select({ testMailTo: venues.testMailTo }).from(venues).where(eq(venues.id, event.venueId)).limit(1);
  const refusal = await eventEnded(conn, event)
    ?? (!isEmailDeliveryConfigured() ? refuse("EMAIL_NOT_SET_UP", `Sending email is not set up here, so this would reach nobody. ${OWN_MAILBOX}`)
      : isDefaultEmailFrom() ? refuse("NO_SENDER_OF_ITS_OWN", `The venue's own sending address is not set up here, so this would not come from the venue. ${OWN_MAILBOX}`)
        : publicAddress() === null ? refuse("NO_PUBLIC_ADDRESS", "No public address is set up here for a supplier's link, so the link in the email would open nothing. An administrator can set it up.")
          : null);
  return { refusal, testVenue: (venue?.testMailTo ?? null) !== null, answersTo: answersTo() };
}
