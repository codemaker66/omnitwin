import { describe, expect, it } from "vitest";
import {
  BookingReadinessSchema,
  ConfirmExceptionReasonSchema,
  SaveConfirmRuleSchema,
  basisWords,
  bookingFromDiarySearch,
  diaryBookingPath,
  missingFacts,
  newBookingRefusedByRule,
  refusedByRule,
  ruleConsequence,
  whatIsMissing,
  type ConfirmBasis,
  type ConfirmRule,
} from "../confirm-rule.js";
import { CalendarReadyToConfirmSchema, TransitionBookingSchema } from "../booking.js";

const ALL: ConfirmRule = { needsAccepted: true, needsSigned: true, needsDeposit: true, allowsException: false };
const PROPOSAL = "0a000000-0000-4000-8000-000000000001";
const MET: ConfirmBasis = {
  accepted: { state: "met", proposalId: PROPOSAL, version: 3, at: "2026-12-01T10:00:00.000Z" },
  signed: { state: "met", agreementId: "0a000000-0000-4000-8000-000000000002", version: 1, at: "2026-12-02T10:00:00.000Z" },
  deposit: {
    state: "met", requestId: "0a000000-0000-4000-8000-000000000003", stands: "paid", cameBy: "written_down",
    amountMinor: 50_000, onRecordMinor: 50_000, currency: "GBP",
  },
};
const UNKNOWN: ConfirmBasis = {
  accepted: { state: "not_known", proposalId: null, version: null, at: null },
  signed: { state: "not_known", agreementId: null, version: null, at: null },
  deposit: { state: "not_known", requestId: null, stands: null, cameBy: null, amountMinor: null, onRecordMinor: null, currency: null },
};

describe("the venue's rule for confirming", () => {
  it("says before it is saved what it does from now on, and what an exception takes", () => {
    expect(ruleConsequence(ALL)).toBe(
      "From now on, a booking can be confirmed once its proposal is accepted, its agreement is signed and its deposit is received; nobody can confirm one without that.",
    );
    expect(ruleConsequence({ ...ALL, needsSigned: false, allowsException: true })).toBe(
      "From now on, a booking can be confirmed once its proposal is accepted and its deposit is received; whoever confirms one without that has to write down why, and the reason is kept.",
    );
  });

  it("asks for something, or is turned off", () => {
    const nothing = { needsAccepted: false, needsSigned: false, needsDeposit: false, allowsException: true };
    expect(SaveConfirmRuleSchema.safeParse({ rule: nothing, seen: 0 }).success).toBe(false);
    expect(SaveConfirmRuleSchema.safeParse({ rule: null, seen: 4 }).success).toBe(true);
    expect(SaveConfirmRuleSchema.safeParse({ rule: ALL, seen: 0 }).success).toBe(true);
    // Without saying which rule it was made over, a save could write over a colleague's.
    expect(SaveConfirmRuleSchema.safeParse({ rule: ALL }).success).toBe(false);
  });
});

