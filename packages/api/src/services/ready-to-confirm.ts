import { eq } from "drizzle-orm";
import { ReadyToConfirmSchema, resolveRotaTimeZone, type ReadyToConfirm } from "@omnitwin/types";
import { enquiries, events, spaces, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { clientOf } from "./booked-client.js";
import { HOLD_OWNER_ROLES, serializeBooking } from "./booking-mutations.js";
import { bookingReadiness, readyBookings } from "./booking-readiness.js";
import { confirmRuleOf } from "./confirm-rule.js";
import { enquiryEventNaming } from "./enquiry-event.js";

// ---------------------------------------------------------------------------
// The booking the first screen offers to confirm (T-1116): the soonest that is
// ready by the venue's rule, with what it rests on, and how many more there
// are. The same list the Diary shows (booking-readiness.ts readyBookings).
// ---------------------------------------------------------------------------

export async function readyToConfirm(db: Database, venueId: string, now: Date): Promise<ReadyToConfirm> {
  const [venue] = await db.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
  const timeZone = resolveRotaTimeZone(venue?.timeZone);
  const ready = await readyBookings(db, venueId, await confirmRuleOf(db, venueId), now);
  const [soonest, ...others] = ready;
  if (soonest === undefined) return { first: null, others: 0, timeZone };
  const [room] = await db.select({ name: spaces.name }).from(spaces).where(eq(spaces.id, soonest.spaceId)).limit(1);
  const [event] = soonest.eventId === null ? [] : await db.select({ clientName: events.clientName }).from(events)
    .where(eq(events.id, soonest.eventId)).limit(1);
  const [enquiry] = soonest.enquiryId === null ? [] : await db
    .select({ name: enquiries.name, email: enquiries.email, guestPhone: enquiries.guestPhone, eventType: enquiries.eventType }).from(enquiries)
    .where(eq(enquiries.id, soonest.enquiryId)).limit(1);
  return ReadyToConfirmSchema.parse({
    first: {
      booking: serializeBooking(soonest),
      roomName: room?.name ?? "",
      // Never an address or a number in a name's place (enquiryEventNaming).
      clientName: event?.clientName ?? (enquiry === undefined ? null : enquiryEventNaming(enquiry).clientName),
      // Whoever may confirm a booking may see its money, and whom confirming it tells.
      readiness: { ...await bookingReadiness(db, soonest, true, HOLD_OWNER_ROLES), client: await clientOf(db, soonest, now) },
    },
    others: others.length,
    timeZone,
  });
}
