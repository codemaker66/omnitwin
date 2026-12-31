import { useEffect, useMemo, useSyncExternalStore } from "react";
import { NOTE_TAKE_BACK_MINUTES, type Note, type NoteSubject } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { takeBackNote, type NoteThing } from "../../../api/notes.js";
import { answerUnknown } from "../answer-unknown.js";
import { keepWords, recallWords } from "../desk-words.js";
import { isNoteWritten, newNote, placeWords, type NoteSort } from "./note-draft.js";

// ---------------------------------------------------------------------------
// What the pages and the box that writes a note down tell each other (T-1103):
// which record is open on the page, that a note was kept or taken back, and
// what this person kept in the last ten minutes, which they can still take
// back. It lives as long as the page does, and no address holds any of it. The
// words of one whose taking back nobody can tell the end of are kept with every
// other word not yet saved (desk-words.ts), so that the page is not left with
// them unasked.
// ---------------------------------------------------------------------------

const listeners = new Set<() => void>();
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function tell(): void {
  for (const listener of [...listeners]) listener();
}

// The record that is open on the page -----------------------------------------

const opened: { readonly mark: symbol; readonly thing: NoteThing }[] = [];

/** Says that this record is the one open on the page, for as long as whatever
 *  says so is shown; null says nothing. */
export function useOpenRecord(thing: NoteThing | null): void {
  const kind = thing?.kind ?? null;
  const id = thing?.id ?? null;
  useEffect(() => {
    if (kind === null || id === null) return undefined;
    const mark = Symbol(kind);
    opened.push({ mark, thing: { kind, id } });
    return () => {
      const at = opened.findIndex((one) => one.mark === mark);
      if (at >= 0) opened.splice(at, 1);
    };
  }, [kind, id]);
}

/** The record open on the page, the last opened of several; null for none. */
export function openRecord(): NoteThing | null {
  return opened.at(-1)?.thing ?? null;
}

// The box, opened from what is open on the page --------------------------------

/** Where the header stands behind a drawer, the notes themselves open the same box. */
let openBox: ((thing: NoteThing) => void) | null = null;

/** The staff header says how "Write down" is opened; null where this person has none. */
export function useBoxOpener(open: ((thing: NoteThing) => void) | null): void {
  useEffect(() => {
    openBox = open;
    tell();
    return () => {
      openBox = null;
      tell();
    };
  }, [open]);
}

export function useOpenBox(): ((thing: NoteThing) => void) | null {
  return useSyncExternalStore(subscribe, () => openBox);
}

// Notes kept and taken back ---------------------------------------------------

/** Counts every note kept or taken back here, so that a list of them is read again. */
let changes = 0;
export function useNoteChanges(): number {
  return useSyncExternalStore(subscribe, () => changes);
}

export interface JustKept {
  readonly person: string;
  readonly venueId: string;
  readonly note: Note;
  /** What it was put on, in words: "Elaine Murray’s record". */
  readonly place: string;
  readonly sort: NoteSort;
  /** By this computer's clock; the server decides by its own. Null once a press
   *  to take it back had no answer: it is offered until one says what became
   *  of it, because its words may be on no record any more. */
  readonly untilMs: number | null;
}
let justKept: readonly JustKept[] = [];
const isOffered = ({ untilMs }: JustKept): boolean => untilMs === null || untilMs > Date.now();

export function noteKept(person: string, venueId: string, note: Note, subject: NoteSubject, sort: NoteSort): void {
  const untilMs = Date.now() + NOTE_TAKE_BACK_MINUTES * 60_000;
  justKept = [{ person, venueId, note, place: placeWords(subject), sort, untilMs }, ...justKept.filter((one) => one.note.id !== note.id && isOffered(one))];
  changes += 1;
  tell();
}

/** The note has gone, or can no longer be taken back: it is not offered any more. */
export function noteSettled(noteId: string): void {
  justKept = justKept.filter((one) => one.note.id !== noteId);
  changes += 1;
  tell();
}

/** Forgets everything; for tests, which share one page. */
export function forgetNoteRecords(): void {
  opened.length = 0;
  justKept = [];
  onWayBack.clear();
  tell();
}

/** What this person kept at this venue in the last ten minutes, newest first. */
export function useJustKept(person: string, venueId: string): readonly JustKept[] {
  const all = useSyncExternalStore(subscribe, () => justKept);
  const mine = useMemo(() => all.filter((one) => one.person === person && one.venueId === venueId), [all, person, venueId]);
  const nextMs = mine.reduce<number | null>((next, { untilMs }) => untilMs === null ? next : Math.min(next ?? untilMs, untilMs), null);
  useEffect(() => {
    if (nextMs === null) return undefined;
    const timer = window.setTimeout(() => {
      justKept = justKept.filter(isOffered);
      tell();
    }, Math.max(0, nextMs - Date.now()) + 50);
    return () => { window.clearTimeout(timer); };
  }, [nextMs]);
  return mine;
}

// Taking one back -------------------------------------------------------------

/** The note each person is taking back at a venue, by its id, until that ends.
 *  Its words go where the next note is written, so nothing is written there
 *  meanwhile: either would take the place of the other. */
const onWayBack = new Map<string, string>();
const writerAt = (person: string, venueId: string): string => `${person} ${venueId}`;

export function useOnWayBack(person: string, venueId: string): string | null {
  return useSyncExternalStore(subscribe, () => onWayBack.get(writerAt(person, venueId)) ?? null);
}

