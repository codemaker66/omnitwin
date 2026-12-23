import { describe, expect, it } from "vitest";
import { emptyDietarySummary, type DietarySummary } from "@omnitwin/types";
import { dietaryTotal } from "../event-details-dietary-total.js";

const counts = (some: Partial<DietarySummary>): DietarySummary => ({ ...emptyDietarySummary(), ...some });

describe("what the dietary counts add up to", () => {
  it("is said beside the guests expected", () => {
    expect(dietaryTotal(counts({ vegetarian: 8, vegan: 3, kosher: 1 }), 80)).toEqual({ words: "The counts add up to 12. 80 guests are expected.", look: null });
    expect(dietaryTotal(counts({}), 1)).toEqual({ words: "The counts add up to 0. 1 guest is expected.", look: null });
    expect(dietaryTotal(counts({ vegetarian: 1200 }), 1500).words).toBe("The counts add up to 1,200. 1,500 guests are expected.");
  });

  it("counts every one of the six", () => {
    expect(dietaryTotal(counts({ vegetarian: 1, vegan: 2, glutenFree: 4, nutFree: 8, halal: 16, kosher: 32 }), "not recorded").words).toMatch(/^The counts add up to 63\./u);
  });

  it("says why there is no number of guests, and compares with nothing", () => {
    expect(dietaryTotal(counts({ vegan: 900 }), "not recorded")).toEqual({ words: "The counts add up to 900. How many guests are expected is not recorded.", look: null });
    expect(dietaryTotal(counts({ vegan: 900 }), "being read")).toEqual({ words: "The counts add up to 900.", look: null });
    expect(dietaryTotal(counts({ vegan: 900 }), "not read")).toEqual({ words: "The counts add up to 900. The event's guest count couldn't be read.", look: null });
  });

  it("does not take more needs than guests for a mistake: one guest may have two", () => {
    expect(dietaryTotal(counts({ vegan: 50, nutFree: 50 }), 80).look).toBe("That is more than the guests expected, which is right where one guest has more than one of these.");
    expect(dietaryTotal(counts({ vegan: 40, nutFree: 40 }), 80).look).toBeNull();
  });

  it("asks about one count that is above the guests, which cannot be right", () => {
    expect(dietaryTotal(counts({ vegan: 80 }), 80).look).toBeNull();
    expect(dietaryTotal(counts({ vegan: 300 }), 80).look).toBe("Vegan is above the guests expected: check that count, or the guests.");
    expect(dietaryTotal(counts({ vegan: 300, halal: 90, kosher: 81 }), 80).look).toBe("Vegan, Halal and Kosher are above the guests expected: check those counts, or the guests.");
  });
});
