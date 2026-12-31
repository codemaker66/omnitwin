import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Schedule } from "@omnitwin/types";
import { AROUND_THE_DAY, ONE_PAYMENT, THREE_PAYMENTS, THREE_UNDATED } from "../../../test/agreed-payments.js";
import {
  OF_CLIENT, TO_CLIENT, acceptedAsOf, paymentLines, paymentNotes, paymentsBesideTotal, proposalAsOf, scheduleSentence, type EventDay, type PaymentsAsOf, type Voice,
} from "../schedule-words.js";

// ---------------------------------------------------------------------------
// When a quote is to be paid, in words: a line for each payment, what a day
// that has passed means, and all of it in one breath where the client says yes.
// ---------------------------------------------------------------------------

const lines = (schedule: Schedule, voice: Voice = TO_CLIENT, eventDay: EventDay = null): string[] =>
  paymentLines(schedule, eventDay, "GBP", voice).map(({ what, amount }) => `${what} | ${amount}`);
const notes = (schedule: Schedule, asOf: PaymentsAsOf, voice: Voice = TO_CLIENT, eventDay: EventDay = null): readonly string[] => paymentNotes(schedule, eventDay, asOf, voice);
const sentence = (schedule: Schedule, today: string, eventDay: EventDay = null): string => scheduleSentence(schedule, eventDay, "GBP", today);
const open = (day: string): PaymentsAsOf => ({ accepted: false, day });
const accepted = (day: string, byVenue = false): PaymentsAsOf => ({ accepted: true, byVenue, day });
const FIRST = THREE_PAYMENTS.parts.slice(0, 1);

describe("a line for each payment", () => {
  it("gives its name, its day in full and its amount, and never the share it was typed as", () => {
    expect(lines(THREE_PAYMENTS)).toEqual([
      "Deposit, on acceptance | £3,222.45", "Second payment, by 6 April 2027 | £6,444.90", "Balance, by 22 May 2027 | £3,222.45",
    ]);
    expect(lines(ONE_PAYMENT)).toEqual(["Payment in full, by 29 April 2027 | £12,889.80"]);
    expect(lines(THREE_PAYMENTS).join(" ")).not.toContain("%");
  });

  it("calls no payment a deposit that is not due on acceptance, and says the event's own day as what it is", () => {
    expect(lines(AROUND_THE_DAY)).toEqual([
      "First payment, by 31 March 2027 | £6,444.90", "Second payment, on the day of the event, 5 June 2027 | £3,222.45", "Balance, by 19 June 2027 | £3,222.45",
    ]);
  });

  it("counts from the event in words while it has no day, to the client and to anybody else", () => {
    expect(lines(THREE_UNDATED)).toEqual([
      "Deposit, on acceptance | £3,222.45", "Second payment, 60 days before your event | £6,444.90", "Balance, 14 days before your event | £3,222.45",
    ]);
    expect(lines(THREE_UNDATED, OF_CLIENT)[1]).toBe("Second payment, 60 days before the event | £6,444.90");
    const due = (on: "before_event" | "after_event", days: number): string | undefined => lines({ parts: [...FIRST, { share: { of: "rest" }, due: { on, days }, amountMinor: 966_735, dueOn: null }] })[1];
    expect(due("before_event", 1)).toBe("Balance, 1 day before your event | £9,667.35");
    expect(due("before_event", 0)).toBe("Balance, on the day of your event | £9,667.35");
    expect(due("after_event", 1)).toBe("Balance, 1 day after your event | £9,667.35");
    expect(due("after_event", 14)).toBe("Balance, 14 days after your event | £9,667.35");
  });
});

