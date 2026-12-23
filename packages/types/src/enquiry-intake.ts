import { z } from "zod";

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
