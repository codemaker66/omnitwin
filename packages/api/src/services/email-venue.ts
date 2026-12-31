import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  bookings,
  configurationReviewHistory,
  configurationSheetSnapshots,
  configurations,
  enquiries,
  eventParticipants,
  proposals,
  requests,
  supplierCoordinationPacks,
  userInvitations,
  venues,
} from "../db/schema.js";
import type { Database } from "../db/client.js";

// ---------------------------------------------------------------------------
// Which venue an email is for, and where a test venue's email goes instead.
//
// sendEmail is the one place every email passes, and its callers do not name a
// venue. Each does name the record the email is about: the idempotency key is
// "<what it is>:<the record's id>[:...]". So the venue is read from that record
// here, once, for all of them, and no caller can forget it. A new kind of email
// must be added to EMAIL_RECORDS: test-venue-messages.test.ts reads the source
// for every key a caller makes and fails while one is missing.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type Marked = readonly { readonly testMailTo: string | null }[];
type VenueOfRecord = (db: Reader, recordId: string) => Promise<Marked>;

const mark = { testMailTo: venues.testMailTo } as const;

const enquiryVenue: VenueOfRecord = (db, id) => db.select(mark).from(enquiries)
  .innerJoin(venues, eq(venues.id, enquiries.venueId)).where(eq(enquiries.id, id)).limit(1);

const proposalVenue: VenueOfRecord = (db, id) => db.select(mark).from(proposals)
  .innerJoin(venues, eq(venues.id, proposals.venueId)).where(eq(proposals.id, id)).limit(1);

const passVenue: VenueOfRecord = (db, id) => db.select(mark).from(supplierCoordinationPacks)
  .innerJoin(venues, eq(venues.id, supplierCoordinationPacks.venueId)).where(eq(supplierCoordinationPacks.id, id)).limit(1);

const invitationVenue: VenueOfRecord = (db, id) => db.select(mark).from(userInvitations)
  .innerJoin(venues, eq(venues.id, userInvitations.venueId)).where(eq(userInvitations.id, id)).limit(1);

const bookingVenue: VenueOfRecord = (db, id) => db.select(mark).from(bookings)
  .innerJoin(venues, eq(venues.id, bookings.venueId)).where(eq(bookings.id, id)).limit(1);

const requestVenue: VenueOfRecord = (db, id) => db.select(mark).from(requests)
  .innerJoin(venues, eq(venues.id, requests.venueId)).where(eq(requests.id, id)).limit(1);

const participantVenue: VenueOfRecord = (db, id) => db.select(mark).from(eventParticipants)
  .innerJoin(venues, eq(venues.id, eventParticipants.venueId)).where(eq(eventParticipants.id, id)).limit(1);

const sheetVenue: VenueOfRecord = (db, id) => db.select(mark).from(configurationSheetSnapshots)
  .innerJoin(configurations, eq(configurations.id, configurationSheetSnapshots.configurationId))
  .innerJoin(venues, eq(venues.id, configurations.venueId)).where(eq(configurationSheetSnapshots.id, id)).limit(1);

const reviewMoveVenue: VenueOfRecord = (db, id) => db.select(mark).from(configurationReviewHistory)
  .innerJoin(configurations, eq(configurations.id, configurationReviewHistory.configurationId))
  .innerJoin(venues, eq(venues.id, configurations.venueId)).where(eq(configurationReviewHistory.id, id)).limit(1);

/** Every kind of email the API sends, and the record whose id its key carries. */
export const EMAIL_RECORDS: ReadonlyMap<string, VenueOfRecord> = new Map([
  ["enquiry-approved", enquiryVenue],
  ["enquiry-rejected", enquiryVenue],
  ["enquiry-booked", enquiryVenue],
  ["enquiry-acknowledged", enquiryVenue],
  ["enquiry-new", enquiryVenue],
  ["enquiry-reply", enquiryVenue],
  ["proposal-emailed", proposalVenue],
  ["deposit-asked", proposalVenue],
  ["proposal-answered", proposalVenue],
  ["supplier-pass-emailed", passVenue],
  ["venue-team-invitation", invitationVenue],
  ["hold-reminder", bookingVenue],
  ["request-escalation", requestVenue],
  ["event-invitation", participantVenue],
  ["config-submitted", sheetVenue],
  ["config-approved", sheetVenue],
  ["hallkeeper-notified", sheetVenue],
  ["config-rejected", reviewMoveVenue],
  ["config-changes-requested", reviewMoveVenue],
]);

/**
 * The address a test venue's email goes to, for the email with this key. Null
 * for an ordinary venue's, and for one whose record is not in the table or no
 * longer exists: its venue cannot be known, so it goes as it always has.
 */
export async function testMailAddressFor(db: Reader, idempotencyKey: string): Promise<string | null> {
  const [kind = "", recordId = ""] = idempotencyKey.split(":");
  const venueOf = EMAIL_RECORDS.get(kind);
  if (venueOf === undefined || !z.uuid().safeParse(recordId).success) return null;
  const [venue] = await venueOf(db, recordId);
  return venue?.testMailTo ?? null;
}
