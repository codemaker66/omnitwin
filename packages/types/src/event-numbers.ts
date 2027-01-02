import { z } from "zod";
import { GUEST_ENQUIRY_LIMITS } from "./enquiry.js";

// ---------------------------------------------------------------------------
// An event's numbers (T-1079)
//
// How many guests an event is for is three questions, and a venue answers each
// at its own time:
//
//   guaranteed  what the client pays for at least, whoever comes;
//   expected    the working number, the one every desk shows;
//   set for     what the room is laid for, often a few more than expected.
//
// None is worked out from another, and one nobody has given is null: a venue
// may lay for more than it expects, and a client may guarantee more than come.
// They are given once, on the event (PATCH /events/:id). The expected number
// then goes with it, in the same write, to the records that hold a copy: the
// event's open or won deal, its open enquiries, and the parts of the day that held the
// event's earlier number. What has been sent or approved keeps the number it was
// sent or approved with, and the reading below says so.
// ---------------------------------------------------------------------------

/** The most guests a number may say: an enquiry's own limit, since the expected number is written there too. */
export const MOST_EVENT_GUESTS = GUEST_ENQUIRY_LIMITS.guestCount;

/** One number as a person gives it. "Nobody has said" is null, never 0. */
export const EventHeadcountSchema = z.number().int().positive().max(MOST_EVENT_GUESTS);

export const EVENT_NUMBER_FIELDS = ["headcountGuaranteed", "headcountExpected", "headcountSetFor"] as const;
export const EventNumberFieldSchema = z.enum(EVENT_NUMBER_FIELDS);
export type EventNumberField = z.infer<typeof EventNumberFieldSchema>;

const StoredHeadcountSchema = z.number().int().positive().nullable();

/** The three as they stand. */
export const EventNumbersSchema = z.object({
  headcountGuaranteed: StoredHeadcountSchema,
  headcountExpected: StoredHeadcountSchema,
  headcountSetFor: StoredHeadcountSchema,
});
export type EventNumbers = z.infer<typeof EventNumbersSchema>;

/** What a person saw of the numbers a change sets. */
export const EventNumbersSeenSchema = EventNumbersSchema.partial().strict();
export type EventNumbersSeen = z.infer<typeof EventNumbersSeenSchema>;

function stated(count: number | null): number | null {
  return count !== null && count > 0 ? count : null;
}

/**
 * The three numbers of a stored event. The guest count every desk shows and
 * the expected number are one: an event from before the expected number was
 * written has only the first, and where the two differ the one people have been
 * reading stands. 0 is what an event starts with, and means nobody has said.
 */
export function eventNumbersOf(row: {
  readonly guestCount: number;
  readonly headcountGuaranteed: number | null;
  readonly headcountExpected: number | null;
  readonly headcountSetFor: number | null;
}): EventNumbers {
  return {
    headcountGuaranteed: stated(row.headcountGuaranteed),
    headcountExpected: stated(row.guestCount) ?? stated(row.headcountExpected),
    headcountSetFor: stated(row.headcountSetFor),
  };
}

/**
 * The numbers named in `seen` that now stand at neither what the person saw nor
 * what `setting` gives them: a colleague has changed them since. Empty when the
 * change may go ahead. The API applies it under the event's row lock.
 */
export function eventNumbersChangedSinceSeen(
  stored: EventNumbers,
  seen: EventNumbersSeen,
  setting: EventNumbersSeen,
): EventNumberField[] {
  return EVENT_NUMBER_FIELDS.filter((field) => {
    const saw = seen[field];
    return saw !== undefined && stored[field] !== saw && stored[field] !== setting[field];
  });
}

/** The refusal's code, and what it carries: which numbers, and all three as they stand. */
export const EVENT_NUMBERS_CHANGED_SINCE_SEEN = "EVENT_NUMBERS_CHANGED_SINCE_SEEN";
export const EventNumbersChangedSinceSeenSchema = z.object({
  fields: z.array(EventNumberFieldSchema),
  numbers: EventNumbersSchema,
});
export type EventNumbersChangedSinceSeen = z.infer<typeof EventNumbersChangedSinceSeenSchema>;

/** A copy of the expected number: what it said before the change, and what it says now. */
const CarriedNumberSchema = z.object({
  id: z.uuid(),
  was: z.number().int().nonnegative().nullable(),
  now: z.number().int().positive().nullable(),
});
export type CarriedNumber = z.infer<typeof CarriedNumberSchema>;

/** The records a change took with it, each only where its number moved. */
export const EventNumbersCarriedSchema = z.object({
  deal: CarriedNumberSchema.nullable(),
  enquiries: z.array(CarriedNumberSchema),
  phases: z.array(CarriedNumberSchema.extend({ name: z.string() })),
});
export type EventNumbersCarried = z.infer<typeof EventNumbersCarriedSchema>;

/** The departments the venue tells its numbers, each with what it was last told (numbers-seen.ts). An API from before them answers without. */
const DepartmentsLastToldSchema = z.array(z.object({ name: z.string(), last: EventNumbersSchema.nullable() }));
export type DepartmentsLastTold = z.infer<typeof DepartmentsLastToldSchema>;

/** What PATCH /events/:id answers beside the event, as `numbers`. An API from before this answers without it, and has written none of the three. */
export const EventNumbersWrittenSchema = EventNumbersSchema.extend({
  carried: EventNumbersCarriedSchema,
  /** As they stood at the Save, which may be long after the form was opened. */
  departments: DepartmentsLastToldSchema.optional(),
});
export type EventNumbersWritten = z.infer<typeof EventNumbersWrittenSchema>;

/** A record beside the event and the number it holds as stored, null where nobody has given it one. */
const HeldNumberSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  guests: z.number().int().nonnegative().nullable(),
});

/**
 * An event's numbers with everything that holds one of its own, for the page
 * that changes them: what will follow a new expected number, and what keeps the
 * number it has (GET /events/:id/numbers, the venue's office only).
 */
export const EventNumbersReadingSchema = z.object({
  numbers: EventNumbersSchema,
  follows: z.object({
    deal: HeldNumberSchema.nullable(),
    enquiries: z.array(HeldNumberSchema),
    /** Parts of the day that hold the event's number, or none and so read the event's. */
    phases: z.array(HeldNumberSchema),
  }),
  keeps: z.object({
    /** Parts of the day with a number of their own. */
    phases: z.array(HeldNumberSchema),
    /** Proposals in the client's hands, by the version they were sent. The number guaranteed, which its price goes by, is absent from one sent without.
     *  `accepted` is there where the client accepted it: it takes no further version. */
    proposals: z.array(HeldNumberSchema.extend({
      version: z.number().int().positive(), guestsGuaranteed: z.number().int().positive().optional(), accepted: z.literal(true).optional(),
    })),
    /** Approved layouts, by the version that was approved. */
    layouts: z.array(HeldNumberSchema.extend({ version: z.number().int().positive() })),
  }),
  departments: DepartmentsLastToldSchema.optional(),
});
export type EventNumbersReading = z.infer<typeof EventNumbersReadingSchema>;
