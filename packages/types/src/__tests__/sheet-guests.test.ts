import { describe, expect, it } from "vitest";
import {
  SET_WHAT_IS_DRAWN,
  SheetEventNumbersSchema,
  approvedWithWords,
  drawnForAnotherWords,
  guestsInOneLine,
  guestsOnSheet,
  largestGuests,
  sheetEventNumbersOf,
  sheetGuests,
} from "../sheet-guests.js";
import { HallkeeperSheetV2Schema } from "../hallkeeper-v2.js";

// How many a setup sheet is for, in the one set of words the page, the
// printed sheet, the day's cover and the handoff pack use (T-1091).

const read = (numbers: { setFor: number | null; expected: number | null } | null | undefined, layout: number, approved = true) =>
  guestsOnSheet({ numbers, layout, approved });

describe("the words for how many a sheet is for", () => {
  it("says what the room is set for, with the expected number beside it only where the two differ", () => {
    const differs = read({ setFor: 130, expected: 126 }, 130);
    expect(differs).toMatchObject({ source: "set_for", count: 130, words: "Set for 130", beside: "126 expected", figure: { label: "Set for", value: "130", caption: "126 expected" } });
    expect(guestsInOneLine(differs)).toBe("Set for 130 · 126 expected");
    expect(guestsInOneLine(read({ setFor: 130, expected: 130 }, 130))).toBe("Set for 130");
    expect(guestsInOneLine(read({ setFor: 130, expected: null }, 130))).toBe("Set for 130");
    // Set for fewer than expected is said as plainly: neither number is corrected by the other.
    expect(guestsInOneLine(read({ setFor: 100, expected: 126 }, 100))).toBe("Set for 100 · 126 expected");
  });

  it("says the expected number as expected while nobody has said what to set for", () => {
    expect(read({ setFor: null, expected: 126 }, 120)).toMatchObject({ source: "expected", count: 126, words: "126 expected", beside: null, figure: { label: "Guests", value: "126", caption: "expected" } });
  });

  it("says the layout's own number as the layout's where the event has none, or there is no event", () => {
    for (const numbers of [{ setFor: null, expected: null }, null]) {
      expect(read(numbers, 120)).toMatchObject({ source: "layout", count: 120, words: "Layout for 120", beside: null, figure: { label: "Layout for", value: "120", caption: "" } });
    }
  });

  it("says that nobody has given a number, and never 0 guests", () => {
    for (const numbers of [{ setFor: null, expected: null }, undefined]) {
      expect(read(numbers, 0)).toMatchObject({ source: "nobody", count: null, words: "Guests not set", figure: { label: "Guests", value: "—", caption: "not set" } });
    }
  });

  it("claims no gap in what the venue knows where the sheet is told of no event's number", () => {
    expect(read(null, 0)).toMatchObject({ source: "nobody", count: null, words: "No number on this layout", beside: null, figure: { label: "Guests", value: "—", caption: "none on this layout" } });
  });

  it("writes a long number with its comma, wherever it stands", () => {
    const long = read({ setFor: 1250, expected: 1300 }, 1100);
    expect([guestsInOneLine(long), long.figure.value, approvedWithWords(long)]).toEqual(["Set for 1,250 · 1,300 expected", "1,250", "This layout was approved with 1,100."]);
    expect(read(null, 1250).words).toBe("Layout for 1,250");
  });

  it("reads as it did before for a sheet from a server that leaves the key out", () => {
    expect(read(undefined, 120)).toMatchObject({ source: "layout", words: "120 guests", beside: null, approvedWith: null, figure: { label: "Guests", value: "120", caption: "" } });
    expect(read(undefined, 1).words).toBe("1 guest");
  });
});

