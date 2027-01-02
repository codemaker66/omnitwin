import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractDocumentSchema, contractDocumentDigest, sameContractContent, type ContractDocument } from "../contracts.js";
import { ProposalVersionPayloadSchema, proposalVersionPayloadDigest, type ProposalVersionPayload } from "../proposal.js";
import { ClientPaymentsSchema, DeskDepositSchema, ProposalPaymentsSchema } from "../payments.js";
import {
  ScheduleRefusalSchema, ScheduleSchema, agreedSchedule, dueNow, firstIsDeposit, scheduleAsItStands, scheduleOf, schedulePartNames, scheduleRefusalWords, standingOf,
  type Schedule, type ScheduleDue, type SchedulePart, type ScheduleRefusal, type ScheduleShare, type StandsOn,
} from "../schedule.js";
import { paymentCases } from "../schedule-cases.js";
import { quoteMoney } from "../vat.js";

// ---------------------------------------------------------------------------
// When a quote is to be paid: the sums, the days, the names, and what a stored
// version or agreement that says it is held to. One that says nothing keeps the
// hash it has. Prices and people are made up.
// ---------------------------------------------------------------------------

const TODAY = "2027-02-01";
const THE_DAY = "2027-06-05";
const REST: ScheduleShare = { of: "rest" };
const YES: ScheduleDue = { on: "acceptance" };
const percent = (basisPoints: number): ScheduleShare => ({ of: "percent", basisPoints });
const pounds = (amountMinor: number): ScheduleShare => ({ of: "amount", amountMinor });
const before = (days: number): ScheduleDue => ({ on: "before_event", days });
const after = (days: number): ScheduleDue => ({ on: "after_event", days });
const on = (date: string): ScheduleDue => ({ on: "date", date });
type Terms = readonly { readonly share: ScheduleShare; readonly due: ScheduleDue }[];
const terms = (...rows: readonly (readonly [ScheduleShare, ScheduleDue])[]): Terms => rows.map(([share, due]) => ({ share, due }));

/** A quarter on acceptance, half 60 days before, the rest 14 days before. */
const THREE = terms([percent(2500), YES], [percent(5000), before(60)], [REST, before(14)]);

function worked(rows: Terms, totalMinor: number, eventDate: string | null = THE_DAY, today = TODAY): readonly SchedulePart[] {
  const result = scheduleOf(rows, totalMinor, eventDate, today);
  if (!result.ok) throw new Error(`refused at ${String(result.at)}: ${result.refusal}`);
  return result.parts;
}
const amounts = (parts: readonly SchedulePart[]): readonly number[] => parts.map(({ amountMinor }) => amountMinor);
const days = (parts: readonly SchedulePart[]): readonly (string | null)[] => parts.map(({ dueOn }) => dueOn);
const sum = (parts: readonly SchedulePart[]): number => amounts(parts).reduce((a, b) => a + b, 0);

afterEach(() => { vi.unstubAllEnvs(); });

describe("what each payment comes to", () => {
  it.each([
    ["£12,889.80 in a quarter, a half and the rest", 1_288_980, THREE, [322_245, 644_490, 322_245]],
    ["£1,330.00 in a quarter and the rest", 133_000, terms([percent(2500), YES], [REST, before(14)]), [33_250, 99_750]],
    ["£100.01 in two parts of 33.33% and the rest: the odd pence are in the last", 10_001, terms([percent(3333), YES], [percent(3333), before(60)], [REST, before(14)]), [3_333, 3_333, 3_335]],
    ["an amount in pounds and the rest", 1_288_980, terms([pounds(50_000), YES], [REST, before(14)]), [50_000, 1_238_980]],
    ["one part alone, which is all of it", 1_288_980, terms([REST, after(14)]), [1_288_980]],
    // Half a penny goes up, also where a fraction of it would be a hair below.
    ["5% of £100.50, which is £5.025", 10_050, terms([percent(500), YES], [REST, before(14)]), [503, 9_547]],
    ["9% of £2.50, which is 22 and a half pence", 250, terms([percent(900), YES], [REST, before(14)]), [23, 227]],
    ["99.99% of a million pounds", 100_000_000, terms([percent(9999), YES], [REST, before(14)]), [99_990_000, 10_000]],
  ] as const)("%s", (_what, total, rows, expected) => {
    expect(amounts(worked(rows, total))).toEqual(expected);
  });

  it("comes to the total to the penny in 20,000 made-up schedules, each percentage of the whole of it", () => {
    // The same numbers on every run.
    let seed = 20_270_605;
    const next = (below: number): number => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
      return Math.floor((seed / 2 ** 32) * below);
    };
    let kept = 0;
    const wrong: unknown[] = [];
    const refused = new Map<ScheduleRefusal, number>();
    for (let made = 0; made < 20_000; made += 1) {
      const totalMinor = 1 + next(10 ** (2 + next(7)));
      const rows = Array.from({ length: next(6) }, (_, index): Terms[number] => ({
        share: next(3) === 0 ? pounds(1 + next(Math.ceil(totalMinor / 2))) : percent(1 + next(4_000)),
        due: index === 0 ? YES : before(400 - 50 * index),
      }));
      const result = scheduleOf([...rows, { share: REST, due: before(14) }], totalMinor, THE_DAY, TODAY);
      if (!result.ok) {
        refused.set(result.refusal, (refused.get(result.refusal) ?? 0) + 1);
        continue;
      }
      kept += 1;
      const right = result.parts.every(({ share, amountMinor }) => amountMinor > 0
        && (share.of !== "percent" || BigInt(amountMinor) === (BigInt(totalMinor) * BigInt(share.basisPoints) + 5_000n) / 10_000n)
        && (share.of !== "amount" || amountMinor === share.amountMinor));
      if (!right || sum(result.parts) !== totalMinor || !ScheduleSchema.safeParse({ parts: result.parts }).success) wrong.push({ totalMinor, parts: result.parts });
    }
    expect(wrong.slice(0, 3)).toEqual([]);
    // Neither half is empty: a sum that refused them all would prove nothing.
    expect(kept).toBeGreaterThan(10_000);
    expect([...refused.keys()].sort()).toEqual(["nothing", "nothing_left", "over_total"]);
  });
});