describe("what a booking has of it", () => {
  it("names what is missing, and only what the rule asks for", () => {
    const unpaid: ConfirmBasis = { ...MET, signed: { ...MET.signed, state: "missing" }, deposit: { ...MET.deposit, state: "missing" } };
    expect(missingFacts(ALL, unpaid)).toEqual(["signed", "deposit"]);
    expect(missingFacts({ ...ALL, needsSigned: false }, unpaid)).toEqual(["deposit"]);
    expect(whatIsMissing(ALL, { basis: unpaid, unknown: null })).toBe("the agreement is not signed and the deposit is not received");
  });

  it("names the sum where payments were agreed, only to a reader who is given one, and says where none is agreed before the event", () => {
    const missing = (deposit: Partial<ConfirmBasis["deposit"]>) => whatIsMissing(ALL, { basis: { ...MET, deposit: { ...MET.deposit, state: "missing", ...deposit } }, unknown: null });
    const agreed = { agreed: true, amountMinor: 322_245 };
    expect(missing({ ...agreed, onRecordMinor: 0 })).toBe("the agreed deposit of £3,222.45 is not received");
    expect(missing({ ...agreed, onRecordMinor: 100_000 })).toBe("£2,222.45 of the agreed deposit of £3,222.45 is not received");
    expect(missing({ agreed: true, amountMinor: null, onRecordMinor: null, currency: null })).toBe("the agreed deposit is not received");
    expect(missing({ noneAgreed: true, amountMinor: null, onRecordMinor: 100_000 })).toBe("no payment is agreed before the event");
    // Where none were agreed no sum is named, as before.
    expect(missing({ onRecordMinor: 20_000 })).toBe("the deposit is not received");
    expect(basisWords(ALL, { ...MET, deposit: { ...MET.deposit, ...agreed, onRecordMinor: 322_245 } })).toBe("accepted (version 3), signed, £3,222.45 of £3,222.45 on record");
  });

  it("never calls missing what nobody can know, and names the way to say whose a booking is, because there is one now", () => {
    expect(whatIsMissing(ALL, { basis: UNKNOWN, unknown: "no_proposal" })).toBe("no proposal is joined to this booking, so nobody can say what is on record for it. "
      + "“Join it to its enquiry”, in the booking's details in the Diary, says whose it is");
    expect(whatIsMissing(ALL, { basis: UNKNOWN, unknown: "no_proposal", enquiry: { name: "Fiona MacLeod", own: false } }))
      .toBe("no proposal is joined to this booking, so nobody can say what is on record for it. It is joined to an enquiry that has no proposal yet");
    expect(whatIsMissing(ALL, { basis: UNKNOWN, unknown: "two_accepted" })).toBe("two proposals for this event are accepted, so nobody can say which one counts");
    expect(missingFacts(ALL, UNKNOWN)).toEqual(["accepted", "signed", "deposit"]);
  });

  it("says both dates where the proposal is for another, and that nobody can say where it names none", () => {
    const days = { proposal: "2031-05-17", from: "2031-05-10", to: "2031-05-10" };
    expect(whatIsMissing(ALL, { basis: UNKNOWN, unknown: "other_day", days })).toBe("their proposal is for Saturday 17 May 2031, and this booking is for Saturday 10 May 2031");
    expect(whatIsMissing(ALL, { basis: UNKNOWN, unknown: "other_day", days: { ...days, to: "2031-05-11" } }))
      .toBe("their proposal is for Saturday 17 May 2031, and this booking is for Saturday 10 May 2031 to Sunday 11 May 2031");
    expect(whatIsMissing(ALL, { basis: UNKNOWN, unknown: "no_day" }))
      .toBe("their proposal names no date, and this event has bookings on more than one, so nobody can say which it is for");
    const elsewhere: ConfirmBasis = { ...MET, signed: { ...MET.signed, state: "missing" }, deposit: UNKNOWN.deposit };
    expect(whatIsMissing(ALL, { basis: elsewhere, unknown: null, depositFor: "2031-05-17" })).toBe("the agreement is not signed and the deposit on record is for Saturday 17 May 2031");
    expect(whatIsMissing(ALL, { basis: elsewhere, unknown: null })).toBe("the agreement is not signed and nobody can say which date the deposit on record is for");
  });

  it("refuses in a sentence that stands by itself, on a page that knows nothing of the rule", () => {
    const unpaid: ConfirmBasis = { ...MET, deposit: { ...MET.deposit, state: "missing" } };
    expect(refusedByRule(ALL, { basis: unpaid, unknown: null })).toBe(
      "Not confirmed: the deposit is not received. This venue confirms a booking once its proposal is accepted, its agreement is signed and its deposit is received. Open the booking in the Diary to see what is on record.",
    );
    expect(refusedByRule({ ...ALL, allowsException: true }, { basis: unpaid, unknown: null }))
      .toContain("Open the booking in the Diary to see what is on record, or give a reason to confirm it all the same.");
    expect(newBookingRefusedByRule(ALL, { basis: unpaid, unknown: null }))
      .toMatch(/^Not saved: the deposit is not received\. .* Save it as provisional, and confirm it from there\.$/u);
  });
});

describe("the way to one booking", () => {
  it("opens the Diary on its day with the booking, and is read back", () => {
    const path = diaryBookingPath("2031-05-10", PROPOSAL);
    expect(path).toBe(`/diary?goto=2031-05-10&booking=${PROPOSAL}`);
    expect(bookingFromDiarySearch(new URL(path, "https://venviewer.test").searchParams)).toBe(PROPOSAL);
  });

  it("is made of a day and a booking, and reads nothing else for one", () => {
    expect(() => diaryBookingPath("10 May 2031", PROPOSAL)).toThrow("day");
    expect(() => diaryBookingPath("2031-05-10", "the gala")).toThrow("booking");
    for (const search of ["", "booking=", "booking=the-gala", `hold=${PROPOSAL}`]) expect(bookingFromDiarySearch(new URLSearchParams(search))).toBeNull();
  });
});

