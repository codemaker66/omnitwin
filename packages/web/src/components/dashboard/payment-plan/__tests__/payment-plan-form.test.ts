import { describe, expect, it } from "vitest";
import type { PlanPart, VenuePaymentPlan } from "@omnitwin/types";
import { LANDED_SINCE } from "../../billing-details/billing-details-form.js";
import { FIRST_ROWS, rowsFrom, type PaymentRow } from "../../proposals/payments-draft.js";
import {
  NONE, NOT_THERE, exampleWords, isPlanUnsaved, meetPlan, openedWords, planWords, readPlan, restingWords, settlePlan, standsSo, typeIn,
  type PlanRows, type PlanWords,
} from "../payment-plan-form.js";

// ---------------------------------------------------------------------------
// When the venue's clients usually pay, in its form (T-NNN): what is wrong with
// a row where there is no quote to hold it against, and what becomes of what
// was typed when the plan is read again. The section itself is held in
// PaymentPlanSettings.test.tsx.
// ---------------------------------------------------------------------------

const NOW = Date.parse("2026-10-27T15:00:00.000Z");
const percent = (basisPoints: number, due: PlanPart["due"]): PlanPart => ({ share: { of: "percent", basisPoints }, due });
const onYes: PlanPart["due"] = { on: "acceptance" };
const before = (days: number): PlanPart["due"] => ({ on: "before_event", days });
const rest = (due: PlanPart["due"]): PlanPart => ({ share: { of: "rest" }, due });
const USUAL: PlanPart[] = [percent(2_500, onYes), percent(5_000, before(60)), rest(before(14))];
const HALF: PlanPart[] = [percent(5_000, onYes), rest(before(14))];
const NOTHING: VenuePaymentPlan = { parts: null, revision: 0, updatedAt: null, updatedBy: null };
const plan = (parts: PlanPart[] | null, revision = 1): VenuePaymentPlan => ({ parts, revision, updatedAt: "2026-10-27T14:05:00.000Z", updatedBy: "Catherine Tait" });
const typing = (from: VenuePaymentPlan, rows: PlanRows): PlanWords => typeIn(openedWords(restingWords(from)), rows);
const row = (over: Partial<PaymentRow>): PaymentRow => ({ share: "percent", figure: "", when: "before", days: "", date: "", ...over });

