import { and, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { NOTE_LINK_KINDS, type NoteLinkKind } from "@omnitwin/types";
import { activities, bookings, clientAccounts, contacts, enquiries, events, opportunities } from "../db/schema.js";
import { canManageCommercial, canManageVenue } from "../utils/query.js";
import { liveAccount, liveContact } from "./people-records.js";

// ---------------------------------------------------------------------------
// What a note can be on, and who may read and write one there (T-1023).
//
// The one table of both. Whoever may work the thing may write on it and read
// what was written: the commercial team a person, an organisation, an enquiry
// and a deal; the venue's floor an event and a booking. A note is read through
// a thing it is on, so one that is on both a deal and an event is read by
// either team, each being told only of the thing it may see. Nobody else (a
// client, a planner, a supplier, another venue's team) is in any row of this
// table, and there is no other door to a note.
// ---------------------------------------------------------------------------

/** Whoever asks: their role, and the venue they hold it at. */
export type NoteReader = Parameters<typeof canManageVenue>[0];

interface NoteOn {
  /** The note's own column for it. */
  readonly link: AnyPgColumn;
  /** The thing itself: its table, its id and the venue it is at. */
  readonly table: PgTable;
  readonly id: AnyPgColumn;
  readonly venueId: AnyPgColumn;
  /** Still there: what a deleted thing says of itself is over. */
  readonly live: () => SQL | undefined;
  /** Who may read and write a note on it. */
  readonly allows: (reader: NoteReader, venueId: string) => boolean;
  /** What an answer calls it. */
  readonly called: string;
}

export const NOTE_ON: Readonly<Record<NoteLinkKind, NoteOn>> = {
  contact: {
    link: activities.contactId, table: contacts, id: contacts.id, venueId: contacts.venueId,
    live: liveContact, allows: canManageCommercial, called: "Person",
  },
  organisation: {
    link: activities.clientAccountId, table: clientAccounts, id: clientAccounts.id, venueId: clientAccounts.venueId,
    live: liveAccount, allows: canManageCommercial, called: "Organisation",
  },
  enquiry: {
    link: activities.enquiryId, table: enquiries, id: enquiries.id, venueId: enquiries.venueId,
    live: () => undefined, allows: canManageCommercial, called: "Enquiry",
  },
  deal: {
    link: activities.opportunityId, table: opportunities, id: opportunities.id, venueId: opportunities.venueId,
    live: () => isNull(opportunities.deletedAt), allows: canManageCommercial, called: "Deal",
  },
  event: {
    link: activities.eventId, table: events, id: events.id, venueId: events.venueId,
    live: () => isNull(events.deletedAt), allows: canManageVenue, called: "Event",
  },
  booking: {
    link: activities.bookingId, table: bookings, id: bookings.id, venueId: bookings.venueId,
    live: () => isNull(bookings.deletedAt), allows: canManageVenue, called: "Booking",
  },
};

/** The ids of things of each kind that notes may be on. */
export type NoteThings = Partial<Readonly<Record<NoteLinkKind, readonly string[]>>>;

/**
 * The venue's notes on any of these things that this reader may see, each
 * once however many of them it is on; null when they may see none. A note
 * that is only on a kind they may not read is not found through these.
 */
export function notesOnAny(reader: NoteReader, venueId: string, things: NoteThings): SQL | null {
  const reach = NOTE_LINK_KINDS.flatMap((kind) => {
    const ids = things[kind] ?? [];
    return ids.length === 0 || !NOTE_ON[kind].allows(reader, venueId) ? [] : [inArray(NOTE_ON[kind].link, [...ids])];
  });
  return reach.length === 0 ? null : and(eq(activities.venueId, venueId), or(...reach)) ?? null;
}