describe("what a day that has passed means", () => {
  it("is said from the day after it, while the client may still say yes", () => {
    expect(notes(THREE_PAYMENTS, open("2027-04-06"))).toEqual([]);
    expect(notes(THREE_PAYMENTS, open("2027-04-07"))).toEqual(["One of these days has passed. If you accept now, that payment is due on acceptance."]);
    expect(notes(THREE_PAYMENTS, open("2027-05-23"))).toEqual(["Some of these days have passed. If you accept now, those payments are due on acceptance."]);
    expect(notes(ONE_PAYMENT, open("2027-05-01"))).toEqual(["This day has passed. If you accept now, the payment is due on acceptance."]);
    expect(notes(THREE_PAYMENTS, open("2027-04-07"), OF_CLIENT)).toEqual(["One of these days has passed. If the client accepts now, that payment is due on acceptance."]);
  });

  it("is said of what was accepted with the day it was accepted on, and of nothing nobody can accept", () => {
    expect(notes(THREE_PAYMENTS, accepted("2027-04-06"))).toEqual([]);
    expect(notes(THREE_PAYMENTS, accepted("2027-04-07"))).toEqual(["A payment whose day had passed when the proposal was accepted, on 7 April 2027, became due that day."]);
    // Written down by the venue: its client's page names the day the yes was given on too, and that is not the one.
    expect(notes(THREE_PAYMENTS, accepted("2027-04-09", true))).toEqual(["A payment whose day had passed by 9 April 2027, when the acceptance was recorded, became due that day."]);
    expect(notes(THREE_PAYMENTS, null)).toEqual([]);
  });

  it("says once, of one that waits for it or of all that do, that a day is counted when the event has one", () => {
    expect(notes(THREE_UNDATED, open("2027-01-01"))).toEqual(["These days are counted once your event has a date."]);
    expect(notes(THREE_UNDATED, null, OF_CLIENT)).toEqual(["These days are counted once the event has a date."]);
    // Of two that are counted from the event, one was kept with its day.
    const one = { ...THREE_UNDATED, parts: THREE_UNDATED.parts.map((part, index) => index === 1 ? { ...part, dueOn: "2027-04-06" } : part) };
    expect(notes(one, open("2027-01-01"))).toEqual(["The day is counted once your event has a date."]);
  });
});

describe("a payment kept without a day", () => {
  const THE_DAY = "2027-06-05";

  it("is said by its day once the event has one, everywhere and as if it had been kept", () => {
    expect(lines(THREE_UNDATED, TO_CLIENT, THE_DAY)).toEqual(lines(THREE_PAYMENTS));
    expect(sentence(THREE_UNDATED, "2027-04-10", THE_DAY)).toBe(sentence(THREE_PAYMENTS, "2027-04-10"));
    for (const asOf of [open("2027-03-03"), open("2027-04-10"), null]) expect(notes(THREE_UNDATED, asOf, OF_CLIENT, THE_DAY)).toEqual(notes(THREE_PAYMENTS, asOf, OF_CLIENT));
    // One that was kept stays where it is, wherever the event goes.
    expect(lines(THREE_PAYMENTS, TO_CLIENT, "2027-09-18")).toEqual(lines(THREE_PAYMENTS));
  });

  it("is not said to have passed when they accepted: no day of it stood in what they said yes to", () => {
    for (const byVenue of [false, true]) expect(notes(THREE_UNDATED, accepted("2027-04-10", byVenue), TO_CLIENT, THE_DAY)).toEqual([]);
    const second = { parts: THREE_UNDATED.parts.map((part, index) => (index === 2 ? { ...part, dueOn: "2027-04-01" } : part)) };
    expect(notes(second, accepted("2027-04-10"), TO_CLIENT, THE_DAY)).toEqual(["A payment whose day had passed when the proposal was accepted, on 10 April 2027, became due that day."]);
  });

  it("is not said to wait for the event's day by a page that was not told whether there is one", () => {
    expect(paymentNotes(THREE_UNDATED, undefined, open("2027-01-01"), TO_CLIENT)).toEqual([]);
    expect(paymentLines(THREE_UNDATED, undefined, "GBP", TO_CLIENT)).toEqual(paymentLines(THREE_UNDATED, null, "GBP", TO_CLIENT));
  });
});