describe("the usual payments, read", () => {
  it("are named as they would be in a version, with no amount and no day before there is a quote and an event", () => {
    expect(readPlan(rowsFrom(USUAL))).toMatchObject({ problems: [], parts: USUAL });
    expect(readPlan(rowsFrom(USUAL)).reading.rows.map(({ name, amountMinor, due }) => [name, amountMinor, due])).toEqual([
      ["Deposit", null, null], ["Second payment", null, null], ["Balance", null, null]]);
  });

  it("ask for what is missing, and say what cannot be at the field that would put it right", () => {
    expect(readPlan(FIRST_ROWS).problems.map(({ at, field, kind }) => [at, field, kind])).toEqual([[0, "figure", "missing"], [1, "days", "missing"]]);
    expect(readPlan(FIRST_ROWS).parts).toBeNull();
    const whole = rowsFrom([percent(5_000, onYes), percent(5_000, before(60)), rest(before(14))]);
    expect(readPlan(whole)).toMatchObject({ parts: null, problems: [
      { at: 1, field: "figure", kind: "sum", words: "These payments already come to 100%, so nothing is left for the last one." }] });
    const early = rowsFrom([percent(5_000, before(14)), rest(before(60))]);
    expect(readPlan(early).problems).toEqual([{ at: 1, field: "days", kind: "days", words: "This payment is due before the one above it." }]);
    expect(readPlan([row({ figure: "10", when: "after", days: "2" }), row({ share: "rest", when: "day" })]).problems).toMatchObject([{ at: 1, field: "when", kind: "days" }]);
  });

  it("are said to come to nothing, or to more than can be entered, at the figure", () => {
    const deposit = (over: Partial<PaymentRow>): readonly unknown[] => {
      const { parts, problems } = readPlan([row({ when: "acceptance", ...over }), row({ share: "rest", days: "14" })]);
      return [parts, problems];
    };
    const at = (words: string): readonly unknown[] => [null, [{ at: 0, field: "figure", kind: "sum", words }]];
    expect(deposit({ figure: "0" })).toEqual(at("This payment comes to nothing."));
    expect(deposit({ share: "amount", figure: "0.00" })).toEqual(at("This payment comes to nothing."));
    expect(deposit({ share: "amount", figure: "1000000.01" })).toEqual(at("The most that can be entered is £1,000,000."));
    expect(deposit({ share: "amount", figure: "1,000,000" })[1]).toEqual([]);
  });

  it("are said of the first round quote that they fit into", () => {
    expect(exampleWords(USUAL)).toBe("For a quote of £1,000.00: £250.00, £500.00 and £250.00.");
    expect(exampleWords([rest(onYes)])).toBe("For a quote of £1,000.00: £1,000.00.");
    expect(exampleWords([percent(3_333, onYes), rest(before(14))])).toBe("For a quote of £1,000.00: £333.30 and £666.70.");
    // £1,500 is more than all of £1,000: said of ten thousand, which it is a part of.
    const fixed = (amountMinor: number): PlanPart[] => [{ share: { of: "amount", amountMinor }, due: onYes }, rest(before(14))];
    expect(exampleWords(fixed(150_000))).toBe("For a quote of £10,000.00: £1,500.00 and £8,500.00.");
    expect(exampleWords(fixed(20_000_000))).toBeNull();
  });

  it("are one to a line, or said to be none", () => {
    expect(planWords(rowsFrom(USUAL))).toEqual(["Deposit: 25%, on acceptance", "Second payment: 50%, 60 days before the event", "Balance: the rest, 14 days before the event"]);
    expect(planWords(null)).toEqual([NONE]);
  });
});

