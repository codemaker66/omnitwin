import { describe, expect, it } from "vitest";
import { AROUND_THE_DAY, THREE_UNDATED, standing } from "../../../test/agreed-payments.js";
import { clientPartWords, clientStandingWords, howToPay, nextPayment } from "../standing-words.js";

// ---------------------------------------------------------------------------
// What the client reads of the payments they agreed: what has come of each,
// what comes next, and how to pay it.
// ---------------------------------------------------------------------------

type Told = Parameters<typeof standing>[0];
const by = (told: Told, today: string) => ({ today, recordedByVenue: told?.recordedByVenue ?? false });
const lines = (told: Told = {}, today = "2027-04-20"): readonly string[] => standing({ today, ...told }).parts.map((part) => clientPartWords(part, by(told, today)));
const next = (told: Told = {}, today = "2027-04-20"): string | null => {
  const found = nextPayment(standing({ today, ...told }).parts, by(told, today));
  return found === null ? null : `${found.next} ${found.paidAlready}`;
};

describe("each payment", () => {
  it("is received, or due with what has come of it", () => {
    expect(lines({ heldMinor: 500_000 }, "2027-04-05")).toEqual(["received", "£1,777.55 received, £4,667.35 due by 6 April 2027", "due by 22 May 2027"]);
    expect(lines({ heldMinor: 500_000 }, "2027-04-06")[1]).toBe("£1,777.55 received, £4,667.35 due today, 6 April 2027");
    expect(lines({ heldMinor: 500_000 })[1]).toBe("£1,777.55 received, £4,667.35 due since 6 April 2027");
  });

  it("on acceptance is never since, and has the day the venue wrote a yes down where it did", () => {
    expect(lines()[0]).toBe("due on acceptance (3 March 2027)");
    expect(lines({ recordedOn: "2027-04-10", recordedByVenue: true })).toEqual([
      "due on acceptance (recorded 10 April 2027)", "due on acceptance (recorded 10 April 2027)", "due by 22 May 2027",
    ]);
  });

  it("agreed without a day is counted from the event's, and never since", () => {
    expect(lines({ schedule: THREE_UNDATED, heldMinor: 322_245 })).toEqual(["received", "due, counted from your event's day: 6 April 2027", "due by 22 May 2027"]);
    expect(lines({ schedule: THREE_UNDATED, eventDay: null }).slice(1)).toEqual(["due 60 days before your event", "due 14 days before your event"]);
  });

  it("in a state that a later release adds says what has come of it, and no more", () => {
    const [, second] = standing({ heldMinor: 500_000 }).parts;
    expect(second === undefined ? null : clientPartWords({ ...second, state: "waived" }, by({}, "2027-04-20"))).toBe("£1,777.55 received");
  });
});

describe("the next one", () => {
  const written = "If you have paid it already, the venue has not written it down yet";

  it("is by its day until then, and since it from the day after", () => {
    expect(next({ heldMinor: 500_000 }, "2027-04-05")).toBe(`Next: £4,667.35 by 6 April 2027. ${written}.`);
    expect(next({ heldMinor: 500_000 }, "2027-04-06")).toBe(`Next: £4,667.35, due today, 6 April 2027. ${written}: please tell them.`);
    expect(next({ heldMinor: 500_000 }, "2027-04-07")).toBe(`Next: £4,667.35, due since 6 April 2027. ${written}: please tell them.`);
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
    expect(clientStandingWords(standing({ heldMinor: 1_300_000 }))).toBe("The venue has all of it on record. £110.20 more than was agreed is on record.");
    expect(clientStandingWords(standing({ heldMinor: 500_000 }))).toBeNull();
    expect(clientStandingWords(standing({ goingAhead: false, heldMinor: 279_500 })))
      .toBe("The venue has this event down as not going ahead, so nothing more is asked for here. £2,795.00 from you is on record: ask the venue what becomes of it.");
    expect(clientStandingWords(standing({ goingAhead: false }))).toBe("The venue has this event down as not going ahead, so nothing more is asked for here.");
  });

  it("is paid as the venue says, by card where that is asked for, and never twice while a card payment is on its way", () => {
    expect([null, { payableMinor: 322_245 }, { payableMinor: 100_000 }, "said below"].map((card) => howToPay(322_245, card as Parameters<typeof howToPay>[1]))).toEqual([
      "Ask the venue team how to pay.", "You can pay it by card below.", "You can pay £1,000.00 of it by card below.", "Where your card payment stands is said below.",
    ]);
  });
});
