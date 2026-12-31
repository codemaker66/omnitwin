import type { PublishedRoomSlug } from "@omnitwin/types";
import { roomPosterSources } from "../../lib/room-posters.js";
import { fitReport, type EnquiryEventKey } from "./enquiry-fit.js";

// -----------------------------------------------------------------------------
// enquiry-photos — which picture of the hall stands behind the letter.
//
// The room answers the visitor: what they say they are planning decides which
// of the hall's own rooms fills the page. The choice is the same one the
// answer states in words (enquiry-fit), so the picture never shows a room that
// the sentence under it does not speak of.
//
// A room dressed for a wedding is shown for a wedding, and the Grand Hall laid
// for dinner for a dinner. For anything else the room is shown empty and lit,
// because no photograph of it dressed that way exists: a conference is never
// illustrated with an altar of flowers.
//
// The empty rooms are the pictures the planner opens with (T-866): views out of
// the hall's own panoramas that an image model restored and relit. It took out
// signs and fittings and redrew small lettering, so they show how a room looks
// and are no evidence of what stands in it. The owner chose them for this form,
// knowing that (T-1051). Nothing on the page calls them photographs.
// -----------------------------------------------------------------------------

export interface EnquiryPhoto {
  readonly id: string;
  /** The room it shows, named beside it. */
  readonly room: PublishedRoomSlug;
  /** Pictures of a room from one place share a view: only their light differs. */
  readonly view: string;
  readonly src: string;
  readonly srcSet: string | undefined;
  /** Where the picture is held when the frame crops it: beside the letter on a
   *  wide screen, whose left part the letter covers, and across a narrow one. */
  readonly wide: string;
  readonly narrow: string;
}

const EMPTY_ROOM_WIDTHS = [768, 1280, 1920, 2560] as const;

/** The rooms empty and lit, as the planner opens on them (public/images/arrival). */
function emptyRoom(room: PublishedRoomSlug, file: string, wide: string, narrow: string, view = file): EnquiryPhoto {
  const base = `/images/arrival/${file}`;
  return {
    id: file,
    room,
    view,
    src: `${base}-1280.webp`,
    srcSet: EMPTY_ROOM_WIDTHS.map((width) => `${base}-${String(width)}.webp ${String(width)}w`).join(", "),
    wide,
    narrow,
  };
}

function suppliedPhoto(room: PublishedRoomSlug, wide: string, narrow: string): EnquiryPhoto {
  const { src, srcSet } = roomPosterSources(room);
  const id = `${room}-supplied`;
  return { id, room, view: id, src, srcSet, wide, narrow };
}

/** The Grand Hall before anything is asked of it, its lights low. */
export const ENQUIRY_WAITING_PHOTO = emptyRoom("grand-hall", "grand-hall-start", "42% 50%", "52% 50%", "grand-hall-floor");

/** The same view with the lights up: the first answer raises them. */
const GRAND_HALL_LIT = emptyRoom("grand-hall", "grand-hall-end", "42% 50%", "52% 50%", "grand-hall-floor");

const EMPTY: Readonly<Record<PublishedRoomSlug, EnquiryPhoto>> = {
  "grand-hall": GRAND_HALL_LIT,
  saloon: emptyRoom("saloon", "plate-saloon", "40% 50%", "44% 50%"),
  "reception-room": emptyRoom("reception-room", "plate-reception", "95% 50%", "62% 50%"),
  "robert-adam-room": emptyRoom("robert-adam-room", "plate-robert-adam", "18% 50%", "46% 50%"),
  // The galleries have one photograph each: set out for a meeting, as they are.
  "north-gallery": suppliedPhoto("north-gallery", "62% 50%", "60% 50%"),
  "south-gallery": suppliedPhoto("south-gallery", "50% 50%", "60% 50%"),
};

/** The rooms dressed for a wedding. */
const DRESSED: Readonly<Partial<Record<PublishedRoomSlug, EnquiryPhoto>>> = {
  "grand-hall": suppliedPhoto("grand-hall", "22% 50%", "50% 50%"),
  saloon: suppliedPhoto("saloon", "68% 50%", "72% 50%"),
  "reception-room": suppliedPhoto("reception-room", "32% 50%", "52% 50%"),
  "robert-adam-room": suppliedPhoto("robert-adam-room", "31% 50%", "50% 50%"),
};

/** What the page knows when it chooses a picture. */
export interface EnquiryPhotoQuestion {
  readonly eventKey: EnquiryEventKey | null;
  readonly guests: number | null;
  /** The room they came from and keep, which the answer then speaks of. */
  readonly room: PublishedRoomSlug | null;
}

/** The room the answer speaks of: their own; else the one that suits their
 *  numbers, or the largest when none does; else the hall itself. */
function answeredRoom({ eventKey, guests, room }: EnquiryPhotoQuestion): PublishedRoomSlug {
  if (room !== null) return room;
  if (eventKey === null || guests === null) return "grand-hall";
  const report = fitReport(eventKey, guests);
  return (report.suggestion ?? report.largest).slug;
}

export function enquiryPhoto(question: EnquiryPhotoQuestion): EnquiryPhoto {
  const { eventKey, guests, room } = question;
  if (eventKey === null && guests === null && room === null) return ENQUIRY_WAITING_PHOTO;
  const slug = answeredRoom(question);
  const dressed = eventKey === "wedding" || (eventKey === "dinner" && slug === "grand-hall");
  return (dressed ? DRESSED[slug] : undefined) ?? EMPTY[slug];
}