describe("the day of each payment", () => {
  it("is counted from the event, and nothing is said of the day of a yes nobody has given", () => {
    expect(days(worked(THREE, 1_288_980))).toEqual([null, "2027-04-06", "2027-05-22"]);
    expect(days(worked(terms([percent(2500), before(0)], [REST, after(14)]), 1_288_980))).toEqual([THE_DAY, "2027-06-19"]);
    expect(days(worked(terms([percent(2500), on("2027-03-31")], [REST, before(14)]), 1_288_980))).toEqual(["2027-03-31", "2027-05-22"]);
  });

  it.each(["Europe/London", "America/New_York", "Pacific/Auckland", "UTC"])("is the calendar's, over a change of the clocks and a leap day, on a computer set to %s", (zone) => {
    vi.stubEnv("TZ", zone);
    const only = (due: ScheduleDue, eventDate: string): string | null | undefined => worked(terms([REST, due]), 100, eventDate, "2020-01-01")[0]?.dueOn;
    expect(only(before(60), "2027-04-30")).toBe("2027-03-01");
    expect(only(after(2), "2028-02-28")).toBe("2028-03-01");
    expect(only(after(2), "2027-02-27")).toBe("2027-03-01");
    expect(only(before(1), "2027-03-28")).toBe("2027-03-27");
    expect(only(after(1), "2027-10-30")).toBe("2027-10-31");
    expect(only(after(1), "2027-10-31")).toBe("2027-11-01");
    expect(only(before(366), "2028-12-31")).toBe("2027-12-31");
    expect(only(before(730), "2027-06-05")).toBe("2025-06-05");
  });

  it("is not known while the event has none, or has one that is in no calendar", () => {
    expect(days(worked(THREE, 1_288_980, null))).toEqual([null, null, null]);
    expect(days(worked(THREE, 1_288_980, "2027-02-30"))).toEqual([null, null, null]);
    expect(days(worked(terms([REST, before(730)]), 100, "0001-01-05"))).toEqual([null]);
    expect(days(worked(terms([percent(2500), on("2027-03-31")], [REST, after(14)]), 1_288_980, null))).toEqual(["2027-03-31", null]);
  });

  it("may have passed where it is counted from the event: it stays as it was worked out", () => {
    expect(days(worked(THREE, 1_288_980, THE_DAY, "2027-05-01"))).toEqual([null, "2027-04-06", "2027-05-22"]);
  });
});

it("is worked out as by hand in a thousand made-up quotes, with their VAT in them or on top", () => {
  const cases = paymentCases(1_000);
  // Of every kind, or the thousand prove less than they say.
  const kinds = new Set(cases.flatMap(({ basis, eventDay, today, parts }) => [
    basis, `${String(parts.length)} parts`, eventDay === null ? "no day" : "a day", ...parts.flatMap(({ share, due, dueOn }) => [share.of, due.on, ...(dueOn !== null && dueOn < today ? ["passed"] : [])]),
  ]));
  expect([...kinds].sort()).toEqual(["1 parts", "2 parts", "3 parts", "4 parts", "5 parts", "6 parts", "a day", "acceptance", "added", "after_event", "amount", "before_event", "date", "included", "no day", "passed", "percent", "rest"]);
  for (const { basis, lines, eventDay, today, terms: rows, totalMinor, parts } of cases) {
    const money = quoteMoney(basis, lines.map(({ quantity, unitAmountMinor, treatment }) => ({ lineTotalMinor: quantity * unitAmountMinor, treatment })), today);
    expect(money.totalMinor).toBe(totalMinor);
    expect(scheduleOf(rows, money.totalMinor, eventDay, today)).toEqual({ ok: true, parts });
  }
});

