import { DEFAULT_EVENT_PHASE_TEMPLATE } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import {
  DAY_WITH_A_MEAL_SOURCE,
  DIETARY_LINE,
  DIETARY_NOTES_SOURCE,
  arrivalLine,
  dietaryLine,
  guestsLine,
  isMealPart,
  lineChange,
  lineOf,
  linesForPart,
  mealsLine,
  type DayPart,
  type EventLines,
} from "../services/supplier-pass-lines.js";

// The lines a supplier's pass takes from the event's own record. The routes
// that write and compare them are held against real PostgreSQL in
// supplier-pass-scope-postgres.test.ts.

const LONDON = "Europe/London";
/** A Saturday in June, two in the afternoon in Glasgow. */
const EVENT_START = new Date("2027-06-12T13:00:00.000Z");
const ARRIVAL_ID = "00000000-0000-4000-8000-000000000b01";

function numbers(expected: number, guaranteed: number | null = null) {
  return { guestCount: expected, headcountGuaranteed: guaranteed, headcountExpected: null, headcountSetFor: 150 };
}
function part(name: string, at: string | null, over: Partial<DayPart> = {}): DayPart {
  return { templateKey: null, name, startsAt: at === null ? null : new Date(at), guestCount: null, ...over };
}
const TEMPLATE: readonly DayPart[] = DEFAULT_EVENT_PHASE_TEMPLATE.map((entry) => part(entry.label, null, { templateKey: entry.key }));
function meals(parts: readonly DayPart[], over: Partial<Parameters<typeof mealsLine>[0]> = {}) {
  return mealsLine({ parts, event: numbers(120), eventStartsAt: EVENT_START, timeZone: LONDON, ...over });
}

describe("how many guests", () => {
  it("says which number it is, and that none is recorded where none is", () => {
    expect(guestsLine(numbers(0)).detail).toBe("The number of guests is not recorded yet. Ask the venue before you order.");
    expect(guestsLine(numbers(120)).detail).toBe("About 120 guests expected. The final number is not settled yet.");
    expect(guestsLine(numbers(120, 120)).detail).toBe("120 guests, guaranteed.");
    expect(guestsLine(numbers(134, 120)).detail).toBe("120 guests guaranteed, about 134 expected.");
    expect(guestsLine(numbers(0, 120)).detail).toBe("120 guests, guaranteed.");
    expect(guestsLine(numbers(1)).detail).toBe("About 1 guest expected. The final number is not settled yet.");
  });

  it("never gives what the room is laid for", () => {
    for (const event of [numbers(0), numbers(120), numbers(120, 100)]) expect(guestsLine(event).detail).not.toContain("150");
  });
});

