import { describe, expect, it } from "vitest";
import type { DepositRequestView, DeskDeposit } from "@omnitwin/types";
import { AROUND_THE_DAY, THREE_UNDATED, standing } from "../../../../test/agreed-payments.js";
import { agreedDepositWords, dueNextMinor, notOnRecordWords, partLine, partsReached, rowDue, standingNotes } from "../standing-format.js";

// ---------------------------------------------------------------------------
// The agreed payments beside what is on record, in the office's words.
// ---------------------------------------------------------------------------

type Told = Parameters<typeof standing>[0];
/** The lines as the panel puts them together. The answer says for which day it is, and that is the day they go by. */
function lines(told: Told = {}, today = "2027-04-20", onItsWay: readonly number[] = []): readonly string[] {
  const read = standing({ today, ...told });
  const reached = partsReached(read.parts, onItsWay);
  return read.parts.map((part) => {
    const { what, stands, rest } = partLine(part, read, reached.has(part));
    return [what, stands === null ? null : `**${stands}**`, rest].filter((words) => words !== null).join(" · ");
  });
}

describe("each agreed payment", () => {
  it("is paid, due since its day with what has come of it, or to come by its day", () => {
    expect(lines({ heldMinor: 500_000 })).toEqual([
      "Deposit · £3,222.45 · **paid**",
      "Second payment · £6,444.90 · **£4,667.35 due since 6 April 2027** · £1,777.55 on record",
      "Balance · £3,222.45 · by 22 May 2027",
    ]);
    expect(lines({ heldMinor: 500_000 }, "2027-04-05")[1]).toBe("Second payment · £6,444.90 · by 6 April 2027, £1,777.55 on record");
    expect(lines({ heldMinor: 500_000 }, "2027-04-06")[1]).toBe("Second payment · £6,444.90 · **£4,667.35 due today, 6 April 2027** · £1,777.55 on record");
  });

  it("on acceptance is due since the yes, and since the day it was written down where the venue did that", () => {
    expect(lines()[0]).toBe("Deposit · £3,222.45 · **£3,222.45 due since 3 March 2027, when it was accepted**");
    expect(lines({ recordedOn: "2027-04-10", recordedByVenue: true }).slice(0, 2)).toEqual([
      "Deposit · £3,222.45 · **£3,222.45 due since 10 April 2027, when the acceptance was recorded**",
      "Second payment · £6,444.90 · **£6,444.90 due since 10 April 2027, when the acceptance was recorded**",
    ]);
  });

  it("agreed without a day is due now by what it counts from, with no date that nobody was told, and never since", () => {
    expect(lines({ schedule: THREE_UNDATED, agreedForDay: null, heldMinor: 500_000 }).slice(1)).toEqual([
      "Second payment · £6,444.90 · **£4,667.35 due now, 60 days before the event** · £1,777.55 on record",
      "Balance · £3,222.45 · by 22 May 2027",
    ]);
    expect(lines({ schedule: THREE_UNDATED, agreedForDay: null, eventDay: null }).slice(1)).toEqual([
      "Second payment · £6,444.90 · 60 days before the event", "Balance · £3,222.45 · 14 days before the event",
    ]);
  });

  it("is asked for no more once the event is off", () => {
    expect(lines({ goingAhead: false, heldMinor: 500_000 })).toEqual([
      "Deposit · £3,222.45 · **paid**", "Second payment · £6,444.90 · £1,777.55 on record", "Balance · £3,222.45 · none of it on record",
    ]);
  });

  it("is due since a day by the day it was read for, whatever day it is where the page is looked at", () => {
    const second = (today: string): string | undefined => lines({ heldMinor: 322_245 }, today)[1];
    expect([second("2027-04-05"), second("2027-04-06"), second("2027-04-07")]).toEqual([
      "Second payment · £6,444.90 · by 6 April 2027", "Second payment · £6,444.90 · **£6,444.90 due today, 6 April 2027**", "Second payment · £6,444.90 · **£6,444.90 due since 6 April 2027**",
    ]);
  });

  it("is said without weight while a bank payment for it is on its way, and with it where that does not reach", () => {
    expect(lines({}, "2027-04-20", [322_245]).slice(0, 2)).toEqual([
      "Deposit · £3,222.45 · £3,222.45 due since 3 March 2027, when it was accepted", "Second payment · £6,444.90 · **£6,444.90 due since 6 April 2027**",
    ]);
    // It goes to the first payment that is not whole yet, as money that has come does, and what is over to the next.
    expect(lines({ heldMinor: 100_000 }, "2027-04-20", [322_245]).slice(0, 2)).toEqual([
      "Deposit · £3,222.45 · £2,222.45 due since 3 March 2027, when it was accepted, £1,000.00 on record", "Second payment · £6,444.90 · £6,444.90 due since 6 April 2027",
    ]);
    expect(lines({ heldMinor: 322_245 }, "2027-04-20", [100_000])[1]).toBe("Second payment · £6,444.90 · £6,444.90 due since 6 April 2027");
  });
});

