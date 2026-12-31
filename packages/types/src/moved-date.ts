import { z } from "zod";
import { isCalendarDate } from "./calendar-date.js";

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
// The web and the API go live minutes apart, so every page reads a missing
// answer as "nothing told", never as "nothing left behind".
// ---------------------------------------------------------------------------

const DaySchema = z.string().refine(isCalendarDate, "Use a real date, written YYYY-MM-DD.");

/** Far above what one event has; a press names what the answer named. */
export const BRING_ALONG_MAX = 50;

export const DayLeftBehindSchema = z.object({
  /** The day the booking left and the day it stands on now, on the venue's clock. */
  from: DaySchema,
  to: DaySchema,
  /** `mayBring`: whether the person asking may bring this one along. */
  enquiries: z.array(z.object({ id: z.uuid(), name: z.string(), mayBring: z.boolean() })),
  deals: z.array(z.object({ id: z.uuid(), title: z.string(), mayBring: z.boolean() })),
  /** Sent, or accepted, for the day left. `clientName` is null where the client gave none. */
  proposals: z.array(z.object({
    id: z.uuid(),
    title: z.string(),
    clientName: z.string().nullable(),
    status: z.string(),
    sentAt: z.iso.datetime().nullable(),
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

/** POST /bookings/:id/bring-along: the records to bring, from the day the person saw on them to the day the booking stands on. */
export const BringAlongSchema = z.object({
  from: DaySchema,
  to: DaySchema,
  enquiryIds: z.array(z.uuid()).max(BRING_ALONG_MAX),
  dealIds: z.array(z.uuid()).max(BRING_ALONG_MAX),
}).strict()
  .refine((asked) => asked.enquiryIds.length + asked.dealIds.length > 0, { message: "Name at least one record to bring along." })
  .refine((asked) => asked.from !== asked.to, { message: "The two days are the same.", path: ["to"] });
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
  /** What still carries the day left; null when nothing does, and absent when that could not be read again. */
  leftBehind: DayLeftBehindSchema.nullable().optional(),
});
export type BroughtAlong = z.infer<typeof BroughtAlongSchema>;

/** The refusal of a press for a booking that does not stand on that day any more, with what still carries the old one. */
export const BOOKING_MOVED_AGAIN = "BOOKING_MOVED_AGAIN";
export const BookingMovedAgainSchema = z.object({
  /** The day it stands on now; null where it holds no day (let go, or lost). */
  day: DaySchema.nullable(),
  leftBehind: DayLeftBehindSchema.nullable(),
});
export type BookingMovedAgain = z.infer<typeof BookingMovedAgainSchema>;

/** A proposal whose sent version is for a day on which the hall is not held for its event. Worked out as it is read. */
export const ProposalOutOfDateSchema = z.object({
  madeFor: DaySchema,
  /** The first day of each of the event's bookings, in order. */
  heldOn: z.array(DaySchema).min(1),
  /** The booking, where the event is held on one day alone: what its deal can be brought along to. */
  bookingId: z.uuid().nullable(),
  /** The record a version written now takes its day from, and the day that says; null where neither its deal nor its
   *  enquiry has one. */
  takesFrom: z.object({ record: z.enum(["enquiry", "deal"]), id: z.uuid(), day: DaySchema }).nullable(),
  /** The version sent is from before each kept its own day: its client reads that record's, as it stands. */
  readsIt: z.boolean(),
});
export type ProposalOutOfDate = z.infer<typeof ProposalOutOfDateSchema>;
