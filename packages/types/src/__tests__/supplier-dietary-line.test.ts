import { describe, expect, it } from "vitest";
import { SafeOpsTextSchema } from "../ops-compiler.js";
import {
  SUPPLIER_DIETARY_NEEDS,
  SupplierDietaryCountsSchema,
  dietaryNeedsAboveGuests,
  readSupplierDietaryDetail,
  supplierDietaryDetail,
  supplierDietaryNeeds,
  withPlanSaid,
  type SupplierDietaryCounts,
} from "../supplier-dietary-line.js";
import { supplierTrade } from "../supplier-trade.js";

function counts(over: Partial<SupplierDietaryCounts> = {}): SupplierDietaryCounts {
  return { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, ...over };
}
const SIX = counts({ vegetarian: 6, vegan: 2, glutenFree: 3, nutFree: 2, halal: 4, kosher: 1 });
const NOT_ALL = "These numbers may not be everything: ask the office about allergies before you order.";
const NOTES = "The venue has written notes besides the numbers, and they can be about allergies.";
const NOT_ALL_NOTES = "These numbers may not be everything: ask the office about the notes and any allergies before you order.";

describe("what a caterer is told of dietary needs", () => {
  it("gives each need with its number, in the caterer's order, and what the numbers are not", () => {
    expect(supplierDietaryDetail({ counts: SIX, notes: false }).split("\n")).toEqual([
      "6 vegetarian \u00b7 2 vegan \u00b7 3 gluten free \u00b7 2 no nuts \u00b7 4 halal \u00b7 1 kosher",
      "One guest can be in more than one of these.",
      NOT_ALL,
    ]);
  });

  it("leaves out a nought beside others, and never says that nobody needs it", () => {
    const said = supplierDietaryDetail({ counts: counts({ vegetarian: 6, vegan: 2, nutFree: 2 }), notes: false });
    expect(said).toBe(`6 vegetarian \u00b7 2 vegan \u00b7 2 no nuts\nOne guest can be in more than one of these.\n${NOT_ALL}`);
    expect(said).not.toMatch(/halal|kosher|gluten|none|nobody|\b0\b/iu);
  });

  it("gives one need alone without a sentence about several", () => {
    expect(supplierDietaryDetail({ counts: counts({ kosher: 1 }), notes: false })).toBe(`1 kosher\n${NOT_ALL}`);
  });

  it("asks once and last, whatever the plan holds, and never takes the numbers for everything", () => {
    for (const facts of [null, ...[counts(), counts({ kosher: 1 }), SIX].flatMap((some) => [false, true].map((notes) => ({ counts: some, notes })))]) {
      const rows = supplierDietaryDetail(facts).split("\n");
      expect(rows.at(-1), rows.join(" / ")).toMatch(/ask the office .*allergies,? before you order\.$/iu);
      expect(rows.filter((row) => /\bask\b/iu.test(row)), rows.join(" / ")).toHaveLength(1);
    }
  });

  it("never adds the numbers up", () => {
    // 18 in all: a guest can be in more than one, so the sum is nobody's number.
    expect(supplierDietaryDetail({ counts: SIX, notes: true })).not.toMatch(/\b18\b|total|in all/iu);
  });

  it("says that nothing was filled in where nothing was, that it does not mean there are none, and asks", () => {
    const said = supplierDietaryDetail({ counts: counts(), notes: false });
    expect(said).toBe("Nothing is filled in under dietary needs in the approved plan. That does not mean there are none.\nAsk the office about allergies before you order.");
    expect(said).not.toMatch(/recorded|\b0\b/iu);
  });

  it("says of a plan that cannot be read that it could not be, and asks for its needs", () => {
    expect(supplierDietaryDetail(null)).toBe("The dietary needs in this plan could not be read.\nAsk the office for them, and about any allergies, before you order.");
  });

  it("says that there are notes and whom to ask, and nothing about them", () => {
    expect(supplierDietaryDetail({ counts: counts({ vegan: 1 }), notes: true }).split("\n")).toEqual([
      "1 vegan", NOTES, NOT_ALL_NOTES,
    ]);
    // With no number beside them, notes are no reason to say that nothing is recorded.
    expect(supplierDietaryDetail({ counts: counts(), notes: true }).split("\n")).toEqual([
      "No numbers are filled in under dietary needs in this plan.",
      "The venue has written notes, and they can be about allergies.",
      "Ask the office about the notes and any allergies before you order.",
    ]);
  });

  it("is a text that a pass may carry, at its longest too", () => {
    const most = Object.fromEntries(SUPPLIER_DIETARY_NEEDS.map(({ key }) => [key, 10_000]));
    for (const facts of [null, { counts: SIX, notes: true }, { counts: counts(), notes: false }, { counts: SupplierDietaryCountsSchema.parse(most), notes: true }]) {
      expect(SafeOpsTextSchema.parse(supplierDietaryDetail(facts))).toBe(supplierDietaryDetail(facts));
    }
  });

  it("knows no words of the plan: the six counts are all it can be given", () => {
    expect(Object.keys(SupplierDietaryCountsSchema.parse({ ...SIX, otherAllergies: "Sesame" }))).toEqual(SUPPLIER_DIETARY_NEEDS.map(({ key }) => key));
  });
});