describe("the payments in one breath", () => {
  it("says each amount and its day, in the order they are paid", () => {
    expect(sentence(THREE_PAYMENTS, "2027-03-03")).toBe("£3,222.45 is due on acceptance, £6,444.90 by 6 April 2027 and £3,222.45 by 22 May 2027.");
    expect(sentence(ONE_PAYMENT, "2027-03-03")).toBe("All of it is due by 29 April 2027.");
    expect(sentence(AROUND_THE_DAY, "2027-03-03")).toBe("£6,444.90 is due by 31 March 2027, £3,222.45 on the day of the event, 5 June 2027 and £3,222.45 by 19 June 2027.");
    expect(sentence(THREE_UNDATED, "2027-03-03")).toBe("£3,222.45 is due on acceptance, £6,444.90 is due 60 days before your event and £3,222.45 is due 14 days before your event.");
  });

  it("says by itself, in its place, a payment whose day has passed, and that a yes makes it due", () => {
    // On its own day it is still due by it.
    expect(sentence(THREE_PAYMENTS, "2027-04-06")).toBe("£3,222.45 is due on acceptance, £6,444.90 by 6 April 2027 and £3,222.45 by 22 May 2027.");
    expect(sentence(THREE_PAYMENTS, "2027-04-10")).toBe("£3,222.45 is due on acceptance. £6,444.90 is due on acceptance too: its day, 6 April 2027, has passed. £3,222.45 is due by 22 May 2027.");
    expect(sentence(THREE_PAYMENTS, "2027-05-30")).toBe("£3,222.45 is due on acceptance. £6,444.90 is due on acceptance too: its day, 6 April 2027, has passed. £3,222.45 is due on acceptance too: its day, 22 May 2027, has passed.");
    expect(sentence(ONE_PAYMENT, "2027-05-30")).toBe("All of it is due on acceptance: its day, 29 April 2027, has passed.");
    expect(sentence(AROUND_THE_DAY, "2027-04-01")).toBe("£6,444.90 is due on acceptance: its day, 31 March 2027, has passed. £3,222.45 is due on the day of the event, 5 June 2027 and £3,222.45 by 19 June 2027.");
  });
});

describe("which day they are held against", () => {
  const TODAY = "2027-03-03";
  const at = { accepted: null, sentVersion: 2, version: 2 };

  it("is today only while a yes may still come to this version", () => {
    const today = { accepted: false, day: TODAY };
    expect(proposalAsOf({ ...at, status: "sent" }, TODAY)).toEqual(today);
    expect(proposalAsOf({ ...at, status: "draft", sentVersion: null }, TODAY)).toEqual(today);
    // On hold as it stands; a later version, previewed before it is sent, is not.
    expect(proposalAsOf({ ...at, status: "changes_requested" }, TODAY)).toBeNull();
    expect(proposalAsOf({ ...at, status: "changes_requested", version: 3 }, TODAY)).toEqual(today);
    for (const status of ["declined", "withdrawn", "expired", "archived"] as const) expect(proposalAsOf({ ...at, status }, TODAY)).toBeNull();
  });

  it("is the day of the yes once there is one, and of a yes the venue wrote down, the day it was written", () => {
    const by = "Elaine Crawford";
    // Half past midnight in Glasgow, in summer; still the evening before by the world's clock.
    expect(proposalAsOf({ ...at, status: "accepted", accepted: { by, at: "2027-04-06T23:30:00.000Z" } }, TODAY)).toEqual({ accepted: true, byVenue: false, day: "2027-04-07" });
    expect(proposalAsOf({ ...at, status: "accepted", accepted: { by, at: "2027-04-02T12:00:00.000Z", recorded: { by: "Moira Stewart", how: "phone", on: "2027-04-02", at: "2027-04-09T09:00:00.000Z" } } }, TODAY))
      .toEqual({ accepted: true, byVenue: true, day: "2027-04-09" });
    expect(proposalAsOf({ ...at, status: "accepted" }, TODAY)).toBeNull();
  });

  it("is that day for the version accepted alone, and nothing where the day is not known", () => {
    const acceptance = { version: 2, byVenue: false, on: "2027-04-07" };
    expect(acceptedAsOf(acceptance, 2)).toEqual({ accepted: true, byVenue: false, day: "2027-04-07" });
    expect([acceptedAsOf(acceptance, 1), acceptedAsOf({ ...acceptance, on: null }, 2), acceptedAsOf(null, 2)]).toEqual([null, null, null]);
  });

  it("says nothing where the version agrees no payments", () => {
    expect(paymentsBesideTotal({ schedule: undefined, eventDay: undefined, quote: null }, TODAY)).toBe("");
  });
});

// No stylesheet is applied here, so this reads the rules the printer will.
describe("on paper", () => {
  it("keeps the payments whole and on the page of the total they are parts of", () => {
    const css = readFileSync(resolve("src/components/proposal/ProposalDocument.css"), "utf8").replace(/\r\n/gu, "\n");
    const print = css.slice(css.indexOf("@media print"));
    expect(/^ *([^{}\n]*\.pd-payments[^{}\n]*) \{ break-inside: avoid; \}$/mu.exec(print)?.[1]).toContain(".pd-total");
    expect(print).toMatch(/^ *\.pd-payments \{ break-before: avoid; \}$/mu);
  });
});
