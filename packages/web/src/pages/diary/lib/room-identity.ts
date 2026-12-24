import { TRADES_HALL_ROOM_CAPACITIES, type PublishedRoomSlug } from "@omnitwin/types";
import { diaryRoomPhoto, type DiaryRoomPhoto } from "../../../lib/diary-room-photos.js";
import { isTradesHallVenueSlug } from "../../../lib/trades-hall-slugs.js";

// ---------------------------------------------------------------------------
// What the Diary shows of a room beside its name: its photograph and the
// reception figure its venue publishes. Both are Trades Hall's own, and a
// room's slug is unique within its venue only, so another venue's "Grand
// Hall" has neither rather than Trades Hall's.
// ---------------------------------------------------------------------------

export interface RoomIdentity {
  readonly photo: DiaryRoomPhoto | null;
  /** The published reception figure; null where the venue publishes none,
   *  never one worked out from a scan. */
  readonly reception: number | null;
}

const NOTHING_KNOWN: RoomIdentity = { photo: null, reception: null };

function isPublishedRoom(slug: string): slug is PublishedRoomSlug {
  return Object.hasOwn(TRADES_HALL_ROOM_CAPACITIES, slug);
}

/** `venueSlug`: undefined when the server did not say whose rooms these are. */
export function roomIdentity(venueSlug: string | undefined, roomSlug: string): RoomIdentity {
  if (venueSlug === undefined || !isTradesHallVenueSlug(venueSlug)) return NOTHING_KNOWN;
  return {
    photo: diaryRoomPhoto(roomSlug),
    reception: isPublishedRoom(roomSlug) ? TRADES_HALL_ROOM_CAPACITIES[roomSlug].reception : null,
  };
}
