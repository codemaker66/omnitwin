import { SupplierPassEventLinesSchema, type SupplierDietaryFacts, type SupplierTrade } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { dietaryForTheHolder, dietaryForTheList, dietaryForTheSheet, dietaryLineFor, givesNeeds, holderTrade, type EventPlans } from "../services/supplier-pass-dietary.js";
import { DAY_WITH_A_MEAL_SOURCE, DIETARY_LINE, DIETARY_NOTES_SOURCE, DIETARY_NOTHING_LEFT, dietaryLine } from "../services/supplier-pass-lines.js";

// Which dietary line a pass is given, and whose plan it is said to be from.
// The reading of the plans, and every word on the page, the sheet and the
// list, are held against real PostgreSQL in supplier-pass-scope-postgres.test.ts
// and, for several plans of one room, supplier-pass-other-plans-postgres.test.ts.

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

  const COMPILE = "open Ops in the planner and press \u201cCompile ops handoff pack\u201d";
  const four = { ...sheet("other", MAY), facts: FOUR };

  it("names a later plan of its room with other needs, where the pass's own has no day too, and an earlier one beside the numbers", () => {
    const plans = ofTheRoom({}, { approved: { ...sheet("other", MAY), facts: FOUR } });
    for (const approvedAt of [MARCH, null]) expect(now(plans, approvedAt)).toBe("A newer plan, approved on Tue 4 May, says: 4 no nuts.");
    expect(now(ofTheRoom({}, {}), MARCH)).toBeNull();
    const after = ofTheRoom({ approved: sheet("own", MAY) }, { approved: { ...sheet("other", MARCH), facts: FOUR } });
    expect([now(after, MAY), page(after, MAY)])
      .toEqual([null, "From the plan approved on Tue 4 May. An earlier plan, approved on Tue 2 March, says: 4 no nuts. Ask the office whether it counts for you too."]);
  });

  it("goes by a plan that is on the event, and by no other", () => {
    expect(now(ofTheRoom({}, { approved: four, onTheEvent: false }), MARCH)).toBeNull();
    expect(now(ofTheRoom({}, { approved: four, spaceId: "elsewhere" }), MARCH)).toBeNull();
    expect(now(ofTheRoom({ onTheEvent: false }, { approved: four }), MARCH))
      .toBe("The plan that this page was made from has been taken off the event. A newer plan, approved on Tue 4 May, says: 4 no nuts.");
    // Its needs stand in the plan that took its place.
    expect(now(ofTheRoom({ onTheEvent: false }, {}), MARCH)).toBeNull();
  });

  it("takes the plan that a pass is made from for no other plan, its needs unreadable too", () => {
    const unread = { ...sheet("own", MARCH), facts: null };
    expect(dietaryForTheSheet(ofTheRoom({ compiled: unread, approved: unread }, {}), "own", null, false).look)
      .toEqual([`A newer plan, approved on Tue 4 May, says: 2 no nuts. Their page will say so too, and to ask you. If that is the plan for them, ${COMPILE} on it first.`]);
  });

  const list = (plans: EventPlans, madeNowFrom: string | null, passAt = MARCH) =>
    dietaryForTheList(dietaryLine(NUTS), { configId: "own", approvedAt: MARCH, passAt }, { onFile: "Caterer", trade: "caterer", feeds: true }, plans, { guests: null, madeNowFrom });

  it("tells the office from which plan a pass made now would be, and how to make one from another", () => {
    const told = "A newer plan, approved on Tue 4 May, says: 4 no nuts. Their page says so, and to ask you. Make a fresh pass from the plan that is for them";
    const from = (day: string): string[] => [`${told}. One made now comes from the plan approved on ${day}: for another, ${COMPILE} on that one first.`];
    expect(list(ofTheRoom({}, { compiled: four, approved: four }), "other").look).toEqual(from("Tue 4 May"));
    expect(list(ofTheRoom({}, { compiled: null, approved: four }), "own").look).toEqual(from("Tue 2 March"));
    expect(list(ofTheRoom({}, { compiled: null, approved: four }), null).look).toEqual([`${told}: ${COMPILE} on it first.`]);
  });

  it("calls the office to nothing that stood when the pass was made, unless needs were written since", () => {
    const LATER = new Date("2027-05-05T10:00:00.000Z");
    const says = "A newer plan, approved on Tue 4 May, says: 4 no nuts.";
    expect(list(ofTheRoom({}, { approved: four }), "own", LATER)).toMatchObject({ rooms: `It gives the needs of one plan. ${says} Their page says so too, and to ask you.`, look: [] });
    expect(list(ofTheRoom({}, { approved: four, since: { needs: true, words: [] } }), "own", LATER)).toMatchObject({
      rooms: null, look: [`${says} The venue has written other needs since that plan was approved. Their page says so, and to ask you. That stays so until a plan with those needs is approved and they have a pass from it.`],
    });
  });

  it("has room for everything that can be said at once", () => {
    const words = ["special instructions", "access notes"];
    const all = ofTheRoom(
      { onTheEvent: false, compiled: { ...sheet("own", MARCH), facts: { counts: { ...NOTHING, nutFree: 9 }, notes: false }, wordsElsewhere: words }, since: { needs: true, words } },
      { approved: four, since: { needs: true, words } });
    const more = [...all.layouts, { ...layout("third", null, new Date("2027-05-06T10:00:00.000Z"), "hall"), approved: { ...sheet("third", new Date("2027-05-06T10:00:00.000Z")), facts: { counts: NOTHING, notes: false } } }, layout("saloon", "Saloon", MAY)];
    const { look } = dietaryForTheSheet({ ...all, layouts: more }, "own", 8, true);
    expect(SupplierPassEventLinesSchema.shape.dietary.safeParse({ look }).success).toBe(true);
    expect(look.length).toBeGreaterThan(7);
  });
});
