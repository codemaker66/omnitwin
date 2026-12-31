import { sql } from "drizzle-orm";
import type { PeopleTx } from "./people-records.js";

// ---------------------------------------------------------------------------
// One guest lead per address, across venues (guest_leads has no venue). A
// public enquiry writes the lead for its address if there is none; an erasure
// deletes it when no enquiry anywhere still uses the address. Both take this
// lock first, for the transaction, so neither decides on what the other has
// not yet committed: an enquiry sent meanwhile either commits first and keeps
// the lead, or writes it again after the erasure.
// ---------------------------------------------------------------------------

export function guestLeadLockKey(address: string): string {
  return `guest-lead:${address.trim().toLowerCase()}`;
}

export async function lockGuestLead(tx: Pick<PeopleTx, "execute">, address: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${guestLeadLockKey(address)}, 0))`);
}

/**
 * The guest lead is written once, by the first enquiry from that exact email,
 * and never changed afterwards. It names no venue, so updating it let any
 * venue's enquiry overwrite the name and phone another venue's guest gave. An
 * erasure deletes it under the same lock, so it never deletes the lead of an
 * enquiry it could not yet see. A caller who gave no email has no lead: it is
 * kept by its address.
 */
export async function keepGuestLead(
  tx: Pick<PeopleTx, "execute">,
  lead: { readonly email: string; readonly phone: string | null; readonly name: string | null; readonly enquiryId: string },
): Promise<void> {
  await lockGuestLead(tx, lead.email);
  await tx.execute(sql`
    INSERT INTO guest_leads (email, phone, name, first_enquiry_id)
    SELECT ${lead.email}::text, ${lead.phone}::text, ${lead.name}::text, ${lead.enquiryId}::uuid
    WHERE NOT EXISTS (SELECT 1 FROM guest_leads WHERE email = ${lead.email}::text)
  `);
}
