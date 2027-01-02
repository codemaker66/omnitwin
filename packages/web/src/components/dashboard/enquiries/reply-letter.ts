import {
  EnquiryStatusSchema, writeEnquiryLetter,
  type Booking, type EnquiryLetter, type LetterDay, type LetterRoom, type LetterRoomStanding,
} from "@omnitwin/types";
import type { Enquiry } from "../../../api/enquiries.js";
import { isLoggedCall, venueCalendarDate, venueClock } from "./enquiry-desk-format.js";
import type { EnquiryStanding, StandingRoom } from "./enquiry-standing.js";

// ---------------------------------------------------------------------------
// What the letter an enquiry opens with is made from (T-1025): the enquiry as
// the desk holds it, and where it stands in the Diary, as the panel says it.
// The rules of the letter itself are enquiry-letter.ts, in @omnitwin/types.
// ---------------------------------------------------------------------------

/** The Diary's answer for the day asked for, and when it was read. */
export interface DayReading {
  readonly day: LetterDay;
  readonly readAtMs: number;
}

/** A letter that speaks of the Diary has it read once more before it goes, when what it says is older than this. */
export const DAY_READ_AGAIN_MS = 2 * 60_000;

type OwnBooking = Pick<Booking, "id" | "kind" | "rank" | "jointFlag" | "decisionAt">;

/**
 * How a room stands for whoever is written to. It is theirs only when nobody
 * is before them: a second option, or a shared first one, is a room that
 * somebody else holds, and a first option whose time a confirmed booking has
 * any of is a room that is booked. A phase counts as its event is booked
 * (StandingLine's `beside`), as it does on the panel.
 */
function standsFor(room: StandingRoom, own: readonly OwnBooking[]): LetterRoomStanding {
  if (room.free) return "free";
  const theirs = own.filter((booking) => room.lines.some((line) => line.own && line.key === booking.id));
  const others = room.lines.filter((line) => !line.own && line.beside !== "theirs");
  const first = theirs.some((booking) => booking.kind === "ink"
    || (booking.kind === "hold" && booking.rank === 1 && !booking.jointFlag && !room.behind.includes(booking.id)));
  if (first || (theirs.length > 0 && others.length === 0)) return "held_for_them";
  return others.length > 0 && others.every((line) => line.beside === "provisional") ? "held" : "booked";
}

/**
 * The last hour of a room held for them, which the letter gives them in
 * writing: the first to come where two holds of theirs have one. None where
 * the booking is confirmed, where nobody has set one, or where it has passed:
 * the hold then stands until somebody decides, and the letter names no day.
 */
function heldUntil(room: StandingRoom, own: readonly OwnBooking[], nowMs: number): Pick<LetterRoom, "heldUntil"> {
  const theirs = own.filter((booking) => room.lines.some((line) => line.own && line.key === booking.id));
  if (theirs.some((booking) => booking.kind === "ink")) return {};
  const [first] = theirs.flatMap(({ decisionAt }) => (decisionAt !== null && Date.parse(decisionAt) > nowMs ? [decisionAt] : []))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  const day = first === undefined ? null : venueCalendarDate(first), time = first === undefined ? null : venueClock(first);
  return day === null || time === null ? {} : { heldUntil: { day, time } };
}

/** The Diary's answer for the day, as the letter's rules read it. */
export function letterDay(standing: Pick<EnquiryStanding, "rooms">, iso: string, own: readonly OwnBooking[], nowMs: number): LetterDay {
  return {
    iso,
    rooms: standing.rooms.map((room) => {
      const stands = standsFor(room, own);
      return { id: room.id, name: room.name, standing: stands, ...(stands === "held_for_them" ? heldUntil(room, own, nowMs) : {}) };
    }),
  };
}

export interface LetterSource {
  readonly enquiry: Pick<Enquiry, "state" | "guestName" | "name" | "eventType" | "preferredDate" | "estimatedGuests" | "source">;
  /** The room they chose; null when they named none, or it is not known. */
  readonly room: { readonly id: string; readonly name: string } | null;
  /** The venue has replied already, from here or elsewhere. */
  readonly answered: boolean;
  readonly venueName: string;
  readonly senderName: string | null;
  readonly nowMs: number;
  /** Null where the Diary was not read: the letter then says nothing of the day. */
  readonly day: LetterDay | null;
}

/** The letter this enquiry is answered with, or why there is none. */
export function letterFor({ enquiry, room, answered, venueName, senderName, nowMs, day }: LetterSource): EnquiryLetter {
  const status = EnquiryStatusSchema.safeParse(enquiry.state);
  if (!status.success) return { kind: "none" };
  const now = new Date(nowMs).toISOString();
  return writeEnquiryLetter({
    enquiry: {
      name: enquiry.guestName ?? enquiry.name,
      status: status.data,
      eventType: enquiry.eventType,
      preferredDate: enquiry.preferredDate,
      guests: enquiry.estimatedGuests,
      room,
      calledIn: isLoggedCall(enquiry),
      answered,
    },
    venueName,
    senderName,
    today: venueCalendarDate(now) ?? now.slice(0, 10),
    day,
  });
}
