import { describe, expect, it } from "vitest";
import {
  NUMBER_DEPARTMENTS_MAX, NumbersToldStandingSchema, SaveNumbersToldSchema, SayTheyKnowSchema, departmentKey, knowsNumbers, namedTwice, numbersChasedUntil, stillToTell,
} from "../numbers-seen.js";
import type { EventNumbers } from "../event-numbers.js";

// ---------------------------------------------------------------------------
// Who knows an event's guest numbers (T-1160): the rules that the API and the
// pages share. A department is a name, and what it knows is what it was last
// told of all three numbers.
// ---------------------------------------------------------------------------

const numbers = (expected: number | null, guaranteed: number | null = null, setFor: number | null = null): EventNumbers =>
  ({ headcountExpected: expected, headcountGuaranteed: guaranteed, headcountSetFor: setFor });
const save = (departments: readonly unknown[]) => SaveNumbersToldSchema.safeParse({ rule: { departments }, seen: 0 });

describe("the departments a venue tells", () => {
  it("are names with single spaces, in the venue's order", () => {
    expect(save(["  Front  of\thouse ", "Kitchen"]).data?.rule?.departments).toEqual(["Front of house", "Kitchen"]);
    expect(SaveNumbersToldSchema.parse({ rule: null, seen: 3 })).toEqual({ rule: null, seen: 3 });
  });

  it.each<[what: string, departments: readonly unknown[]]>([
    ["none", []],
    ["a blank one", ["Kitchen", " "]],
    ["one that is too long", ["K".repeat(41)]],
    ["one twice", ["Kitchen", " kitchen "]],
    ["one that cannot be kept", ["Kit\u0000chen"]],
    ["more than the list holds", Array.from({ length: NUMBER_DEPARTMENTS_MAX + 1 }, (_, at) => `Department ${String(at)}`)],
  ])("are refused with %s", (_what, departments) => {
    expect(save(departments).success).toBe(false);
  });

  it("are one in any case and spacing, and named once each where they stand twice", () => {
    expect(departmentKey(" FRONT  of House")).toBe("front of house");
    expect(namedTwice(["Kitchen", "Bar", "KITCHEN", "kitchen "])).toHaveLength(1);
    expect(namedTwice(["Kitchen", "Bar"])).toEqual([]);
  });

  it("are read with who set them, and as none before anybody did", () => {
    const none = { rule: null, revision: 0, changedBy: null, changedAt: null };
    expect(NumbersToldStandingSchema.parse(none)).toEqual(none);
  });
});

describe("what a department knows", () => {
  it.each<[what: string, last: EventNumbers | null, now: EventNumbers, knows: boolean]>([
    ["nothing before it was told", null, numbers(120), false],
    ["the number it was told", numbers(120), numbers(120), true],
    ["not another", numbers(120), numbers(130), false],
    ["not the same with the guaranteed one changed", numbers(120, 100), numbers(120, 110), false],
    ["not the same with one given since", numbers(120), numbers(120, null, 130), false],
    ["not the same with one taken away", numbers(120, 100), numbers(120), false],
  ])("is %s", (_what, last, now, knows) => {
    expect(knowsNumbers(last, now)).toBe(knows);
    expect(stillToTell([{ name: "Kitchen", last }], now)).toEqual(knows ? [] : ["Kitchen"]);
  });

  it("is also that there is no number any more: whoever was told one has it to hear, and nobody else", () => {
    const all = [{ name: "Kitchen", last: null }, { name: "Bar", last: numbers(120) }, { name: "Cleaning", last: numbers(null) }];
    expect([numbers(null), numbers(120), numbers(130)].map((stand) => stillToTell(all, stand)))
      .toEqual([["Bar"], ["Kitchen", "Cleaning"], ["Kitchen", "Bar", "Cleaning"]]);
    expect(SayTheyKnowSchema.safeParse({ department: "Kitchen", numbers: numbers(null), over: null }).success).toBe(true);
  });

  it("is said of a number the database holds, and of all three", () => {
    const said = (one: unknown): boolean => SayTheyKnowSchema.safeParse({ department: "Kitchen", numbers: one, over: null }).success;
    expect([said(numbers(120)), said(numbers(2_147_483_647)), said(numbers(2_147_483_648)), said(numbers(0)), said(numbers(1.5))]).toEqual([true, true, false, false, false]);
    expect(said({ headcountExpected: 120 })).toBe(false);
    expect(said({ ...numbers(120), guestCount: 120 })).toBe(false);
  });

  it("is said over the word that stood on the page, or over none, and never without saying which", () => {
    const said = (over: Record<string, unknown>): boolean => SayTheyKnowSchema.safeParse({ department: "Kitchen", numbers: numbers(120), ...over }).success;
    expect([said({ over: "00000000-0000-4000-8000-0000000000b1" }), said({ over: null }), said({ over: "the last one" }), said({})]).toEqual([true, true, false, false]);
  });
});

describe("the days that are looked ahead", () => {
  it.each<[what: string, now: string, until: string]>([
    ["end with the seventh after today, on the venue's clock", "2027-01-15T23:30:00.000Z", "2027-01-23T00:00:00.000Z"],
    ["count from the venue's today, an hour ahead of ours in summer", "2027-06-01T23:30:00.000Z", "2027-06-09T23:00:00.000Z"],
    ["keep the midnight where the clock goes forward between", "2027-03-25T12:00:00.000Z", "2027-04-01T23:00:00.000Z"],
    ["and where it goes back", "2027-10-28T12:00:00.000Z", "2027-11-05T00:00:00.000Z"],
  ])("%s", (_what, now, until) => {
    expect(new Date(numbersChasedUntil(Date.parse(now), "Europe/London")).toISOString()).toBe(until);
  });
});