describe("when they eat and drink", () => {
  it("knows a meal by the template's dinner or by its name, and nothing else", () => {
    for (const name of ["Wedding breakfast", "Drinks reception", "Buffet", "Canap\u00e9s in the Saloon", "Tea and coffee", "Lunch", "Cake"]) {
      expect(isMealPart({ templateKey: null, name }), name).toBe(true);
    }
    expect(isMealPart({ templateKey: "dinner", name: "Dinner" })).toBe(true);
    for (const name of ["Ceremony", "Speeches", "First dance", "Evening reception", "Dinner set-up", "Clear down after dinner", "Lunch turnaround", "Team meeting"]) {
      expect(isMealPart({ templateKey: null, name }), name).toBe(false);
    }
    for (const entry of DEFAULT_EVENT_PHASE_TEMPLATE) {
      expect(isMealPart({ templateKey: entry.key, name: entry.label }), entry.key).toBe(entry.key === "dinner");
    }
  });

  it("gives guests' arrival and each meal in the order they happen, on the venue's clock", () => {
    const line = meals([
      part("Dinner", "2027-06-12T17:30:00.000Z", { templateKey: "dinner", guestCount: 120 }),
      part("Arrival", "2027-06-12T13:30:00.000Z", { templateKey: "arrival" }),
      part("Ceremony", "2027-06-12T14:00:00.000Z", { templateKey: "ceremony" }),
      part("Drinks reception", "2027-06-12T15:00:00.000Z"),
      part("Evening buffet", null, { guestCount: 180 }),
      part("Room Flip", "2027-06-12T16:00:00.000Z", { templateKey: "room-flip" }),
    ]);
    expect(line.title).toBe("When they eat and drink");
    expect(line.detail.split("\n")).toEqual([
      "Guests arrive at 14:30.",
      "Drinks reception at 16:00.",
      "Dinner at 18:30.",
      "Evening buffet, for 180 guests: the time is not set yet.",
    ]);
  });

  it("gives the day where it is not the event's own, midnight's among them", () => {
    expect(meals([part("Late supper", "2027-06-12T23:15:00.000Z")]).detail).toBe("Late supper on Sunday 13 June at 00:15.");
    expect(meals([part("Lunch", "2027-06-12T11:00:00.000Z")], { eventStartsAt: null }).detail).toBe("Lunch on Saturday 12 June at 12:00.");
  });

  it("does not tell a caterer of a dinner that nobody has written down", () => {
    // Every new event starts with the template's parts, a dinner among them.
    expect(meals(TEMPLATE).detail).toBe("No meal times are recorded yet. Ask the venue.");
    expect(meals([]).detail).toBe("No meal times are recorded yet. Ask the venue.");
    // They start with the event's own number of guests, too.
    expect(meals(TEMPLATE.map((entry) => ({ ...entry, guestCount: 120 }))).detail).toBe("No meal times are recorded yet. Ask the venue.");
    expect(meals(TEMPLATE.map((entry) => ({ ...entry, guestCount: entry.templateKey === "dinner" ? 80 : 120 }))).detail)
      .toBe("Dinner, for 80 guests: the time is not set yet.");
    // Once somebody has worked on the day, the dinner left in it is meant.
    const worked = TEMPLATE.map((entry) => entry.templateKey === "ceremony" ? { ...entry, startsAt: EVENT_START } : entry);
    expect(meals(worked).detail).toBe("Dinner: the time is not set yet.");
  });

  it("lists every part with a time where none can be told to be a meal, and calls none of them one", () => {
    const line = meals([
      part("Arrival", "2027-06-12T13:00:00.000Z", { templateKey: "arrival" }),
      part("Awards", "2027-06-12T14:00:00.000Z"),
      part("Room Flip", "2027-06-12T15:00:00.000Z", { templateKey: "room-flip" }),
      part("Dancing", "2027-06-12T19:00:00.000Z", { templateKey: "dancing" }),
      part("Speeches", null, { templateKey: "speeches" }),
    ]);
    expect(line.title).toBe("The parts of the day");
    expect(line.detail.split("\n")).toEqual([
      "Guests arrive at 14:00.", "Awards at 15:00.", "Dancing at 20:00.", "Which of these is a meal is not recorded. Ask the venue.",
    ]);
  });

  it("keeps a part's name inside the rule on claims and to its length, and reads on in a zone no clock knows", () => {
    const line = meals([part(`Fire approved buffet ${"x".repeat(200)}`, "2027-06-12T17:00:00.000Z")], { timeZone: "Nowhere/Atall" });
    expect(line.detail).not.toMatch(/fire approved/iu);
    expect(line.detail).toContain("\u2026 at 18:00.");
  });
});

describe("when the supplier is due", () => {
  const due = { id: ARRIVAL_ID, arrivesAt: new Date("2027-06-12T13:30:00.000Z"), leavesBy: null, entrance: "the side door", room: "Grand Hall" };

  it("gives the time, the door, the room and when to be gone", () => {
    const line = arrivalLine({ ...due, leavesBy: new Date("2027-06-12T22:00:00.000Z") }, EVENT_START, LONDON);
    expect(line.arrivalWindow).toBe("14:30, the side door");
    expect(line.detail.split("\n")).toEqual(["Arrive at 14:30.", "Door: the side door.", "Room: Grand Hall.", "Leave by 23:00."]);
  });

  it("gives the day where it is not the event's, and says no door where none is recorded", () => {
    const line = arrivalLine({ ...due, arrivesAt: new Date("2027-06-11T15:00:00.000Z"), entrance: null, leavesBy: new Date("2027-06-13T00:30:00.000Z") }, EVENT_START, LONDON);
    expect(line.arrivalWindow).toBe("Friday 11 June, 16:00");
    expect(line.detail.split("\n")).toEqual(["Arrive on Friday 11 June at 16:00.", "Room: Grand Hall.", "Leave by 01:30 on Sunday 13 June."]);
  });

  it("leaves a long door to the detail where the column cannot hold it", () => {
    const line = arrivalLine({ ...due, arrivesAt: new Date("2027-06-09T15:00:00.000Z"), entrance: "d".repeat(100) }, EVENT_START, LONDON);
    expect(line.arrivalWindow).toBe("Wednesday 9 June, 16:00");
    expect(line.detail).toContain("d".repeat(100));
  });
});

