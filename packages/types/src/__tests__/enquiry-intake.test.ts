import { describe, expect, it } from "vitest";
import {
  ENQUIRY_SENTENCE_MAX_LENGTH,
  EnquirySentenceReadingSchema,
  EnquirySentenceRequestSchema,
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