describe("the line read back", () => {
  it("gives each number with its word, and the sentences after them", () => {
    expect(readSupplierDietaryDetail(supplierDietaryDetail({ counts: SIX, notes: true }))).toEqual({
      needs: ["6 vegetarian", "2 vegan", "3 gluten free", "2 no nuts", "4 halal", "1 kosher"],
      rest: ["One guest can be in more than one of these.", NOTES, NOT_ALL_NOTES],
    });
    expect(readSupplierDietaryDetail("10000 no nuts")).toEqual({ needs: ["10000 no nuts"], rest: [] });
  });

  it("leaves every other text as it stands", () => {
    for (const other of [
      supplierDietaryDetail(null),
      supplierDietaryDetail({ counts: counts(), notes: false }),
      supplierDietaryDetail({ counts: counts(), notes: true }),
      "The venue has dietary needs on record. They are not on this page: ask for the numbers before you order.",
      "6 vegetarian \u00b7 2 pescatarian", "0 vegan", "About 120 guests expected.", "",
    ]) expect(readSupplierDietaryDetail(other), other).toBeNull();
  });
});

describe("what is said of the plan the numbers are from", () => {
  const FROM = "From the plan for the Grand Hall, approved on Tue 2 March.";
  const OTHER_ROOM = "The Saloon has its own plan: ask the office about it.";

  it("stands beside the numbers, and before the sentences that ask", () => {
    expect(withPlanSaid(supplierDietaryDetail({ counts: counts({ vegan: 1, nutFree: 2 }), notes: true }), [FROM, OTHER_ROOM]).split("\n"))
      .toEqual(["1 vegan \u00b7 2 no nuts", "One guest can be in more than one of these.", FROM, OTHER_ROOM, NOTES, NOT_ALL_NOTES]);
    for (const facts of [null, { counts: counts(), notes: false }]) expect(withPlanSaid(supplierDietaryDetail(facts), [FROM]).split("\n")[1]).toBe(FROM);
    expect(withPlanSaid(supplierDietaryDetail({ counts: counts(), notes: true }), [FROM]).split("\n")[1]).toBe(FROM);
  });

  it("follows a line that is written in other words, and changes nothing where nothing is said", () => {
    expect(withPlanSaid("Ask for the numbers.", [FROM])).toBe(`Ask for the numbers.\n${FROM}`);
    expect(withPlanSaid("Ask for the numbers.", [])).toBe("Ask for the numbers.");
  });
});

describe("whether the trade on file feeds the guests", () => {
  it.each(["caterer", "Caterers", " catering ", "CATERING", "Wedding catering", "Event caterer & bar", "Food and catering services"])("%s is a caterer", (trade) => {
    expect(supplierTrade(trade)).toBe("caterer");
  });

  it.each(["florist", "Florist", "band", "Ceilidh band", "photographer", "AV", "lighting", "audio-visual hire", "Wedding flowers", "Flower supplier", "live music"])("%s is another trade", (trade) => {
    expect(supplierTrade(trade)).toBe("other");
  });

  // Nobody guesses: whatever could feed a guest, or could be somebody who does not, is asked about.
  it.each([null, "", "   ", "cake", "cakes and desserts", "bar", "drinks", "food van", "hire", "equipment", "supplier", "Catering supplier", "other", "florist and caterer", "catering equipment hire", "Catering furniture", "band and hog roast", "caterering", "photo cakes"])("%s cannot be told", (trade) => {
    expect(supplierTrade(trade)).toBe("untold");
  });
});

describe("a need with more guests than the event has", () => {
  it("is said to the office with both numbers, and never put right", () => {
    expect(dietaryNeedsAboveGuests(supplierDietaryNeeds(counts({ vegetarian: 120, vegan: 2 })), 80))
      .toBe("120 vegetarian is more than the 80 guests recorded.");
    expect(dietaryNeedsAboveGuests(supplierDietaryNeeds(counts({ vegan: 90, nutFree: 95, halal: 81 })), 80))
      .toBe("90 vegan, 95 no nuts and 81 halal are each more than the 80 guests recorded.");
  });

  it("is not made of needs that only together pass the guests, nor of a number nobody recorded", () => {
    expect(dietaryNeedsAboveGuests(["50 vegetarian", "50 vegan"], 80)).toBeNull();
    expect(dietaryNeedsAboveGuests(["80 vegetarian"], 80)).toBeNull();
    expect(dietaryNeedsAboveGuests(["80 vegetarian"], null)).toBeNull();
  });
});
