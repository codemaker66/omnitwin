import { z } from "zod";
import { buildingBoardDay } from "./building-checks.js";
import { isCalendarDate } from "./calendar-date.js";
import { addRotaDays, rotaLocalDate } from "./staff-rota-checks.js";

// ---------------------------------------------------------------------------
// What still carries the day a booking has left (T-948).
//
// The office moves a held wedding from Saturday 13 to Friday 12 March, and
// the enquiry, the deal and the proposal already sent go on saying the 13th.
// The answer to a saved move names them (DayLeftBehind), and one press brings the
// enquiry and the deal to the new day (BringAlong). A proposal that was sent
// is never changed: it is out of date until a version for the new day is sent,
// or the booking stands on the old one again (ProposalOutOfDate).
//
// A booking may stand on several days: the Friday to set the hall up, the
// wedding on the Saturday. A record then keeps its place in it. The booking
// moved from 12 and 13 to 19 and 20 March takes the wedding from the 13th to
// the 20th, never to the day of the setting up. Where the booking has changed
// its length nobody can tell, and the person is asked for the day.
//
// The web and the API go live minutes apart, so every page reads a missing
// answer as "nothing told", never as "nothing left behind".
// ---------------------------------------------------------------------------

const DaySchema = z.string().refine(isCalendarDate, "Use a real date, written YYYY-MM-DD.");

/** The days a booking stands on, the first and the last, on the venue's clock. */
export const HeldDaysSchema = z.object({ from: DaySchema, to: DaySchema }).strict()
  .refine(({ from, to }) => from <= to, { message: "The last day is before the first.", path: ["to"] });
export type HeldDays = z.infer<typeof HeldDaysSchema>;

/** Where a day stands in its booking: the 2nd of 2 days. */
const PlaceSchema = z.object({ nth: z.number().int().positive(), of: z.number().int().positive() })
  .refine(({ nth, of }) => nth <= of, { message: "There is no such day in the booking.", path: ["nth"] });
export type PlaceInBooking = z.infer<typeof PlaceSchema>;

/** The Diary's day ends at 04:00, so an evening that ends after midnight is one day. */
const DIARY_DAY_ENDS_AT_HOUR = 4;

/** The days of a booking: from the day it starts on to the Diary's day it ends in. */
export function heldDays({ startsAt, endsAt }: { readonly startsAt: Date | string; readonly endsAt: Date | string }, timeZone: string): HeldDays {
  const from = rotaLocalDate(new Date(startsAt).getTime(), timeZone);
  const to = buildingBoardDay(new Date(endsAt).getTime() - 1, DIARY_DAY_ENDS_AT_HOUR, timeZone);
  return { from, to: to < from ? from : to };
}

export function coversDay({ from, to }: HeldDays, day: string): boolean {
  return from <= day && day <= to;
}

export function sameDays(one: HeldDays, other: HeldDays): boolean {
  return one.from === other.from && one.to === other.to;
}

const DAY_MS = 86_400_000;
/** How many days the second is after the first. A calendar's days are all as long: no clock changes in them. */
const daysAfter = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** Each of the days, in order. */
export function eachDay({ from, to }: HeldDays): string[] {
  return Array.from({ length: daysAfter(from, to) + 1 }, (_, index) => addRotaDays(from, index));
}

/** The place of a day that the booking stands on. */
export function placeInBooking(day: string, { from, to }: HeldDays): PlaceInBooking {
  return { nth: daysAfter(from, day) + 1, of: daysAfter(from, to) + 1 };
}

/** The day that now has this place in the booking: the only one of a single day, the same one of as many days as before,
 *  and null where the booking has changed its length, for then nobody can tell. */
export function dayAtPlace({ nth, of }: PlaceInBooking, held: HeldDays): string | null {
  if (held.from === held.to) return held.from;
  return daysAfter(held.from, held.to) + 1 === of ? addRotaDays(held.from, nth - 1) : null;
}

/** Whether a record that says `day` was left behind: its place is another day now, or it has none and the day is not held any more. */
export function isLeftOn(day: string, place: PlaceInBooking, held: HeldDays): boolean {
  const now = dayAtPlace(place, held);
  return now === null ? !coversDay(held, day) : now !== day;
}

/** Far above what one event has; a press names what the answer named. */
export const BRING_ALONG_MAX = 50;

/** A record that still says a day the booking has left: that day, the place it had in the booking, and whether the person
 *  asking may bring this one along. */
