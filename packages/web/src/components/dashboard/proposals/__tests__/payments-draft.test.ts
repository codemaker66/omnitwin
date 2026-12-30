import { describe, expect, it } from "vitest";
import { MAX_MINOR_UNIT_AMOUNT, SCHEDULE_CHANGED, SCHEDULE_REFUSED, type PlanPart, type Schedule, type VenuePaymentPlan } from "@omnitwin/types";
import { paymentCases } from "@omnitwin/types/schedule-cases";
import { ApiError } from "../../../../api/client.js";
import { AROUND_THE_DAY, ONE_PAYMENT, PRICE, THREE_PAYMENTS, THREE_UNDATED } from "../../../../test/agreed-payments.js";
import { composedQuote } from "../composer-vat.js";
import {
  FIRST_ROWS, NO_PLAN, judgedOnLeaving, paymentRowWords, paymentsKey, paymentsOf, paymentsRefusalOf, problemsToSay, readPayments, roomForPayment, rowsFrom, samePayments, typedFigure, usualNow, usualSaid, usualSince, usualUnread, withPayment,
  type Judged, type PaymentRow, type PaymentsReading,
} from "../payments-draft.js";
import { EMPTY_DRAFT } from "../proposals-desk-format.js";

// ---------------------------------------------------------------------------
// The payments as the office writes them: rows of text in, what each comes to
// and what is wrong out. The wedding is on Saturday 5 June 2027.
// ---------------------------------------------------------------------------

const TOTAL = PRICE.totalMinor;
const THE_DAY = "2027-06-05";
const TODAY = "2027-02-01";
const row = (over: Partial<PaymentRow>): PaymentRow => ({ share: "percent", figure: "", when: "before", days: "", date: "", ...over });
const deposit = (figure: string, over: Partial<PaymentRow> = {}): PaymentRow => row({ figure, when: "acceptance", ...over });
const balance = (days: string, over: Partial<PaymentRow> = {}): PaymentRow => row({ share: "rest", days, ...over });
const read = (rows: readonly PaymentRow[], total: number | null = TOTAL, eventDay: string | null = THE_DAY): PaymentsReading => readPayments(rows, total, eventDay, TODAY);
const wrong = (rows: readonly PaymentRow[], total: number | null = TOTAL, eventDay: string | null = THE_DAY): unknown =>
  read(rows, total, eventDay).problems.map(({ at, field, words }) => [at, field, words]);
const comesTo = ({ rows }: PaymentsReading): unknown => rows.map(({ name, amountMinor, due }) => [name, amountMinor, due]);

const THREE = [deposit("25"), row({ figure: "50", days: "60" }), balance("14")];

describe("the venue's usual payments beside those of a version", () => {
  const terms = (rows: Schedule): PlanPart[] => rows.parts.map(({ share, due }) => ({ share, due }));
  const plan = (parts: PlanPart[] | null, revision: number): VenuePaymentPlan => ({ ...NO_PLAN, parts, revision });
  const [began, other] = [plan(terms(THREE_PAYMENTS), 2), plan(terms(ONE_PAYMENT), 3)];

  it("stand as they were read last and not as an older API says, and nobody can say how before there is an answer", () => {
    expect([usualNow(null, null), usualNow(null, NO_PLAN), usualNow(began, null), usualNow(began, NO_PLAN)]).toEqual([null, NO_PLAN, null, began]);
    expect([usualNow(began, other), usualNow(began, plan(null, 3))]).toEqual([other, plan(null, 3)]);
  });

  it("are known by what they say: the ones that stand, the ones it began with and what has become of them, or neither", () => {
    expect([usualSaid(THREE, began, began), usualSaid(THREE, began, plan(terms(THREE_PAYMENTS), 5)), usualSaid(THREE, NO_PLAN, began)]).toEqual(["now", "now", "now"]);
    expect([usualSaid(THREE, began, other), usualSaid(THREE, began, plan(null, 3))]).toEqual(["changed", "stopped"]);
    expect([usualSaid([deposit("30"), balance("14")], began, other), usualSaid(null, began, other), usualSaid(THREE, NO_PLAN, other), usualSaid(THREE, null, null)]).toEqual([null, null, null, null]);
    expect(usualSaid(THREE, began, null)).toBeNull();
  });

  it("have changed or been stopped since a version began with them, whatever its rows say by now", () => {
    expect([usualSince(began, other), usualSince(began, plan(null, 3))]).toEqual(["changed", "stopped"]);
    expect([usualSince(began, plan(terms(THREE_PAYMENTS), 5)), usualSince(began, null), usualSince(NO_PLAN, other), usualSince(null, other)]).toEqual([null, null, null, null]);
  });

  it("are said to be unread while a version goes by them, and not to somebody who wrote others or left them out", () => {
    const failed = { status: "error", value: null };
    expect(usualUnread(failed, undefined, true)).toContain("could not be read, so this version says nothing about when it is to be paid.");
    expect(usualUnread(failed, undefined, false)).toContain("could not be read.");
    expect([usualUnread(failed, THREE, true), usualUnread(failed, null, true), usualUnread({ status: "error", value: began }, undefined, true), usualUnread({ status: "loading", value: null }, undefined, true)]).toEqual([null, null, null, null]);
  });
});

