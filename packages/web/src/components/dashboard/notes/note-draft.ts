import {
  NOTE_WORDS_MAX, occasionLabel, type CreateNote, type NoteAbout, type NoteLinkKind, type NoteSubject,
} from "@omnitwin/types";
import type { NoteThing } from "../../../api/notes.js";
import { eventDateLong } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// A note being written down (T-1103): the words as typed, whether it was a
// call and which way it went, and who or what it is on. Pure, so every rule
// is tested directly; NoteBox.tsx draws it and desk-words.ts keeps it.
//
// What it is on comes from one of three places, in this order: what the
// person chose, the record that was open on the page when they began to write,
// or the one clear match for a name in the words. Until there is one of them
// the note is on nothing, and is not kept. Where the words name somebody else
// than the open record, whole, the person says which of the two it is on.
// ---------------------------------------------------------------------------

/** What the words are: a note, a call they made to us, or one we made to them. */
export type NoteSort = "note" | "in" | "out";

/** What an earlier press of the note came to: no answer came, so nobody can
 *  tell; or one was kept and it differs from what is written here now. null
 *  while none was made, or none was kept. */
export type EarlierNotePress = "unanswered" | "differs" | null;

export interface NoteOn {
  readonly subject: NoteSubject;
  /** open: the record that was open; chosen: the person said so; sent: a press went with it, and every later one goes with the same. */
  readonly by: "open" | "chosen" | "sent";
}

export interface NoteWords {
  readonly venueId: string;
  /** What every press of it is sent under, so that it is one note. */
  readonly key: string;
  readonly earlier: EarlierNotePress;
  /** The words, as typed. */
  readonly words: string;
  /** What the person said it is; null while the words alone say. */
  readonly sort: NoteSort | null;
  /** The record that was open on the page, until it has been looked up. */
  readonly open: NoteThing | null;
  readonly on: NoteOn | null;
  /** The latest lookup of the words, with the words it was made of. */
  readonly read: { readonly words: string; readonly about: NoteAbout } | null;
  /** The note is on its way. */
  readonly sending: boolean;
}

export function newNote(venueId: string, open: NoteThing | null): NoteWords {
  return { venueId, key: crypto.randomUUID(), earlier: null, words: "", sort: null, open, on: null, read: null, sending: false };
}

/** The words of a note that is being taken back, until an answer says where they stand. */
export interface NoteGoingBack {
  readonly words: string;
  readonly sort: NoteSort;
}

/** Whether anything has been written that would be lost. */
export function isNoteWritten(note: NoteWords): boolean {
  return note.words.trim() !== "";
}

/** Whether the person has not said what it is on, and no press went with it. */
const isUnsaid = (note: NoteWords): boolean => !note.sending && (note.on === null || note.on.by === "open");

/** The note as the box finds it when it is opened again: still on nothing, it
 *  is on the record now open, before any name in its words. Whom they name is
 *  looked up again, as that can have changed while the note waited. */
export function openedOn(note: NoteWords, open: NoteThing | null): NoteWords {
  if (!isUnsaid(note)) return note;
  return { ...note, read: null, open: subjectOf(note) === null && open !== null ? open : note.open };
}

/** A record that is open now, while the note was begun on another; null where it is the same one, or the person has said. */
export function openedSince(note: NoteWords, open: NoteThing | null): NoteThing | null {
  if (open === null || note.on?.by !== "open" || !isNoteWritten(note)) return null;
  const { kind, id } = note.on.subject;
  return kind === open.kind && id === open.id ? null : open;
}

/** The same words as a note of its own, beside the one an earlier press kept. */
export function asAnotherNote(note: NoteWords): NoteWords {
  return { ...note, key: crypto.randomUUID(), earlier: null, on: note.on === null ? null : { ...note.on, by: "chosen" } };
}

// ---------------------------------------------------------------------------
// Who or what it is on
// ---------------------------------------------------------------------------

