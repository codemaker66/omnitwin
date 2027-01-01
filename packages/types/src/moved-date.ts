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
// or the booking and its deal are on the old one again (ProposalOutOfDate).
//
// An event may be on several days: the Friday to set the hall up, the wedding
// on the Saturday, in one booking or in two. Which of them the wedding is on is
// written down nowhere. So where there are several, the answer gives them all
// and the person is asked: no day is ever guessed, or called likely.
//
// The web and the API go live minutes apart, so every page reads a missing
// answer as "nothing told", never as "nothing left behind".
// ---------------------------------------------------------------------------

const DaySchema = z.string().refine(isCalendarDate, "Use a real date, written YYYY-MM-DD.");

/** The days a booking stands on, the first and the last, on the venue's clock. */
export const HeldDaysSchema = z.object({ from: DaySchema, to: DaySchema }).strict()
  .refine(({ from, to }) => from <= to, { message: "The last day is before the first.", path: ["to"] });
export type HeldDays = z.infer<typeof HeldDaysSchema>;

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

/** Whether one of several bookings stands on the day. */
export function isOnOneOf(several: readonly HeldDays[], day: string): boolean {
  return several.some((held) => coversDay(held, day));
}

/** The days of several bookings in the order of the calendar, the same days once. */
export function inOrder(several: readonly HeldDays[]): HeldDays[] {
  return [...several].sort((one, other) => one.from.localeCompare(other.from) || one.to.localeCompare(other.to))
    .filter((held, index, all) => all.findIndex((other) => sameDays(other, held)) === index);
}

const DAY_MS = 86_400_000;

/** Each day that one or more of them stand on, once and in order. */
export function eachDay(several: readonly HeldDays[]): string[] {
  return [...new Set(several.flatMap(({ from, to }) =>
    // A calendar's days are all as long: no clock changes in them.
    Array.from({ length: Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1 }, (_, index) => addRotaDays(from, index))))].sort();
}

/** Far above what one event has; a press names what the answer named. */
export const BRING_ALONG_MAX = 50;

const TakesFromSchema = z.object({ record: z.enum(["enquiry", "deal"]), id: z.uuid(), day: DaySchema });

/** A record to be brought along: the day it says, and whether the person asking may bring this one. */
const LeftRecordSchema = z.object({ id: z.uuid(), day: DaySchema, mayBring: z.boolean() });

export const DayLeftBehindSchema = z.object({
  /** The days the booking stands on now. */
  held: HeldDaysSchema,
  /** The days of every live booking of its event, in order: of its enquiry, where it has no event. A record that says one of
   *  them is named because the booking has left that day, and may well be right. */
  eventDays: z.array(HeldDaysSchema).min(1),
  enquiries: z.array(LeftRecordSchema.extend({ name: z.string() })),
  deals: z.array(LeftRecordSchema.extend({ title: z.string() })),
  /** Those its client has that were made for such a day. `heldOn` and `takesFrom` as in the mark on it (below): no days where
   *  no hall is held, as for an interest. `clientName` is null where the client gave none. */
  proposals: z.array(z.object({
    id: z.uuid(),
    title: z.string(),
    clientName: z.string().nullable(),
    status: z.string(),
    sentAt: z.iso.datetime().nullable(),
    madeFor: DaySchema,
    heldOn: z.array(HeldDaysSchema),
    takesFrom: TakesFromSchema.nullable(),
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
 *  person saw the event on. */
export const BringAlongSchema = z.object({
  eventDays: z.array(HeldDaysSchema).max(BRING_ALONG_MAX),
  from: DaySchema,
  to: DaySchema,
  enquiryIds: z.array(z.uuid()).max(BRING_ALONG_MAX),
  dealIds: z.array(z.uuid()).max(BRING_ALONG_MAX),
}).strict()
  .refine((asked) => asked.enquiryIds.length + asked.dealIds.length > 0, { message: "Name at least one record to bring along." })
  .refine((asked) => asked.from !== asked.to, { message: "The two days are the same.", path: ["to"] })
  .refine((asked) => isOnOneOf(asked.eventDays, asked.to), { message: "The event is not on that day.", path: ["to"] });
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

/** The refusal of a press for an event that is not on those days any more. */
export const BOOKING_MOVED_AGAIN = "BOOKING_MOVED_AGAIN";
export const BookingMovedAgainSchema = z.object({
  /** The days the booking stands on now; null where it holds none (let go, or lost). */
  held: HeldDaysSchema.nullable(),
  /** The days of the event now, as in the answer to a move. */
  eventDays: z.array(HeldDaysSchema),
});
export type BookingMovedAgain = z.infer<typeof BookingMovedAgainSchema>;

/** A proposal whose sent version is for another day than its event (isOutOfDate). Worked out as it is read. */
export const ProposalOutOfDateSchema = z.object({
  madeFor: DaySchema,
  /** The days of each booking that holds a hall for the event, in order. */
  heldOn: z.array(HeldDaysSchema).min(1),
  /** A booking that stands on the first of these days: its deal is brought along by it. Null where the event is on a day
   *  that is not among them, by an interest: a press that names only these would be refused. */
  bookingId: z.uuid().nullable(),
  /** The record a version written now takes its day from, and the day that says; null where neither its deal nor its
   *  enquiry has one. */
  takesFrom: TakesFromSchema.nullable(),
  /** The version sent is from before each kept its own day: its client reads that record's, as it stands. */
  readsIt: z.boolean(),
});
export type ProposalOutOfDate = z.infer<typeof ProposalOutOfDateSchema>;

type VersionStanding = Pick<ProposalOutOfDate, "madeFor" | "heldOn" | "takesFrom">;

/** Whether its client needs another version: theirs is for a day that no hall is held on, or for one that is held while the
 *  record that the next version takes its day from says another of the held days. */
export function needsNewVersion({ madeFor, heldOn, takesFrom }: VersionStanding): boolean {
  if (heldOn.length === 0) return false;
  return !isOnOneOf(heldOn, madeFor) || (takesFrom !== null && takesFrom.day !== madeFor && isOnOneOf(heldOn, takesFrom.day));
}

/** Whether it has a mark: its client needs another version, or theirs is right and that record says a day on which no hall is
 *  held, so that the next version would be for the wrong one. Nothing where no hall is held. */
export function isOutOfDate(version: VersionStanding): boolean {
  const { heldOn, takesFrom } = version;
  return needsNewVersion(version) || (heldOn.length > 0 && takesFrom !== null && !isOnOneOf(heldOn, takesFrom.day));
}