describe("what cannot be a schedule", () => {
  const refusal = (rows: Terms, totalMinor = 1_288_980, eventDate: string | null = THE_DAY): unknown => {
    const result = scheduleOf(rows, totalMinor, eventDate, TODAY);
    return result.ok ? "none" : [result.at, result.refusal];
  };

  it("names the first part that cannot be, counted from nought, and why", () => {
    expect(refusal(THREE)).toBe("none");
    expect(refusal(THREE, 0)).toEqual([0, "no_total"]);
    // A quarter of a penny.
    expect(refusal(terms([percent(2500), YES], [REST, before(14)]), 1)).toEqual([0, "nothing"]);
    expect(refusal(terms([percent(5000), YES], [percent(10), before(60)], [REST, before(14)]), 100)).toEqual([1, "nothing"]);
    expect(refusal(terms([pounds(500_000), YES], [pounds(800_000), before(60)], [REST, before(14)]))).toEqual([1, "over_total"]);
    expect(refusal(terms([percent(5000), YES], [percent(5000), before(60)], [REST, before(14)]))).toEqual([2, "nothing_left"]);
    expect(refusal(terms(...Array.from({ length: 6 }, (): [ScheduleShare, ScheduleDue] => [percent(500), before(30)]), [REST, before(14)]))).toEqual([6, "too_many"]);
    expect(refusal(terms(...Array.from({ length: 5 }, (): [ScheduleShare, ScheduleDue] => [percent(500), before(30)]), [REST, before(14)]))).toBe("none");
  });

  it("refuses a day before one above it, by the calendar or by the event without its day", () => {
    expect(refusal(terms([percent(2500), YES], [percent(5000), before(14)], [REST, before(60)]))).toEqual([2, "out_of_order"]);
    expect(refusal(terms([percent(2500), YES], [percent(5000), before(14)], [REST, before(60)]), 1_288_980, null)).toEqual([2, "out_of_order"]);
    expect(refusal(terms([percent(2500), after(1)], [REST, before(0)]), 1_288_980, null)).toEqual([1, "out_of_order"]);
    expect(refusal(terms([percent(2500), on("2027-05-23")], [REST, before(14)]))).toEqual([1, "out_of_order"]);
    // The day above the one above it counts too.
    expect(refusal(terms([percent(10), on("2027-05-23")], [percent(10), before(3)], [REST, on("2027-05-22")]), 1_288_980, null)).toEqual([2, "out_of_order"]);
    // The same day twice is in order, and so are two that nobody can compare.
    expect(refusal(terms([percent(2500), on("2027-05-22")], [REST, before(14)]))).toBe("none");
    expect(refusal(terms([percent(2500), on("2027-05-23")], [REST, before(14)]), 1_288_980, null)).toBe("none");
  });

  it("refuses a day somebody typed that has passed, and not today", () => {
    expect(refusal(terms([percent(2500), YES], [REST, on("2027-01-31")]))).toEqual([1, "day_passed"]);
    expect(refusal(terms([percent(2500), YES], [REST, on(TODAY)]))).toBe("none");
  });

  it("is said beside the payment, with what the quote and the payments come to where that is what is wrong", () => {
    const said = (which: ScheduleRefusal, rows: Terms, totalMinor = 1_288_980): string => scheduleRefusalWords(which, rows, totalMinor);
    // Every payment before the last, whichever of them went past the total.
    expect(said("over_total", terms([pounds(500_000), YES], [pounds(800_000), before(60)], [REST, before(14)]))).toBe("These payments come to £13,000.00, more than the quote’s £12,889.80.");
    expect(said("over_total", terms([percent(2_500), YES], [pounds(1_000_000), before(60)], [REST, before(14)]))).toBe("These payments come to £13,222.45, more than the quote’s £12,889.80.");
    expect(said("nothing_left", terms([percent(5_000), YES], [percent(5_000), before(60)], [REST, before(14)]))).toBe("These payments already come to the whole £12,889.80, so nothing is left for the last one.");
    const rest = Object.fromEntries(ScheduleRefusalSchema.options.filter((one) => one !== "over_total" && one !== "nothing_left").map((one) => [one, said(one, THREE)]));
    expect(rest).toEqual({
      no_total: "A quote that comes to nothing has no payments.", nothing: "This payment comes to nothing.", out_of_order: "This payment is due before the one above it.",
      day_passed: "That day has passed.", too_many: "A quote can have six payments at most.",
    });
  });

  it("is never made of parts in the wrong places, which no page offers", () => {
    for (const wrong of [terms(), terms([percent(2500), YES]), terms([REST, YES], [REST, before(14)]), terms([percent(2500), YES], [REST, YES])]) {
      expect(() => scheduleOf(wrong, 100, THE_DAY, TODAY)).toThrow(RangeError);
    }
  });
});

describe("what a payment is called", () => {
  const names = (...dues: readonly ScheduleDue[]): readonly string[] => schedulePartNames(dues.map((due) => ({ due })));

  it("comes from its place, and a first one is a deposit only where it is due on acceptance", () => {
    expect(names(YES)).toEqual(["Payment in full"]);
    expect(names(after(14))).toEqual(["Payment in full"]);
    expect(names(YES, before(14))).toEqual(["Deposit", "Balance"]);
    expect(names(before(60), before(14))).toEqual(["First payment", "Balance"]);
    expect(names(YES, before(90), before(60), before(30), before(14), after(14)))
      .toEqual(["Deposit", "Second payment", "Third payment", "Fourth payment", "Fifth payment", "Balance"]);
  });
});