/** Whether there is enough to look for: two letters or digits. */
export const enoughToFind = (text: string): boolean => (text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 2;

/** The words that have still to be looked up; null when there are none, they
 *  have been, or the person has said what the note is on. */
export function wordsToLookUp(note: NoteWords): string | null {
  if (note.on !== null && note.on.by !== "open") return null;
  const words = note.words.trim();
  return !enoughToFind(words) || words.length > NOTE_WORDS_MAX || note.read?.words === words ? null : words;
}

/** The words changed. With too little left in them to look up, they take what
 *  was found in them along; with none left the note begins again, on the
 *  record that is open now, unless the person has said what it is on. */
export function withWords(note: NoteWords, words: string, open: NoteThing | null): NoteWords {
  const next: NoteWords = { ...note, words, read: enoughToFind(words) ? note.read : null };
  if (isNoteWritten(next) || next.earlier !== null || next.on?.by !== "open") return next;
  return open !== null && next.on.subject.kind === open.kind && next.on.subject.id === open.id ? next : { ...next, on: null, open };
}

/** A lookup landed: kept only while the words are still the ones it was made of. */
export function withAbout(note: NoteWords, words: string, about: NoteAbout): NoteWords {
  return note.words.trim() === words ? { ...note, read: { words, about } } : note;
}

/** The open record was looked up: null when it is no longer there, or not theirs to write on. */
export function withOpened(note: NoteWords, subject: NoteSubject | null): NoteWords {
  if (note.on !== null) return { ...note, open: null };
  return { ...note, open: null, on: subject === null ? null : { subject, by: "open" } };
}

/** The person said who or what it is on. */
export function withSubject(note: NoteWords, subject: NoteSubject): NoteWords {
  return { ...note, open: null, on: { subject, by: "chosen" } };
}

/** What the note is on as things stand, or null. */
export function subjectOf(note: NoteWords): NoteSubject | null {
  if (note.on !== null) return note.on.subject;
  if (note.open !== null || note.read?.about.clear !== true) return null;
  return note.read.about.found[0] ?? null;
}

export function sameSubject(a: NoteSubject | null, b: NoteSubject | null): boolean {
  if (a === null || b === null) return a === b;
  return a.kind === b.kind && a.id === b.id && KINDS.every((kind) => a.links[kind] === b.links[kind]);
}
const KINDS = ["contact", "organisation", "enquiry", "deal", "event", "booking"] as const satisfies readonly NoteLinkKind[];

/** Whether the two are one matter: a person and the enquiry of theirs that is open. */
function oneMatter(a: NoteSubject, b: NoteSubject): boolean {
  return KINDS.some((kind) => a.links[kind] !== undefined && a.links[kind] === b.links[kind])
    || (a.inTouch !== null && a.inTouch.id === b.inTouch?.id);
}

/** Others the words name while the note is on the record that is open. */
export interface NamedInstead {
  readonly found: readonly NoteSubject[];
  /** The words hold a whole name, or somebody's number: the person says whom the note is on before it is kept. */
  readonly whole: boolean;
  readonly more: boolean;
}

/** Whom the words name who is not the open record, nor of one matter with it; null for nobody. */
export function namedInstead(note: NoteWords): NamedInstead | null {
  if (note.on?.by !== "open" || note.read === null || note.read.words !== note.words.trim()) return null;
  const { on: { subject }, read: { about } } = note;
  const [first] = about.found;
  // The open record itself is named, or could be the one of several that is.
  if (first === undefined || about.found.some((found) => oneMatter(subject, found))) return null;
  return { found: about.clear ? [first] : about.found, whole: about.named, more: !about.clear && about.more };
}

export interface NoteChoice {
  readonly subject: NoteSubject;
  /** What stands under the name; null for nothing. */
  readonly says: string | null;
}

/** The person by themselves, where a note would go on an enquiry or a deal of theirs too. */
function personAlone(subject: NoteSubject): NoteChoice | null {
  const { contact, enquiry, deal } = subject.links;
  if (subject.kind !== "contact" || contact === undefined || (enquiry === undefined && deal === undefined)) return null;
  return {
    subject: { ...subject, occasion: null, day: null, others: 0, links: { contact } },
    says: `On the person alone, not on the ${deal === undefined ? "enquiry" : "deal"}`,
  };
}

/** Whom and what the person can choose from without searching. */
export function choicesOf(note: NoteWords): readonly NoteChoice[] {
  const now = subjectOf(note);
  const alone = now === null ? null : personAlone(now);
  const found = (note.read?.about.found ?? []).filter((subject) => !sameSubject(subject, now));
  return [...(alone === null ? [] : [alone]), ...found.map((subject) => ({ subject, says: subjectDetail(subject) }))];
}

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

const lowerFirst = (text: string): string => /^\p{Lu}(?!\p{Lu})/u.test(text) ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
/** "Elaine Murray’s", "James’s": whose. */
const whose = (name: string): string => `${name}’s`;

const CALLED: Readonly<Record<NoteLinkKind, string | null>> = {
  contact: null, organisation: "organisation", enquiry: "enquiry", deal: "deal", event: "event", booking: "booking",
};

/** What tells it from another of its name: "Kelvin Rowing Society, wedding, Saturday 12 June 2027"; "lost deal, Elaine Murray, wedding". */
export function subjectDetail(subject: NoteSubject): string | null {
  const occasion = occasionLabel(subject.occasion);
  const called = subject.closed === undefined ? CALLED[subject.kind] : `${subject.closed} deal`;
  const parts = [called, subject.detail, occasion === null ? null : lowerFirst(occasion), eventDateLong(subject.day)]
    .filter((part): part is string => part !== null && part !== "");
  return parts.length === 0 ? null : parts.join(", ");
}

/** The record it goes on, as the button and the notices name it. */
export function placeWords(subject: NoteSubject): string {
  switch (subject.kind) {
    case "contact":
      return subject.links.deal !== undefined ? `${whose(subject.name)} record and deal`
        : subject.links.enquiry !== undefined ? `${whose(subject.name)} record and enquiry` : `${whose(subject.name)} record`;
    case "organisation": return `${whose(subject.name)} record`;
    case "enquiry": return `${whose(subject.name)} enquiry`;
    case "deal": return `the deal ${subject.name}`;
    case "event": return `the event ${subject.name}`;
    case "booking": return subject.links.event === undefined ? `the booking ${subject.name}` : `the booking ${subject.name} and its event`;
  }
}

/** Why it is on the person and on nothing of theirs, when they have several things open; null otherwise. */
export function severalSaid(subject: NoteSubject): string | null {
  if (subject.others === 0) return null;
  return `${subject.name} has ${String(subject.others + 1)} enquiries or deals open, and that is the nearest. The note goes on the person, not on one of them.`;
}

/** Whom a call about it counts as being in touch with, by name; null for a note, and where it is nobody. */
export function inTouchSaid(subject: NoteSubject, sort: NoteSort): string | null {
  return sort === "note" || subject.inTouch === null ? null : `This counts as being in touch with ${subject.inTouch.name}.`;
}

/** How many characters too long the words are to keep; 0 when they are not. */
export function tooLongBy(note: NoteWords): number {
  return Math.max(0, note.words.trim().length - NOTE_WORDS_MAX);
}

export function noteSort(note: NoteWords): NoteSort {
  return note.sort ?? readNoteSort(note.words);
}

/** The note as it is sent. */
export function noteRequest(note: NoteWords, subject: NoteSubject): CreateNote {
  const sort = noteSort(note);
  return { kind: sort === "note" ? "note" : "call", direction: sort === "note" ? null : sort, words: note.words.trim(), links: subject.links };
}

// ---------------------------------------------------------------------------
// A call or a note, from the words
// ---------------------------------------------------------------------------

const setOf = (words: string): ReadonlySet<string> => new Set(words.split(" "));
const RANG = setOf("rang rung phoned telephoned");
/** What stands between who it was and what they did. */
const BETWEEN = setOf("just have has had then also again both");
const US = setOf("i we i've we've ive weve");
const OUR_SIDE = setOf("us me");
const THEM = setOf("him her them back mr mrs ms miss dr");
/** After "rang", with nobody named before it: whoever is written about did the ringing. */
const THEIR_REASON = setOf("us me in to asking wants wanting saying says that");
const NOBODY = setOf("nobody noone one never not didn't hasn't haven't alarm bell bells phone telephone phones");
/** Who can be the one that "called", which has other meanings beside a name. */
const CALLERS = setOf("he she they who client bride groom mother father mum dad son daughter sister brother caller guest organiser secretary someone somebody");
const NOT_A_CALL = setOf("off for it the a an by");
/** "rang the florist": somebody other than whom the note is about, unless it was us. */
const SOMEBODY_ELSES = setOf("the a an his their my our");
const OUR_PLACE = setOf("office hall venue desk team");
/** After "rang her", when it was her and not "her mother". */
const AFTER_HER = setOf("back to about and at on again this today yesterday but with re twice just now for as in after before ,");
const NOT_YET = setOf("expecting expect waiting awaiting await wants needs");

function sentenceSort(words: readonly string[]): NoteSort | null {
  const small = words.map((word) => word.toLowerCase().replaceAll("’", "'"));
  const capital = (word: string | undefined): boolean => word !== undefined && /^\p{Lu}/u.test(word);
  /** Where whoever did it stands, before `at`: -1 for nobody. */
  const doerBefore = (at: number): number => {
    let index = at - 1;
    while (index >= 0 && BETWEEN.has(small[index] ?? "")) index -= 1;
    return index;
  };
  const rangSomebodyElse = (at: number): boolean => {
    const next = small[at + 1];
    if (next === "her") return small[at + 2] !== undefined && !AFTER_HER.has(small[at + 2] ?? "");
    return next !== undefined && SOMEBODY_ELSES.has(next) && !small.slice(at + 2, at + 4).some((word) => OUR_PLACE.has(word));
  };
  for (const [at, word] of small.entries()) {
    const after = small[at + 1];
    if (RANG.has(word) || word === "called") {
      if (rangSomebodyElse(at) || (word === "called" && after !== undefined && NOT_A_CALL.has(after))) continue;
      const nextTo = doerBefore(at);
      // "Tuesday, rang Elaine back" and "Elaine Murray, the bride, rang".
      const apart = small[nextTo] === ",";
      const who = apart ? nextTo - 1 : nextTo;
      const doer = small[who];
      const toThem = after !== undefined && (THEM.has(after) || capital(words[at + 1]));
      if (doer !== undefined && NOBODY.has(doer)) continue;
      if (doer !== undefined && US.has(doer)) return "out";
      if (doer === undefined || (apart && toThem)) {
        if (toThem) return "out";
        if (after !== undefined && THEIR_REASON.has(after)) return "in";
        continue;
      }
      if (word === "called" && !CALLERS.has(doer) && !capital(words[who])) continue;
      if (after === "him" || after === "her" || after === "them") continue;
      return "in";
    }
    if ((word === "call" || word === "voicemail") && after === "from") {
      if (OUR_SIDE.has(small[at + 2] ?? "") || small.some((one) => NOT_YET.has(one))) continue;
      return "in";
    }
    if (word !== "message" && word !== "voicemail") continue;
    const left = small.lastIndexOf("left", at);
    if (left < 0 || at - left > 3) continue;
    const between = small.slice(left + 1, at);
    const leaver = small[doerBefore(left)];
    if (between.some((one) => OUR_SIDE.has(one))) return "in";
    if (leaver !== undefined && NOBODY.has(leaver)) continue;
    if (leaver !== undefined && ![",", "and", "so", "but"].includes(leaver)) return US.has(leaver) ? "out" : "in";
    if (between.some((one) => THEM.has(one))) return "out";
    return after !== undefined && THEIR_REASON.has(after) ? "in" : "out";
  }
  return null;
}

/** Whether the words are of a call, and who rang whom, where they say so. Only
 *  where to begin: it is shown as a choice, and a note is what it is otherwise. */
export function readNoteSort(text: string): NoteSort {
  for (const sentence of text.split(/[.!?;:\r\n]+/u)) {
    const sort = sentenceSort(sentence.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*|,/gu) ?? []);
    if (sort !== null) return sort;
  }
  return "note";
}