describe("the payments as they are written", () => {
  it("come to the amounts and the days that a save sends", () => {
    const reading = read(THREE);
    expect(comesTo(reading)).toEqual([["Deposit", 322_245, null], ["Second payment", 644_490, "by 6 April 2027"], ["Balance", 322_245, "by 22 May 2027"]]);
    expect(reading).toMatchObject({ schedule: THREE_PAYMENTS, problems: [], waits: null });
  });

  it("are the same reckoning as the server's in a thousand made-up versions, with VAT in their prices or on top", () => {
    let compared = 0;
    for (const { basis, lines, eventDay, today, terms, totalMinor, parts } of paymentCases(1_000)) {
      if (totalMinor > MAX_MINOR_UNIT_AMOUNT || lines.some(({ quantity, unitAmountMinor }) => quantity * unitAmountMinor > MAX_MINOR_UNIT_AMOUNT)) continue;
      const draft = { ...EMPTY_DRAFT, lines: lines.map(({ quantity, unitAmountMinor, treatment }) => ({ description: "A line", quantity: String(quantity), pounds: (unitAmountMinor / 100).toFixed(2), vat: treatment })) };
      const quote = composedQuote(draft, { vat: { basis, number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: [] }, since: null }, null, today);
      if (!quote.ok) throw new Error(quote.problem);
      expect(quote.totalMinor).toBe(totalMinor);
      const reading = readPayments(rowsFrom(terms), quote.totalMinor, eventDay, today);
      expect(reading.problems).toEqual([]);
      expect(reading.schedule).toEqual({ parts });
      expect(reading.rows.map(({ amountMinor }) => amountMinor)).toEqual(parts.map(({ amountMinor }) => amountMinor));
      compared += 1;
    }
    expect(compared).toBeGreaterThan(990);
  });

  it("start with a deposit and a balance, and with nothing in them that nobody said", () => {
    expect(FIRST_ROWS).toEqual([deposit(""), balance("")]);
    expect(wrong(FIRST_ROWS)).toEqual([[0, "figure", "Give a percentage or an amount."], [1, "days", "Give the number of days."]]);
    expect(read(FIRST_ROWS).schedule).toBeNull();
  });

  it("say what one row comes to before the next is filled, and nothing of the balance until all are", () => {
    expect(comesTo(read([deposit("25"), row({}), balance("14")]))).toEqual([["Deposit", 322_245, null], ["Second payment", null, null], ["Balance", null, "by 22 May 2027"]]);
  });

  it("get one more above the balance, up to six, and the first of all on acceptance", () => {
    const four = withPayment(THREE);
    expect(four).toEqual([THREE[0], THREE[1], row({}), THREE[2]]);
    expect(roomForPayment(withPayment(four))).toBe(true);
    expect(roomForPayment(withPayment(withPayment(four)))).toBe(false);
    // From a payment in full due on acceptance: only the first may be.
    expect(withPayment([balance("", { when: "acceptance" })])).toEqual([deposit(""), balance("")]);
    expect(withPayment([balance("14", { when: "after" })])).toEqual([deposit(""), balance("14", { when: "after" })]);
  });

  it("take a pound or a percent sign as the choice between the two, and keep neither in the field", () => {
    expect(typedFigure("£500")).toEqual({ figure: "500", share: "amount" });
    expect(typedFigure("25%")).toEqual({ figure: "25", share: "percent" });
    expect(typedFigure("500")).toEqual({ figure: "500" });
    expect(comesTo(read([deposit("1,000.50", { share: "amount" }), balance("14")]))).toEqual([["Deposit", 100_050, null], ["Balance", 1_188_930, "by 22 May 2027"]]);
  });

  it("are read from a version as they were typed, and come back to it", () => {
    expect(rowsFrom(THREE_PAYMENTS.parts)).toEqual(THREE);
    expect(rowsFrom(AROUND_THE_DAY.parts)).toEqual([
      row({ figure: "50", when: "date", date: "2027-03-31" }), row({ figure: "25", when: "day" }), balance("14", { when: "after" }),
    ]);
    const odd: Schedule["parts"] = [
      { share: { of: "percent", basisPoints: 3_330 }, due: { on: "acceptance" }, amountMinor: 1, dueOn: null },
      { share: { of: "percent", basisPoints: 1_005 }, due: { on: "before_event", days: 9 }, amountMinor: 1, dueOn: null },
      { share: { of: "percent", basisPoints: 1_000 }, due: { on: "before_event", days: 8 }, amountMinor: 1, dueOn: null },
      { share: { of: "amount", amountMinor: 50_050 }, due: { on: "before_event", days: 7 }, amountMinor: 1, dueOn: null },
      { share: { of: "amount", amountMinor: 50_000 }, due: { on: "before_event", days: 6 }, amountMinor: 1, dueOn: null },
    ];
    expect(rowsFrom(odd).map(({ figure }) => figure)).toEqual(["33.3", "10.05", "10", "500.50", "500"]);
    for (const { parts } of [THREE_PAYMENTS, ONE_PAYMENT, AROUND_THE_DAY]) expect(read(rowsFrom(parts)).schedule).toEqual({ parts });
  });

  it("are due on days that are counted once the event has one, said once for them all", () => {
    const undated = read(THREE, TOTAL, null);
    expect(undated).toMatchObject({ schedule: THREE_UNDATED, waits: "These days are counted once the event has a date." });
    expect(comesTo(undated)).toEqual([["Deposit", 322_245, null], ["Second payment", 644_490, null], ["Balance", 322_245, null]]);
    expect(read([deposit("25"), balance("", { when: "day" })], TOTAL, null).waits).toBe("The day is counted once the event has a date.");
    // A date of its own is one already.
    expect(read([deposit("25"), balance("", { when: "date", date: "2027-05-01" })], TOTAL, null).waits).toBeNull();
  });

  it("say of a day that has passed that the payment is then due on acceptance, which is no fault", () => {
    const late = readPayments(THREE, TOTAL, THE_DAY, "2027-04-07");
    expect(late.rows.map(({ passed }) => passed)).toEqual([null, "6 April 2027 has passed, so this is due on acceptance.", null]);
    expect(late.schedule).toEqual(THREE_PAYMENTS);
    expect(readPayments(THREE, TOTAL, THE_DAY, "2027-04-06").rows[1]?.passed).toBeNull();
    // A day that somebody typed is another matter: that one is a fault, and nothing says that it would do as it stands.
    const typed = readPayments([deposit("25"), row({ figure: "50", when: "date", date: "2027-01-31" }), balance("14")], TOTAL, THE_DAY, TODAY);
    expect([typed.rows[1]?.passed, typed.problems.map(({ words }) => words)]).toEqual([null, ["That day has passed."]]);
  });

  it("have their days but no amounts while the quote has no total, and are not called wrong for it", () => {
    const waiting = read(THREE, null);
    expect(comesTo(waiting)).toEqual([["Deposit", null, null], ["Second payment", null, "by 6 April 2027"], ["Balance", null, "by 22 May 2027"]]);
    expect(waiting).toMatchObject({ schedule: null, problems: [] });
  });
});

