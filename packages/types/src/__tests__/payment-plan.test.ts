import { describe, expect, it } from "vitest";
import { MAX_MINOR_UNIT_AMOUNT } from "../minor-units.js";
import { PlanPartsSchema, SaveVenuePaymentPlanSchema, VenuePaymentPlanSchema, planProblem, type PlanPart } from "../payment-plan.js";

// ---------------------------------------------------------------------------
// What a venue may keep as its usual payments (T-NNN): shares and days that
// some quote could be paid by, and nothing that belongs to one booking.
// ---------------------------------------------------------------------------

const percent = (basisPoints: number, due: PlanPart["due"]): PlanPart => ({ share: { of: "percent", basisPoints }, due });
const before = (days: number): PlanPart["due"] => ({ on: "before_event", days });
const onYes: PlanPart["due"] = { on: "acceptance" };
const rest = (due: PlanPart["due"]): PlanPart => ({ share: { of: "rest" }, due });
const USUAL: readonly PlanPart[] = [percent(2_500, onYes), percent(5_000, before(60)), rest(before(14))];

const said = (parts: unknown): readonly string[] => PlanPartsSchema.safeParse(parts).error?.issues.map(({ path, message }) => `${path.join(".")}: ${message}`) ?? [];

describe("a venue's usual payments", () => {
  it("are one to six, in the words of a version's", () => {
    for (const parts of [
      USUAL, [rest({ on: "after_event", days: 14 })], [rest(onYes)], [percent(9_999, onYes), rest(before(0))],
      [{ share: { of: "amount", amountMinor: 50_000 }, due: onYes }, rest(before(14))],
      [...Array.from({ length: 5 }, (_, index) => percent(1_999, before(50 - index))), rest(before(1))],
    ]) expect(PlanPartsSchema.parse(parts)).toEqual(parts);
    expect(said([])).toHaveLength(1);
    expect(said([...Array.from({ length: 6 }, () => percent(100, before(9))), rest(before(1))])).toHaveLength(1);
  });

  it("end with the rest and with nothing after it, and ask for one on acceptance at most, as the first", () => {
    expect(said([percent(2_500, onYes)])).toEqual(["0.share: The rest is the last payment, and only the last"]);
    expect(said([rest(onYes), rest(before(1))])).toEqual(["0.share: The rest is the last payment, and only the last"]);
    expect(said([percent(2_500, before(9)), rest(onYes)])).toEqual(["1.due: Only the first payment can be due on acceptance"]);
  });

  it("have no date, which is one booking's own, and no amount beside the share", () => {
    expect(said([rest({ on: "date", date: "2027-06-05" })])).toEqual(["0.due: A date is one booking's own"]);
    expect(PlanPartsSchema.parse([{ ...rest(before(14)), amountMinor: 100, dueOn: "2027-06-05" }])).toEqual([rest(before(14))]);
  });

  it("leave something for the last one, whatever the quote is", () => {
    const words = (percentage: string): string => `These payments already come to ${percentage}%, so nothing is left for the last one.`;
    expect(planProblem([percent(5_000, onYes), percent(5_000, before(60)), rest(before(14))])).toEqual({ at: 1, of: "share", words: words("100") });
    expect(planProblem([percent(7_000, onYes), percent(3_333, before(60)), rest(before(14))])).toEqual({ at: 1, of: "share", words: words("103.33") });
    expect(planProblem([percent(5_000, onYes), percent(4_999, before(60)), rest(before(14))])).toBeNull();
    expect(said([percent(5_000, onYes), percent(5_000, before(60)), rest(before(14))])).toEqual([`1.share: ${words("100")}`]);
  });

  it("each come to something, and to no more than an amount can be, by one rule for the page and for a save", () => {
    const amount = (amountMinor: number): PlanPart => ({ share: { of: "amount", amountMinor }, due: before(60) });
    const [nothing, tooMuch] = ["This payment comes to nothing.", "The most that can be entered is £1,000,000."];
    for (const [first, words] of [
      [percent(0, onYes), nothing], [percent(1, onYes), null], [amount(0), nothing], [amount(1), null],
      [amount(MAX_MINOR_UNIT_AMOUNT), null], [amount(MAX_MINOR_UNIT_AMOUNT + 1), tooMuch],
    ] as const) {
      const parts = [first, rest(before(14))];
      expect([first.share, planProblem(parts)]).toEqual([first.share, words === null ? null : { at: 0, of: "share", words }]);
      expect([first.share, PlanPartsSchema.safeParse(parts).success]).toEqual([first.share, words === null]);
    }
    expect(planProblem([percent(2_500, onYes), amount(0), rest(before(14))])).toEqual({ at: 1, of: "share", words: nothing });
  });

  it("are due in the order they stand in, counted from the event", () => {
    const early = { of: "due", words: "This payment is due before the one above it." };
    expect(planProblem([percent(2_500, before(14)), rest(before(60))])).toEqual({ at: 1, ...early });
    expect(planProblem([percent(2_500, { on: "after_event", days: 3 }), percent(100, onYes), rest(before(1))])).toEqual({ at: 2, ...early });
    expect(planProblem([percent(2_500, before(14)), percent(2_500, before(14)), rest({ on: "after_event", days: 1 })])).toBeNull();
  });

  it("are saved whole, with the count that the page showed, and none is an answer too", () => {
    expect(SaveVenuePaymentPlanSchema.parse({ parts: null, revision: 0 })).toEqual({ parts: null, revision: 0 });
    for (const body of [{ parts: USUAL }, { revision: 1 }, { parts: USUAL, revision: -1 }, { parts: USUAL, revision: 1, venueId: "x" }, { parts: [], revision: 0 }]) {
      expect(SaveVenuePaymentPlanSchema.safeParse(body).success).toBe(false);
    }
    const plan = { parts: USUAL, revision: 2, updatedAt: "2026-10-27T14:05:00.000Z", updatedBy: "Isla Admin" };
    expect(VenuePaymentPlanSchema.parse(plan)).toEqual(plan);
  });
});