const LeftRecordSchema = z.object({ id: z.uuid(), day: DaySchema, place: PlaceSchema, mayBring: z.boolean() });

export const DayLeftBehindSchema = z.object({
  /** The days the booking stands on now. */
  held: HeldDaysSchema,
  enquiries: z.array(LeftRecordSchema.extend({ name: z.string() })),
  deals: z.array(LeftRecordSchema.extend({ title: z.string() })),
  /** Those of the event sent, or accepted, for a day on which the hall is not held for it any more, and those whose place in
   *  the booking is another day now. `heldOn`: the days of each booking of the event. `clientName` is null where the
   *  client gave none. */
  proposals: z.array(z.object({
    id: z.uuid(),
    title: z.string(),
    clientName: z.string().nullable(),
    status: z.string(),
    sentAt: z.iso.datetime().nullable(),
    madeFor: DaySchema,
    heldOn: z.array(HeldDaysSchema).min(1),
  })),
  /** Versions from before each kept its own day: their client reads the day of this record as it stands, so bringing it
   *  along changes what they read. */
  showing: z.array(z.object({
    proposalId: z.uuid(),
    title: z.string(),
    sentAt: z.iso.datetime().nullable(),
    record: z.enum(["enquiry", "deal"]),
    recordId: z.uuid(),
  })),
});
export type DayLeftBehind = z.infer<typeof DayLeftBehindSchema>;

/** POST /bookings/:id/bring-along: the records to bring, from the day the person saw on them to one of the days that the
 *  person saw the booking stand on. */
export const BringAlongSchema = z.object({
  held: HeldDaysSchema,
  from: DaySchema,
  to: DaySchema,
  enquiryIds: z.array(z.uuid()).max(BRING_ALONG_MAX),
  dealIds: z.array(z.uuid()).max(BRING_ALONG_MAX),
}).strict()
  .refine((asked) => asked.enquiryIds.length + asked.dealIds.length > 0, { message: "Name at least one record to bring along." })
  .refine((asked) => asked.from !== asked.to, { message: "The two days are the same.", path: ["to"] })
  .refine((asked) => coversDay(asked.held, asked.to), { message: "The booking does not stand on that day.", path: ["to"] });
export type BringAlongInput = z.infer<typeof BringAlongSchema>;

/** Why one was left as it is: a colleague gave it another day; it is no longer open, or not this booking's; or it is not
 *  this person's to change. */
export const LEFT_AS_IT_IS = ["changed", "not_open", "not_allowed"] as const;

export const BroughtAlongSchema = z.object({
  /** On the new day now, whether this press or an earlier one put them there. */
  brought: z.object({ enquiryIds: z.array(z.uuid()), dealIds: z.array(z.uuid()) }),
  left: z.array(z.object({
    record: z.enum(["enquiry", "deal"]),
    id: z.uuid(),
    why: z.enum(LEFT_AS_IT_IS),
    /** The day it says instead, where a colleague changed it; null where it says none. */
    date: DaySchema.nullable(),
  })),
});
export type BroughtAlong = z.infer<typeof BroughtAlongSchema>;

/** The refusal of a press for a booking that does not stand on those days any more. */
export const BOOKING_MOVED_AGAIN = "BOOKING_MOVED_AGAIN";
export const BookingMovedAgainSchema = z.object({
  /** The days it stands on now; null where it holds none (let go, or lost). */
  held: HeldDaysSchema.nullable(),
});
export type BookingMovedAgain = z.infer<typeof BookingMovedAgainSchema>;

/** A proposal whose sent version is for a day on which the hall is not held for its event. Worked out as it is read. */
export const ProposalOutOfDateSchema = z.object({
  madeFor: DaySchema,
  /** The days of each of the event's bookings, in order. */
  heldOn: z.array(HeldDaysSchema).min(1),
  /** The booking, where the event has one, or several on the same days: what its deal can be brought along to. */
  bookingId: z.uuid().nullable(),
  /** The record a version written now takes its day from, and the day that says; null where neither its deal nor its
   *  enquiry has one. */
  takesFrom: z.object({ record: z.enum(["enquiry", "deal"]), id: z.uuid(), day: DaySchema }).nullable(),
  /** The version sent is from before each kept its own day: its client reads that record's, as it stands. */
  readsIt: z.boolean(),
});
export type ProposalOutOfDate = z.infer<typeof ProposalOutOfDateSchema>;