describe("what is wrong with them", () => {
  it("is said at the field that would put it right", () => {
    expect(wrong([deposit("100"), balance("14")])).toEqual([[0, "figure", "These payments already come to the whole £12,889.80, so nothing is left for the last one."]]);
    expect(wrong([deposit("5000", { share: "amount" }), row({ share: "amount", figure: "8000", days: "60" }), balance("14")]))
      .toEqual([[1, "figure", "These payments come to £13,000.00, more than the quote’s £12,889.80."]]);
    expect(wrong([deposit("0"), balance("14")])).toEqual([[0, "figure", "This payment comes to nothing."]]);
    expect(wrong([deposit("25"), row({ figure: "50", days: "14" }), balance("60")])).toEqual([[2, "days", "This payment is due before the one above it."]]);
    expect(wrong([deposit("25"), row({ figure: "50", when: "after", days: "3" }), balance("", { when: "day" })])).toEqual([[2, "when", "This payment is due before the one above it."]]);
    expect(wrong([deposit("25"), row({ figure: "50", when: "date", date: "2027-01-31" }), balance("14")])).toEqual([[1, "date", "That day has passed."]]);
    expect(wrong(THREE, 0)).toEqual([[0, "figure", "A quote that comes to nothing has no payments."]]);
  });

  it("is, of a field that cannot be read, what could be written there", () => {
    expect(wrong([deposit("a quarter"), balance("fourteen")]))
      .toEqual([[0, "figure", "Write a percentage like 25 or 33.33, up to 99.99."], [1, "days", "Give the number of days, up to 730."]]);
    for (const figure of ["33.333", "101", "-5", "1e1"]) expect(wrong([deposit(figure), balance("14")])).toEqual([[0, "figure", "Write a percentage like 25 or 33.33, up to 99.99."]]);
    expect(wrong([deposit("five hundred", { share: "amount" }), balance("14")])).toEqual([[0, "figure", "Write an amount like 500 or 500.50."]]);
    expect(wrong([deposit("25"), balance("731")])).toEqual([[1, "days", "Give the number of days, up to 730."]]);
    for (const days of ["0", "91"]) expect(wrong([deposit("25"), balance(days, { when: "after" })])).toEqual([[1, "days", "Give the number of days, from 1 to 90."]]);
    expect(wrong([deposit("25"), balance("", { when: "date" })])).toEqual([[1, "date", "Give the date."]]);
    // A year with a digit too many is typed in a moment, and the browser takes it.
    for (const date of ["20270-05-22", "2027-02-29"]) expect([date, wrong([deposit("25"), balance("", { when: "date", date })])]).toEqual([date, [[1, "date", "There is no such day."]]]);
  });

  describe("and when it is said", () => {
    const say = (rows: readonly PaymentRow[], judged: Judged | null, over: { readonly total?: number; readonly asItCame?: boolean } = {}): readonly string[] =>
      problemsToSay(read(rows, over.total ?? TOTAL).problems, rows, over.total ?? TOTAL, judged, over.asItCame ?? false).map(({ words }) => words);
    const left = (rows: readonly PaymentRow[], before: Judged | null = null): Judged => judgedOnLeaving(before, rows, TOTAL);
    const pressed = (rows: readonly PaymentRow[]): Judged => ({ rows, totalMinor: TOTAL, pressed: true });

    it("is not while a field is being typed in, and is once it is left", () => {
      const typing = [deposit("25x"), balance("14")];
      expect(say(typing, null)).toEqual([]);
      expect(say(typing, left(FIRST_ROWS))).toEqual([]);
      expect(say(typing, left(typing))).toEqual(["Write a percentage like 25 or 33.33, up to 99.99."]);
      // It stays while the next field is filled, and goes as this one is put right.
      expect(say([deposit("25x"), balance("7")], left(typing))).toEqual(["Write a percentage like 25 or 33.33, up to 99.99."]);
      expect(say([deposit("25y"), balance("14")], left(typing))).toEqual([]);
    });

    it("is not of an empty field until Save was pressed over it, and then until it is filled", () => {
      expect(say(FIRST_ROWS, left(FIRST_ROWS))).toEqual([]);
      expect(say(FIRST_ROWS, pressed(FIRST_ROWS))).toEqual(["Give a percentage or an amount.", "Give the number of days."]);
      const next = [deposit("25"), balance("")];
      expect(say(next, pressed(FIRST_ROWS))).toEqual(["Give the number of days."]);
      expect(say(next, left(next, pressed(FIRST_ROWS)))).toEqual(["Give the number of days."]);
      // A row added since was no part of that press.
      const more = withPayment(FIRST_ROWS);
      expect(say(more, pressed(FIRST_ROWS))).toEqual([]);
      expect(say(more, left(more, pressed(FIRST_ROWS)))).toEqual([]);
    });

    it("is, of a sum, only for the total it was judged by", () => {
      const whole = [deposit("600", { share: "amount" }), balance("14")];
      // The price above is being typed: £1, £12, £129…
      expect(say(whole, left(whole), { total: 100 })).toEqual([]);
      expect(problemsToSay(read(whole, 100).problems, whole, 100, judgedOnLeaving(null, whole, 100), false)).toHaveLength(1);
    });

    it("is at once where the days of an earlier version cannot stand any more, and nobody has written here", () => {
      const typed = [deposit("25"), balance("", { when: "date", date: "2027-01-31" })];
      expect(say(typed, null, { asItCame: true })).toEqual(["That day has passed."]);
      expect(say(typed, null)).toEqual([]);
      expect(say(typed, left(typed))).toEqual(["That day has passed."]);
    });
  });
});

