import { describe, expect, it } from "vitest";
import {
  ENQUIRY_SENTENCE_MAX_LENGTH,
  EnquirySentenceReadingSchema,
  EnquirySentenceRequestSchema,
  KnownCallersRequestSchema,
  LogCallRequestSchema,
} from "../enquiry-intake.js";

// T-941: the request carries only the caller's sentence; the answer says, for
// each field, the words it came from and whether it was read or guessed, and a
// guess always says why.

const NOTHING_READ = {
  today: "2026-12-21",
  timeZone: "Europe/London",
  name: null,
  phone: null,
  email: null,
  date: null,
  dayNotRead: null,
  guests: null,
  occasion: null,
  room: null,
  notUnderstood: ["Can you call back"],
};

describe("a caller's sentence, asked and answered", () => {
  it("takes one sentence, trimmed, and nothing blank or longer than a call's notes", () => {
    expect(EnquirySentenceRequestSchema.parse({ sentence: "  Wedding for 120  " })).toEqual({ sentence: "Wedding for 120" });
    expect(EnquirySentenceRequestSchema.safeParse({ sentence: "   " }).success).toBe(false);
    expect(EnquirySentenceRequestSchema.safeParse({}).success).toBe(false);
    expect(EnquirySentenceRequestSchema.safeParse({ sentence: "a".repeat(ENQUIRY_SENTENCE_MAX_LENGTH) }).success).toBe(true);
    expect(EnquirySentenceRequestSchema.safeParse({ sentence: "a".repeat(ENQUIRY_SENTENCE_MAX_LENGTH + 1) }).success).toBe(false);
  });

  it("answers with nothing read, and what was not understood", () => {
    expect(EnquirySentenceReadingSchema.parse(NOTHING_READ)).toEqual(NOTHING_READ);
  });

  it("holds a guess only with its reason, and a plain reading only without one", () => {
    const guessed = { value: "2027-01-03", from: "the 3rd", confidence: "guessed", why: "No month was said." };
    expect(EnquirySentenceReadingSchema.safeParse({ ...NOTHING_READ, date: guessed }).success).toBe(true);
    expect(EnquirySentenceReadingSchema.safeParse({ ...NOTHING_READ, date: { ...guessed, why: null } }).success).toBe(false);
    expect(EnquirySentenceReadingSchema.safeParse({ ...NOTHING_READ, date: { ...guessed, confidence: "read" } }).success).toBe(false);
    expect(EnquirySentenceReadingSchema.safeParse({ ...NOTHING_READ, date: { ...guessed, confidence: "read", why: null } }).success).toBe(true);
  });

  it("says the words that are about a day and name none, and why, or nothing", () => {
    const dayNotRead = { from: "31 June", why: "There is no 31 June." };
    expect(EnquirySentenceReadingSchema.parse({ ...NOTHING_READ, dayNotRead })).toEqual({ ...NOTHING_READ, dayNotRead });
    expect(EnquirySentenceReadingSchema.safeParse({ ...NOTHING_READ, dayNotRead: { from: "31 June", why: "" } }).success).toBe(false);
    expect(EnquirySentenceReadingSchema.safeParse({ ...NOTHING_READ, dayNotRead: undefined }).success).toBe(false);
  });

  it("names a room by the venue's own id and name, and a date as a day", () => {
    const room = { value: { spaceId: "11111111-1111-4111-8111-111111111111", name: "Grand Hall" }, from: "Grand Hall", confidence: "read", why: null };
    expect(EnquirySentenceReadingSchema.safeParse({ ...NOTHING_READ, room }).success).toBe(true);
    expect(EnquirySentenceReadingSchema.safeParse({ ...NOTHING_READ, room: { ...room, value: { spaceId: "grand-hall", name: "Grand Hall" } } }).success).toBe(false);
    expect(EnquirySentenceReadingSchema.safeParse({
      ...NOTHING_READ,
      date: { value: "14 March", from: "14 March", confidence: "read", why: null },
    }).success).toBe(false);
  });
});

// T-1024: the call kept as an enquiry. A caller who gave only a number is
// kept; one the venue could not answer is not.
describe("a call, logged", () => {
  const CALLER = { name: "Sarah Jones", phone: "07700 900123" };

  it("keeps a caller who gave only a number, and takes it that they were spoken to", () => {
    expect(LogCallRequestSchema.parse({ phone: " 07700 900123 " })).toEqual({
      sentence: null, name: null, phone: "07700 900123", email: null, date: null, guests: null, occasion: null, spaceId: null,
      spoke: true, contactId: null, newPerson: false,
    });
  });

  it("takes somebody the venue knows or somebody new, never both", () => {
    const known = "0198f3a2-6c1e-7b54-9d20-4a7f6b1c2d3e";
    expect(LogCallRequestSchema.safeParse({ ...CALLER, contactId: known }).success).toBe(true);
    expect(LogCallRequestSchema.safeParse({ ...CALLER, newPerson: true }).success).toBe(true);
    const both = LogCallRequestSchema.safeParse({ ...CALLER, contactId: known, newPerson: true });
    expect(both.error?.issues.map((issue) => issue.path)).toEqual([["newPerson"]]);
  });

  it("refuses a call nobody could answer: neither a number nor an address, or only blanks", () => {
    for (const nobody of [{}, { name: "Sarah Jones" }, { name: "Sarah Jones", phone: "  ", email: "" }, { phone: null, email: null }]) {
      const read = LogCallRequestSchema.safeParse(nobody);
      expect(read.success, JSON.stringify(nobody)).toBe(false);
      expect(read.error?.issues.map((issue) => issue.path)).toEqual([["phone"]]);
    }
  });

  it("refuses what the enquiry could not hold, and names the field", () => {
    const wrong: readonly (readonly [string, unknown])[] = [
      ["phone", "12345"], ["phone", "ring the office"], ["email", "sarah at example"], ["date", "2027-02-30"], ["date", "14 June"],
      ["guests", 0], ["guests", 12.5], ["guests", 10_001], ["occasion", "ceilidh"], ["spaceId", "grand-hall"], ["contactId", "7"],
      ["name", "a".repeat(201)], ["sentence", "a".repeat(ENQUIRY_SENTENCE_MAX_LENGTH + 1)], ["spoke", "yes"],
    ];
    for (const [field, value] of wrong) {
      const read = LogCallRequestSchema.safeParse({ ...CALLER, [field]: value });
      expect(read.success, `${field} ${String(value).slice(0, 20)}`).toBe(false);
      expect(read.error?.issues.map((issue) => issue.path[0]), field).toEqual([field]);
    }
    expect(LogCallRequestSchema.safeParse({ ...CALLER, venueId: "another" }).success).toBe(false);
  });

  it("takes a call for a thousand, and an occasion the venue offers", () => {
    const read = LogCallRequestSchema.parse({ ...CALLER, guests: 1000, occasion: "wedding", date: "2027-06-14", spoke: false });
    expect(read).toMatchObject({ guests: 1000, occasion: "wedding", date: "2027-06-14", spoke: false });
  });

  it("asks who a caller may be by a number or an address, and by nothing else", () => {
    expect(KnownCallersRequestSchema.parse({ phone: "0770" })).toEqual({ phone: "0770", email: null });
    expect(KnownCallersRequestSchema.safeParse({ phone: " " }).success).toBe(false);
    expect(KnownCallersRequestSchema.safeParse({ name: "Sarah" }).success).toBe(false);
  });
});