describe("what stands under them", () => {
  it("is what is held of it all, and what is over", () => {
    expect(standingNotes(standing())).toEqual(["Nothing of £12,889.80 is on record."]);
    expect(standingNotes(standing({ heldMinor: 500_000 }))).toEqual(["£5,000.00 of £12,889.80 is on record."]);
    expect(standingNotes(standing({ heldMinor: 1_288_980 }))).toEqual(["The venue has all of it on record."]);
    expect(standingNotes(standing({ heldMinor: 1_300_000 }))).toEqual(["The venue has all of it on record.", "£110.20 more than was agreed is on record."]);
  });

  it("says of a bank payment on its way that it is not counted yet, once the event is off too", () => {
    const settling = "A bank payment of £3,222.45 is on its way. It is not counted here yet.";
    expect(standingNotes(standing(), [322_245])).toEqual(["Nothing of £12,889.80 is on record.", settling]);
    expect(standingNotes(standing({ goingAhead: false }), [322_245])).toEqual(["This event is not going ahead, so nothing more is counted as due. Nothing is on record.", settling]);
  });

  it("says that the days stay as the event moves, where one of them counts from it", () => {
    const moved = "The event is on 12 June 2027 now. These days were agreed for 5 June 2027 and stay as they are.";
    expect(standingNotes(standing({ eventDay: "2027-06-12" }))).toContain(moved);
    // Nothing that was kept counts from the event: its days were not there yet.
    expect(standingNotes(standing({ eventDay: "2027-06-12", schedule: THREE_UNDATED }))).toHaveLength(1);
    expect(standingNotes(standing({ eventDay: null }))).toHaveLength(1);
  });

  it("is that nothing more is counted as due, once the event is off", () => {
    expect(standingNotes(standing({ goingAhead: false, heldMinor: 500_000 }))).toEqual(["This event is not going ahead, so nothing more is counted as due. £5,000.00 is on record."]);
    expect(standingNotes(standing({ goingAhead: false }))).toEqual(["This event is not going ahead, so nothing more is counted as due. Nothing is on record."]);
  });
});

describe("beside Archive, and in a payment's form", () => {
  it("says what is not on record, and nothing where all is, the event is off or nobody can say", () => {
    expect(notOnRecordWords(standing({ heldMinor: 822_245 }))).toBe("£4,667.35 of the agreed payments is not on record here.");
    expect([standing({ heldMinor: 1_288_980 }), standing({ goingAhead: false }), null].map(notOnRecordWords)).toEqual([null, null, null]);
  });

  it("starts with what is left of the first payment that has not wholly come", () => {
    expect([0, 100_000, 322_245, 500_000, 1_288_980].map((heldMinor) => dueNextMinor(standing({ heldMinor })))).toEqual([322_245, 222_245, 644_490, 466_735, null]);
    expect([dueNextMinor(undefined), dueNextMinor(standing({ goingAhead: false }))]).toEqual([null, null]);
    // Less what is on its way: nobody holds that in their hand.
    expect([[322_245], [100_000], [100_000, 222_245], [500_000]].map((onItsWay) => dueNextMinor(standing(), onItsWay))).toEqual([null, 222_245, null, null]);
  });
});

