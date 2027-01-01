import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { venues } from "../db/schema.js";
import { outerColumn } from "../utils/outer-column.js";

// ---------------------------------------------------------------------------
// The marked test venue (T-997, migration 0116).
//
// One venue on the live site may be a test venue, so that a flow that writes
// can be checked for real without touching a real venue's records. A venue is
// one when `venues.test_mail_to` is set. What that means, and where each part
// is kept:
//
//   - The mark is given when the venue is made, by a platform admin, and never
//     changes (routes/venues.ts; a trigger says the same in the database).
//   - It is in no public list, and its enquiries, clients, deals, proposals,
//     quotes and notices are in no list or figure a platform admin reads over
//     every venue. Layouts, the set-up page and the stuck-work page still show
//     it to a platform admin (docs/engineering/test-venue.md). A read that names
//     the venue, or a record of its, goes on working.
//   - Every email it would send goes to `test_mail_to` alone (services/
//     email.ts), and no device is pushed a notice (services/push.ts).
//   - It takes no money, whatever payments are set to (services/deposits.ts).
//
// The address is the venue's data. No answer carries it to anyone but a
// platform admin, and it is never written in the source.
// ---------------------------------------------------------------------------

/**
 * One plain address, as the column's check holds it (venues_test_mail_to_check).
 * No list, display name or space fits, so what is stored can never address a
 * second person.
 */
export const TEST_MAIL_ADDRESS = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+$/u;

/** How a test venue's email says what it is, before its own subject. */
export const TEST_VENUE_SUBJECT = "[Test venue]";

/**
 * Leaves the test venues' rows out of a query over every venue, by the column
 * that holds each row's venue. For the figures and lists a platform admin reads
 * across venues: made-up enquiries, deals and prices are never added to real
 * ones. A query already held to one venue does not need it.
 */
export function outsideTestVenues(venueId: AnyPgColumn): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM ${venues} AS test_venue WHERE test_venue.id = ${outerColumn(venueId)} AND test_venue.test_mail_to IS NOT NULL)`;
}
