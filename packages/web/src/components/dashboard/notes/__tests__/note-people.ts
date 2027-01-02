import type { Note, NoteAbout, NoteLinkKind, NoteSubject } from "@omnitwin/types";

// Made-up people and records for the cases of Write down.

export const VENUE = "00000000-0000-4000-8000-0000000000f1";
let made = 0;
export const madeId = (): string => `00000000-0000-4000-9000-${String(made += 1).padStart(12, "0")}`;

export function person(name: string, overrides: Partial<NoteSubject> = {}): NoteSubject {
  const id = madeId();
  return { kind: "contact", id, name, detail: null, occasion: null, day: null, others: 0, links: { contact: id }, inTouch: { id, name }, ...overrides };
}

/** Somebody with one enquiry open, as a name in the words finds them. */
export function asker(name: string, day: string, overrides: Partial<NoteSubject> = {}): NoteSubject {
  const id = madeId();
  return person(name, { id, occasion: "wedding", day, links: { contact: id, enquiry: madeId() }, inTouch: { id, name }, ...overrides });
}

export function record(kind: Exclude<NoteLinkKind, "contact">, name: string, overrides: Partial<NoteSubject> = {}): NoteSubject {
  const id = madeId();
  return { kind, id, name, detail: null, occasion: null, day: null, others: 0, links: { [kind]: id }, inTouch: null, ...overrides };
}

export const one = (subject: NoteSubject, ...others: readonly NoteSubject[]): NoteAbout => ({ found: [subject, ...others], clear: true, named: true, more: false, newEnquiry: false });
export const several = (...found: readonly NoteSubject[]): NoteAbout => ({ found: [...found], clear: false, named: true, more: false, newEnquiry: false });
/** Those a part of a name in the words could be. */
export const could = (...found: readonly NoteSubject[]): NoteAbout => ({ ...several(...found), named: false });
export const NOBODY: NoteAbout = { found: [], clear: false, named: false, more: false, newEnquiry: false };

export function note(words: string, overrides: Partial<Note> = {}): Note {
  return { id: madeId(), kind: "note", direction: null, words, author: "Catherine Tait", at: "2026-12-22T11:00:00.000Z", links: [], takeBackUntil: null, ...overrides };
}
