import { describe, expect, it } from "vitest";
import {
  NIGHT_ARRIVAL_MS,
  NIGHT_ITEM_WORDS_MAX,
  NightDaySchema,
  ReviewNightSchema,
  SetLastGuestSchema,
  WriteNightItemSchema,
  nightItemIsChargeable,
  nightItemTakesPhotos,
  nightStanding,
  nightWindow,
} from "../night-close.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const item = {
  kind: "damage", words: "Gilt chair, back leg split", quantity: 1, bookingId: null, spaceId: null,
  photoIds: [], writtenAt: "2027-06-05T22:30:00.000Z", revision: null,
} as const;

describe("what the floor writes of a night", () => {
  it("keeps the words as they were meant, and refuses none at all or too many", () => {
    expect(WriteNightItemSchema.parse({ ...item, words: "  Two bottles of house red \n" }).words).toBe("Two bottles of house red");
    expect(WriteNightItemSchema.safeParse({ ...item, words: "   " }).success).toBe(false);
    expect(WriteNightItemSchema.safeParse({ ...item, words: "x".repeat(NIGHT_ITEM_WORDS_MAX) }).success).toBe(true);
    expect(WriteNightItemSchema.safeParse({ ...item, words: "x".repeat(NIGHT_ITEM_WORDS_MAX + 1) }).success).toBe(false);
    // The database cannot store this character: said here, not as a failed save.
    expect(WriteNightItemSchema.safeParse({ ...item, words: "broken\u0000chair" }).success).toBe(false);
  });

  it("takes photographs with damage and with a note about the building, each once and six at most", () => {
    expect(["used", "damage", "building"].map((kind) => WriteNightItemSchema.safeParse({ ...item, kind, photoIds: [A] }).success)).toEqual([false, true, true]);
    expect(WriteNightItemSchema.safeParse({ ...item, photoIds: [A, B] }).success).toBe(true);
    expect(WriteNightItemSchema.safeParse({ ...item, photoIds: [A, A] }).success).toBe(false);
    const seven = Array.from({ length: 7 }, (_, index) => `11111111-1111-4111-8111-11111111111${String(index)}`);
    expect(WriteNightItemSchema.safeParse({ ...item, photoIds: seven.slice(0, 6) }).success).toBe(true);
    expect(WriteNightItemSchema.safeParse({ ...item, photoIds: seven }).success).toBe(false);
    expect([nightItemTakesPhotos("used"), nightItemTakesPhotos("damage"), nightItemTakesPhotos("building")]).toEqual([false, true, true]);
  });

  it("counts in whole numbers from one, or says no number", () => {
    expect([null, 1, 9999].map((quantity) => WriteNightItemSchema.safeParse({ ...item, quantity }).success)).toEqual([true, true, true]);
    expect([0, -1, 1.5, 10_000].map((quantity) => WriteNightItemSchema.safeParse({ ...item, quantity }).success)).toEqual([false, false, false, false]);
  });

  it("refuses a field it does not know, and a day that is none", () => {
    expect(WriteNightItemSchema.safeParse({ ...item, chargeMinor: 500 }).success).toBe(false);
    expect(["2027-06-05", "2027-02-29", "05/06/2027", "1999-12-31"].map((day) => NightDaySchema.safeParse(day).success)).toEqual([true, false, false, false]);
  });
});

