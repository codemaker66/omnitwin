import { z } from "zod";
import { refuseUnstorable } from "./event-day-ops.js";
import { CLOSED_OPPORTUNITY_STAGES } from "./event-spine.js";
import { NOTE_WORDS_MAX, NoteLinkKindSchema, NoteLinksSchema } from "./notes.js";

// ---------------------------------------------------------------------------
// What a note is about (T-1103).
//
// Somebody writes "Elaine Murray rang, wants 120 chairs not 100, ring back
// Friday", and Venviewer looks up who that is before anything is kept, so
// that the page can show it and the person can change it. It is asked in one
// of three ways: with the words as they were written, with words typed to
// look for something, or with the record that is open on the page. The answer
// is what the note would be kept on, with enough to tell two people of one
// name apart.
//
// Always the body of a POST: the words are the team's own about somebody, and
// no address, log or browser history ever holds them. Asking writes nothing.
// ---------------------------------------------------------------------------

/** The most one answer lists. */
export const NOTE_ABOUT_LIMIT = 10;
/** The longest search somebody types to find what a note is about. */
export const NOTE_SEARCH_MAX = 200;
/** The fewest letters or digits looked for. */
export const NOTE_SEARCH_MIN = 2;

export const NoteAboutRequestSchema = z.union([
  /** The note as written: whoever and whatever its words name. */
  z.object({ words: z.string().trim().min(1).max(NOTE_WORDS_MAX).superRefine(refuseUnstorable) }).strict(),
  /** Typed in the search field: a name, a number, an address or a title. */
  z.object({ search: z.string().trim().min(NOTE_SEARCH_MIN).max(NOTE_SEARCH_MAX).superRefine(refuseUnstorable) }).strict(),
  /** The record that is open on the page. */
  z.object({ on: z.object({ kind: NoteLinkKindSchema, id: z.uuid().transform((id) => id.toLowerCase()) }).strict() }).strict(),
]);
export type NoteAboutRequest = z.input<typeof NoteAboutRequestSchema>;
/** A lookup's body as the API holds it. */
export type NoteAboutAsked = z.output<typeof NoteAboutRequestSchema>;

/** Something a note can be about, as the box names it. */
export const NoteSubjectSchema = z.object({
  kind: NoteLinkKindSchema,
  id: z.uuid(),
  name: z.string(),
  /** What else tells it from another of its name: the organisation somebody
   *  belongs to, whose deal or event it is, the room a booking has. Where two
   *  would still read alike, or nothing else is known of somebody, also the
   *  email address and the number they, or a deal's client, are reached by. */
  detail: z.string().nullable(),
  /** The occasion as stored (occasionLabel reads it) and the day, of the
   *  thing itself or of the enquiry or deal a person has with the venue. */
  occasion: z.string().nullable(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).nullable(),
  /** How a deal that is over ended; left out of one that is open, and of anything else. */
  closed: z.enum(CLOSED_OPPORTUNITY_STAGES).optional(),
  /** How many more enquiries and deals they have open than the one shown.
   *  Any at all, and a note on them is kept on the person, not on one of these. */
  others: z.number().int().nonnegative(),
  /** What a note about it is kept on: sent with the note as it is. */
  links: NoteLinksSchema,
  /** Whose last contact a call about it brings forward; null for nobody's. */
  inTouch: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});
export type NoteSubject = z.infer<typeof NoteSubjectSchema>;

export const NoteAboutSchema = z.object({
  /** The likeliest first. */
  found: z.array(NoteSubjectSchema).max(NOTE_ABOUT_LIMIT),
  /** The first is the one clear match. Never true of two that fit equally, nor
   *  of a number, an organisation or an event beside somebody else's name. */
  clear: z.boolean(),
  /** The first of them are named whole in the words, or hold the number or the
   *  address in them. False where only a part of a name fits, as "Mrs Murray"
   *  fits every Murray, and of what a search finds. */
  named: z.boolean(),
  /** Whether more fit than are listed. */
  more: z.boolean(),
  /** The words name nobody the venue knows for sure and hold a date, a guest
   *  count, a number or an address, and this reader may log a call: it may be a
   *  new enquiry, also where a client's number or occasion is found in them. */
  newEnquiry: z.boolean(),
}).refine((about) => !about.clear || about.found.length > 0, { message: "A clear match is listed", path: ["clear"] });
export type NoteAbout = z.infer<typeof NoteAboutSchema>;