describe("the days as things stand", () => {
  const kept: Schedule = { parts: [...worked(THREE, 1_288_980)] };
  const without: Schedule = { parts: [...worked(THREE, 1_288_980, null)] };
  const now = (of: Schedule, eventDate: string | null): readonly (string | null)[] => days(scheduleAsItStands(of, eventDate).parts);

  it("are counted from the event's day where none was kept, and are gone again when it is", () => {
    expect(now(without, THE_DAY)).toEqual([null, "2027-04-06", "2027-05-22"]);
    expect(now(without, "2027-09-18")).toEqual([null, "2027-07-20", "2027-09-04"]);
    expect(now(without, null)).toEqual([null, null, null]);
    // Counted by the rule that a save counts by, to the last part.
    expect(scheduleAsItStands(without, THE_DAY)).toEqual(kept);
  });

  it("stay where they were kept when the event moves or loses its day, and give the event's own day as its own", () => {
    for (const eventDate of [THE_DAY, "2027-09-18", null]) expect(now(kept, eventDate)).toEqual([null, "2027-04-06", "2027-05-22"]);
    const around: Schedule = { parts: [...worked(terms([percent(2500), before(0)], [REST, after(14)]), 100, null)] };
    expect(now(around, THE_DAY)).toEqual([THE_DAY, "2027-06-19"]);
  });

  it("are for whoever reads them: what was stored is left as it is", () => {
    const stored = structuredClone(without);
    scheduleAsItStands(stored, THE_DAY);
    expect(stored).toEqual(without);
    expect(now(stored, "not a day")).toEqual([null, null, null]);
  });
});

describe("what was agreed, once accepted", () => {
  const schedule: Schedule = { parts: [...worked(THREE, 1_288_980)] };
  const from = (acceptedOn: string, of: Schedule = schedule, eventDate: string | null = THE_DAY): readonly (string | null)[] =>
    agreedSchedule({ schedule: of }, acceptedOn, eventDate).map(({ countsFrom }) => countsFrom);

  it("is each payment by its name, its amount and the day it counts from", () => {
    expect(agreedSchedule({ schedule }, "2027-03-03", THE_DAY)).toEqual([
      { name: "Deposit", amountMinor: 322_245, countsFrom: "2027-03-03" },
      { name: "Second payment", amountMinor: 644_490, countsFrom: "2027-04-06" },
      { name: "Balance", amountMinor: 322_245, countsFrom: "2027-05-22" },
    ]);
    expect(agreedSchedule({}, "2027-03-03", THE_DAY)).toEqual([]);
  });

  it("counts a day that had passed by the yes from the yes, and one that was that very day from itself", () => {
    expect(from("2027-04-05")).toEqual(["2027-04-05", "2027-04-06", "2027-05-22"]);
    expect(from("2027-04-06")).toEqual(["2027-04-06", "2027-04-06", "2027-05-22"]);
    expect(from("2027-04-07")).toEqual(["2027-04-07", "2027-04-07", "2027-05-22"]);
    expect(from("2027-05-30")).toEqual(["2027-05-30", "2027-05-30", "2027-05-30"]);
  });

  it("keeps the days agreed when the event moves, and follows the event only where none was", () => {
    expect(from("2027-03-03", schedule, "2027-09-18")).toEqual(["2027-03-03", "2027-04-06", "2027-05-22"]);
    const without: Schedule = { parts: [...worked(THREE, 1_288_980, null)] };
    expect(from("2027-03-03", without, null)).toEqual(["2027-03-03", null, null]);
    expect(from("2027-03-03", without, "2027-09-18")).toEqual(["2027-03-03", "2027-07-20", "2027-09-04"]);
    // The event got its day, and 60 days before it is already past the yes.
    expect(from("2027-03-03", without, "2027-04-10")).toEqual(["2027-03-03", "2027-03-03", "2027-03-27"]);
  });
});

// --- What of it is on record -------------------------------------------------

