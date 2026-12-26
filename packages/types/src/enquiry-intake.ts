import { z } from "zod";
import { isCalendarDate } from "./calendar-date.js";
import { GUEST_ENQUIRY_LIMITS, GuestEnquiryEmailSchema } from "./enquiry.js";
import { ENQUIRY_OCCASION_KEYS } from "./occasion.js";
import { isUsablePhone } from "./people.js";

// ---------------------------------------------------------------------------
// A caller's sentence, read into an enquiry's fields (T-941)
//
// A member of the venue's team types or pastes one sentence about a call
// ("Sarah Jones, 07700 900123, wedding on Saturday 14th March for about 120
// in the Grand Hall") and the API reads it back as the fields an enquiry
// holds, each saying the words it was read from and whether it was read
// plainly or guessed, plus the parts of the sentence nothing was read from.
// Reading writes nothing: the person confirms or corrects the fields before
// anything is kept.
//
// The reader is deterministic and runs on the API: no language model and no
// network. The venue's "today", against which a date with no year is read, is
// the server's, on the venue's own clock; the request carries only the
// sentence.
// ---------------------------------------------------------------------------

/** The longest sentence the reader takes: a call's notes, not a letter. */
export const ENQUIRY_SENTENCE_MAX_LENGTH = 2000;

export const EnquirySentenceRequestSchema = z.object({
  sentence: z.string().trim().min(1).max(ENQUIRY_SENTENCE_MAX_LENGTH),
});
export type EnquirySentenceRequest = z.infer<typeof EnquirySentenceRequestSchema>;

/**
 * "read": the sentence says it plainly. "guessed": the reader chose between
 * readings, or filled in what the sentence left out (a month, which of two
 * numbers), and `why` says how.
 */
export const ENQUIRY_SENTENCE_CONFIDENCES = ["read", "guessed"] as const;
export const EnquirySentenceConfidenceSchema = z.enum(ENQUIRY_SENTENCE_CONFIDENCES);
export type EnquirySentenceConfidence = z.infer<typeof EnquirySentenceConfidenceSchema>;

const IsoDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);

/** What every field says beside its value: the words it came from, and how sure. */
const READ_FROM = {
  /** The words it was read from, as the sentence has them. */
  from: z.string().min(1),
  confidence: EnquirySentenceConfidenceSchema,
  /** Why it is a guess, in plain words; null when it was read plainly. */
  why: z.string().min(1).nullable(),
};

/** A guess says why; a plain reading does not. */
function guessSaysWhy(field: { readonly confidence: EnquirySentenceConfidence; readonly why: string | null }): boolean {
  return (field.confidence === "guessed") === (field.why !== null);
}
const GUESS_SAYS_WHY = { message: "A guess says why; a plain reading does not", path: ["why"] };

export const EnquirySentenceRoomSchema = z.object({
  spaceId: z.uuid(),
  name: z.string().min(1),
});
export type EnquirySentenceRoom = z.infer<typeof EnquirySentenceRoomSchema>;

export const EnquirySentenceReadingSchema = z.object({
  /** The venue's day the sentence was read against, on its own clock. */
  today: IsoDaySchema,
  timeZone: z.string().min(1),
  name: z.object({ value: z.string().min(1).max(200), ...READ_FROM }).refine(guessSaysWhy, GUESS_SAYS_WHY).nullable(),
  /** National form for a UK number ("07700900123"); "+" and digits for one from abroad. */
  phone: z.object({ value: z.string().min(1).max(20), ...READ_FROM }).refine(guessSaysWhy, GUESS_SAYS_WHY).nullable(),
  email: z.object({ value: z.string().min(3).max(255), ...READ_FROM }).refine(guessSaysWhy, GUESS_SAYS_WHY).nullable(),
  /** The day of the event, ISO. */
  date: z.object({ value: IsoDaySchema, ...READ_FROM }).refine(guessSaysWhy, GUESS_SAYS_WHY).nullable(),
  /**
   * When no day was read though the sentence is about one: its words, and why
   * they are not a day ("31 June"; "before 14 June", which is a limit). They
   * are among `notUnderstood` too. Null when a day was read or none was said.
   */
  dayNotRead: z.object({ from: z.string().min(1), why: z.string().min(1) }).nullable(),
  guests: z.object({ value: z.number().int().positive(), ...READ_FROM }).refine(guessSaysWhy, GUESS_SAYS_WHY).nullable(),
  /** One of the venue's occasion keys (ENQUIRY_OCCASION_KEYS). */
  occasion: z.object({ value: z.string().min(1), ...READ_FROM }).refine(guessSaysWhy, GUESS_SAYS_WHY).nullable(),
  /** One of the venue's own rooms, matched by its name. */
  room: z.object({ value: EnquirySentenceRoomSchema, ...READ_FROM }).refine(guessSaysWhy, GUESS_SAYS_WHY).nullable(),
  /** The parts of the sentence nothing was read from, as written. */
  notUnderstood: z.array(z.string().min(1)),
});
export type EnquirySentenceReading = z.infer<typeof EnquirySentenceReadingSchema>;
export type EnquirySentenceField<T> = {
  readonly value: T;
  readonly from: string;
  readonly confidence: EnquirySentenceConfidence;
  readonly why: string | null;
};

