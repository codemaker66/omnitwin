import { randomUUID } from "node:crypto";
import * as schema from "../../db/schema.js";
import type { SavingBench } from "./plan-saving.js";

// ---------------------------------------------------------------------------
// Somebody the venue knows, whose event a plan is for (tests only).
// ---------------------------------------------------------------------------

export interface AskedAbout { readonly personId: string | null; readonly enquiryId: string }

/**
 * Somebody who asked the venue about this plan, `lastHeard` when the venue last heard of them: their enquiry, whose
 * proposal is the plan, and their own record in the People Book unless `inTheBook` is false. An erasure of them, the pass
 * over old enquiries, and the one that erases whoever nobody has been in touch with, reach the plan that way.
 */
export async function askedAbout(bench: SavingBench, planId: string, name: string, { inTheBook = true, lastHeard = new Date() } = {}): Promise<AskedAbout> {
  const { venueId, hallId } = bench.them;
  const email = `${randomUUID()}@example.test`;
  const times = { createdAt: lastHeard, updatedAt: lastHeard };
  const only = (rows: readonly { readonly id: string }[]): string => {
    const [row] = rows;
    if (row === undefined) throw new Error("Nothing was planted");
    return row.id;
  };
  const personId = inTheBook
    ? only(await bench.db.insert(schema.contacts).values({ venueId, name, email, lastContactAt: lastHeard, ...times }).returning({ id: schema.contacts.id })) : null;
  if (personId !== null) {
    await bench.pool.query(
      "INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value, is_primary) VALUES ($1, $2, 'email', people_normalise_email($3), $3, true)", [venueId, personId, email]);
  }
  const enquiryId = only(await bench.db.insert(schema.enquiries)
    .values({ venueId, spaceId: hallId, name, guestName: name, email, guestEmail: email, contactId: personId, ...times }).returning({ id: schema.enquiries.id }));
  await bench.db.insert(schema.proposals).values({ venueId, enquiryId, title: "TEST ONLY proposal", configurationId: planId, ...times });
  return { personId, enquiryId };
}

/** Everybody a suite made with askedAbout, before its bench closes. */
export async function forgetWhoAsked(bench: SavingBench): Promise<void> {
  for (const table of ["proposals", "enquiries", "contacts"]) await bench.pool.query(`DELETE FROM ${table} WHERE venue_id = $1`, [bench.them.venueId]);
}
