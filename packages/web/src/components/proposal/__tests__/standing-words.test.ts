import { afterEach, describe, expect, it, vi } from "vitest";
import type { Schedule } from "@omnitwin/types";
import { AROUND_THE_DAY, ONE_PAYMENT, THREE_PAYMENTS, THREE_UNDATED, standing } from "../../../test/agreed-payments.js";
import { clientPartWords, clientStandingWords, howToPay, nextPayment } from "../standing-words.js";

// ---------------------------------------------------------------------------
// What the client reads of the payments they agreed: what has come of each,
// what comes next, and how to pay it.
// ---------------------------------------------------------------------------

type Told = Parameters<typeof standing>[0];
/** The API's answer says for which day it is, and that is the day the words go by. */
const lines = (told: Told = {}, today = "2027-04-20"): readonly string[] => {
  const read = standing({ today, ...told });
  return read.parts.map((part) => clientPartWords(part, read));
};
const next = (told: Told = {}, today = "2027-04-20"): string | null => {
  const found = nextPayment(standing({ today, ...told }));
  return found === null ? null : `${found.next} ${found.paidAlready}`;
};

afterEach(() => { vi.useRealTimers(); });

describe("each payment", () => {
  it("is received, or due with what has come of it", () => {
    expect(lines({ heldMinor: 500_000 }, "2027-04-05")).toEqual(["received", "£1,777.55 received, £4,667.35 due by 6 April 2027", "due by 22 May 2027"]);
    expect(lines({ heldMinor: 500_000 }, "2027-04-06")[1]).toBe("£1,777.55 received, £4,667.35 due today, 6 April 2027");
    expect(lines({ heldMinor: 500_000 })[1]).toBe("£1,777.55 received, £4,667.35 due since 6 April 2027");
  });

  it("goes by the day it was read for, however late the reader's own clock is", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-04-07T00:30:00.000Z") });
    expect(lines({ heldMinor: 500_000 }, "2027-04-05")[1]).toBe("£1,777.55 received, £4,667.35 due by 6 April 2027");
    expect(lines({ heldMinor: 500_000 }, "2027-04-06")[1]).toBe("£1,777.55 received, £4,667.35 due today, 6 April 2027");
    expect(next({ heldMinor: 500_000 }, "2027-04-05")).toBe("Next: £4,667.35 by 6 April 2027. If you have paid it already, the venue has not written it down yet.");
  });

  it("on acceptance is never since, and has the day the venue wrote a yes down where it did", () => {
    expect(lines()[0]).toBe("due on acceptance (3 March 2027)");
    expect(lines({ recordedOn: "2027-04-10", recordedByVenue: true })).toEqual([
      "due on acceptance (recorded 10 April 2027)", "due on acceptance (recorded 10 April 2027)", "due by 22 May 2027",
    ]);
  });

  it("agreed without a day is due now once its day has come, by what it counts from: no date that nobody told them, and never since", () => {
    expect(lines({ schedule: THREE_UNDATED, heldMinor: 322_245 })).toEqual(["received", "due now, 60 days before your event", "due by 22 May 2027"]);
    expect(lines({ schedule: THREE_UNDATED, heldMinor: 500_000 })[1]).toBe("£1,777.55 received, £4,667.35 due now, 60 days before your event");
    expect(lines({ schedule: THREE_UNDATED, eventDay: null }).slice(1)).toEqual(["due 60 days before your event", "due 14 days before your event"]);
    const around: Schedule = { parts: AROUND_THE_DAY.parts.map((part) => (part.due.on === "date" ? part : { ...part, dueOn: null })) };
    expect(lines({ schedule: around }, "2027-06-05").slice(1)).toEqual(["due now, on the day of your event", "due by 19 June 2027"]);
    expect(lines({ schedule: around }, "2027-06-19").slice(1)).toEqual(["due now, on the day of your event", "due now, 14 days after your event"]);
  });

  it("agreed without a day, and accepted later than that, says no day before their yes", () => {
    const told = { schedule: THREE_UNDATED, recordedOn: "2027-04-15", heldMinor: 322_245 };
    expect(lines(told)[1]).toBe("due now, 60 days before your event");
    expect(next(told)).toBe("Next: £6,444.90, due now, 60 days before your event. If you have paid it already, the venue has not written it down yet: please tell them.");
    // On the day of the yes itself nobody has been late with anything.
    expect(next(told, "2027-04-15")).toBe("Next: £6,444.90, due now, 60 days before your event. If you have paid it already, the venue has not written it down yet.");
  });

  it("in a state that a later release adds says what has come of it, and no more", () => {
    const [, second] = standing({ heldMinor: 500_000 }).parts;
    expect(second === undefined ? null : clientPartWords({ ...second, state: "waived" }, standing())).toBe("£1,777.55 received");
  });
});

