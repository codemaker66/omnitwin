import { rotaLocalDate, type ProposalEvent } from "@omnitwin/types";
import type { Space } from "../../../api/spaces.js";
import type { TradesHallVenueStatus } from "../../../hooks/use-trades-hall-venue.js";
import { LAYOUT_SPACE_PER_GUEST } from "../../../lib/layout-capacity.js";
import { publishedCapacityFor } from "../../../lib/planner-truth.js";
import { roomFloorAreaM2 } from "../../../lib/proposal-capacity-note.js";
import { VENUE_TIME_ZONE } from "../../../pages/diary/lib/board-time.js";
import { eventDateLong } from "../enquiries/enquiry-desk-format.js";
import { theRoom, type TemplateEvent } from "./template-format.js";

// ---------------------------------------------------------------------------
// "Write the proposal" takes an office from an enquiry to the question to send
// in one press. By hand there were steps between the two, at which somebody
// would have seen that the client is booked for another day by now, or that the
// day is over. What they would have seen is looked for here, before the first
// version saves itself: `stops` are the person's to see to first, `notes` are
// said beside the question to send.
// ---------------------------------------------------------------------------

export interface LookFirst {
  readonly stops: readonly string[];
  readonly notes: readonly string[];
}

/** The most guests anybody says the room takes, in any layout, and who says it. */
export interface RoomTakes {
  readonly most: number;
  readonly by: "published" | "estimate";
}

const LEAST_FLOOR = Math.min(...Object.values(LAYOUT_SPACE_PER_GUEST).map(({ comfortableM2 }) => comfortableM2));

/** The venue's own highest published figure for the room; without one, its floor at what a standing guest is given. */
export function mostGuests(space: Pick<Space, "slug" | "widthM" | "lengthM" | "floorPlanOutline">, venue: TradesHallVenueStatus): RoomTakes | null {
  if (venue === "reading" || venue === "unknown") return null;
  const published = publishedCapacityFor({ slug: space.slug, tradesHall: venue === "trades-hall" });
  if (published.kind === "published") {
    const { theatre, classroom, dinner, reception } = published.capacity;
    return { most: Math.max(theatre, classroom, dinner, reception), by: "published" };
  }
  const most = Math.floor(roomFloorAreaM2(space) / LEAST_FLOOR);
  return Number.isFinite(most) && most > 0 ? { most, by: "estimate" } : null;
}

const NAME_WORDS = /[\p{L}\p{N}]+/gu;
function nameWords(name: string): ReadonlySet<string> {
  return new Set(name.toLowerCase().match(NAME_WORDS) ?? []);
}

/** Whether both names can be one person's as they are written: "Ms Fiona Baird" and "Fiona Baird", in any order of their words. */
function sameName(one: string, other: string): boolean {
  const [a, b] = [nameWords(one), nameWords(other)];
  const [few, many] = a.size <= b.size ? [a, b] : [b, a];
  return [...few].every((word) => many.has(word));
}

function bookedWords(event: TemplateEvent, booked: NonNullable<ProposalEvent["booked"]>): readonly string[] {
  if (booked.length === 0 || booked.some((one) => one.day === event.eventDate && one.spaceId === event.spaceId)) return [];
  const theirs = booked.map((one) => `${theRoom(one.roomName)} on ${eventDateLong(one.day) ?? one.day}`);
  const day = eventDateLong(event.eventDate);
  return [
    `In the Diary this client is booked for ${[...new Set(theirs)].join(", and ")}.`,
    `This version is for ${event.roomName === null ? "no room" : theRoom(event.roomName)} ${day === null ? "and no date" : `on ${day}`}.`,
  ];
}

/** `name`: who the proposal is addressed to. `takes`: null where nothing says how many the room takes. */
export function lookFirst({ event, beside, name, expected, takes, now = Date.now() }: {
  readonly event: TemplateEvent;
  readonly beside: Pick<ProposalEvent, "booked" | "askedBy">;
  readonly name: string | null;
  readonly expected: number | null;
  readonly takes: RoomTakes | null;
  readonly now?: number;
}): LookFirst {
  const over = event.eventDate !== null && event.eventDate < rotaLocalDate(now, VENUE_TIME_ZONE);
  const askedBy = beside.askedBy ?? null;
  return {
    stops: [
      ...bookedWords(event, beside.booked ?? []),
      ...(over ? [`The day it is for, ${eventDateLong(event.eventDate) ?? event.eventDate}, has passed.`] : []),
    ],
    notes: [
      ...(askedBy !== null && name !== null && !sameName(askedBy, name) ? [`The enquiry is from ${askedBy}, and the proposal is addressed to ${name}.`] : []),
      ...(takes !== null && expected !== null && expected > takes.most && event.roomName !== null
        ? [takes.by === "published"
          ? `${String(expected)} guests is more than the venue publishes for ${theRoom(event.roomName)} in any layout (${String(takes.most)}).`
          : `${String(expected)} guests is more than we estimate for ${theRoom(event.roomName)} in any layout (about ${String(takes.most)}).`] : []),
    ],
  };
}