describe("what the record says now", () => {
  const due = { id: ARRIVAL_ID, arrivesAt: new Date("2027-06-12T13:30:00.000Z"), leavesBy: null, entrance: "the side door", room: "Grand Hall" };
  function lines(over: { readonly guests?: number; readonly dinner?: string; readonly arrival?: Partial<typeof due> | null } = {}): EventLines {
    return {
      guests: guestsLine(numbers(over.guests ?? 120)),
      meals: meals([part("Dinner", over.dinner ?? "2027-06-12T17:30:00.000Z", { templateKey: "dinner" })]),
      dietary: null,
      dietaryAboveGuests: null,
      arrivals: over.arrival === null ? [] : [{ id: ARRIVAL_ID, supplierName: "Clyde Catering", category: null, line: arrivalLine({ ...due, ...over.arrival }, EVENT_START, LONDON) }],
    };
  }
  const written = lines();
  const items = [written.guests, written.meals, DIETARY_LINE, ...written.arrivals.map((arrival) => arrival.line)];
  const changes = (now: EventLines) => items.map((item) => lineChange(item, now)).filter((change) => change !== null).map((change) => [change.kind, change.now]);

  it("finds nothing where nothing moved, and each line on its own where it did", () => {
    expect(changes(lines())).toEqual([]);
    expect(changes(lines({ guests: 134 }))).toEqual([["guests", "About 134 guests expected. The final number is not settled yet."]]);
    expect(changes(lines({ dinner: "2027-06-12T18:00:00.000Z" }))).toEqual([["meals", "Dinner at 19:00."]]);
    expect(changes(lines({ arrival: { entrance: "the front door" } }))).toEqual([["arrival", "Arrive at 14:30.\nDoor: the front door.\nRoom: Grand Hall."]]);
    expect(changes(lines({ arrival: null }))).toEqual([["arrival", null]]);
  });

  it("says nothing of a line that only a release has worded otherwise", () => {
    expect(lineChange({ ...written.guests, detail: "120 people are expected." }, lines())).toBeNull();
  });

  it("knows its own lines, and takes no part of the plan for one", () => {
    expect(items.map((item) => lineOf(item.sourceRef)?.kind)).toEqual(["guests", "meals", "dietary", "arrival"]);
    expect(lineOf(items[3]?.sourceRef ?? null)?.arrivalId).toBe(ARRIVAL_ID);
    for (const source of [null, "", "snapshot", "snapshot.totals", DIETARY_NOTES_SOURCE, DAY_WITH_A_MEAL_SOURCE, "event.guests#nothex"]) {
      expect(lineOf(source), String(source)).toBeNull();
    }
  });

  it("brings the lines to a catering part alone, and the dietary line only where the plan has such notes", () => {
    const kinds = (category: string, sourceRef: string | null) => linesForPart({ category, sourceRef }, written)?.lines.map((line) => line.kind) ?? null;
    expect(kinds("catering", DIETARY_NOTES_SOURCE)).toEqual(["guests", "meals", "dietary"]);
    expect(kinds("Catering", DAY_WITH_A_MEAL_SOURCE)).toEqual(["guests", "meals"]);
    for (const other of ["florist", "music", "logistics", "technical", "decor", "operations"]) expect(kinds(other, DIETARY_NOTES_SOURCE), other).toBeNull();
    // A part that somebody wrote for the caterer keeps its own words.
    expect(linesForPart({ category: "catering", sourceRef: null }, written)?.inPlaceOfItsWords).toBe(false);
  });

  const COUNTS = { vegetarian: 6, vegan: 0, glutenFree: 0, nutFree: 2, halal: 0, kosher: 0 };
  const needs = (over: Partial<typeof COUNTS> = {}, notes = false) => dietaryLine({ counts: { ...COUNTS, ...over }, notes });
  const told = (item: Parameters<typeof lineChange>[0], dietary: EventLines["dietary"]) => lineChange(item, { ...lines(), dietary })?.now ?? null;

  it("marks how many need what by the facts, and says in the open whether there are notes", () => {
    // As it stands on passes that are out. A mark that took in the words would tell every one of them of a change of wording.
    expect(needs().sourceRef).toBe("plan.dietary.counts#2fbcfaef8b555505");
    expect(needs({}, true).sourceRef).toBe("plan.dietary.counts+notes#2405903fa592a8aa");
    for (const line of [needs(), needs({}, true)]) expect(lineOf(line.sourceRef)).toMatchObject({ kind: "dietary", arrivalId: null });
    const marks = [needs(), needs({}, true), ...(["vegetarian", "vegan", "glutenFree", "nutFree", "halal", "kosher"] as const).map((need) => needs({ [need]: 9 }))].map((line) => lineOf(line.sourceRef)?.mark);
    expect(new Set(marks).size).toBe(marks.length);
    // Told by the facts alone: a release that words the line otherwise moves nothing.
    expect(told({ ...needs(), detail: "Six guests are vegetarian." }, needs())).toBeNull();
  });

  it("is a part of the plan to an API from before the numbers, which would say of a line that it knew that the record no longer has it", () => {
    const before = /^(?:event\.(guests|meals)|(plan\.dietary)|day_board\.arrival:([0-9a-f-]{36}))(?:#([0-9a-f]{16}))?$/u;
    expect(before.test(DIETARY_LINE.sourceRef)).toBe(true);
    for (const line of [needs(), needs({}, true)]) expect(before.test(line.sourceRef)).toBe(false);
  });

  it("says what the plan's numbers are now, and nothing where there is no plan to go by", () => {
    expect(told(needs(), needs())).toBeNull();
    expect(told(needs(), null)).toBeNull();
    expect(told(needs(), needs({ vegetarian: 7, nutFree: 0 }))).toBe("7 vegetarian");
    expect(told(needs(), needs({ vegetarian: 0, nutFree: 0 }))).toBe("No dietary needs are recorded in this plan. Ask the venue whether there are any.");
    expect(told(needs({}, true), needs())).toBe(needs().detail);
  });

  it("tells a pass from before the numbers of them, but not of notes alone, which is what it says already", () => {
    expect(told(DIETARY_LINE, needs())).toBe(needs().detail);
    expect(told(DIETARY_LINE, needs({}, true))).toBe(needs({}, true).detail);
    expect(told(DIETARY_LINE, needs({ vegetarian: 0, nutFree: 0 }, true))).toBeNull();
    expect(told(DIETARY_LINE, needs({ vegetarian: 0, nutFree: 0 }))).toBe("No dietary needs are recorded in this plan. Ask the venue whether there are any.");
    expect(told(DIETARY_LINE, null)).toBeNull();
  });

  it("brings the numbers to every catering part, whichever way it came to be on the plan, and to no other", () => {
    const brought = (category: string, sourceRef: string | null) => linesForPart({ category, sourceRef }, { ...written, dietary: needs() })?.lines.filter((line) => line.kind === "dietary") ?? null;
    for (const source of [DIETARY_NOTES_SOURCE, DAY_WITH_A_MEAL_SOURCE, null]) {
      expect(brought(" Catering ", source), String(source)).toEqual([needs()]);
      // In place of the compiler's words alone: what somebody wrote for the kitchen stands, with the numbers after it.
      expect(linesForPart({ category: "catering", sourceRef: source }, { ...written, dietary: needs() })?.inPlaceOfItsWords, String(source)).toBe(source !== null);
      for (const other of ["florist", "music", "photography", "logistics", "operations"]) expect(brought(other, source), other).toBeNull();
    }
  });
});
