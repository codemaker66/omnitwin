import { EnquiryEventResultSchema, JoinOptionsSchema, type EnquiryEventResult, type JoinOptions } from "@omnitwin/types";
import { api } from "./client.js";

// ---------------------------------------------------------------------------
// Whose a booking could be (T-1116): the venue's open enquiries and accepted
// proposals, those of the booking's own days or those a search finds. The join
// itself is the change of a booking (updateBookingAsSeen, api/diary.ts), once
// an enquiry that has no event yet is opened as one.
// ---------------------------------------------------------------------------

/** @param search What to look for in a name; null reads those of the booking's own days. */
export function getJoinOptions(bookingId: string, search: string | null, signal?: AbortSignal): Promise<JoinOptions> {
  const query = search === null ? "" : `?${new URLSearchParams({ q: search }).toString()}`;
  return api.get(`/bookings/${encodeURIComponent(bookingId)}/join-options${query}`, JoinOptionsSchema, signal);
}

/** As long as the Diary's own writes may take (api/diary.ts). */
const OPEN_GIVE_UP_MS = 30_000;

/** The enquiry's event, made if it has none. Asked for again, it answers with the same one. */
export function openEnquiryEvent(enquiryId: string): Promise<EnquiryEventResult> {
  return api.post(`/enquiries/${encodeURIComponent(enquiryId)}/event`, undefined, undefined, EnquiryEventResultSchema, { signal: AbortSignal.timeout(OPEN_GIVE_UP_MS) });
}
