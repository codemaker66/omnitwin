import { SafeOpsTextSchema, SupplierPassEventLinesSchema, supplierDietaryNeeds, type SupplierDietaryCounts, type SupplierDietaryFacts, type SupplierTrade } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { NOT_COMPARED, dietaryForTheHolder, dietaryForTheList, dietaryForTheSheet, dietaryLineFor, givesNeeds, holderTrade, type EventPlans } from "../services/supplier-pass-dietary.js";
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

  it("is the plan's own for a caterer, whatever it holds and whatever was written since, and nothing at all for another trade", () => {
    for (const source of PARTS) {
      for (const facts of [NUTS, NONE, NOTES, null]) for (const written of [false, true]) {
        expect(line(source, true, "caterer", facts, written)).toEqual(dietaryLine(facts));
        expect(line(source, true, "other", facts, written)).toBeNull();
      }
    }
  });

  it("only asks, where nobody can say whether they are the caterer and there is anything to ask about", () => {
    for (const source of PARTS) {
      for (const facts of [NUTS, NOTES, null]) expect(line(source, true, "untold", facts)).toBe(DIETARY_LINE);
      expect(line(source, true, "untold", NONE, true)).toBe(DIETARY_LINE);
      expect(line(source, true, "untold", NONE)).toBe(source === DIETARY_NOTES_SOURCE ? DIETARY_LINE : null);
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

  it("is known again by its source: a plan's own, the empty one and the one nobody can read among them, or one that only asks", () => {
    expect([NUTS, NONE, NOTES, null].map((facts) => givesNeeds(dietaryLine(facts).sourceRef))).toEqual([true, true, true, true]);
    expect([DIETARY_LINE.sourceRef, DIETARY_NOTHING_LEFT, DIETARY_NOTES_SOURCE, null].map(givesNeeds)).toEqual([false, false, false, false]);
  });
});

describe("what the event's other plans are to a pass", () => {
  type Layout = EventPlans["layouts"][number];
  type Needs = Layout["today"];
  const needs = (counts: Partial<SupplierDietaryCounts>, ...notes: readonly string[]): Needs => ({ numbers: supplierDietaryNeeds({ ...NOTHING, ...counts }), notes });
  const [TWO, FOUR] = [needs({ nutFree: 2 }), needs({ nutFree: 4 })];
  const [MARCH, MAY] = [new Date("2027-03-02T10:00:00.000Z"), new Date("2027-05-04T10:00:00.000Z")];
  /** A layout with one sheet, compiled and not changed since. `written`: what its Event details were given since, and `savedAt` when. */
  function layout(
    configId: string, room: string | null, approvedAt: Date | null, holds: Needs = TWO,
    { written = null, savedAt = approvedAt ?? MARCH, ...over }: Partial<Layout> & { readonly written?: Needs | null; readonly savedAt?: Date } = {},
  ): Layout {
    return {
      configId, name: `The plan called ${configId}`, spaceId: configId, room, onTheEvent: true, joinedAt: null, compiledId: configId,
      sheets: [{ id: configId, approvedAt, needs: holds, wordsElsewhere: [] }], since: { needs: written, words: [] }, today: written ?? holds, savedAt, ...over,
    };
  }
  const event = (...layouts: readonly Layout[]): EventPlans => ({ layouts, timeZone: "Europe/London" });
  const hall = { spaceId: "hall" };
  const OWN = { configId: "own", sheetId: "own" };
  const reads = (plans: EventPlans | null, facts: SupplierDietaryFacts | null = NUTS) => dietaryForTheHolder(dietaryLine(facts), OWN, "caterer", plans);
  const beside = (plans: EventPlans | null): string => reads(plans).detail.split("\n").slice(1, -1).join(" ");
  const list = (plans: EventPlans, madeNowFrom: string | null, passAt = MARCH) =>
    dietaryForTheList(dietaryLine(NUTS), { ...OWN, passAt }, { onFile: "Caterer", trade: "caterer", feeds: true }, plans, { guests: null, madeNowFrom });
  const sheet = (plans: EventPlans) => dietaryForTheSheet(plans, "own", null, false);

  const COMPILE = "open Ops in the planner and press \u201cCompile ops handoff pack\u201d";
  const SAYS_FOUR = "A newer plan, approved on Tue 4 May, says: 4 no nuts.";
  const TELL = "A pass gives what a plan was approved with, not what was written in it since: tell them that yourself.";

  it("gives the day on the venue's clock, and none where nobody recorded it", () => {
    // Half past eleven at night by UTC is half past midnight in Glasgow, in summer.
    const late = new Date("2027-06-10T23:30:00.000Z");
    expect(beside(event(layout("own", "Grand Hall", late)))).toBe("From the plan for the Grand Hall, approved on Fri 11 June.");
    expect(beside({ layouts: [layout("own", "Grand Hall", late)], timeZone: "no such place" })).toBe("From the plan for the Grand Hall, approved on Fri 11 June.");
    expect(beside(event(layout("own", "The Saloon", null)))).toBe("From the approved plan for the Saloon.");
    expect(beside(event(layout("own", null, null)))).toBe("From the approved plan.");
  });

  it("says that nobody compared them where the plans, or the plan that the pass is from, cannot be had", () => {
    for (const plans of [null, event(), event(layout("own", "Grand Hall", MARCH, TWO, { sheets: [] }))]) expect(beside(plans)).toBe(NOT_COMPARED);
  });

  it("says that another room has a plan where no room can be named", () => {
    const plans = event(layout("own", null, null), layout("other", null, MAY));
    expect(beside(plans)).toBe("From the approved plan. Another room has its own plan: ask the office about it.");
    expect(sheet(plans).look).toEqual(["Another room has its own plan. The pass does not give its dietary needs: it tells the caterer to ask you."]);
  });

  it("names a later plan of its room with other needs, where the pass's own has no day too, and an earlier one beside the numbers", () => {
    for (const approvedAt of [MARCH, null]) expect(reads(event(layout("own", null, approvedAt, TWO, hall), layout("other", null, MAY, FOUR, hall))).now).toBe(SAYS_FOUR);
    const after = event(layout("own", null, MAY, TWO, hall), layout("other", null, MARCH, FOUR, hall));
    expect([reads(after).now, beside(after)])
      .toEqual([null, "From the plan approved on Tue 4 May. An earlier plan, approved on Tue 2 March, says: 4 no nuts. Ask the office whether it counts for you too."]);
  });

  it("goes by what the other plan holds today, and by the words of a note", () => {
    const now = (own: Needs, other: Needs, written: Needs | null = null): string | null => reads(event(layout("own", null, MARCH, own, hall), layout("other", null, MAY, other, { ...hall, written }))).now;
    const noted = (...words: readonly string[]): Needs => needs({ nutFree: 2 }, ...words);
    for (const [own, other, written] of [[TWO, TWO, null], [TWO, FOUR, TWO], [noted("a", "b"), noted("b"), null], [noted("a"), TWO, null], [noted("a"), noted("c"), noted("a")]] as const) expect(now(own, other, written)).toBeNull();
    const more = " The venue has written other needs since that plan was approved.";
    for (const [own, other, written, says] of [
      [TWO, TWO, FOUR, `has the same needs.${more}`],
      [noted("a"), TWO, FOUR, `has the same numbers, and no written notes.${more}`],
      [noted("a"), noted("b"), null, "has the same numbers, and other written notes: they can be about allergies."],
      [TWO, noted("b"), null, "has the same numbers, and written notes besides: they can be about allergies."],
      [needs({}, "a"), needs({}, "b"), null, "has other written notes, and they can be about allergies."],
      [TWO, needs({}, "b"), null, "has no numbers, but written notes, and they can be about allergies."],
      [needs({}), FOUR, null, "says: 4 no nuts."],
    ] as const) expect(now(own, other, written)).toBe(`A newer plan, approved on Tue 4 May, ${says}`);
  });

  it("goes by a plan that is on the event, and by no other", () => {
    const own = layout("own", null, MARCH, TWO, hall);
    expect(reads(event(own, layout("other", null, MAY, FOUR, { ...hall, onTheEvent: false }))).now).toBeNull();
    expect(reads(event(own, layout("other", null, MAY, FOUR, { spaceId: "elsewhere" }))).now).toBeNull();
    const putAway = { ...own, onTheEvent: false };
    expect(reads(event(putAway, layout("other", null, MAY, FOUR, hall))).now).toBe(`The plan that this page was made from has been taken off the event. ${SAYS_FOUR}`);
    // Its needs stand in the plan that took its place.
    expect(reads(event(putAway, layout("other", null, MAY, TWO, hall))).now).toBeNull();
  });

  it("holds the other plans against a plan whose needs cannot be read too, and takes it for none of them", () => {
    const plans = event(layout("own", null, MARCH, { numbers: null, notes: [] }, hall), layout("other", null, MAY, TWO, hall));
    const says = "A newer plan, approved on Tue 4 May, says: 2 no nuts.";
    expect(reads(plans, null)).toEqual({ detail: "The dietary needs in this plan could not be read.\nFrom the plan approved on Tue 2 March.\nAsk the office for them, and about any allergies, before you order.", now: says });
    expect(sheet(plans).look).toEqual([`${says} Their page will say so too, and to ask you. If that is the plan for them, ${COMPILE} on it first.`]);
  });

  it("tells the office from which plan a pass made now would be, and how to make one from another", () => {
    const told = `${SAYS_FOUR} Their page says so, and to ask you. Make a fresh pass from the plan that is for them`;
    const from = (day: string): string[] => [`${told}. One made now comes from the plan approved on ${day}: for another, ${COMPILE} on that one first.`];
    const plans = event(layout("own", null, MARCH, TWO, hall), layout("other", null, MAY, FOUR, hall));
    expect(list(plans, "other").look).toEqual(from("Tue 4 May"));
    expect(list(plans, "own").look).toEqual(from("Tue 2 March"));
    expect(list(plans, null).look).toEqual([`${told}: ${COMPILE} on it first.`]);
  });

  it("calls the office to nothing that stood when the pass was made, but to a plan that came onto the event since, or was given other needs since", () => {
    const [APRIL, JUNE, JULY] = [new Date("2027-04-06T10:00:00.000Z"), new Date("2027-06-08T10:00:00.000Z"), new Date("2027-07-06T10:00:00.000Z")];
    const own = layout("own", null, MARCH, TWO, hall);
    const quiet = (words: string) => ({ rooms: `It gives the needs of one plan. ${words} Their page says so too, and to ask you.`, look: [] });
    expect(list(event(own, layout("other", null, MAY, FOUR, { ...hall, joinedAt: APRIL })), "own", JUNE)).toMatchObject(quiet(SAYS_FOUR));
    const fresh = `Make a fresh pass from the plan that is for them. One made now comes from the plan approved on Tue 2 March: for another, ${COMPILE} on that one first.`;
    expect(list(event(own, layout("other", null, MAY, FOUR, { ...hall, joinedAt: JULY })), "own", JUNE)).toMatchObject({ rooms: null, look: [`${SAYS_FOUR} Their page says so, and to ask you. ${fresh}`] });
    const says = `${SAYS_FOUR} The venue has written other needs since that plan was approved.`;
    const changed = (savedAt: Date): Layout => layout("other", null, MAY, FOUR, { ...hall, written: needs({ nutFree: 5 }), savedAt });
    // Also where another plan was approved with those very needs before: the number has come back.
    const approved = layout("third", null, APRIL, needs({ nutFree: 5 }), hall);
    const third = "A newer plan, approved on Tue 6 April, says: 5 no nuts.";
    expect(list(event(own, changed(JULY)), "own", JUNE)).toMatchObject({ rooms: null, look: [`${says} Their page says so, and to ask you. ${TELL} ${fresh}`] });
    expect(list(event(own, changed(JULY), approved), "own", JUNE)).toMatchObject({ ...quiet(third), look: [`${says} Their page says so, and to ask you. ${TELL} ${fresh}`] });
    // A pass made after that ends it, whether or not a plan was approved with them.
    for (const savedAt of [APRIL, JUNE]) expect(list(event(own, changed(savedAt)), "own", JUNE)).toMatchObject(quiet(says));
    expect(list(event(own, changed(JUNE), approved), "own", JUNE)).toMatchObject(quiet(`${says} ${third}`));
    // The details went to five before the pass, and back to the four it was approved with after it.
    expect(list(event(own, layout("other", null, MAY, FOUR, { ...hall, savedAt: JULY })), "own", JUNE)).toMatchObject({ rooms: null, look: [`${SAYS_FOUR} Their page says so, and to ask you. ${fresh}`] });
  });

  it("gives the time where two plans of the room were approved on one day, and for the office alone their names", () => {
    const at = (time: string): Date => new Date(`2027-06-${time}:00.000Z`);
    const plans = event(layout("own", null, at("10T08:05"), TWO, hall), layout("drinks", null, at("10T13:30"), FOUR, hall), layout("late", null, at("10T23:30"), needs({ vegan: 1 }), hall));
    expect(beside(plans)).toBe("From the plan approved on Thu 10 June at 09:05.");
    expect(reads(plans).now).toBe("A newer plan, approved on Fri 11 June, says: 1 vegan. A newer plan, approved on Thu 10 June at 14:30, says: 4 no nuts.");
    expect(list(plans, "own").look.join(" ")).toContain("A newer plan, approved on Fri 11 June, says: 1 vegan. A newer plan, approved on Thu 10 June at 14:30 (\u201cThe plan called drinks\u201d), says: 4 no nuts.");
    expect(list(plans, "own").look.join(" ")).toContain("One made now comes from the plan approved on Thu 10 June at 09:05 (\u201cThe plan called own\u201d): for another,");
    expect(sheet(plans).line(dietaryLine(NUTS))).toContain("From the plan approved on Thu 10 June at 09:05.");
    expect(sheet(plans).look.join(" ")).toContain("at 14:30 (\u201cThe plan called drinks\u201d), says: 4 no nuts.");
  });

  it("counts the same plans in all three places, and names the four that changed last", () => {
    const day = (on: number): Date => new Date(`2027-04-${String(on).padStart(2, "0")}T10:00:00.000Z`);
    const earlier = (on: number, over: Parameters<typeof layout>[4] = {}): Layout => layout(`plan ${String(on)}`, null, day(on), needs({ vegan: on }), { ...hall, ...over });
    const plans = event(layout("own", null, MAY, TWO, hall), ...[2, 3, 4, 5, 6].map((on) => earlier(on)), earlier(1, { written: FOUR, savedAt: new Date("2027-05-05T10:00:00.000Z") }));
    const says = [6, 5, 4].map((on) => `An earlier plan, approved on ${day(on).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" })}, says: ${String(on)} vegan.`);
    // The first of April's was changed after the pass, so the second's and the third's are the two that are only counted.
    const changed = "An earlier plan, approved on Thu 1 April, says: 1 vegan. The venue has written other needs since that plan was approved.";
    const said = [...says, changed, "2 more plans of the room have other dietary needs."].join(" ");
    expect(beside(plans)).toBe(["From the plan approved on Tue 4 May.", said, "Ask the office whether they count for you too."].join(" "));
    expect(sheet(plans).look.join(" ")).toContain(said);
    expect(list(plans, "own", MAY)).toMatchObject({
      rooms: ["It gives the needs of one plan.", ...says, "2 more plans of the room have other dietary needs.", "Their page says so too, and to ask you."].join(" "),
      look: [`${changed} Their page says so, and to ask you. ${TELL} Make a fresh pass from the plan that is for them. One made now comes from the plan approved on Tue 4 May: for another, ${COMPILE} on that one first.`],
    });
    // A pass from before all six calls to the same four by name.
    expect(list(plans, "own").look.join(" ")).toContain(`${said} Their page says so, and to ask you.`);
  });

  it("has room for the longest words of eight plans, and more, in each place", () => {
    const most = (notes: string): Needs => needs({ vegetarian: 10_000, vegan: 10_000, glutenFree: 10_000, nutFree: 10_000, halal: 10_000, kosher: 10_000 }, notes);
    const [room, name] = ["R".repeat(100), "N".repeat(200)];
    // All of one day, so that the time and the name stand with each.
    const at = (minute: number): Date => new Date(`2027-09-29T1${String(Math.floor(minute / 60))}:${String(minute % 60).padStart(2, "0")}:00.000Z`);
    const others = [0, 1, 2, 3, 4, 5, 11, 12, 13, 14, 15, 16].map((minute) => layout(`other ${String(minute)}`, room, at(minute), most("a"), { ...hall, name, written: needs({ vegan: minute }, "b") }));
    const plans = event(layout("own", room, at(10), needs({ vegan: 9999 }), { ...hall, name }), ...others);
    const { detail, now } = reads(plans);
    const { rooms, look } = list(plans, "own", at(10));
    for (const text of [detail, now, rooms, ...look, ...sheet(plans).look]) if (text !== null) expect(SafeOpsTextSchema.safeParse(text).success, String(text.length)).toBe(true);
    expect(sheet(plans).look[0]?.match(/“N+…”/gu)).toHaveLength(8);
  });

  it("has room for everything that can be said at once", () => {
    const words = ["special instructions", "access notes"];
    const own = layout("own", null, MARCH, needs({ nutFree: 9 }), { ...hall, sheets: [{ id: "own", approvedAt: MARCH, needs: needs({ nutFree: 9 }), wordsElsewhere: words }], since: { needs: null, words } });
    const others = [layout("other", null, MAY, FOUR, { ...hall, written: TWO }), layout("third", null, new Date("2027-05-06T10:00:00.000Z"), needs({}), hall), layout("saloon", "Saloon", MAY)];
    for (const first of [{ ...own, onTheEvent: false }, { ...own, since: { needs: TWO, words } }]) {
      const { look } = dietaryForTheSheet(event(first, ...others), "own", 8, true);
      expect(SupplierPassEventLinesSchema.shape.dietary.safeParse({ look }).success).toBe(true);
      expect(look).toHaveLength(8);
    }
  });
});