describe("what the office decides", () => {
  const review = { closeId: A, was: null, items: [{ id: B, revision: 1, chargeMinor: 4500, note: null }], note: null };

  it("charges whole pence or nothing, never nought pence", () => {
    const charged = (chargeMinor: number | null): boolean => ReviewNightSchema.safeParse({ ...review, items: [{ ...review.items[0], chargeMinor }] }).success;
    expect([4500, 1, null, 100_000_000].map(charged)).toEqual([true, true, true, true]);
    expect([0, -100, 12.5, 100_000_001].map(charged)).toEqual([false, false, false, false]);
    expect([nightItemIsChargeable("used"), nightItemIsChargeable("damage"), nightItemIsChargeable("building")]).toEqual([true, true, false]);
  });

  it("names each thing once, and reads an empty note as none", () => {
    expect(ReviewNightSchema.safeParse({ ...review, items: [review.items[0], review.items[0]] }).success).toBe(false);
    const read = ReviewNightSchema.parse({ ...review, note: "  ", items: [{ ...review.items[0], note: " Ask the band " }] });
    expect([read.note, read.items[0]?.note]).toEqual([null, "Ask the band"]);
  });
});

describe("when the last guest left", () => {
  it("takes a time, another one, or a time taken back, and never nothing for nothing", () => {
    const [left, later] = ["2027-06-05T23:20:00.000Z", "2027-06-05T23:40:00.000Z"];
    const said = (leftAt: string | null, was: string | null): boolean => SetLastGuestSchema.safeParse({ leftAt, was, writtenAt: later }).success;
    expect([said(left, null), said(later, left), said(null, left), said(null, null)]).toEqual([true, true, true, false]);
  });
});

describe("when a night may be written on", () => {
  // Saturday 5 June 2027, in British Summer Time, at a venue whose board turns at five.
  const venue = { dayBoundaryHour: 5, timeZone: "Europe/London" };
  const at = (iso: string): number => Date.parse(iso);
  const window = (atIso: string, nowIso = atIso, office = false): string => nightWindow("2027-06-05", at(atIso), at(nowIso), venue, office);

  it("is open from the board's day to eight hours after the board turns", () => {
    expect(window("2027-06-05T03:59:00Z")).toBe("not_yet");
    expect(window("2027-06-05T04:00:00Z")).toBe("open");
    expect(window("2027-06-06T00:30:00Z")).toBe("open");
    expect(window("2027-06-06T11:59:00Z")).toBe("open");
    expect(window("2027-06-06T12:01:00Z")).toBe("over");
  });

  it("goes by when it was written, for as long as a tablet may take to send it", () => {
    const written = "2027-06-05T23:30:00Z";
    expect(window(written, "2027-06-08T09:00:00Z")).toBe("open");
    expect(window(written, new Date(at(written) + NIGHT_ARRIVAL_MS).toISOString())).toBe("open");
    expect(window(written, new Date(at(written) + NIGHT_ARRIVAL_MS + 1).toISOString())).toBe("too_late");
  });

  it("does not take a moment that has not come, beyond a clock's small difference", () => {
    expect(window("2027-06-05T20:04:00Z", "2027-06-05T20:00:00Z")).toBe("open");
    expect(window("2027-06-05T20:06:00Z", "2027-06-05T20:00:00Z")).toBe("ahead");
  });

  it("lets the office go back thirty-one board days, and no further", () => {
    expect(window("2027-06-08T09:00:00Z", undefined, true)).toBe("open");
    expect(window("2027-07-06T09:00:00Z", undefined, true)).toBe("open");
    expect(window("2027-07-07T09:00:00Z", undefined, true)).toBe("over");
    expect(window("2027-06-04T09:00:00Z", undefined, true)).toBe("not_yet");
  });
});

describe("how a night stands", () => {
  it("is to review again while anything on it is undecided", () => {
    const reviewedAt = "2027-06-06T09:00:00.000Z";
    expect(nightStanding({ closed: false, reviewedAt: null, undecided: 0 })).toBe("open");
    expect(nightStanding({ closed: true, reviewedAt: null, undecided: 0 })).toBe("closed");
    expect(nightStanding({ closed: true, reviewedAt, undecided: 0 })).toBe("reviewed");
    expect(nightStanding({ closed: true, reviewedAt, undecided: 1 })).toBe("closed");
    expect(nightStanding({ closed: false, reviewedAt, undecided: 0 })).toBe("open");
  });
});