describe("a layout approved with another number than the room is set for", () => {
  it("says which number it was approved with, and nothing about whether the chairs are enough", () => {
    expect(approvedWithWords(read({ setFor: 130, expected: 126 }, 120))).toBe("This layout was approved with 120.");
    expect(SET_WHAT_IS_DRAWN).toBe("Set what is drawn, and ask the duty manager.");
  });

  it("says it together with what to do about it, or says neither", () => {
    expect(drawnForAnotherWords(read({ setFor: 130, expected: 126 }, 120))).toBe("This layout was approved with 120. Set what is drawn, and ask the duty manager.");
    expect(drawnForAnotherWords(read({ setFor: 120, expected: 126 }, 120))).toBeNull();
    expect(drawnForAnotherWords(read({ setFor: 130, expected: 126 }, 120, false))).toBeNull();
  });

  it("goes by the number the room is set for, not by the number expected", () => {
    expect(approvedWithWords(read({ setFor: 130, expected: 126 }, 130))).toBeNull();
    expect(approvedWithWords(read({ setFor: 130, expected: 120 }, 120))).toBe("This layout was approved with 120.");
  });

  it("while nobody has said what to set for, asks only where more are expected than were drawn", () => {
    expect(approvedWithWords(read({ setFor: null, expected: 126 }, 120))).toBe("This layout was approved with 120.");
    // A few places more than are expected is how a room is laid.
    expect(approvedWithWords(read({ setFor: null, expected: 126 }, 130))).toBeNull();
    expect(approvedWithWords(read({ setFor: null, expected: 126 }, 126))).toBeNull();
    // Once somebody has said, fewer is as much another number as more.
    expect(approvedWithWords(read({ setFor: 110, expected: 126 }, 120))).toBe("This layout was approved with 120.");
  });

  it("says nothing for a draft, for a layout nobody gave a number, or where the event has none", () => {
    expect(approvedWithWords(read({ setFor: 130, expected: 126 }, 120, false))).toBeNull();
    expect(approvedWithWords(read({ setFor: 130, expected: 126 }, 0))).toBeNull();
    expect(approvedWithWords(read({ setFor: null, expected: null }, 120))).toBeNull();
    expect(approvedWithWords(read(null, 120))).toBeNull();
  });
});

describe("the largest number known", () => {
  it("is the largest of the three, whoever's it is, and none where nobody gave one", () => {
    expect(largestGuests({ numbers: { setFor: 130, expected: 126 }, layout: 120 })).toEqual({ source: "set_for", count: 130 });
    expect(largestGuests({ numbers: { setFor: 130, expected: 180 }, layout: 120 })).toEqual({ source: "expected", count: 180 });
    expect(largestGuests({ numbers: { setFor: 130, expected: 126 }, layout: 200 })).toEqual({ source: "layout", count: 200 });
    expect(largestGuests({ numbers: { setFor: null, expected: null }, layout: 0 })).toBeNull();
  });
});

describe("what a sheet carries of an event's numbers", () => {
  it("is what the room is set for and how many are expected, read as every desk reads them, and never what is paid for", () => {
    expect(sheetEventNumbersOf({ guestCount: 126, headcountGuaranteed: 110, headcountExpected: 126, headcountSetFor: 130 })).toEqual({ setFor: 130, expected: 126 });
    // 0 is what an event starts with: nobody has said.
    expect(sheetEventNumbersOf({ guestCount: 0, headcountGuaranteed: null, headcountExpected: null, headcountSetFor: null })).toEqual({ setFor: null, expected: null });
  });

  it("is refused at 0, which would be said as a number somebody gave", () => {
    expect(SheetEventNumbersSchema.safeParse({ setFor: 0, expected: null }).success).toBe(false);
  });
});

describe("the key on a served sheet", () => {
  const sheet = {
    config: { id: "10000000-0000-4000-8000-000000000001", name: "Dinner", guestCount: 120, layoutStyle: "dinner-rounds" },
    venue: { name: "House", address: "1 Street", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 },
    timing: null, instructions: null, phases: [], totals: { entries: [], totalRows: 0, totalItems: 0 },
    diagramUrl: null, floorPlan: null, webViewUrl: "https://app.example.test/hallkeeper/1", generatedAt: "2026-12-28T10:00:00.000Z", approval: null,
  };

  it("is read where it is served, null and all, and may be missing", () => {
    const served = HallkeeperSheetV2Schema.parse({ ...sheet, eventNumbers: { setFor: 130, expected: 126 } });
    expect(sheetGuests(served).words).toBe("Set for 130");
    expect(sheetGuests(HallkeeperSheetV2Schema.parse({ ...sheet, eventNumbers: null })).words).toBe("Layout for 120");
    const older = HallkeeperSheetV2Schema.parse(sheet);
    expect(older).not.toHaveProperty("eventNumbers");
    expect(sheetGuests(older).words).toBe("120 guests");
  });

  it("is left out by a page from before it, which still reads the rest of the sheet", () => {
    const pageBefore = HallkeeperSheetV2Schema.omit({ eventNumbers: true });
    const read = pageBefore.parse({ ...sheet, eventNumbers: { setFor: 130, expected: 126 } });
    expect(read).not.toHaveProperty("eventNumbers");
    expect(read.config.guestCount).toBe(120);
  });
});
