import { describe, expect, it } from "vitest";
import {
  CreateNoteSchema,
  NOTE_LINK_KINDS,
  NOTE_WORDS_MAX,
  NoteSchema,
  NotesQuerySchema,
  colleagueName,
  noteCursor,
  readNoteCursor,
} from "../index.js";

const PERSON = "4c1a5f0e-2f1c-4d7a-9a63-0d8f7a1b2c3d";
const EVENT = "9b7e6c5d-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
const note = (over: Record<string, unknown> = {}) => ({ kind: "note", words: "Prefers the side door", links: { contact: PERSON }, ...over });

describe("writing a call or a note", () => {
  it("keeps the words as they were typed, trimmed, with what they are on", () => {
    expect(CreateNoteSchema.parse(note({ words: "  They said it is certified safe.\nRing Friday  ", links: { contact: PERSON, event: EVENT } }))).toEqual({
      // The team's own words: the rule for what the venue says in public does not touch them.
      kind: "note", direction: null, words: "They said it is certified safe.\nRing Friday", links: { contact: PERSON, event: EVENT },
    });
  });

  it("takes one to four thousand characters and nothing the database cannot hold", () => {
    expect(CreateNoteSchema.safeParse(note({ words: "x".repeat(NOTE_WORDS_MAX) })).success).toBe(true);
    for (const words of ["", " \n\t ", "x".repeat(NOTE_WORDS_MAX + 1), "a\u0000b", "half \ud83d", 7, null]) {
      expect(CreateNoteSchema.safeParse(note({ words })).success, String(words).slice(0, 20)).toBe(false);
    }
  });

  it("asks which way a call went, and takes no direction for a note", () => {
    expect(CreateNoteSchema.parse(note({ kind: "call", direction: "in" })).direction).toBe("in");
    expect(CreateNoteSchema.parse(note({ kind: "call", direction: "out" })).direction).toBe("out");
    expect(CreateNoteSchema.parse(note({ direction: null })).direction).toBeNull();
    for (const refused of [note({ kind: "call" }), note({ kind: "call", direction: null }), note({ kind: "call", direction: "sideways" }), note({ direction: "in" })]) {
      expect(CreateNoteSchema.safeParse(refused).success, JSON.stringify(refused)).toBe(false);
    }
  });

  it("writes only a note or a call: the older kinds are read, not written", () => {
    for (const kind of ["email", "meeting", "proposal", "system", "", undefined]) {
      expect(CreateNoteSchema.safeParse(note({ kind })).success, String(kind)).toBe(false);
    }
  });

  it("must be on something, one of each kind at most, and nothing it does not know", () => {
    for (const kind of NOTE_LINK_KINDS) expect(CreateNoteSchema.safeParse(note({ links: { [kind]: PERSON } })).success, kind).toBe(true);
    for (const links of [{}, undefined, { contact: "her" }, { contact: [PERSON] }, { supplier: PERSON }]) {
      expect(CreateNoteSchema.safeParse(note({ links })).success, JSON.stringify(links)).toBe(false);
    }
    expect(CreateNoteSchema.safeParse(note({ venueId: PERSON })).success).toBe(false);
  });

  it("reads an id in capitals as the same id, written or asked for", () => {
    for (const kind of NOTE_LINK_KINDS) {
      expect(CreateNoteSchema.parse(note({ links: { [kind]: PERSON.toUpperCase() } })).links, kind).toEqual({ [kind]: PERSON });
      expect(NotesQuerySchema.parse({ [kind]: PERSON.toUpperCase() }).on, kind).toEqual({ kind, id: PERSON });
    }
  });
});

describe("reading the notes on one thing", () => {
  const at = "2026-12-23T10:11:12.123456Z";

  it("names exactly one thing", () => {
    for (const kind of NOTE_LINK_KINDS) {
      expect(NotesQuerySchema.parse({ [kind]: PERSON })).toEqual({ on: { kind, id: PERSON }, before: null });
    }
    for (const query of [{}, { contact: PERSON, event: EVENT }, { contact: "her" }, { person: PERSON }, { contact: PERSON, limit: "5" }]) {
      expect(NotesQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
    }
  });

  it("takes back the place it gave, to the microsecond, and no other", () => {
    const before = noteCursor({ at, id: EVENT });
    expect(NotesQuerySchema.parse({ contact: PERSON, before }).before).toBe(before);
    expect(readNoteCursor(before)).toEqual({ at, id: EVENT });
    for (const wrong of ["", at, EVENT, `${at}_`, `${at}_her`, `2026-02-31T10:11:12.123456Z_${EVENT}`, `2026-12-23T25:11:12.123456Z_${EVENT}`, `2026-12-23T10:11:12.123Z_${EVENT}`, `${before}'`]) {
      expect(NotesQuerySchema.safeParse({ contact: PERSON, before: wrong }).success, wrong).toBe(false);
    }
  });

  it("reads the older kinds, a call with no direction, and an answer from a later release", () => {
    for (const kind of ["note", "call", "email", "meeting", "proposal", "system"]) {
      const read = NoteSchema.parse({
        id: PERSON, kind, direction: null, words: "This says fire approved.", author: "a former colleague", at, later: true,
        links: [{ kind: "deal", id: EVENT, name: null, later: true }],
      });
      expect(read).toEqual({ id: PERSON, kind, direction: null, words: "This says fire approved.", author: "a former colleague", at, links: [{ kind: "deal", id: EVENT, name: null }] });
    }
  });
});

it.each([[null, null], [undefined, null], ["  ", null], ["Erased", null], [" Catherine Tait ", "Catherine Tait"]])("a colleague's stored name %j is read as %j", (stored, name) => {
  expect(colleagueName(stored)).toBe(name);
});
