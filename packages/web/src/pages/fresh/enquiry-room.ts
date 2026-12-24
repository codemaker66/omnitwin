import { TRADES_HALL_PUBLIC_PROFILE, TRADES_HALL_PUBLISHED_ROOM_NAMES, isPublishedRoomSlug, type PublishedRoomSlug } from "@omnitwin/types";

// -----------------------------------------------------------------------------
// enquiry-room — the room an enquiry is about, carried to the front door's form.
//
// Someone sent a view-only plan presses "Ask about a date" and the form should
// know which room they were shown. Only the room travels, as one of the six
// names the venue publishes: never the plan's id or its link's token, since
// whoever holds the id can edit the plan. The address is untrusted when it is
// read back, so anything but one of those six is no room at all.
// -----------------------------------------------------------------------------

const ROOM_PARAM = "room";

/** "The Grand Hall" and "Grand Hall" are one room. */
function plainName(name: string): string {
  return name.trim().toLowerCase().replace(/^the\s+/u, "");
}

/** The front door's form for a plan's room; the form alone when the plan is of another venue, or of a room the hall does not publish. */
export function enquiryHrefForRoom(venueName: string, roomName: string): string {
  const here = plainName(venueName).startsWith(TRADES_HALL_PUBLIC_PROFILE.alternateName.toLowerCase());
  const room = here
    ? Object.entries(TRADES_HALL_PUBLISHED_ROOM_NAMES).find(([, published]) => plainName(published) === plainName(roomName))
    : undefined;
  return room === undefined ? "/#enquire" : `/?${ROOM_PARAM}=${room[0]}#enquire`;
}

/** The published room the address names, or null for anything else. */
export function roomFromQuery(search: string): PublishedRoomSlug | null {
  const room = new URLSearchParams(search).get(ROOM_PARAM);
  return room !== null && isPublishedRoomSlug(room) ? room : null;
}
