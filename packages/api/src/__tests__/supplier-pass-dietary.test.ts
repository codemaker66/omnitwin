import type { SupplierDietaryFacts, SupplierTrade } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { dietaryForTheHolder, dietaryForTheSheet, dietaryLineFor, givesNeeds, holderTrade, type EventPlans } from "../services/supplier-pass-dietary.js";
import { DAY_WITH_A_MEAL_SOURCE, DIETARY_LINE, DIETARY_NOTES_SOURCE, DIETARY_NOTHING_LEFT, dietaryLine } from "../services/supplier-pass-lines.js";

// Which dietary line a pass is given, and whose plan it is said to be from.
// The reading of the plans, and every word on the page, the sheet and the
// list, are held against real PostgreSQL in supplier-pass-scope-postgres.test.ts.

const NOTHING = { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0 };
const NUTS: SupplierDietaryFacts = { counts: { ...NOTHING, nutFree: 2 }, notes: false };
const NONE: SupplierDietaryFacts = { counts: NOTHING, notes: false };
const NOTES: SupplierDietaryFacts = { counts: NOTHING, notes: true };

describe("the dietary line that a kitchen's part brings", () => {
  const PARTS = [DIETARY_NOTES_SOURCE, DAY_WITH_A_MEAL_SOURCE, null];
  const line = (sourceRef: string | null, asked: boolean, holder: SupplierTrade, facts: SupplierDietaryFacts | null, written = false) =>
    dietaryLineFor({ sourceRef }, { asked, holder, facts, written });

  it("is the numbers for a caterer, and nothing at all for another trade", () => {
    for (const source of PARTS) {
      for (const facts of [NUTS, NONE, NOTES]) expect(line(source, true, "caterer", facts)).toEqual(dietaryLine(facts));
      for (const facts of [NUTS, NONE, NOTES, null]) for (const written of [false, true]) expect(line(source, true, "other", facts, written)).toBeNull();
    }
  });

  it("only asks, where nobody can say whether they are the caterer and there is anything to ask about", () => {
    for (const source of PARTS) {
      for (const facts of [NUTS, NOTES, null]) expect(line(source, true, "untold", facts)).toBe(DIETARY_LINE);
      expect(line(source, true, "untold", NONE, true)).toBe(DIETARY_LINE);
      expect(line(source, true, "untold", NONE)).toBe(source === DIETARY_NOTES_SOURCE ? DIETARY_LINE : null);
    }
  });

  it("only asks, where the numbers cannot be read or the event's details have needs that the plan has not", () => {
    for (const source of PARTS) {
      expect(line(source, true, "caterer", null)).toBe(DIETARY_LINE);
      expect(line(source, true, "caterer", NONE, true)).toBe(DIETARY_LINE);
      // What the plan has is told, whatever is being worked on.
      expect(line(source, true, "caterer", NUTS, true)).toEqual(dietaryLine(NUTS));
    }
  });

  it("gives a page that has shown nobody the numbers none, whoever the pass is for", () => {
    for (const holder of ["caterer", "other", "untold"] as const) {
      expect(line(DIETARY_NOTES_SOURCE, false, holder, NUTS)).toBe(DIETARY_LINE);
      expect(line(DAY_WITH_A_MEAL_SOURCE, false, holder, NUTS)).toBeNull();
      expect(line(DAY_WITH_A_MEAL_SOURCE, false, holder, NUTS, true)).toBe(DIETARY_LINE);
    }
  });

  it("goes by the trade on file, and by the office's answer only where that cannot tell", () => {
    expect([holderTrade("Caterer", false), holderTrade("florist", true)]).toEqual(["caterer", "other"]);
    for (const onFile of [null, "cakes"]) {
      expect([undefined, true, false].map((answer) => holderTrade(onFile, answer))).toEqual(["untold", "caterer", "other"]);
    }
  });

  it("is known again by its source: one that only asks, or that has nothing left, gave nobody a number", () => {
    expect([dietaryLine(NUTS).sourceRef, dietaryLine(NONE).sourceRef, dietaryLine(NOTES).sourceRef].map(givesNeeds)).toEqual([true, true, true]);
    expect([DIETARY_LINE.sourceRef, DIETARY_NOTHING_LEFT, DIETARY_NOTES_SOURCE, null].map(givesNeeds)).toEqual([false, false, false, false]);
  });
});

describe("whose plan it is said to be from", () => {
  const sheet = (id: string, approvedAt: Date | null) => ({ id, approvedAt, facts: NUTS, wordsElsewhere: [] });
  const layout = (configId: string, room: string | null, approvedAt: Date | null = null) => ({ configId, room, onTheEvent: true, compiled: sheet(configId, approvedAt), approved: null });
  const page = (plans: EventPlans, approvedAt: Date | null): string => dietaryForTheHolder(dietaryLine(NUTS), { configId: "own", approvedAt }, "caterer", plans).detail.split("\n").slice(1, -1).join(" ");

  it("gives the day on the venue's clock, and none where nobody recorded it", () => {
    // Half past eleven at night by UTC is half past midnight in Glasgow, in summer.
    const late = new Date("2027-06-10T23:30:00.000Z");
    expect(page({ layouts: [layout("own", "Grand Hall")], timeZone: "Europe/London" }, late)).toBe("From the plan for the Grand Hall, approved on Fri 11 June.");
    expect(page({ layouts: [layout("own", "Grand Hall")], timeZone: "no such place" }, late)).toBe("From the plan for the Grand Hall, approved on Fri 11 June.");
    expect(page({ layouts: [layout("own", "The Saloon")], timeZone: "Europe/London" }, null)).toBe("From the approved plan for the Saloon.");
    expect(page({ layouts: [], timeZone: "Europe/London" }, null)).toBe("From the approved plan.");
  });

  it("says that there is another plan where no room can be named", () => {
    const plans = { layouts: [layout("own", null), layout("other", null)], timeZone: "Europe/London" };
    expect(page(plans, null)).toBe("From the approved plan. The event has another plan: ask the office which one stands.");
    expect(dietaryForTheSheet(plans, "own", null, false).look).toEqual(["The event has another plan. Check that this is the one that stands."]);
  });
});
