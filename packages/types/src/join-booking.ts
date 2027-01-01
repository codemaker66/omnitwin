import { z } from "zod";

// ---------------------------------------------------------------------------
// Whose a booking is (T-1116). One drawn on the Diary's board has an event of
// its own, which nobody asked for, so no proposal is joined to it. Its drawer
// offers the venue's open enquiries and accepted proposals, those of the same
// day first, and the press of a person moves the booking to that one's event.
// Nothing is ever joined by itself, or because a name is the same.
// ---------------------------------------------------------------------------

/** A search asks for this much of a name, and no more than this. */
export const JOIN_SEARCH_MIN = 2;
export const JOIN_SEARCH_MAX = 100;
/** How many are offered at once. */
export const JOIN_OPTIONS_MAX = 20;

const VenueDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);

export const JoinOptionSchema = z.object({
  kind: z.enum(["enquiry", "proposal"]),
  id: z.uuid(),
  /** The event the booking would be moved to; null for an enquiry that is not opened as one yet (POST /enquiries/:id/event). */
  eventId: z.uuid().nullable(),
  /** Whose it is, where that reads as a name: never an address or a number in its place. */
  name: z.string().nullable(),
  eventType: z.string().nullable(),
  guests: z.number().int().nullable(),
  /** The day it is for; null where it names none. */
  day: VenueDay.nullable(),
});
export type JoinOption = z.infer<typeof JoinOptionSchema>;

/** GET /bookings/:id/join-options: those of the booking's own days, or those a search finds. */
export const JoinOptionsSchema = z.object({
  /** The booking's first and last day at the venue. */
  from: VenueDay,
  to: VenueDay,
  options: z.array(JoinOptionSchema).max(JOIN_OPTIONS_MAX),
  /** There are more than are offered here. */
  more: z.boolean(),
});
export type JoinOptions = z.infer<typeof JoinOptionsSchema>;

export const JoinOptionsQuerySchema = z.object({ q: z.string().trim().min(JOIN_SEARCH_MIN).max(JOIN_SEARCH_MAX).optional() }).strict();
