import type { SupplierDietaryFacts, SupplierTrade } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { dietaryForTheHolder, dietaryForTheList, dietaryForTheSheet, dietaryLineFor, givesNeeds, holderTrade, type EventPlans } from "../services/supplier-pass-dietary.js";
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
  const layout = (configId: string, room: string | null, approvedAt: Date | null = null, spaceId = configId) => ({
    configId, spaceId, room, onTheEvent: true, compiled: sheet(configId, approvedAt), approved: approvedAt === null ? null : sheet(configId, approvedAt), since: { needs: false, words: [] },
  });
  const page = (plans: EventPlans, approvedAt: Date | null): string => dietaryForTheHolder(dietaryLine(NUTS), { configId: "own", approvedAt }, "caterer", plans).detail.split("\n").slice(1, -1).join(" ");

  it("gives the day on the venue's clock, and none where nobody recorded it", () => {
    // Half past eleven at night by UTC is half past midnight in Glasgow, in summer.
    const late = new Date("2027-06-10T23:30:00.000Z");
    expect(page({ layouts: [layout("own", "Grand Hall")], timeZone: "Europe/London" }, late)).toBe("From the plan for the Grand Hall, approved on Fri 11 June.");
    expect(page({ layouts: [layout("own", "Grand Hall")], timeZone: "no such place" }, late)).toBe("From the plan for the Grand Hall, approved on Fri 11 June.");
    expect(page({ layouts: [layout("own", "The Saloon")], timeZone: "Europe/London" }, null)).toBe("From the approved plan for the Saloon.");
    expect(page({ layouts: [], timeZone: "Europe/London" }, null)).toBe("From the approved plan.");
  });

  it("says that another room has a plan where no room can be named", () => {
    const plans = { layouts: [layout("own", null), layout("other", null)], timeZone: "Europe/London" };
    expect(page(plans, null)).toBe("From the approved plan. Another room has its own plan: ask the office about it.");
    expect(dietaryForTheSheet(plans, "own", null, false).look).toEqual(["Another room has its own plan: its dietary needs are not on this pass."]);
  });

  const [MARCH, MAY] = [new Date("2027-03-02T10:00:00.000Z"), new Date("2027-05-04T10:00:00.000Z")];
  const ofTheRoom = (own: Partial<EventPlans["layouts"][number]>, other: Partial<EventPlans["layouts"][number]>): EventPlans => ({
    layouts: [{ ...layout("own", null, MARCH, "hall"), ...own }, { ...layout("other", null, MAY, "hall"), ...other }], timeZone: "Europe/London",
  });
  const FOUR: SupplierDietaryFacts = { counts: { ...NOTHING, nutFree: 4 }, notes: false };
  const now = (plans: EventPlans, approvedAt: Date | null): string | null => dietaryForTheHolder(dietaryLine(NUTS), { configId: "own", approvedAt }, "caterer", plans).now;

  it("holds a pass against the plan of its room that was approved last, where the pass's own has no day too", () => {
    const plans = ofTheRoom({}, { approved: { ...sheet("other", MAY), facts: FOUR } });
    for (const approvedAt of [MARCH, null]) expect(now(plans, approvedAt)).toBe("A newer plan, approved on Tue 4 May, says: 4 no nuts.");
    expect(now(ofTheRoom({}, {}), MARCH)).toBeNull();
    // One approved before the pass's own is no change, whatever it says.
    expect(now(ofTheRoom({ approved: sheet("own", MAY) }, { approved: { ...sheet("other", MARCH), facts: FOUR } }), MAY)).toBeNull();
  });

  it("goes by a plan that is on the event, and by no other", () => {
    const four = { ...sheet("other", MAY), facts: FOUR };
    expect(now(ofTheRoom({}, { approved: four, onTheEvent: false }), MARCH)).toBeNull();
    expect(now(ofTheRoom({}, { approved: four, spaceId: "elsewhere" }), MARCH)).toBeNull();
    expect(now(ofTheRoom({ onTheEvent: false }, { approved: four }), MARCH))
      .toBe("The plan that this page was made from has been taken off the event. A newer plan, approved on Tue 4 May, says: 4 no nuts.");
    // Its needs stand in the plan that took its place.
    expect(now(ofTheRoom({ onTheEvent: false }, {}), MARCH)).toBeNull();
  });

  it("sends the office to press Compile only where a pass made now would not be from the plan that stands", () => {
    const four = { ...sheet("other", MAY), facts: FOUR };
    const list = (plans: EventPlans, madeNowFrom: string | null) => dietaryForTheList(dietaryLine(NUTS), { configId: "own", approvedAt: MARCH }, { onFile: "Caterer", trade: "caterer", feeds: true }, plans, { guests: null, madeNowFrom }).dietary.look;
    const COMPILE = "In the planner, open Ops and press \u201cCompile ops handoff pack\u201d on the plan that stands, then make a fresh pass.";
    expect(list(ofTheRoom({}, { compiled: four, approved: four }), "other")).toEqual([]);
    expect(list(ofTheRoom({}, { compiled: four, approved: four }), "own")).toEqual([COMPILE]);
    expect(list(ofTheRoom({}, { compiled: null, approved: four }), "own")).toEqual([COMPILE]);
    expect(list(ofTheRoom({}, { compiled: null, approved: four }), null)).toEqual([COMPILE]);
  });
});