/** How it ended: `says` is for where it was pressed, `away` for its writer once they have left there. */
export type TakeBackEnd =
  /** It is off the record. `words`: they are in Write down again, unless its writer chose meanwhile to leave them. */
  | { readonly taken: true; readonly words: boolean; readonly says: string; readonly away: string }
  /** `first`: nothing was asked, because something is to be done before it. `over`: it stands for good, and what was pressed goes. */
  | { readonly taken: false; readonly first: boolean; readonly over: boolean; readonly says: string; readonly away: string };

const WRITING = "Keep or discard what you are writing in Write down first: the words of the note you take back go there.";
const TAKEN = "Taken back: nobody reads it any more.";
/** An earlier press may have taken it, and its answer was lost. */
const NOT_THERE = "The note could not be found on the record any more.";
const LATE = `${String(NOTE_TAKE_BACK_MINUTES)} minutes have passed, so the note can no longer be taken back. It stays where it is.`;
const NOT_YOURS_NOW = "Your account may no longer write there, so the note was not taken back. It stays where it is.";
/** The service found the note standing and will not take it for this person again. */
const STANDS_FOR_GOOD: readonly string[] = ["TOO_LATE", "NOT_YOURS_NOW"];

const noAnswer = (error: unknown): boolean => answerUnknown(error) || !(error instanceof ApiError);

/** Why this press did not take it back. `unsure`: nobody can tell what this press, or one before it, came to. */
function notTaken(error: unknown, unsure: boolean): string {
  if (noAnswer(error) || !(error instanceof ApiError)) return "No answer came, so nobody can tell yet whether the note was taken back. When the connection is back, press it again.";
  if (error.code === "TOO_LATE") return LATE;
  if (error.code === "NOT_YOURS_NOW") return NOT_YOURS_NOW;
  const so = unsure ? "nobody can tell yet whether the note was taken back" : "the note was not taken back";
  if (error.status === 401) return `Your sign-in has expired, so ${so}. Sign in again in another tab, then press it again.`;
  if (error.status === 429) return `Too much was asked of Venviewer in a short time, so ${so}. Wait a minute, then press it again.`;
  return unsure ? "The note could not be taken back this time, and nobody can tell yet whether an earlier press did it." : "The note could not be taken back. It stays where it is.";
}

/** The same, for somebody who has left: on whose record it still stands, or that nobody can tell. */
function notTakenAway(error: unknown, unsure: boolean, place: string): string {
  if (error instanceof ApiError && error.code === "TOO_LATE") return `The note on ${place} was not taken back, because ${String(NOTE_TAKE_BACK_MINUTES)} minutes have passed. It stays there.`;
  if (error instanceof ApiError && error.code === "NOT_YOURS_NOW") return `The note on ${place} was not taken back, because your account may no longer write there. It stays there.`;
  const expired = error instanceof ApiError && error.status === 401;
  const next = expired ? "Your sign-in has expired: sign in again in another tab, then open Write down and press Take it back." : "Open Write down and press Take it back again.";
  return unsure ? `Nobody can tell yet whether the note on ${place} was taken back${noAnswer(error) ? ": no answer came" : ""}. ${next}`
    : `The note on ${place} was not taken back, and still stands there. ${next}`;
}

/** Not known to have gone: it is offered in Write down, wherever it was pressed. */
function offerAgain(one: JustKept): void {
  const { id } = one.note;
  justKept = justKept.some((held) => held.note.id === id) ? justKept.map((held) => held.note.id === id ? one : held) : [one, ...justKept];
  tell();
}

/** Takes the person's own note off the record, and puts its words back in
 *  Write down: no record holds them any more. While something else is written
 *  there, or on its way from there, nothing is taken back. */
export async function takeBack(one: JustKept): Promise<TakeBackEnd> {
  const writing = recallWords(one.person, "note", one.venueId);
  if (writing !== null && (writing.sending || isNoteWritten(writing))) return { taken: false, first: true, over: false, says: WRITING, away: WRITING };
  // Asked for, it may be on no record from here on: leaving the page asks about it first.
  keepWords(one.person, "back", one.note.id, { words: one.note.words, sort: one.sort });
  const writer = writerAt(one.person, one.venueId);
  onWayBack.set(writer, one.note.id);
  tell();
  try {
    return await askForItBack(one);
  } finally {
    onWayBack.delete(writer);
    tell();
  }
}

/** Not on the record any more is as good as taken: a press whose answer was lost may have done it. */
async function askForItBack(one: JustKept): Promise<TakeBackEnd> {
  const { person, venueId, note, place } = one;
  let gone = false;
  try {
    await takeBackNote(venueId, note.id);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "NO_SUCH_NOTE") {
      // Told so, it stands on the record, whatever an earlier press had for an answer.
      const stands = error instanceof ApiError && STANDS_FOR_GOOD.includes(error.code);
      const unsure = !stands && (noAnswer(error) || justKept.some((held) => held.note.id === note.id && held.untilMs === null));
      if (!unsure) keepWords(person, "back", note.id, null);
      if (stands) noteSettled(note.id);
      else offerAgain(unsure ? { ...one, untilMs: null } : one);
      return { taken: false, first: false, over: stands, says: notTaken(error, unsure), away: notTakenAway(error, unsure, place) };
    }
    gone = true;
  }
  // Into Write down first, and only then let go: at no moment are they kept nowhere.
  const words = recallWords(person, "back", note.id);
  if (words !== null) keepWords(person, "note", venueId, { ...newNote(venueId, null), ...words });
  keepWords(person, "back", note.id, null);
  noteSettled(note.id);
  return {
    taken: true, words: words !== null, says: gone ? NOT_THERE : TAKEN,
    away: `${gone ? `The note on ${place} could not be found there any more` : `The note on ${place} was taken back`}.${words === null ? "" : " Its words are in Write down."}`,
  };
}
