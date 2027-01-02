import { z } from "zod";
import {
  NoteAboutSchema, NoteSchema, NotesPageSchema,
  type CreateNote, type Note, type NoteAbout, type NoteAboutRequest, type NoteLinkKind, type NotesPage,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";
import { untilStopped } from "./reading-limit.js";

// ---------------------------------------------------------------------------
// Calls and notes (T-1023, T-1103): what a note is about, looked up before it
// is kept; the note kept, read where people look, and taken back by whoever
// wrote it. The team's own words about somebody never go into an address: a
// lookup is always the body of a POST.
// ---------------------------------------------------------------------------

/** One of the venue's records, by its kind. */
export interface NoteThing {
  readonly kind: NoteLinkKind;
  readonly id: string;
}

function notesPath(venueId: string): string {
  return `/venues/${venueId}/notes`;
}

/** Who or what a note would be about. Writes nothing. */
export async function findNoteAbout(venueId: string, asked: NoteAboutRequest, signal?: AbortSignal): Promise<NoteAbout> {
  return api.post(`${notesPath(venueId)}/about`, asked, undefined, NoteAboutSchema, { signal });
}

/** How long the answer to a note being kept or taken back is waited for. */
const GIVE_UP_MS = 30_000;

/** The time runs from the press, so it is over also where the sign-in, which is asked for a token first,
 *  never answers. A request that has not gone out by then does not go any more. */
async function inTime<T>(ask: (limit: AbortSignal) => Promise<T>): Promise<T> {
  const limit = AbortSignal.timeout(GIVE_UP_MS);
  try {
    return await untilStopped(ask(limit), limit);
  } catch (error) {
    if (limit.aborted && !(error instanceof ApiError)) throw new ApiError(0, "No answer came in time.", "NETWORK_ERROR", error);
    throw error;
  }
}

/** Keeps the note. The key is the note's own: sent again after an answer that
 *  never came, it finds the one the first press kept. */
export async function keepNote(venueId: string, note: CreateNote, key: string): Promise<Note> {
  return inTime((signal) => api.post(notesPath(venueId), note, undefined, NoteSchema, { idempotencyKey: key, signal }));
}

/** The notes on one thing, newest first, from a place in them. */
export async function readNotes(venueId: string, { kind, id }: NoteThing, before: string | null, signal?: AbortSignal): Promise<NotesPage> {
  const query = new URLSearchParams({ [kind]: id });
  if (before !== null) query.set("before", before);
  return api.get(`${notesPath(venueId)}?${query.toString()}`, NotesPageSchema, signal);
}

const TakenBackSchema = z.object({ id: z.string() });

/** Takes a note of one's own off the record, for ten minutes after it was kept. */
export async function takeBackNote(venueId: string, noteId: string): Promise<void> {
  await inTime((signal) => api.delete(`${notesPath(venueId)}/${noteId}`, TakenBackSchema, { signal }));
}
