import { describe, expect, it } from "vitest";
import type { EventNumbers, EventNumbersReading } from "@omnitwin/types";
import { changeIn, consequencesOf, countRefusal, countTyped, sameCount, savedWords, standingWords, typedAs, unreadable } from "../guest-number-words.js";

const id = (last: number): string => `00000000-0000-4000-8000-0000000000${String(last).padStart(2, "0")}`;
const NUMBERS: EventNumbers = { headcountExpected: 120, headcountGuaranteed: 100, headcountSetFor: null };

/** An event with something of every kind beside it. */
const READING: EventNumbersReading = {
  numbers: NUMBERS,
  follows: {
    deal: { id: id(1), name: "Sinclair wedding", guests: 120 },
    enquiries: [{ id: id(2), name: "Anna Sinclair", guests: 110 }],
    phases: [{ id: id(3), name: "Dinner", guests: 120 }, { id: id(4), name: "Dancing", guests: null }],
  },
  keeps: {
    phases: [{ id: id(5), name: "Evening guests", guests: 180 }],
    proposals: [{ id: id(6), name: "Sinclair wedding", guests: 120, version: 2 }],
    layouts: [{ id: id(7), name: "Long tables", guests: null, version: 1 }],
  },
};

describe("a count as it is typed", () => {
  it.each([["120", 120], [" 120 ", 120], ["1,200", 1200], ["1 200", 1200], ["10,000", 10_000]])("reads %j as %i", (text, count) => {
    expect(countTyped(text)).toBe(count);
    expect(unreadable(text)).toBe(false);
  });

  it.each(["0", "-5", "12.5", "1e2", "12,0", "1,20", "about 80", "10,001", "80-90"])("does not read %j", (text) => {
    expect(countTyped(text)).toBeNull();
    expect(unreadable(text)).toBe(true);
  });

  it("takes an empty box as nobody having said, which is no fault", () => {
    expect(countTyped("  ")).toBeNull();
    expect(unreadable("  ")).toBe(false);
  });

  it("says what is wrong with each, in the person's terms", () => {
    expect(countRefusal("0")).toBe("Leave this empty while nobody has said.");
    expect(countRefusal("10,001")).toBe("The most this can be is 10,000.");
    expect(countRefusal("about 80")).toBe("Write whole guests in figures, such as 120.");
  });

  it("holds one number written two ways for the same, and words that are no number only for themselves", () => {
    expect(sameCount("1,200", "1200")).toBe(true);
    expect(sameCount("", " ")).toBe(true);
    expect(sameCount("", "120")).toBe(false);
    expect(sameCount("lots", "")).toBe(false);
    expect(sameCount("lots", "lots ")).toBe(true);
  });
});

describe("what the boxes change", () => {
  it("names only the numbers that moved, each with what was shown of it", () => {
    expect(changeIn({ ...typedAs(NUMBERS), headcountExpected: "130", headcountSetFor: "140" }, NUMBERS)).toEqual({
      given: { headcountExpected: 130, headcountSetFor: 140 },
      seen: { headcountExpected: 120, headcountSetFor: null },
    });
  });

  it("takes a number away when its box is emptied", () => {
    expect(changeIn({ ...typedAs(NUMBERS), headcountGuaranteed: "" }, NUMBERS)).toEqual({
      given: { headcountGuaranteed: null }, seen: { headcountGuaranteed: 100 },
    });
  });

  it("changes nothing for the same numbers", () => {
    expect(changeIn(typedAs(NUMBERS), NUMBERS)).toBeNull();
    expect(changeIn({ ...typedAs(NUMBERS), headcountExpected: " 120 " }, NUMBERS)).toBeNull();
  });
});