// ---------------------------------------------------------------------------
// "Log it": the call, kept as an enquiry (T-1024)
//
// What the person at the desk confirmed or corrected, with the sentence as
// they typed it. Nothing here is guessed and nothing is sent to the caller.
// ---------------------------------------------------------------------------

/** Words of a field, trimmed. One left empty, or left out, is nothing: null, never a blank. */
function words(max: number) {
  return z.string().trim().max(max).transform((value) => (value === "" ? null : value)).nullable().default(null);
}

/** Holds of a field that was filled in; one that was not has nothing to hold it to. */
function given(holds: (value: string) => boolean): (value: string | null) => boolean {
  return (value) => value === null || holds(value);
}

export const LogCallRequestSchema = z
  .object({
    /** The sentence as typed: kept as the note of the call. */
    sentence: words(ENQUIRY_SENTENCE_MAX_LENGTH),
    name: words(GUEST_ENQUIRY_LIMITS.nameLength),
    /** Kept as written: a number of 6 to 15 digits, however it is spaced. */
    phone: words(GUEST_ENQUIRY_LIMITS.phoneLength).refine(given(isUsablePhone), "A phone number needs 6 to 15 digits"),
    email: words(255).refine(given((address) => GuestEnquiryEmailSchema.safeParse(address).success), "Not an email address"),
    /** The day asked for: one the calendar has. */
    date: words(10).refine(given(isCalendarDate), "Not a calendar date"),
    guests: z.number().int().positive().max(GUEST_ENQUIRY_LIMITS.guestCount).nullable().default(null),
    /** One of the venue's occasion keys; an occasion it does not offer stays in the sentence. */
    occasion: words(100).refine(given((key) => ENQUIRY_OCCASION_KEYS.includes(key)), "Not an occasion the venue offers"),
    /** The room they asked for; null when they named none. */
    spaceId: z.uuid().nullable().default(null),
    /** Whether the person logging it spoke to the caller: that is a reply, by
     *  phone, at that moment. False for a message somebody left. */
    spoke: z.boolean().default(true),
    /** The known person they chose, if they chose one. */
    contactId: z.uuid().nullable().default(null),
    /** They said it is none of the people the venue knows by that number or
     *  address (an office's switchboard, a couple's one phone): the call gets
     *  a record of its own. */
    newPerson: z.boolean().default(false),
  })
  .strict()
  .refine((call) => !(call.newPerson && call.contactId !== null), {
    message: "Somebody the venue knows, or somebody new: not both",
    path: ["newPerson"],
  })
  .refine((call) => call.phone !== null || call.email !== null, {
    message: "A phone number or an email is needed, so that somebody can answer them",
    path: ["phone"],
  });
/** The call as sent: whatever is left out counts as nothing said. */
export type LogCallRequest = z.input<typeof LogCallRequestSchema>;
/** The call as read. */
export type LogCall = z.output<typeof LogCallRequestSchema>;

/** The enquiry a call became. A second press of the same one is answered with the first. */
export const LoggedCallSchema = z.object({
  enquiryId: z.uuid(),
  /** Whose record it joined. Null when several people the venue knows share
   *  that number or address and nobody was chosen: it is joined to none. */
  person: z.object({
    contactId: z.uuid(),
    name: z.string(),
    /** Whether the record was made from this call. */
    isNew: z.boolean(),
  }).nullable(),
  /** Whether the call is recorded as the venue's first reply. */
  answered: z.boolean(),
});
export type LoggedCall = z.infer<typeof LoggedCallSchema>;

// ---------------------------------------------------------------------------
// A caller the venue may know already: its own live people who hold the
// number or the address. Asked in the body of a POST, so that nobody's number
// is ever part of an address a log keeps.
// ---------------------------------------------------------------------------

/** The most people one number or address is answered with. */
export const KNOWN_CALLERS_LIMIT = 5;

export const KnownCallersRequestSchema = z
  .object({
    /** As typed so far: one that is no number yet finds nobody. */
    phone: words(GUEST_ENQUIRY_LIMITS.phoneLength),
    email: words(255),
  })
  .strict()
  .refine((asked) => asked.phone !== null || asked.email !== null, { message: "Give a phone number or an email", path: ["phone"] });
export type KnownCallersRequest = z.input<typeof KnownCallersRequestSchema>;

export const KnownCallerSchema = z.object({
  contactId: z.uuid(),
  name: z.string(),
  organisationName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  /** Which of the two they were found by. */
  matchedBy: z.array(z.enum(["phone", "email"])).min(1),
});
export type KnownCaller = z.infer<typeof KnownCallerSchema>;

export const KnownCallersSchema = z.object({
  people: z.array(KnownCallerSchema).max(KNOWN_CALLERS_LIMIT),
  /** Whether more people hold it than are named here. */
  more: z.boolean(),
});
export type KnownCallers = z.infer<typeof KnownCallersSchema>;
