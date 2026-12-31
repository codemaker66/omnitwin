import { z } from "zod";
import { ACTIVITY_TYPES } from "./commercial-spine.js";
import { refuseUnstorable } from "./event-day-ops.js";

// ---------------------------------------------------------------------------
// A call or a note, kept where it belongs (T-1023).
//
// One record for what the venue's people write down about somebody or
// something: on a person, an organisation, an enquiry, a deal, an event or a
// booking, or on several of them at once. It is the deals' activity record
// (`activities`), which until now could only hang from a deal.
//
// They are the team's own words to each other. Nothing here is ever shown to
// a client, a planner or a supplier, so the words are kept as they were typed
// and are not held to the rule for what the venue says in public. Writing one
// sends nothing, tells nobody and changes nothing else, except that a call
// brings the person's last contact forward.
// ---------------------------------------------------------------------------

/** What a note can be kept on. The names are the read's query words too. */
export const NOTE_LINK_KINDS = ["contact", "organisation", "enquiry", "deal", "event", "booking"] as const;
export const NoteLinkKindSchema = z.enum(NOTE_LINK_KINDS);
export type NoteLinkKind = z.infer<typeof NoteLinkKindSchema>;

/** What somebody can write. The record holds older kinds too (ACTIVITY_TYPES):
 *  those are read, never written here. */
export const NOTE_KINDS = ["note", "call"] as const;
export const NoteKindSchema = z.enum(NOTE_KINDS);
export type NoteKind = z.infer<typeof NoteKindSchema>;

/** A call they made to us (`in`), or one we made to them (`out`). */
export const NOTE_DIRECTIONS = ["in", "out"] as const;
export const NoteDirectionSchema = z.enum(NOTE_DIRECTIONS);
export type NoteDirection = z.infer<typeof NoteDirectionSchema>;

export const NOTE_WORDS_MAX = 4_000;
/** How many a read answers with at a time. */
export const NOTES_PAGE = 50;

/** How long whoever wrote a note can take it back for, from when it was kept. */
export const NOTE_TAKE_BACK_MINUTES = 10;

/** Whose note it is when their account has gone. */
export const FORMER_COLLEAGUE = "a former colleague";

/** What stands in place of a name in a record that was emptied. */
export const ERASED_TEXT = "Erased";

/** A colleague's name as their account holds it; null where it holds none, also once it was emptied. */
export function colleagueName(stored: string | null | undefined): string | null {
  const name = stored?.trim() ?? "";
  return name === "" || name === ERASED_TEXT ? null : name;
}

/** A thing's id as it is sent: in small letters, as PostgreSQL gives it back,
 *  so that the same press sent again in capitals is the same press. */
const ThingIdSchema = z.uuid().transform((id) => id.toLowerCase());

/** One of each at most: the thing's id, under its kind. */
const LINK_IDS = {
  contact: ThingIdSchema.optional(),
  organisation: ThingIdSchema.optional(),
  enquiry: ThingIdSchema.optional(),
  deal: ThingIdSchema.optional(),
  event: ThingIdSchema.optional(),
  booking: ThingIdSchema.optional(),
} satisfies Record<NoteLinkKind, z.ZodType>;
const namesSomething = (links: Readonly<Partial<Record<NoteLinkKind, string | undefined>>>): boolean =>
  NOTE_LINK_KINDS.some((kind) => links[kind] !== undefined);
const NoteLinksInputSchema = z.object(LINK_IDS).strict().refine(namesSomething, "Say what the note is on");
/** The same as an answer carries them (note-about.ts), to be sent back as they
 *  are. Read leniently, as an answer must be. */
export const NoteLinksSchema = z.object(LINK_IDS).refine(namesSomething, "Say what the note is on");
export type NoteLinksInput = z.infer<typeof NoteLinksInputSchema>;

/**
 * What somebody writes down. A call says who rang whom; a note has no
 * direction, so one that is sent is refused rather than dropped.
 */
