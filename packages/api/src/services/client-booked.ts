import { and, eq, sql } from "drizzle-orm";
import type { ProposalEvent } from "@omnitwin/types";
import { enquiries, opportunities, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { confirmedRooms, type BookedRoom } from "./booked-letter.js";
import { bookedDayAndHours } from "./booked-email.js";
import { theRoom } from "./email-templates.js";
import { nameGiven } from "./proposal-client.js";
import { daysOfBooking, zoneOfVenue } from "./proposal-days.js";

// ---------------------------------------------------------------------------
// What a client is booked for, said on the page of their proposal. It is read
// from the Diary each time the page is, by the rule of the letter that tells
// them (booked-letter.ts), so it stands whether or not that letter went, says
// a new day once the booking is moved, and is gone once it is called off or
// over. It is no part of the proposal: what was sent, accepted and signed
// keeps its words.
//
// The office is told of the same bookings as it writes a proposal, by room and
// day: a proposal takes both from the enquiry, and an event that was agreed for
// another day since has moved neither.
// ---------------------------------------------------------------------------

/** "the Grand Hall", "Saturday 18 September 2027", "12 noon to midnight": as the letter names it. */
export interface ClientBookedRoom {
  readonly room: string;
  readonly day: string;
  readonly hours: string;
}

type Reader = Pick<Database, "select">;
type ForProposal = Pick<typeof proposals.$inferSelect, "id" | "venueId" | "eventId">;

/** The enquiry that the proposal answers, its own or its deal's. */
async function enquiryOf(db: Reader, proposal: ForProposal) {
  const [enquiry] = await db.select({
    id: enquiries.id, venueId: enquiries.venueId, eventId: enquiries.eventId, name: enquiries.name, guestPhone: enquiries.guestPhone,
  })
    .from(proposals)
    .leftJoin(opportunities, and(eq(opportunities.id, proposals.opportunityId), eq(opportunities.venueId, proposals.venueId)))
    .innerJoin(enquiries, and(eq(enquiries.id, sql`COALESCE(${proposals.enquiryId}, ${opportunities.sourceEnquiryId})`), eq(enquiries.venueId, proposals.venueId)))
    .where(eq(proposals.id, proposal.id))
    .limit(1);
  return enquiry;
}

async function roomsOf(db: Reader, proposal: ForProposal, enquiry: Awaited<ReturnType<typeof enquiryOf>>, now: Date): Promise<readonly BookedRoom[]> {
  if (enquiry === undefined) return [];
  return (await confirmedRooms(db, enquiry, now)).filter(({ eventId }) => proposal.eventId === null || eventId === null || eventId === proposal.eventId);
}

/** Every room of theirs that stands confirmed, in its order. None where nobody can say whose a booking is, as for a
 *  proposal of no enquiry; and none of another event's, which this proposal is not for. */
export async function bookedForProposal(db: Reader, proposal: ForProposal, now: Date = new Date()): Promise<readonly ClientBookedRoom[]> {
  const rooms = await roomsOf(db, proposal, await enquiryOf(db, proposal), now);
  if (rooms.length === 0) return [];
  const timeZone = await zoneOfVenue(db, proposal.venueId);
  return rooms.map((room) => ({ room: theRoom(room.roomName), ...bookedDayAndHours(room, timeZone) }));
}

/** The same bookings as the office needs them while it writes the proposal, each by the venue's day it begins on, and who
 *  made the enquiry. */
export async function besideTheFacts(db: Reader, proposal: ForProposal, now: Date = new Date()): Promise<Required<Pick<ProposalEvent, "booked" | "askedBy">>> {
  const enquiry = await enquiryOf(db, proposal);
  const askedBy = enquiry === undefined ? null : nameGiven(enquiry.name, enquiry.guestPhone);
  const rooms = await roomsOf(db, proposal, enquiry, now);
  if (rooms.length === 0) return { booked: [], askedBy };
  const timeZone = await zoneOfVenue(db, proposal.venueId);
  return { booked: rooms.map((room) => ({ spaceId: room.spaceId, roomName: room.roomName, day: daysOfBooking(room, timeZone).from })), askedBy };
}