describe("what a Save will do beside the numbers", () => {
  it("lists what follows, each with what it says now, and what keeps its own", () => {
    const { follow, keep, short } = consequencesOf(READING, { headcountExpected: 130 });
    expect(follow).toEqual([
      { id: id(1), name: "The deal", was: 120, now: 130 },
      { id: id(2), name: "The enquiry from Anna Sinclair", was: 110, now: 130 },
      { id: id(3), name: "Dinner", was: 120, now: 130 },
      { id: id(4), name: "Dancing", was: 120, now: 130 },
    ]);
    expect(keep.map((record) => record.words)).toEqual([
      "Evening guests has a number of its own, 180.",
      "The proposal “Sinclair wedding” was sent with 120. The client goes on seeing that until you send another version.",
    ]);
    expect(short).toBeNull();
  });

  it("leaves out a copy that says the new number already", () => {
    const { follow, keep } = consequencesOf(READING, { headcountExpected: 110 });
    expect(follow.map((record) => record.name)).toEqual(["The deal", "Dinner", "Dancing"]);
    expect(keep).toHaveLength(2);
    expect(consequencesOf(READING, { headcountExpected: 180 }).keep.map((record) => record.id)).toEqual([id(6)]);
  });

  it("says of an approved layout that its sheet keeps the number it was approved with", () => {
    const approved = { ...READING, keeps: { phases: [], proposals: [], layouts: [{ id: id(7), name: "Long tables", guests: 120, version: 1 }] } };
    expect(consequencesOf(approved, { headcountExpected: 130 }).keep).toEqual([
      { id: id(7), words: "The layout “Long tables” was approved with 120. Its sheet goes on saying that." },
    ]);
    // It says the new number already, so there is nothing to tell.
    expect(consequencesOf(approved, { headcountExpected: 120 }).keep).toEqual([]);
  });

  it("takes a number away from the parts of the day alone, never from the deal or the client's enquiry", () => {
    expect(consequencesOf(READING, { headcountExpected: null }).follow).toEqual([
      { id: id(3), name: "Dinner", was: 120, now: null },
      { id: id(4), name: "Dancing", was: 120, now: null },
    ]);
  });

  it("moves nothing for a guarantee or a number of places", () => {
    expect(consequencesOf(READING, { headcountGuaranteed: 110, headcountSetFor: 130 })).toEqual({ follow: [], keep: [], short: null });
  });

  it("says when fewer places are laid than guests are expected, whichever of the two is changed", () => {
    expect(consequencesOf(READING, { headcountSetFor: 110 }).short).toBe("The room is set for 10 fewer than are expected.");
    const laid = { ...READING, numbers: { ...NUMBERS, headcountSetFor: 125 } };
    expect(consequencesOf(laid, { headcountExpected: 130 }).short).toBe("The room is set for 5 fewer than are expected.");
    expect(consequencesOf(laid, { headcountExpected: null }).short).toBeNull();
  });
});

describe("what became of it", () => {
  const nothing = { deal: null, enquiries: [], phases: [] };

  it("says how the three stand, leaving out what nobody has given", () => {
    expect(standingWords({ headcountExpected: 1200, headcountGuaranteed: 1000, headcountSetFor: 1250 }))
      .toBe("1,200 expected, 1,000 guaranteed and room set for 1,250");
    expect(standingWords({ headcountExpected: null, headcountGuaranteed: 90, headcountSetFor: null })).toBe("90 guaranteed");
    expect(standingWords({ headcountExpected: null, headcountGuaranteed: null, headcountSetFor: null })).toBe("no number given");
  });

  it("names what took the new number, and who is asked", () => {
    const copy = { id: id(1), was: 120, now: 130 };
    expect(savedWords({ ...NUMBERS, headcountExpected: 130, carried: { deal: copy, enquiries: [copy], phases: [{ ...copy, name: "Dinner" }] } }))
      .toBe("Saved: 130 expected and 100 guaranteed. The deal, the enquiry and Dinner now say 130. The floor is asked to acknowledge it.");
    expect(savedWords({ ...NUMBERS, headcountExpected: 130, carried: { ...nothing, deal: copy } }))
      .toBe("Saved: 130 expected and 100 guaranteed. The deal now says 130. The floor is asked to acknowledge it.");
    expect(savedWords({ ...NUMBERS, carried: nothing })).toBe("Saved: 120 expected and 100 guaranteed. The floor is asked to acknowledge it.");
  });

  it("counts the parts of a long day rather than reading them all out", () => {
    const part = (last: number) => ({ id: id(last), was: 120, now: 130, name: `Part ${String(last)}` });
    expect(savedWords({ ...NUMBERS, headcountExpected: 130, carried: { ...nothing, phases: [part(1), part(2), part(3), part(4)] } }))
      .toContain("4 parts of the day now say 130.");
  });
});
