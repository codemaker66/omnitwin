import { describe, expect, it } from "vitest";
import type { ConfirmBasis, ConfirmRule } from "@omnitwin/types";
import { factLines, wereTold, whoIsTold } from "../confirm-words.js";

// The words for confirming by the venue's rule (T-1116), where the two screens
// that share them do not reach every turn of a sentence themselves.

const RULE: ConfirmRule = { needsAccepted: false, needsSigned: false, needsDeposit: true, allowsException: false };
const NOTHING: ConfirmBasis = {
  accepted: { state: "missing", proposalId: null, version: null, at: null },
  signed: { state: "missing", agreementId: null, version: null, at: null },
  deposit: { state: "missing", requestId: null, stands: null, cameBy: null, amountMinor: null, onRecordMinor: null, currency: null },
};
const deposit = (over: Partial<ConfirmBasis["deposit"]>): string[] =>
  factLines(RULE, { ...NOTHING, deposit: { ...NOTHING.deposit, ...over } }, () => "").map(({ words }) => words);

describe("a deposit, by what is on record", () => {
  it("says what came so far, that none did, and what came where none was asked for", () => {
    expect(deposit({ amountMinor: 50_000, onRecordMinor: 20_000, currency: "GBP" })).toEqual(["Deposit not received: £200.00 of £500.00 on record"]);
    expect(deposit({ amountMinor: 50_000, onRecordMinor: 0, currency: "GBP" })).toEqual(["Deposit not received"]);
    expect(deposit({ state: "met", stands: "partially_refunded", cameBy: "card", amountMinor: 50_000, onRecordMinor: 45_000, currency: "GBP" }))
      .toEqual(["Deposit received: £450.00 of £500.00 on record, by card in Stripe's test mode: no real money moved"]);
    expect(deposit({ state: "met", cameBy: "written_down", onRecordMinor: 30_000, currency: "GBP" })).toEqual(["Deposit received: £300.00 on record"]);
  });

  it("names the one that was agreed, its sum where the reader may see one, and that none is agreed before the event", () => {
    const agreed = { agreed: true, amountMinor: 322_245, currency: "GBP" };
    expect(deposit({ ...agreed, onRecordMinor: 0 })).toEqual(["Agreed deposit of £3,222.45 not received"]);
    expect(deposit({ ...agreed, onRecordMinor: 100_000 })).toEqual(["Agreed deposit not received: £1,000.00 of £3,222.45 on record"]);
    expect(deposit({ ...agreed, state: "met", cameBy: "written_down", onRecordMinor: 322_245 })).toEqual(["Agreed deposit received: £3,222.45 of £3,222.45 on record"]);
    expect(deposit({ ...agreed, state: "met", cameBy: "card", onRecordMinor: 322_245 }))
      .toEqual(["Agreed deposit received: £3,222.45 of £3,222.45 on record. What came by card was in Stripe's test mode: no real money moved"]);
    expect(deposit({ agreed: true })).toEqual(["Agreed deposit not received"]);
    expect(deposit({ noneAgreed: true, onRecordMinor: 50_000, currency: "GBP" })).toEqual(["No payment is agreed before the event"]);
  });
});

describe("who is told", () => {
  it("names each person once, and the office for a hold that nobody owns", () => {
    expect(whoIsTold([])).toBe("Nobody else holds the room then.");
    expect(whoIsTold(["Rob Hay", "Rob Hay"])).toBe("Rob Hay, who holds the room then too, will be told.");
    expect(whoIsTold(["Rob Hay", "Anna Bell"])).toBe("Rob Hay and Anna Bell, who hold the room then too, will be told.");
    expect(whoIsTold([null, null])).toBe("The office will be told about 2 holds on the room then that nobody owns.");
    expect(whoIsTold(["Rob Hay", null])).toBe(
      "Rob Hay, who holds the room then too, will be told, and the office will be told about a hold on the room then that nobody owns.");
  });

  it("says that the room is closed then, and never that nobody else holds it", () => {
    expect(whoIsTold([], ["Floor being sanded"])).toBe("The room is closed then: Floor being sanded.");
    expect(whoIsTold(["Rob Hay"], ["Floor being sanded.", "Fire doors tested"])).toBe(
      "The room is closed then: Floor being sanded and Fire doors tested. Rob Hay, who holds the room then too, will be told.");
    expect(whoIsTold([], ["  "])).toBe("The room is closed then.");
    expect(wereTold(0, [], ["Floor being sanded"])).toBe("The room is closed then: Floor being sanded.");
  });

  it("names whoever was told only where the names are of the holds that were counted", () => {
    expect(wereTold(0, [])).toBe("Nobody else held the room then.");
    expect(wereTold(2, ["Rob Hay", "Anna Bell"])).toBe("Rob Hay and Anna Bell, who hold the room then too, have been told. Nothing was released.");
    // One more hold came between the reading and the press.
    expect(wereTold(2, ["Rob Hay"])).toBe("2 other holds were on the room then, and notices about them went out. Nothing was released.");
    expect(wereTold(1, [null])).toBe("One other hold was on the room then, and a notice about it went out. Nothing was released.");
  });
});
