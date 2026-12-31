import { describe, expect, it } from "vitest";
import { NOTE_ABOUT_LIMIT, NOTE_SEARCH_MAX, NOTE_WORDS_MAX, NoteAboutRequestSchema, NoteAboutSchema, NoteLinksSchema } from "../index.js";

const PERSON = "4c1a5f0e-2f1c-4d7a-9a63-0d8f7a1b2c3d";
const DEAL = "9b7e6c5d-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
const subject = (over: Record<string, unknown> = {}) => ({
  kind: "contact", id: PERSON, name: "Elaine Murray", detail: null, occasion: "wedding", day: "2027-06-12", others: 0,
  links: { contact: PERSON, deal: DEAL }, inTouch: { id: PERSON, name: "Elaine Murray" }, ...over,
});

describe("asking what a note is about", () => {
  it("asks with the words, with a search or with the record that is open, and with one of them alone", () => {
    expect(NoteAboutRequestSchema.parse({ words: "  Elaine rang\n" })).toEqual({ words: "Elaine rang" });
    expect(NoteAboutRequestSchema.parse({ search: " Murray " })).toEqual({ search: "Murray" });
    expect(NoteAboutRequestSchema.parse({ on: { kind: "deal", id: DEAL.toUpperCase() } })).toEqual({ on: { kind: "deal", id: DEAL } });
    for (const asked of [
      {}, { words: "Elaine rang", search: "Murray" }, { words: "Elaine rang", venueId: PERSON }, { words: "  " }, { search: "M" },
      { words: "x".repeat(NOTE_WORDS_MAX + 1) }, { search: "x".repeat(NOTE_SEARCH_MAX + 1) }, { words: "a\u0000b" }, { search: "ab\u0000" },
      { on: { kind: "proposal", id: DEAL } }, { on: { kind: "deal", id: "elaine" } }, { on: { kind: "deal" } },
    ]) expect(NoteAboutRequestSchema.safeParse(asked).success, JSON.stringify(asked).slice(0, 60)).toBe(false);
  });
});

describe("the answer", () => {
  it("names each thing with what a note about it is kept on, to be sent back as it is", () => {
    const about = NoteAboutSchema.parse({ found: [subject()], clear: true, named: true, more: false, newEnquiry: false });
    expect(about.found[0]?.links).toEqual({ contact: PERSON, deal: DEAL });
    // A kind of thing a later release adds is dropped, not refused.
    expect(NoteLinksSchema.parse({ contact: PERSON, supplier: DEAL })).toEqual({ contact: PERSON });
    expect(NoteLinksSchema.safeParse({}).success).toBe(false);
  });

  it("never calls a match clear that it does not list, and lists no more than its limit", () => {
    expect(NoteAboutSchema.safeParse({ found: [], clear: true, named: true, more: false, newEnquiry: false }).success).toBe(false);
    expect(NoteAboutSchema.safeParse({ found: [], clear: false, named: false, more: false, newEnquiry: true }).success).toBe(true);
    const many = Array.from({ length: NOTE_ABOUT_LIMIT + 1 }, () => subject());
    expect(NoteAboutSchema.safeParse({ found: many, clear: false, named: false, more: true, newEnquiry: false }).success).toBe(false);
  });

  it("says how a deal that is over ended, and nothing of one that is open", () => {
    const deal = (over: Record<string, unknown>) => NoteAboutSchema.safeParse({ found: [subject({ kind: "deal", id: DEAL, ...over })], clear: false, named: false, more: false, newEnquiry: false });
    expect(deal({}).data?.found[0]).not.toHaveProperty("closed");
    for (const closed of ["lost", "archived"]) expect(deal({ closed }).data?.found[0]?.closed).toBe(closed);
    expect(deal({ closed: "won" }).success).toBe(false);
  });

  it("says a day as a calendar day, or none", () => {
    expect(NoteAboutSchema.safeParse({ found: [subject({ day: "12 June" })], clear: false, named: false, more: false, newEnquiry: false }).success).toBe(false);
    expect(NoteAboutSchema.safeParse({ found: [subject({ day: null, occasion: null, inTouch: null })], clear: false, named: false, more: false, newEnquiry: false }).success).toBe(true);
  });
});
