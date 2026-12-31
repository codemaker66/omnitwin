import { and, between, desc, eq, ilike, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import {
  HOLDABLE_ENQUIRY_STATES,
  JOIN_OPTIONS_MAX,
  NON_BOOKING_ENQUIRY_TYPES,
  type JoinOption,
  type JoinOptions,
} from "@omnitwin/types";
import { enquiries, events, proposalVersions, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import type { BookingRow } from "./booking-mutations.js";
import { containsPattern } from "./client-search.js";
import { acceptedAmong } from "./deposits.js";
import { eventReached, readEnquiryWaits } from "./enquiry-event.js";
import { readEnquiryReach } from "./event-binding.js";
import { readsAsAName } from "./greetable-name.js";
import { daysOfBooking, namedDay, versionDay, zoneOfVenue } from "./proposal-days.js";

// ---------------------------------------------------------------------------
// Whom a booking can be joined to (T-1116): the venue's open enquiries and its
// accepted proposals, those of the booking's own days, or those whose name a
// person searches for. This only reads. The join itself is the change of a
// booking that takes an event (updateBookingCore): the booking keeps its
// option, its owner and its times.
//
// Offered is only what that change would take. An open enquiry with no event
// is opened as one first (POST /enquiries/:id/event), so one that its records
// lead to several events, or that waits on a deal, is left out: a person
// settles that on the enquiry. So is one that is closed, or whose event is
// over, and a proposal with no event.
// ---------------------------------------------------------------------------

/** An event nothing more is booked for. One that ended with its bookings is live again once it has one. */
const OVER = ["executed", "closed"] as const;
/** Far above what one day holds; a search is narrowed by its words, and reads the newest first. */
const READ_AT_MOST = 200;

const named = (...names: readonly (string | null)[]): string | null => names.find((name) => name !== null && readsAsAName(name)) ?? null;

export async function joinOptions(db: Database, booking: BookingRow, asked: string | undefined): Promise<JoinOptions> {
  const { from, to } = daysOfBooking(booking, await zoneOfVenue(db, booking.venueId));
  const like = asked === undefined ? null : containsPattern(asked);
  const anotherEvent = booking.eventId === null ? undefined : or(isNull(events.id), ne(events.id, booking.eventId));

  const offers = await db.select({
    id: proposals.id, status: proposals.status, eventId: events.id, title: proposals.title, acceptedName: proposals.acceptedName, enquirer: enquiries.name,
    day: versionDay,
    eventType: sql<string | null>`coalesce(${proposalVersions.payload} #>> '{facts,occasion}', ${enquiries.eventType})`,
    guests: sql<number | null>`(${proposalVersions.payload} #>> '{facts,guestCount}')::int`,
  }).from(proposals)
    // The version the client accepted, and the event it is for.
    .innerJoin(proposalVersions, and(eq(proposalVersions.proposalId, proposals.id), eq(proposalVersions.version, proposals.sentVersion)))
    .innerJoin(events, and(eq(events.id, proposals.eventId), isNull(events.deletedAt), notInArray(events.status, [...OVER])))
    .leftJoin(enquiries, eq(enquiries.id, proposals.enquiryId))
    .where(and(
      eq(proposals.venueId, booking.venueId),
      isNull(proposals.deletedAt),
      inArray(proposals.status, ["accepted", "archived"]),
      anotherEvent,
      like === null ? between(versionDay, from, to) : or(ilike(proposals.title, like), ilike(proposals.acceptedName, like), ilike(enquiries.name, like)),
    ))
    .orderBy(desc(proposals.createdAt), desc(proposals.id))
    .limit(READ_AT_MOST);
  const accepted = await acceptedAmong(db, offers);
  const found: JoinOption[] = offers.filter(({ id }) => accepted.has(id)).map(({ id, eventId, title, acceptedName, enquirer, eventType, guests, day }) =>
    ({ kind: "proposal", id, eventId, name: named(enquirer, acceptedName, title), eventType, guests, day: namedDay(day) }));

  const asking = await db.select({
    id: enquiries.id, venueId: enquiries.venueId, configurationId: enquiries.configurationId, eventId: events.id, name: enquiries.name,
    eventType: enquiries.eventType, guests: enquiries.estimatedGuests, day: enquiries.preferredDate,
  }).from(enquiries)
    .leftJoin(events, and(eq(events.id, enquiries.eventId), isNull(events.deletedAt)))
    .where(and(
      eq(enquiries.venueId, booking.venueId),
      inArray(enquiries.state, [...HOLDABLE_ENQUIRY_STATES]),
      or(isNull(enquiries.eventType), notInArray(sql`btrim(${enquiries.eventType})`, [...NON_BOOKING_ENQUIRY_TYPES])),
      or(isNull(events.id), notInArray(events.status, [...OVER])),
      anotherEvent,
      like === null ? between(enquiries.preferredDate, from, to) : ilike(enquiries.name, like),
    ))
    .orderBy(desc(enquiries.createdAt), desc(enquiries.id))
    .limit(READ_AT_MOST);
  // Where an enquiry's proposal is accepted, that is the one to join: both lead to the same event.
  const offered = new Set(found.map(({ eventId }) => eventId));
  const waiting = new Map(asking.map((enquiry) => [enquiry.id, enquiry]));
  for (const { id, eventId, name, eventType, guests, day } of asking) {
    if (eventId === null || !offered.has(eventId)) found.push({ kind: "enquiry", id, eventId, name: named(name), eventType, guests, day });
  }

  /** How far its day is from the booking's: none where it is the same, and one that names none last. */
  const apart = (day: string | null): number => (day === null ? Infinity : Math.max(0, Date.parse(from) - Date.parse(day), Date.parse(day) - Date.parse(to)));
  found.sort((one, other) => (apart(one.day) === apart(other.day) ? 0 : apart(one.day) - apart(other.day))
    || other.kind.localeCompare(one.kind) || (one.name ?? "").localeCompare(other.name ?? "") || one.id.localeCompare(other.id));

  const options: JoinOption[] = [];
  let more = false;
  for (const option of found) {
    const enquiry = option.eventId === null ? waiting.get(option.id) : undefined;
    if (enquiry !== undefined) {
      const reached = eventReached(await readEnquiryReach(db, enquiry), await readEnquiryWaits(db, enquiry));
      if (reached.kind === "several" || reached.kind === "waits" || (reached.kind === "one" && reached.eventId === booking.eventId)) continue;
    }
    if (options.length === JOIN_OPTIONS_MAX) { more = true; break; }
    options.push(option);
  }
  return { from, to, options, more };
}