describe("what of it is on record", () => {
  const schedule: Schedule = { parts: [...worked(THREE, 1_288_980)] };
  /** The same, accepted while the event had no day. */
  const without: Schedule = { parts: [...worked(THREE, 1_288_980, null)] };
  const facts: StandsOn = { heldMinor: 0, recordedOn: "2027-03-03", eventDay: THE_DAY, today: "2027-04-20", goingAhead: true };
  const stand = (over: Partial<StandsOn> = {}, of: Schedule = schedule) => standingOf(of, { ...facts, ...over });
  const held = (heldMinor: number): readonly (readonly [number, string])[] => stand({ heldMinor }).parts.map((part) => [part.heldMinor, part.state]);
  const states = (over: Parameters<typeof stand>[0], of?: Schedule): readonly string[] => stand(over, of).parts.map(({ state }) => state);

  it("fills the payments from the first, and says what is over", () => {
    expect(held(0)).toEqual([[0, "due"], [0, "due"], [0, "later"]]);
    expect(held(322_244)).toEqual([[322_244, "due"], [0, "due"], [0, "later"]]);
    expect(held(322_245)).toEqual([[322_245, "paid"], [0, "due"], [0, "later"]]);
    expect(held(500_000)).toEqual([[322_245, "paid"], [177_755, "due"], [0, "later"]]);
    expect(held(1_288_980)).toEqual([[322_245, "paid"], [644_490, "paid"], [322_245, "paid"]]);
    expect(stand({ heldMinor: 1_300_000 })).toMatchObject({ totalMinor: 1_288_980, heldMinor: 1_300_000, overMinor: 11_020 });
    // Money given back opens the last that was filled again.
    expect(held(1_300_000 - 11_020 - 322_245)).toEqual([[322_245, "paid"], [644_490, "paid"], [0, "later"]]);
    expect(stand({ heldMinor: -5 })).toMatchObject({ heldMinor: 0, overMinor: 0 });
  });

  it("says each payment by its name, what its day counts from and the day", () => {
    expect(stand({ heldMinor: 500_000 }).parts).toEqual([
      { name: "Deposit", amountMinor: 322_245, heldMinor: 322_245, on: "acceptance", days: null, dueOn: "2027-03-03", dayKept: true, state: "paid" },
      { name: "Second payment", amountMinor: 644_490, heldMinor: 177_755, on: "before_event", days: 60, dueOn: "2027-04-06", dayKept: true, state: "due" },
      { name: "Balance", amountMinor: 322_245, heldMinor: 0, on: "before_event", days: 14, dueOn: "2027-05-22", dayKept: true, state: "later" },
    ]);
  });

  it("is due from its own day, and still to come the day before", () => {
    expect(states({ today: "2027-04-05" })).toEqual(["due", "later", "later"]);
    expect(states({ today: "2027-04-06" })).toEqual(["due", "due", "later"]);
    expect(states({ today: "2027-05-22" })).toEqual(["due", "due", "due"]);
    expect(states({ today: "2027-03-03" })).toEqual(["due", "later", "later"]);
  });

  it("is due from the day the acceptance went on record where its own had passed by then, and one still to come keeps its day", () => {
    // Said yes by telephone on 1 April, written down on the 10th: what was due on the 6th is due that day, and nobody was late.
    const onThe = (today: string): readonly unknown[] => stand({ recordedOn: "2027-04-10", today }).parts.map(({ dueOn, state }) => [dueOn, state]);
    expect(onThe("2027-04-10")).toEqual([["2027-04-10", "due"], ["2027-04-10", "due"], ["2027-05-22", "later"]]);
    expect(onThe("2027-04-11")).toEqual(onThe("2027-04-10"));
    expect(dueNow(stand({ recordedOn: "2027-04-10", today: "2027-04-11", heldMinor: 322_245 }).parts)).toEqual({ minor: 644_490, day: "2027-04-10", sinceMinor: 644_490 });
  });

  it("is due on acceptance then, and its own day is not named", () => {
    const [, second, last] = stand({ recordedOn: "2027-04-07" }).parts;
    expect(second).toMatchObject({ on: "acceptance", days: null, dueOn: "2027-04-07", dayKept: true, state: "due" });
    expect(last).toMatchObject({ on: "before_event", days: 14, dueOn: "2027-05-22" });
    expect(stand({ recordedOn: "2027-04-06" }).parts[1]).toMatchObject({ on: "before_event", dueOn: "2027-04-06" });
  });

  it("counts one accepted without a day from the event's day as it is now, and says that it was not agreed", () => {
    expect(states({ eventDay: null }, without)).toEqual(["due", "no_day", "no_day"]);
    expect(stand({}, without).parts.map(({ dueOn, dayKept }) => [dueOn, dayKept])).toEqual([["2027-03-03", true], ["2027-04-06", false], ["2027-05-22", false]]);
    // The event moves: only what was kept without a day moves with it.
    expect(stand({ eventDay: "2027-06-12" }, without).parts[1]?.dueOn).toBe("2027-04-13");
    expect(stand({ eventDay: "2027-06-12" }).parts[1]?.dueOn).toBe("2027-04-06");
  });

  it("counts no payment from before the acceptance went on record, and still says that its day was not agreed", () => {
    // The event got its day late: sixty days before it was past already as they accepted, on 3 March.
    const late = { eventDay: "2027-04-28", today: "2027-04-02" };
    expect(stand(late, without).parts.map(({ on, days, dueOn, dayKept, state }) => [on, days, dueOn, dayKept, state])).toEqual([
      ["acceptance", null, "2027-03-03", true, "due"], ["before_event", 60, "2027-03-03", false, "due"], ["before_event", 14, "2027-04-14", false, "later"],
    ]);
    expect(dueNow(stand({ ...late, heldMinor: 322_245 }, without).parts)).toEqual({ minor: 644_490, day: null, sinceMinor: 0 });
    // On the day itself nothing changes: 60 days before 2 May is 3 March.
    expect(stand({ eventDay: "2027-05-02" }, without).parts[1]).toMatchObject({ on: "before_event", dueOn: "2027-03-03", dayKept: false });
  });

  it("asks for nothing once the event is off, and still says what is held", () => {
    expect(states({ goingAhead: false, heldMinor: 400_000 })).toEqual(["paid", "off", "off"]);
    expect(stand({ goingAhead: false, heldMinor: 400_000 }).heldMinor).toBe(400_000);
    expect(dueNow(stand({ goingAhead: false }).parts)).toBeNull();
  });

  it("has a deposit where the first is not due after the event, by the day it was agreed for", () => {
    const first = (due: ScheduleDue): Schedule => ({ parts: [...worked(terms([REST, due]), 1_288_980)] });
    expect(firstIsDeposit(schedule, THE_DAY)).toBe(true);
    expect(firstIsDeposit(first(before(0)), THE_DAY)).toBe(true);
    expect(firstIsDeposit(first(after(14)), THE_DAY)).toBe(false);
    expect(firstIsDeposit(first(after(14)), null)).toBe(false);
    expect(firstIsDeposit(first(on(THE_DAY)), THE_DAY)).toBe(true);
    expect(firstIsDeposit(first(on("2027-06-06")), THE_DAY)).toBe(false);
    expect(firstIsDeposit(first(on("2027-06-06")), null)).toBe(true);
  });

  it("adds up what is due now, and since which of the days that were agreed", () => {
    const now = (over: Parameters<typeof stand>[0], of?: Schedule) => dueNow(stand(over, of).parts.slice(1));
    expect(now({ today: "2027-04-05" })).toBeNull();
    expect(now({ heldMinor: 500_000 })).toEqual({ minor: 466_735, day: "2027-04-06", sinceMinor: 466_735 });
    expect(now({ heldMinor: 500_000, today: "2027-05-30" })).toEqual({ minor: 788_980, day: "2027-04-06", sinceMinor: 466_735 });
    expect(now({ heldMinor: 500_000 }, without)).toEqual({ minor: 466_735, day: null, sinceMinor: 0 });
  });

  it("closes no open page with a word that a later release adds, and gives a client neither of the event's two days", () => {
    const standing = {
      version: 2, today: "2027-04-20", ...stand({ heldMinor: 500_000 }), agreedForDay: THE_DAY, eventDay: "2027-06-12", goingAhead: true, recordedByVenue: true,
      depositFirst: true,
    };
    const later = { ...standing, parts: standing.parts.map((part) => ({ ...part, on: "invoice", state: "waived", since: "2028" })), new: 1 };
    const records = { currency: "GBP", receivedMinor: 0, givenBackMinor: 0, payments: [] };
    const team = ProposalPaymentsSchema.parse({ ...records, today: "2027-04-20", open: true, acceptedTotalMinor: 1_288_980, heldMinor: 0, schedule: later });
    expect(team.schedule).toEqual({ ...standing, parts: standing.parts.map((part) => ({ ...part, on: "invoice", state: "waived" })) });
    const { agreedForDay: _agreed, eventDay: _now, depositFirst: _first, ...theirs } = standing;
    expect(ClientPaymentsSchema.parse({ ...records, schedule: standing }).schedule).toEqual(theirs);
    // The day it was worked out for goes with it, or no word about a day could be read by it.
    expect(theirs.today).toBe("2027-04-20");
    expect(Object.keys(ClientPaymentsSchema.parse(records))).not.toContain("schedule");
    const row = { state: "requested", amountMinor: 1, heldMinor: 0, currency: "GBP", toCome: true };
    expect(DeskDepositSchema.parse({ ...row, later: true })).toEqual(row);
    const due = { minor: 466_735, day: "2027-04-06", sinceMinor: 466_735, today: "2027-04-20" };
    expect(DeskDepositSchema.parse({ ...row, dueSince: due }).dueSince).toEqual(due);
    // A bank payment on its way for a payment after the deposit keeps its sum, or the row could not say it.
    expect(DeskDepositSchema.parse({ ...row, state: "paid", onItsWayMinor: 644_490 }).onItsWayMinor).toBe(644_490);
    // The first of them as the panel has it, with the day it was worked out for.
    const first = { ...standing.parts[0], today: "2027-04-20" };
    expect(DeskDepositSchema.parse({ ...row, first: { ...first, since: "2028" } }).first).toEqual(first);
  });
});

