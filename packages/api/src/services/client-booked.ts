import { and, eq, sql } from "drizzle-orm";
import { enquiries, opportunities, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { confirmedRooms } from "./booked-letter.js";
import { bookedDayAndHours } from "./booked-email.js";
import { theRoom } from "./email-templates.js";
import { zoneOfVenue } from "./proposal-days.js";

// ---------------------------------------------------------------------------
// What a client is booked for, said on the page of their proposal. It is read
// from the Diary each time the page is, by the rule of the letter that tells
// them (booked-letter.ts), so it stands whether or not that letter went, says
// a new day once the booking is moved, and is gone once it is called off or
// over. It is no part of the proposal: what was sent, accepted and signed
// keeps its words.
// ---------------------------------------------------------------------------

/** "the Grand Hall", "Saturday 18 September 2027", "12 noon to midnight": as the letter names it. */
export interface ClientBookedRoom {
  readonly room: string;
  readonly day: string;
  readonly hours: string;
}

/** Every room of theirs that stands confirmed, in its order. None where nobody can say whose a booking is, as for a
 *  proposal of no enquiry; and none of another event's, which this proposal is not for. */
export async function bookedForProposal(
  db: Pick<Database, "select">, proposal: Pick<typeof proposals.$inferSelect, "id" | "venueId" | "eventId">, now: Date = new Date(),
): Promise<readonly ClientBookedRoom[]> {
  const [enquiry] = await db.select({ id: enquiries.id, venueId: enquiries.venueId, eventId: enquiries.eventId })
    .from(proposals)
    .leftJoin(opportunities, and(eq(opportunities.id, proposals.opportunityId), eq(opportunities.venueId, proposals.venueId)))
    .innerJoin(enquiries, and(eq(enquiries.id, sql`COALESCE(${proposals.enquiryId}, ${opportunities.sourceEnquiryId})`), eq(enquiries.venueId, proposals.venueId)))
    .where(eq(proposals.id, proposal.id))
    .limit(1);
  if (enquiry === undefined) return [];
  const rooms = (await confirmedRooms(db, enquiry, now)).filter(({ eventId }) => proposal.eventId === null || eventId === null || eventId === proposal.eventId);
  if (rooms.length === 0) return [];
  const timeZone = await zoneOfVenue(db, proposal.venueId);
  return rooms.map((room) => ({ room: theRoom(room.roomName), ...bookedDayAndHours(room, timeZone) }));
}