describe("in the deposit's own section", () => {
  const request = (amountMinor: number, state: DepositRequestView["state"] = "requested"): DepositRequestView => ({
    id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state, basis: "amount", percentBasisPoints: null, amountMinor, currency: "GBP",
    quoteTotalMinor: 1_288_980, proposalVersion: 2, createdAt: "2027-03-04T10:00:00.000Z", cancelledAt: null, payments: [],
  });

  it("names the deposit that was agreed beside a request for another sum, and one that stands though it has all come", () => {
    expect(agreedDepositWords(standing(), request(100_000), false)).toBe("£3,222.45 was agreed as the deposit. This request is for £1,000.00.");
    expect(agreedDepositWords(standing(), request(322_245), false)).toBeNull();
    expect(agreedDepositWords(standing({ heldMinor: 322_245 }), request(322_245), false)).toBe("The agreed deposit of £3,222.45 is on record already, and this request still stands.");
    expect(agreedDepositWords(standing({ heldMinor: 322_245 }), request(322_245, "paid"), false)).toBeNull();
  });

  it("says what has come of it where no request stands", () => {
    expect(agreedDepositWords(standing(), null, false)).toBe("£3,222.45 was agreed as the deposit.");
    expect(agreedDepositWords(standing({ heldMinor: 500_000 }), null, false)).toBe("No card request was made. £3,222.45 is on record for the agreed deposit.");
    expect(agreedDepositWords(standing({ heldMinor: 100_000 }), null, true)).toBe("£1,000.00 of the agreed deposit of £3,222.45 is on record.");
  });

  it("says nothing where payments were not agreed, or the first is not a deposit", () => {
    expect([agreedDepositWords(undefined, null, false), agreedDepositWords(standing({ depositFirst: false }), null, false)]).toEqual([null, null]);
  });
});

describe("on the desk's row", () => {
  const due = (dueSince?: DeskDeposit["dueSince"]): DeskDeposit => ({ state: "paid", amountMinor: 322_245, heldMinor: 322_245, currency: "GBP", toCome: false, dueSince });

  it("says what is due beside the deposit, and since when where that was agreed, by the day it was read for", () => {
    const today = "2027-04-20";
    expect(rowDue(due({ minor: 466_735, day: "2027-04-06", sinceMinor: 466_735, today }))).toBe("£4,667.35 due since 6 April");
    expect(rowDue(due({ minor: 788_980, day: "2027-04-06", sinceMinor: 466_735, today }))).toBe("£7,889.80 due, £4,667.35 of it since 6 April");
    expect(rowDue(due({ minor: 466_700, day: "2026-12-06", sinceMinor: 466_700, today }))).toBe("£4,667 due since 6 December 2026");
    expect(rowDue(due({ minor: 466_735, day: today, sinceMinor: 466_735, today }))).toBe("£4,667.35 due today");
    expect(rowDue(due({ minor: 466_735, day: null, sinceMinor: 0, today }))).toBe("£4,667.35 due");
    expect([rowDue(due()), rowDue(null)]).toEqual([null, null]);
  });
});

it("reproaches nobody", () => {
  const said = [undefined, AROUND_THE_DAY, THREE_UNDATED].flatMap((schedule) => [0, 100_000, 500_000, 1_300_000].flatMap((heldMinor) => [true, false].flatMap((goingAhead) => {
    const told = { schedule, heldMinor, goingAhead, today: "2027-07-20" };
    return [...lines(told, told.today), ...standingNotes(standing(told)), notOnRecordWords(standing(told)) ?? ""];
  })));
  expect(said.join(" ")).not.toMatch(/overdue|outstanding|arrears|late\b|owe|thank/iu);
});