describe("what was typed", () => {
  it("is something to lose only once it says other than what stands", () => {
    const opened = openedWords(restingWords(NOTHING));
    expect([opened.typed, isPlanUnsaved(opened), standsSo(opened)]).toEqual([FIRST_ROWS, false, false]);
    expect(isPlanUnsaved(typing(NOTHING, rowsFrom(HALF)))).toBe(true);
    const same = typing(plan(HALF), [row({ figure: "50.0", when: "acceptance" }), row({ share: "rest", days: " 14 " })]);
    expect([isPlanUnsaved(same), standsSo(same)]).toEqual([false, true]);
    expect(isPlanUnsaved(typing(plan(HALF), null))).toBe(true);
    // Before the first save, that there are none can still be said.
    expect(standsSo(typing(NOTHING, null))).toBe(false);
    expect(standsSo(typing(plan(null), null))).toBe(true);
  });

  it("stays through a read that changes nothing, and gives way to a newer plan where nothing was typed", () => {
    const typed = typing(plan(USUAL), rowsFrom(HALF));
    expect(meetPlan(typed, plan(USUAL), NOW)).toEqual(typed);
    expect(meetPlan(openedWords(restingWords(plan(USUAL))), plan(HALF, 2), NOW)).toEqual(openedWords(restingWords(plan(HALF, 2))));
    expect(meetPlan(restingWords(plan(USUAL)), plan(null, 2), NOW)).toEqual(restingWords(plan(null, 2)));
    // Two empty rows stay open over a plan that is still nothing.
    const empty = openedWords(restingWords(NOTHING));
    expect(meetPlan(empty, NOTHING, NOW)).toEqual(empty);
  });

  it("is asked about as one list where a colleague saved another meanwhile, and either can stand", () => {
    const met = meetPlan(typing(plan(USUAL), rowsFrom(HALF)), plan(null, 2), NOW);
    expect(met).toMatchObject({ asked: true, typed: rowsFrom(HALF), from: plan(null, 2), said: "These payments were changed elsewhere at 14:05, so yours are not saved. Choose which are to stand." });
    expect(settlePlan(met, "yours")).toMatchObject({ asked: false, said: null, typed: rowsFrom(HALF), from: { revision: 2 } });
    expect(settlePlan(met, "saved")).toEqual(restingWords(plan(null, 2)));
    // What is asked waits while somebody types on.
    expect(typeIn(met, rowsFrom(USUAL))).toMatchObject({ asked: true, said: met.said });
  });

  it("is taken for saved when what stands is the same, whoever saved it", () => {
    expect(meetPlan(typing(plan(USUAL), rowsFrom(HALF)), plan(HALF, 2), NOW)).toEqual(restingWords(plan(HALF, 2)));
  });

  it("is told what became of a save without an answer, and never that one's own is a colleague's", () => {
    const lost: PlanWords = { ...typing(plan(USUAL), rowsFrom(HALF)), unanswered: [rowsFrom(HALF)] };
    expect(meetPlan(lost, plan(USUAL), NOW).said).toBe(NOT_THERE);
    const since = { ...lost, typed: rowsFrom([percent(4_000, onYes), rest(before(14))]) };
    expect(meetPlan(since, plan(HALF, 2), NOW)).toMatchObject({ asked: false, said: LANDED_SINCE, unanswered: [], from: { revision: 2 } });
    expect(meetPlan(lost, plan(null, 3), NOW).said).toBe(
      "No answer came to that save, and the payments have been changed elsewhere since, at 14:05. Nobody can tell whether yours stood in between. Choose which are to stand.");
    // The refusal of a save says for certain that this one is not there.
    expect(meetPlan(lost, plan(null, 3), NOW, true).said).toContain("so yours are not saved");
  });

  it("is met the same where it was none, at a venue where nothing is set", () => {
    const none = typing(NOTHING, null);
    const lost: PlanWords = { ...none, unanswered: [null] };
    expect(meetPlan(none, plan(HALF), NOW, true)).toMatchObject({ asked: true, typed: null, said: "These payments were changed elsewhere at 14:05, so yours are not saved. Choose which are to stand." });
    expect(meetPlan(lost, NOTHING, NOW)).toMatchObject({ open: true, typed: null, unanswered: [null], said: NOT_THERE });
    expect(meetPlan(lost, plan(HALF), NOW)).toMatchObject({ asked: true, typed: null });
    expect(meetPlan(lost, plan(null), NOW)).toEqual(restingWords(plan(null)));
    expect([isPlanUnsaved(none), isPlanUnsaved(lost)]).toEqual([false, true]);
    // The two empty rows brought back after it are nothing to choose between.
    const empty: PlanWords = { ...lost, typed: FIRST_ROWS };
    expect([isPlanUnsaved(empty), meetPlan(empty, plan(HALF), NOW)]).toEqual([false, openedWords(restingWords(plan(HALF)))]);
  });

  it("is still there where it was put back to what stood after a save that was never answered", () => {
    const back: PlanWords = { ...typing(plan(USUAL), rowsFrom(USUAL)), unanswered: [rowsFrom(HALF)] };
    expect(meetPlan(back, plan(HALF, 2), NOW)).toMatchObject({ asked: false, typed: rowsFrom(USUAL), said: LANDED_SINCE, from: { revision: 2 } });
  });

  it("is not touched by a read while its save is on its way, nor by one from before what stands here", () => {
    const sending: PlanWords = { ...typing(plan(USUAL), rowsFrom(HALF)), sending: true };
    expect(meetPlan(sending, plan(null, 2), NOW)).toBe(sending);
    const newer = typing(plan(USUAL, 4), rowsFrom(HALF));
    expect(meetPlan(newer, plan(null, 3), NOW)).toBe(newer);
  });
});