describe("the next one", () => {
  const written = "If you have paid it already, the venue has not written it down yet";

  it("is by its day until then, and since it from the day after", () => {
    expect(next({ heldMinor: 500_000 }, "2027-04-05")).toBe(`Next: £4,667.35 by 6 April 2027. ${written}.`);
    expect(next({ heldMinor: 500_000 }, "2027-04-06")).toBe(`Next: £4,667.35, due today, 6 April 2027. ${written}: please tell them.`);
    expect(next({ heldMinor: 500_000 }, "2027-04-07")).toBe(`Next: £4,667.35, due since 6 April 2027. ${written}: please tell them.`);
  });

  it("is all that is due, where more than one payment is", () => {
    const some = "If you have paid any of it already, the venue has not written that down yet";
    expect(next({ heldMinor: 177_755 })).toBe(`Next: £7,889.80, for the two payments that are due. ${some}: please tell them.`);
    expect(next({}, "2027-05-22")).toBe(`Next: £12,889.80, for the three payments that are due. ${some}: please tell them.`);
    // One comes due today by a day that nobody was told, beside a deposit that has waited since March.
    expect(next({ schedule: THREE_UNDATED }, "2027-04-06")).toBe(`Next: £9,667.35, for the two payments that are due. ${some}: please tell them.`);
    // Both fell due as the venue wrote their yes down, today.
    expect(next({ recordedOn: "2027-04-10", recordedByVenue: true }, "2027-04-10")).toBe(`Next: £9,667.35, for the two payments that are due. ${some}.`);
    expect([nextPayment(standing()), nextPayment(standing({ heldMinor: 322_245 }))].map((found) => [found?.leftMinor, found?.withFirst])).toEqual([[966_735, true], [644_490, false]]);
  });

  it("is, with nothing due, the first to come by its day, and one that has no day yet comes last", () => {
    const [deposit, half, rest] = THREE_PAYMENTS.parts;
    if (deposit === undefined || half === undefined || rest === undefined) throw new Error("three payments");
    const mixed: Schedule = { parts: [
      { ...deposit, dueOn: null, due: { on: "before_event", days: 14 } },
      { ...half, due: { on: "date", date: "2027-05-30" }, dueOn: "2027-05-30" },
      { ...rest, due: { on: "date", date: "2027-05-01" }, dueOn: "2027-05-01" },
    ] };
    expect(next({ schedule: mixed, eventDay: null })).toBe(`Next: £3,222.45 by 1 May 2027. ${written}.`);
    expect(next({ schedule: { parts: mixed.parts.slice(0, 1) }, eventDay: null })).toBe(`Next: £3,222.45, due 14 days before your event. ${written}.`);
  });

  it("tells nobody to ring on the day they said yes", () => {
    expect(next({}, "2027-03-03")).toBe(`Next: £3,222.45, due on acceptance (3 March 2027). ${written}.`);
    expect(next({}, "2027-03-04")).toBe(`Next: £3,222.45, due on acceptance (3 March 2027). ${written}: please tell them.`);
  });

  it("waits for the event's day where it has none, and is due after it where that was agreed", () => {
    expect(next({ schedule: THREE_UNDATED, eventDay: null, heldMinor: 322_245 })).toBe(`Next: £6,444.90, due 60 days before your event. ${written}.`);
    expect(next({ schedule: AROUND_THE_DAY, heldMinor: 966_735 }, "2027-06-20")).toBe(`Next: £3,222.45, due since 19 June 2027. ${written}: please tell them.`);
  });

  it("is none where the venue has it all, or the event is off", () => {
    expect([next({ heldMinor: 1_288_980 }), next({ goingAhead: false })]).toEqual([null, null]);
    expect(clientStandingWords(standing({ heldMinor: 1_288_980 }))).toBe("The venue has all of it on record.");
    expect(clientStandingWords(standing({ heldMinor: 1_300_000 }))).toBe("The venue has all of it on record. £110.20 more than was agreed is on record: ask the venue about it.");
    expect(clientStandingWords(standing({ heldMinor: 500_000 }))).toBeNull();
    expect(clientStandingWords(standing({ goingAhead: false, heldMinor: 279_500 })))
      .toBe("The venue has this event down as not going ahead, so nothing more is asked for here. £2,795.00 from you is on record: ask the venue what becomes of it.");
    expect(clientStandingWords(standing({ goingAhead: false }))).toBe("The venue has this event down as not going ahead, so nothing more is asked for here.");
  });

  const how = (told: Told, card: Parameters<typeof howToPay>[2], today = "2027-03-20"): string | null => {
    const read = standing({ today, ...told });
    return howToPay(read, nextPayment(read), card);
  };

  it("is paid as the venue says, by card where that is asked for, and never twice while a payment is on its way", () => {
    expect(how({}, null)).toBe("Ask the venue team how to pay.");
    expect(how({}, "said below")).toBe("Where your payment stands is said below.");
    expect(how({}, { payableMinor: 322_245 })).toBe("You can pay it by card below.");
    expect(how({}, { payableMinor: 100_000 })).toBe("You can pay £1,000.00 of it by card below.");
    // Of all that is due, once more is.
    expect(how({}, { payableMinor: 322_245 }, "2027-04-20")).toBe("You can pay £3,222.45 of it by card below.");
  });

  it("is never said to be a part of it where the card request is for more than is left", () => {
    expect(how({ heldMinor: 100_000 }, { payableMinor: 322_245 })).toBe("The card request below is for £3,222.45. Ask the venue team before you pay more than £2,222.45.");
  });

  it("is not said to be the deposit where the card request is for another sum than that", () => {
    // The deposit came by bank, and the office asked for the second payment by card. Then the last one is due as well, or a part of the second came by bank.
    const second = { payableMinor: 644_490 };
    expect(how({ heldMinor: 322_245 }, second, "2027-05-22")).toBe("You can pay £6,444.90 of it by card below.");
    expect(how({ heldMinor: 422_245 }, second)).toBe("The card request below is for £6,444.90. Ask the venue team before you pay more than £5,444.90.");
    expect(how({ heldMinor: 322_245 }, { payableMinor: 100_000 })).toBe("You can pay £1,000.00 of it by card below.");
    // Nothing is left to pay at all: nobody is sent to pay it, and it is still not the deposit.
    expect(how({ heldMinor: 1_288_980 }, second)).toBe("The card request below is for £6,444.90, and nothing is left to pay. Ask the venue team before you pay it.");
  });

  it("sends nobody to pay a deposit by card that has come some other way, also where nothing is left to pay", () => {
    const held = "The card request below is for the deposit, which the venue has on record. Ask the venue team before you pay it.";
    expect(how({ heldMinor: 322_245 }, { payableMinor: 322_245 })).toBe(held);
    // The balance happens to be the same sum as the deposit was.
    expect(how({ heldMinor: 966_735 }, { payableMinor: 322_245 })).toBe(held);
    expect(how({ heldMinor: 1_288_980 }, { payableMinor: 322_245 })).toBe(held);
    // A request for exactly what is next is for that.
    expect(how({ heldMinor: 322_245 }, { payableMinor: 644_490 })).toBe("You can pay it by card below.");
    expect([null, "said below"].map((card) => how({ heldMinor: 1_288_980 }, card as null))).toEqual([null, null]);
    expect(how({ goingAhead: false, heldMinor: 322_245 }, { payableMinor: 322_245 })).toBeNull();
    // By the name that the list above it gives the payment.
    expect(how({ schedule: ONE_PAYMENT, heldMinor: 1_288_980 }, { payableMinor: 1_288_980 })).toBe("The card request below is for the payment in full, which the venue has on record. Ask the venue team before you pay it.");
    expect(how({ schedule: AROUND_THE_DAY, heldMinor: 644_490 }, { payableMinor: 644_490 })).toBe("The card request below is for the first payment, which the venue has on record. Ask the venue team before you pay it.");
  });
});