describe("a draft's payments", () => {
  it("are the version's own until somebody writes, and none once they are left out", () => {
    expect(paymentsOf(null, undefined)).toBeNull();
    expect(paymentsOf({ schedule: THREE_PAYMENTS }, undefined)).toEqual(THREE);
    expect(paymentsOf({ schedule: THREE_PAYMENTS }, null)).toBeNull();
    expect(paymentsOf({ schedule: THREE_PAYMENTS }, FIRST_ROWS)).toBe(FIRST_ROWS);
  });

  it("are the same however they are typed, and not where a share or a day is another", () => {
    expect(samePayments(THREE, [deposit("25.0"), row({ figure: "50.00", days: "060" }), balance("14", { date: "2027-05-01" })])).toBe(true);
    expect(samePayments([balance("0")], [balance("", { when: "day" })])).toBe(true);
    expect(samePayments(null, null)).toBe(true);
    for (const other of [null, THREE.slice(1), [deposit("25"), row({ figure: "50", days: "61" }), balance("14")], [deposit("25", { share: "amount" }), ...THREE.slice(1)]]) {
      expect(samePayments(THREE, other)).toBe(false);
    }
  });

  it("are copied in words, whatever is missing", () => {
    expect(paymentRowWords([deposit("25"), row({ share: "amount", figure: "500", when: "date", date: "2027-03-31" }), row({}), balance("14")])).toEqual([
      "Deposit: 25%, on acceptance", "Second payment: £500, by 31 March 2027", "Third payment: how much is not said, when is not said", "Balance: the rest, 14 days before the event",
    ]);
  });
});

describe("a save refused for its payments", () => {
  const refusal = (code: string, details?: unknown): unknown => paymentsRefusalOf(new ApiError(409, "Refused", code, details), THREE_PAYMENTS);
  it("is known by its code, with the payment and why, and is of the payments that were sent", () => {
    const of = paymentsKey(THREE_PAYMENTS);
    expect(refusal(SCHEDULE_REFUSED, { at: 2, refusal: "out_of_order" })).toEqual({ of, refused: { at: 2, refusal: "out_of_order" } });
    expect(refusal(SCHEDULE_CHANGED, THREE_PAYMENTS)).toEqual({ of, refused: null });
    expect(refusal(SCHEDULE_REFUSED, { at: 2, refusal: "a reason of a later release" })).toBeNull();
    expect(refusal("REVISION_CONFLICT")).toBeNull();
    expect(paymentsRefusalOf(new Error("offline"), THREE_PAYMENTS)).toBeNull();
  });
});