export const CreateNoteSchema = z.object({
  kind: NoteKindSchema,
  direction: NoteDirectionSchema.nullish().transform((value) => value ?? null),
  words: z.string().trim().min(1, "Write something down first").max(NOTE_WORDS_MAX).superRefine(refuseUnstorable),
  links: NoteLinksInputSchema,
}).strict().superRefine((note, ctx) => {
  if (note.kind === "call" && note.direction === null) {
    ctx.addIssue({ code: "custom", path: ["direction"], message: "Say whether they rang us or we rang them" });
  }
  if (note.kind !== "call" && note.direction !== null) {
    ctx.addIssue({ code: "custom", path: ["direction"], message: "Only a call has a direction" });
  }
});
export type CreateNote = z.input<typeof CreateNoteSchema>;
/** A create body as the API holds it: the words trimmed, a direction or null. */
export type CreateNoteData = z.output<typeof CreateNoteSchema>;

/** Where a page of notes stopped: the last note's time to the microsecond, and its id. */
const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/u;
export const NoteCursorSchema = z.string().refine((value) => readNoteCursor(value) !== null, "Not a place in the notes");

export function noteCursor(place: { readonly at: string; readonly id: string }): string {
  return `${place.at}_${place.id}`;
}

/** The cursor's two halves, or null when it is not one this record gave. */
export function readNoteCursor(value: string): { readonly at: string; readonly id: string } | null {
  const [, at, id] = CURSOR.exec(value) ?? [];
  // The shape alone would let through a 31st of February, which the database refuses.
  if (at === undefined || id === undefined) return null;
  const time = Date.parse(at);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 19) === at.slice(0, 19) ? { at, id } : null;
}

/** The read: the notes on one thing, newest first, from a place in them. */
export const NotesQuerySchema = z.object({
  ...LINK_IDS,
  before: NoteCursorSchema.optional(),
} satisfies Record<NoteLinkKind | "before", z.ZodType>).strict().transform((query, ctx) => {
  const [asked, another] = NOTE_LINK_KINDS.flatMap((kind) => {
    const id = query[kind];
    return id === undefined ? [] : [{ kind, id }];
  });
  if (asked === undefined || another !== undefined) {
    ctx.addIssue({ code: "custom", message: "Name one thing to read the notes of" });
    return z.NEVER;
  }
  return { on: asked, before: query.before ?? null };
});
export type NotesQuery = z.output<typeof NotesQuerySchema>;

/** Something a note is kept on, with what the venue calls it. */
export const NoteLinkSchema = z.object({
  kind: NoteLinkKindSchema,
  id: z.uuid(),
  name: z.string().nullable(),
});
export type NoteLink = z.infer<typeof NoteLinkSchema>;

/**
 * A note as the API answers with it. Read leniently, as an answer must be: a
 * field a later release adds is dropped, not refused.
 */
export const NoteSchema = z.object({
  id: z.uuid(),
  kind: z.enum(ACTIVITY_TYPES),
  /** Null for a note, and for a call written on a deal before a call said which way it went. */
  direction: NoteDirectionSchema.nullable(),
  words: z.string(),
  /** The writer's name, or FORMER_COLLEAGUE. */
  author: z.string(),
  at: z.iso.datetime({ offset: true }),
  /** What it is kept on that this reader may see, in NOTE_LINK_KINDS's order. */
  links: z.array(NoteLinkSchema),
  /** Until when this reader can take it back; null for somebody else's, and
   *  once the time has gone. Absent from an API from before it said. */
  takeBackUntil: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type Note = z.infer<typeof NoteSchema>;

export const NotesPageSchema = z.object({
  notes: z.array(NoteSchema),
  /** What to send as `before` for the older ones; null when these are the last. */
  older: NoteCursorSchema.nullable(),
});
export type NotesPage = z.infer<typeof NotesPageSchema>;
