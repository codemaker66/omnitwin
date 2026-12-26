import { describe, expect, it } from "vitest";
import { documentFacts, guestsWords, pricedForWords } from "../proposal-document-format.js";

// ---------------------------------------------------------------------------
// An event's two numbers as the client's page, the desk and the contract say
// them: how many are expected, how many are guaranteed, and which of the two
// a quote's lines are for. One sentence for all of them, so what the venue
// reads beside a price is what the client reads.
// ---------------------------------------------------------------------------

describe("how many are coming", () => {
  it("is the number expected alone until one is guaranteed", () => {
    expect(guestsWords(1126, null)).toBe("1,126");
    expect(guestsWords(126, undefined)).toBe("126");
    expect(guestsWords(0, null)).toBeNull();
    expect(guestsWords(null, null)).toBeNull();
  });

  it("names both once one is guaranteed, above or below, and one where they are the same or the other is not known", () => {
    expect(guestsWords(126, 110)).toBe("126 expected, 110 guaranteed");
    expect(guestsWords(1126, 1200)).toBe("1,126 expected, 1,200 guaranteed");
    expect(guestsWords(110, 110)).toBe("110 guaranteed");
    expect(guestsWords(null, 110)).toBe("110 guaranteed");
    expect(guestsWords(0, 110)).toBe("110 guaranteed");
  });

  it("stands among the event's facts in those words", () => {
    const facts = { eventDate: null, guestCount: 126, occasion: null, roomName: null, roomSlug: null };
    expect(documentFacts({ ...facts, guestsGuaranteed: 110 })).toEqual([{ label: "Guests", value: "126 expected, 110 guaranteed" }]);
    expect(documentFacts(facts)).toEqual([{ label: "Guests", value: "126" }]);
    expect(documentFacts({ ...facts, guestCount: null })).toEqual([]);
  });
});

describe("which number a quote is for", () => {
  it("is read from the quote's own lines, whatever was guaranteed after them", () => {
    expect(pricedForWords([1, 110], 126, 110)).toBe("Priced for the 110 guests guaranteed; 126 expected.");
    expect(pricedForWords([1, 126], 126, 110)).toBe("Priced for the 126 guests expected; 110 guaranteed.");
    expect(pricedForWords([1200], 1126, 1200)).toBe("Priced for the 1,200 guests guaranteed; 1,126 expected.");
  });

  it("names the one number where they are the same, or only one is known", () => {
    expect(pricedForWords([110], 110, 110)).toBe("Priced for the 110 guests guaranteed.");
    expect(pricedForWords([110], null, 110)).toBe("Priced for the 110 guests guaranteed.");
    expect(pricedForWords([110], 0, 110)).toBe("Priced for the 110 guests guaranteed.");
  });

  it("claims nothing where no line is for either, as at a price's least number, or where lines are for both", () => {
    expect(pricedForWords([1, 100], 126, 80)).toBeNull();
    expect(pricedForWords([110, 126], 126, 110)).toBeNull();
    expect(pricedForWords([126, 140], 126, 140)).toBeNull();
    expect(pricedForWords([], 126, 110)).toBeNull();
    // One room hired is not one guest.
    expect(pricedForWords([1], 126, 1)).toBeNull();
    expect(pricedForWords([1], 1, 110)).toBeNull();
  });

  it("claims nothing for a number while another line counts more, as beside a price at its least number", () => {
    // Dinner for at least 100, and drinks for the 80 guaranteed.
    expect(pricedForWords([100, 80], 126, 80)).toBeNull();
    expect(pricedForWords([126, 130], 126, 110)).toBeNull();
    // The drinks still at the 126 expected: most of the price is for 100.
    expect(pricedForWords([126, 100], 126, 80)).toBeNull();
    // Dinner at a number guaranteed before, between the two of today.
    expect(pricedForWords([126, 115], 126, 110)).toBeNull();
    // More are guaranteed than are expected: the smaller is the 126.
    expect(pricedForWords([140, 130], 126, 140)).toBeNull();
    expect(pricedForWords([140, 60], 126, 140)).toBe("Priced for the 140 guests guaranteed; 126 expected.");
    // A line that counts fewer takes nothing away from it.
    expect(pricedForWords([1, 60, 110], 126, 110)).toBe("Priced for the 110 guests guaranteed; 126 expected.");
  });

  it("says nothing while no number is guaranteed, as before", () => {
    expect(pricedForWords([126], 126, null)).toBeNull();
    expect(pricedForWords([126], 126, undefined)).toBeNull();
  });
});
