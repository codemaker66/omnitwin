import { describe, expect, it } from "vitest";
import { SafeOpsTextSchema } from "../ops-compiler.js";
import {
  SUPPLIER_DIETARY_NEEDS,
  SupplierDietaryCountsSchema,
  dietaryNeedsAboveGuests,
  readSupplierDietaryDetail,
  supplierDietaryDetail,
  type SupplierDietaryCounts,
} from "../supplier-dietary-line.js";

function counts(over: Partial<SupplierDietaryCounts> = {}): SupplierDietaryCounts {
  return { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, ...over };
}
const SIX = counts({ vegetarian: 6, vegan: 2, glutenFree: 3, nutFree: 2, halal: 4, kosher: 1 });

describe("what a caterer is told of dietary needs", () => {
  it("gives each need with its number, in the caterer's order, and what the numbers are not", () => {
    expect(supplierDietaryDetail({ counts: SIX, notes: false }).split("\n")).toEqual([
      "6 vegetarian \u00b7 2 vegan \u00b7 3 gluten free \u00b7 2 no nuts \u00b7 4 halal \u00b7 1 kosher",
      "One guest can be in more than one of these.",
    ]);
  });

  it("leaves out a nought beside others, and never says that nobody needs it", () => {
    const said = supplierDietaryDetail({ counts: counts({ vegetarian: 6, vegan: 2, nutFree: 2 }), notes: false });
    expect(said).toBe("6 vegetarian \u00b7 2 vegan \u00b7 2 no nuts\nOne guest can be in more than one of these.");
    expect(said).not.toMatch(/halal|kosher|gluten|none|nobody|\b0\b/iu);
  });

  it("gives one need alone without a sentence about several", () => {
    expect(supplierDietaryDetail({ counts: counts({ kosher: 1 }), notes: false })).toBe("1 kosher");
  });

  it("never adds the numbers up", () => {
    // 18 in all: a guest can be in more than one, so the sum is nobody's number.
    expect(supplierDietaryDetail({ counts: SIX, notes: true })).not.toMatch(/\b18\b|total|in all/iu);
  });

  it("says that nothing is recorded where nothing is, and asks", () => {
    const said = supplierDietaryDetail({ counts: counts(), notes: false });
    expect(said).toBe("No dietary needs are recorded in this plan. Ask the venue whether there are any.");
    expect(said).not.toMatch(/\bnone\b|\b0\b/iu);
  });

  it("says that there are notes and whom to ask, and nothing about them", () => {
    expect(supplierDietaryDetail({ counts: counts({ vegan: 1 }), notes: true }).split("\n")).toEqual([
      "1 vegan", "The venue has written notes besides the numbers. Ask the office about them.",
    ]);
    // With no number beside them, notes are no reason to say that nothing is recorded.
    expect(supplierDietaryDetail({ counts: counts(), notes: true }).split("\n")).toEqual([
      "No numbers are recorded in this plan.", "The venue has written notes. Ask the office about them before you order.",
    ]);
  });

  it("is a text that a pass may carry, at its longest too", () => {
    const most = Object.fromEntries(SUPPLIER_DIETARY_NEEDS.map(({ key }) => [key, 10_000]));
    for (const facts of [{ counts: SIX, notes: true }, { counts: counts(), notes: false }, { counts: SupplierDietaryCountsSchema.parse(most), notes: true }]) {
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
      rest: ["One guest can be in more than one of these.", "The venue has written notes besides the numbers. Ask the office about them."],
    });
    expect(readSupplierDietaryDetail("10000 no nuts")).toEqual({ needs: ["10000 no nuts"], rest: [] });
  });

  it("leaves every other text as it stands", () => {
    for (const other of [
      supplierDietaryDetail({ counts: counts(), notes: false }),
      supplierDietaryDetail({ counts: counts(), notes: true }),
      "The venue has dietary needs on record. They are not on this page: ask for the numbers before you order.",
      "6 vegetarian \u00b7 2 pescatarian", "0 vegan", "About 120 guests expected.", "",
    ]) expect(readSupplierDietaryDetail(other), other).toBeNull();
  });
});

describe("a need with more guests than the event has", () => {
  it("is said to the office with both numbers, and never put right", () => {
    expect(dietaryNeedsAboveGuests(counts({ vegetarian: 120, vegan: 2 }), 80))
      .toBe("120 vegetarian is more than the 80 guests recorded. The pass says it as the plan has it, so check the plan first.");
    expect(dietaryNeedsAboveGuests(counts({ vegan: 90, nutFree: 95, halal: 81 }), 80))
      .toBe("90 vegan, 95 no nuts and 81 halal are each more than the 80 guests recorded. The pass says it as the plan has it, so check the plan first.");
  });

  it("is not made of needs that only together pass the guests, nor of a number nobody recorded", () => {
    expect(dietaryNeedsAboveGuests(counts({ vegetarian: 50, vegan: 50 }), 80)).toBeNull();
    expect(dietaryNeedsAboveGuests(counts({ vegetarian: 80 }), 80)).toBeNull();
    expect(dietaryNeedsAboveGuests(counts({ vegetarian: 80 }), null)).toBeNull();
  });
});
