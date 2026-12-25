import { eq } from "drizzle-orm";
import { decisionAfterStart, resolveRotaTimeZone } from "@omnitwin/types";
import { venues } from "../db/schema.js";
import { formatVenueMoment } from "../utils/venue-day.js";
import type { BookingDbConn, BookingMutationDeny } from "./booking-mutations.js";

// ---------------------------------------------------------------------------
// A hold's decision date comes before its booking.
//
// A new hold is judged by its schema (CreateBookingSchema, ConvertEnquirySchema
// in @omnitwin/types). A stored one is judged here, and only when a change
// touches one of the two dates: a hold stored with a late decision date from
// before this rule stays readable, and every other change to it is still
// saved. The refusal names both moments by the venue's own clock, since a hold
// dragged on the board shows its decision date nowhere near the pointer.
// ---------------------------------------------------------------------------

export const DECISION_AFTER_START = "DECISION_AFTER_START";

export async function refuseLateDecision(
  conn: BookingDbConn,
  hold: {
    readonly venueId: string;
    readonly decisionAt: Date | null;
    readonly startsAt: Date;
    /** Whether this change gives the decision date, or moves the booking to before it. */
    readonly given: boolean;
    /** Where the decision date stands in the request, for the form's field. */
    readonly path: readonly string[];
  },
): Promise<BookingMutationDeny | null> {
  if (hold.decisionAt === null || !decisionAfterStart(hold.decisionAt, hold.startsAt)) return null;
  const [venue] = await conn.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, hold.venueId)).limit(1);
  const timeZone = resolveRotaTimeZone(venue?.timeZone);
  const decision = formatVenueMoment(hold.decisionAt, timeZone);
  const start = formatVenueMoment(hold.startsAt, timeZone);
  const error = hold.given
    ? `The decision date, ${decision}, is after the booking starts, ${start}. Choose an earlier decision date. Nothing was saved.`
    : `The booking would start at ${start}, before its decision date, ${decision}. Give it an earlier decision date first. Nothing was saved.`;
  return { ok: false, status: 400, code: DECISION_AFTER_START, error, details: [{ path: hold.path, message: error }] };
}