describe("what a confirmation rested on", () => {
  it("names the version, the signature and the money", () => {
    expect(basisWords(ALL, MET)).toBe("accepted (version 3), signed, £500.00 of £500.00 on record");
    // A part given back since: what the venue holds now.
    expect(basisWords(ALL, { ...MET, deposit: { ...MET.deposit, stands: "partially_refunded", onRecordMinor: 45_000 } }))
      .toBe("accepted (version 3), signed, £450.00 of £500.00 on record");
  });

  it("says what the rule asked for and was not there, and leaves out what nobody asked for", () => {
    const unsigned: ConfirmBasis = { ...MET, signed: { ...MET.signed, state: "missing" } };
    expect(basisWords(ALL, unsigned)).toBe("accepted (version 3), not signed, £500.00 of £500.00 on record");
    expect(basisWords({ ...ALL, needsSigned: false }, unsigned)).toBe("accepted (version 3), £500.00 of £500.00 on record");
    expect(basisWords(ALL, UNKNOWN)).toBe("acceptance not known, signature not known, deposit not known");
  });

  it("says the deposit is received, and no sum, to a reader who was given none", () => {
    const noSums: ConfirmBasis = { ...MET, deposit: { ...MET.deposit, amountMinor: null, onRecordMinor: null, currency: null } };
    expect(basisWords(ALL, noSums)).toBe("accepted (version 3), signed, deposit received");
  });

  it("says what came where no deposit was asked for", () => {
    expect(basisWords(ALL, { ...MET, deposit: { ...MET.deposit, requestId: null, stands: "not_asked", amountMinor: null, onRecordMinor: 25_000 } }))
      .toBe("accepted (version 3), signed, £250.00 on record");
  });
});

describe("the reason for an exception", () => {
  it("is words, of a length that is kept, and never a card's number", () => {
    expect(ConfirmExceptionReasonSchema.parse("  The deposit is with the bank  ")).toBe("The deposit is with the bank");
    expect(ConfirmExceptionReasonSchema.safeParse("   ").success).toBe(false);
    expect(ConfirmExceptionReasonSchema.safeParse("x".repeat(501)).success).toBe(false);
    expect(ConfirmExceptionReasonSchema.safeParse("paid with 4242 4242 4242 4242").success).toBe(false);
  });

  it("goes only with a confirmation", () => {
    expect(TransitionBookingSchema.safeParse({ toState: "ink", exceptionReason: "Paid at the desk" }).success).toBe(true);
    expect(TransitionBookingSchema.safeParse({ toState: "released", exceptionReason: "Paid at the desk" }).success).toBe(false);
  });
});

describe("the lists of what is ready", () => {
  it("reads a booking's standing with what it can be confirmed on", () => {
    const readiness = {
      bookingId: PROPOSAL, rule: ALL, ready: true, basis: MET, unknown: null, proposalId: PROPOSAL, alsoHeldBy: ["Sam Morrison", null], confirmations: [],
    };
    expect(BookingReadinessSchema.parse(readiness)).toEqual(readiness);
  });

  it("cannot count fewer than it lists", () => {
    const ready = {
      entryType: "booking", id: PROPOSAL, spaceId: PROPOSAL, kind: "hold", status: "active", state: "hold", title: "Autumn gala", eventType: null,
      startsAt: "2031-05-10T12:00:00.000Z", endsAt: "2031-05-10T20:00:00.000Z", rank: 1, jointFlag: false, decisionAt: null, ownerUserId: null,
      nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
    };
    expect(CalendarReadyToConfirmSchema.safeParse({ bookings: [], total: 0 }).success).toBe(true);
    expect(CalendarReadyToConfirmSchema.safeParse({ bookings: [ready], total: 1 }).success).toBe(true);
    expect(CalendarReadyToConfirmSchema.safeParse({ bookings: [ready], total: 0 }).success).toBe(false);
  });
});