// --- What is stored ---------------------------------------------------------

const TWENTY = { treatment: "standard", rateBasisPoints: 2000 } as const;
const QUOTE = {
  quoteId: null, currency: "GBP",
  lineItems: [
    { description: "Hall hire", quantity: 1, unitAmountMinor: 180_000, lineTotalMinor: 180_000, vat: { ...TWENTY, vatMinor: 36_000 } },
    { description: "Dinner", quantity: 140, unitAmountMinor: 6_235, lineTotalMinor: 872_900, vat: { ...TWENTY, vatMinor: 174_580 } },
    { description: "Sound engineer", quantity: 1, unitAmountMinor: 21_250, lineTotalMinor: 21_250, vat: { ...TWENTY, vatMinor: 4_250 } },
  ],
  subtotalMinor: 1_074_150, totalMinor: 1_288_980, vat: { basis: "added", vatMinor: 214_830 },
} as const;
const FACTS = { eventDate: THE_DAY, guestCount: 140, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" };
const PLAN = {
  schemaVersion: "venviewer.proposal-version.v1", title: "Summer wedding", clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null, quote: null,
};
const PRICED = { ...PLAN, clientMessage: "For your wedding on 5 June.", quote: QUOTE, facts: FACTS };
const AGREEMENT = {
  schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: "2027-03-03T10:00:00.000Z",
  venue: { name: "The Example Rooms", address: "1 Example Street, Glasgow" }, client: { name: "Ada Client", email: "ada@example.test" },
  proposal: { title: "Summer wedding", version: 2, versionHash: "b".repeat(64) }, event: FACTS, quote: QUOTE, terms: "1. A deposit of 25% secures the date.",
};
const SCHEDULE: Schedule = {
  parts: [
    { share: percent(2500), due: YES, amountMinor: 322_245, dueOn: null },
    { share: percent(5000), due: before(60), amountMinor: 644_490, dueOn: "2027-04-06" },
    { share: REST, due: before(14), amountMinor: 322_245, dueOn: "2027-05-22" },
  ],
};
const [DEPOSIT, SECOND, BALANCE] = SCHEDULE.parts as [SchedulePart, SchedulePart, SchedulePart];

/** Both that hold one, each with its reader. */
const OWNERS = [
  ["a version", ProposalVersionPayloadSchema, PRICED],
  ["an agreement", ContractDocumentSchema, AGREEMENT],
] as const;

describe("what was stored before payments could be agreed", () => {
  // Worked out from the documents' own JSON, outside this package: never to be renewed from what this prints.
  it.each([
    ["with no quote", PLAN, "0d041359ef546c8decc33f2311bd613aa42310765fd4a5e4c2d01d15ce18edc4"],
    ["with a quote that says its VAT", PRICED, "3770612c5b06408d60eca256ddb13d58d557524d4a4552829b1005dd4e52f3dc"],
    ["with guests guaranteed", { ...PRICED, facts: { ...FACTS, guestsGuaranteed: 130 } }, "89d30fcb52825de3ceed5fe6578131ff5d832e161e12ca3f6dd2c31c16ea4572"],
  ])("keeps the hash it has: a version %s", (_which, stored, hash) => {
    const read = ProposalVersionPayloadSchema.parse(stored);
    expect(read).toEqual(stored);
    expect(Object.keys(read)).not.toContain("schedule");
    expect(proposalVersionPayloadDigest(read)).toBe(hash);
  });

  it.each([
    ["with a price", AGREEMENT, "de56767a4a4ad0e3aa7877fd6774ff4701b6860684934f0909fe7cebc6e076a2"],
    ["with none, for a client who has no email", { ...AGREEMENT, client: { name: "Ada Client", email: null }, quote: null }, "4356d913e6b1e2d93dfcc895b5fc6cfd0d5f6085ccbd61b0f489108cc3161398"],
  ])("keeps the hash it has: an agreement %s", (_which, stored, hash) => {
    const read = ContractDocumentSchema.parse(stored);
    expect(read).toEqual(stored);
    expect(Object.keys(read)).not.toContain("schedule");
    expect(contractDocumentDigest(read)).toBe(hash);
  });
});

describe.each(OWNERS)("payments in %s", (_owner, reader, document) => {
  const holding = (schedule: unknown, more: object = {}): unknown => ({ ...document, schedule, ...more });
  const refusals = (value: unknown): readonly string[] => {
    const read = reader.safeParse(value);
    return read.success ? [] : [...new Set(read.error.issues.map((issue) => issue.path.map(String).join(".")))];
  };
  const parts = (...of: readonly unknown[]): unknown => holding({ parts: of });

  it("are read whole, with an event's day and without one", () => {
    expect(reader.parse(holding(SCHEDULE))).toEqual(holding(SCHEDULE));
    expect(refusals(parts(DEPOSIT, { ...SECOND, dueOn: null }, { ...BALANCE, dueOn: null }))).toEqual([]);
  });

  it("are not there as null: where none are agreed the key is left out", () => {
    expect(refusals(holding(null))).toEqual(["schedule"]);
  });

  it("come to exactly the quote's total, and are not read a penny out, or beside no quote", () => {
    expect(refusals(parts(DEPOSIT, SECOND, { ...BALANCE, amountMinor: 322_246 }))).toEqual(["schedule.parts"]);
    expect(refusals(parts(DEPOSIT, SECOND, { ...BALANCE, amountMinor: 322_244 }))).toEqual(["schedule.parts"]);
    expect(refusals(holding(SCHEDULE, { quote: null }))).toEqual(["schedule.parts"]);
  });

  it("have the rest last and nowhere else, and acceptance first and nowhere else", () => {
    expect(refusals(parts(DEPOSIT, SECOND, { ...BALANCE, share: percent(2500) }))).toEqual(["schedule.parts.2.share"]);
    expect(refusals(parts(DEPOSIT, { ...SECOND, share: REST }, BALANCE))).toEqual(["schedule.parts.1.share"]);
    expect(refusals(parts(DEPOSIT, { ...SECOND, due: YES, dueOn: null }, BALANCE))).toEqual(["schedule.parts.1.due"]);
  });

  it("each have the day that they say: none on acceptance, and a date's own", () => {
    expect(refusals(parts({ ...DEPOSIT, dueOn: "2027-03-03" }, SECOND, BALANCE))).toEqual(["schedule.parts.0.dueOn"]);
    expect(refusals(parts(DEPOSIT, { ...SECOND, due: on("2027-04-07") }, BALANCE))).toEqual(["schedule.parts.1.dueOn"]);
    expect(refusals(parts(DEPOSIT, { ...SECOND, due: on("2027-04-06") }, BALANCE))).toEqual([]);
    expect(refusals(parts(DEPOSIT, { ...SECOND, dueOn: "2027-02-30" }, BALANCE))).toEqual(["schedule.parts.1.dueOn"]);
  });

  it("still open where a percentage was rounded another way: what was accepted is not worked out again", () => {
    expect(refusals(parts({ ...DEPOSIT, amountMinor: 322_244 }, { ...SECOND, amountMinor: 644_491 }, BALANCE))).toEqual([]);
  });

  it("drop what a later release adds to a part, and are not read where it uses a kind this one does not know", () => {
    expect(reader.parse(parts({ ...DEPOSIT, note: "later" }, { ...SECOND, share: { ...SECOND.share, of: "percent", plus: 1 } }, { ...BALANCE, due: { ...BALANCE.due, at: "noon" } })))
      .toEqual(holding(SCHEDULE));
    expect(reader.parse(holding({ ...SCHEDULE, plan: "usual" }))).toEqual(holding(SCHEDULE));
    expect(refusals(parts(DEPOSIT, { ...SECOND, share: { of: "each_guest", amountMinor: 100 } }, BALANCE))).toEqual(["schedule.parts.1.share.of"]);
    expect(refusals(parts(DEPOSIT, { ...SECOND, due: { on: "month", day: 1 } }, BALANCE))).toEqual(["schedule.parts.1.due.on"]);
  });

  it("are one to six, each of a penny or more, counted from 730 days before to 90 after", () => {
    const small = (due: ScheduleDue, dueOn: string | null): SchedulePart => ({ share: pounds(1), due, amountMinor: 1, dueOn });
    const five = Array.from({ length: 5 }, () => small(before(30), "2027-05-06"));
    expect(refusals(parts(...five, { ...BALANCE, amountMinor: 1_288_975 }))).toEqual([]);
    expect(refusals(parts(...five, small(before(30), "2027-05-06"), { ...BALANCE, amountMinor: 1_288_974 }))).toEqual(["schedule.parts"]);
    expect(refusals(parts())).toContain("schedule.parts");
    expect(refusals(parts({ ...DEPOSIT, amountMinor: 0 }, SECOND, { ...BALANCE, amountMinor: 644_490 }))).toEqual(["schedule.parts.0.amountMinor"]);
    for (const [due, fits] of [[before(730), true], [before(731), false], [after(90), true], [after(91), false], [after(0), false]] as const) {
      expect(refusals(parts({ ...BALANCE, due, amountMinor: 1_288_980 })), JSON.stringify(due)).toEqual(fits ? [] : ["schedule.parts.0.due.days"]);
    }
    for (const [share, fits] of [[percent(1), true], [percent(9999), true], [percent(10_000), false], [percent(0), false]] as const) {
      expect(refusals(parts({ ...DEPOSIT, share }, SECOND, BALANCE)), JSON.stringify(share)).toEqual(fits ? [] : ["schedule.parts.0.share.basisPoints"]);
    }
  });
});

describe("an agreement with payments", () => {
  const agreed: ContractDocument = ContractDocumentSchema.parse({ ...AGREEMENT, schedule: SCHEDULE });

  it("has a hash of its own, and is another agreement than one whose days or amounts differ", () => {
    expect(contractDocumentDigest(agreed)).not.toBe(contractDocumentDigest(ContractDocumentSchema.parse(AGREEMENT)));
    expect(sameContractContent(agreed, { ...agreed, contractVersion: 2, preparedAt: "2027-03-04T10:00:00.000Z" })).toBe(true);
    expect(sameContractContent(agreed, ContractDocumentSchema.parse(AGREEMENT))).toBe(false);
    expect(sameContractContent(agreed, { ...agreed, schedule: { parts: [DEPOSIT, { ...SECOND, dueOn: "2027-04-07" }, BALANCE] } })).toBe(false);
  });

  it("is of the version whose hash has them too", () => {
    const version: ProposalVersionPayload = ProposalVersionPayloadSchema.parse({ ...PRICED, schedule: SCHEDULE });
    expect(proposalVersionPayloadDigest(version)).not.toBe(proposalVersionPayloadDigest(ProposalVersionPayloadSchema.parse(PRICED)));
  });
});
