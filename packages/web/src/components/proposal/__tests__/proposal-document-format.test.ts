import { describe, expect, it } from "vitest";
import { PublicProposalSchema, type PublicProposal } from "../../../api/proposals.js";
import { acceptedWords, printedDecision, standingAcceptance, standingSentence } from "../proposal-document-format.js";

// ---------------------------------------------------------------------------
// Whose word an acceptance is, as its client reads it: one they pressed is
// theirs, and one the venue wrote down is said to be the venue's record, on
// the screen and on paper.
// ---------------------------------------------------------------------------

type Accepted = NonNullable<PublicProposal["accepted"]>;
type Recorded = NonNullable<Accepted["recorded"]>;

const PRESSED: Accepted = { by: "Ada Client", at: "2026-12-26T09:30:00.000Z" };
/** Told by phone on Boxing Day, and written down the day after. */
const RECORDED: Recorded = { by: "Ada Client", how: "phone", on: "2026-12-26", at: "2026-12-27T09:30:00.000Z" };
const said = (accepted: Accepted): string | null => standingSentence({ status: "accepted", accepted });
const recorded = (over: Partial<Recorded> = {}): string | null => said({ by: null, at: "2026-12-26T12:00:00.000Z", recorded: { ...RECORDED, ...over } });
const TELL = "If that is not right, please tell the venue team.";

describe("where an accepted proposal stands", () => {
  it("is the client's own acceptance when they pressed Accept, and when nothing says otherwise", () => {
    expect(said(PRESSED)).toBe("Accepted by Ada Client on 26 December 2026.");
    expect(said({ ...PRESSED, by: null })).toBe("Accepted on 26 December 2026.");
    expect(said({ ...PRESSED, recorded: null })).toBe("Accepted by Ada Client on 26 December 2026.");
  });

  it("is the venue's record of it when the office wrote it down: when, in whose name, how they told it and on which day", () => {
    expect(recorded()).toBe(`The venue recorded your acceptance on 27 December 2026, as Ada Client gave it by phone on 26 December 2026. ${TELL}`);
    expect(recorded({ at: "2026-12-26T15:00:00.000Z" })).toBe(`The venue recorded your acceptance on 26 December 2026, as Ada Client gave it by phone that day. ${TELL}`);
    expect(recorded({ how: "in_person" })).toContain("as Ada Client gave it in person on 26 December 2026.");
    expect(recorded({ how: "paper" })).toContain("as Ada Client gave it on paper on 26 December 2026.");
  });

  it("says no more than is on record, and never a way by its code", () => {
    // The name was taken off with a person's details.
    expect(recorded({ by: null })).toBe(`The venue recorded your acceptance on 27 December 2026, given by phone on 26 December 2026. ${TELL}`);
    expect(recorded({ how: "carrier_pigeon" })).toBe(`The venue recorded your acceptance on 27 December 2026, as Ada Client gave it on 26 December 2026. ${TELL}`);
  });

  it("reads the same on paper", () => {
    for (const accepted of [PRESSED, { by: null, at: RECORDED.at, recorded: RECORDED }]) {
      expect(printedDecision({ status: "accepted", accepted })).toBe(said(accepted));
    }
  });
});

describe("the acceptance that a contract and a deposit stand on", () => {
  it("is the client's word or the venue's, for the version accepted, and nobody's for another one", () => {
    const theirs = standingAcceptance({ version: 2, accepted: PRESSED });
    const venues = standingAcceptance({ version: 2, accepted: { by: null, at: RECORDED.at, recorded: RECORDED } });
    expect([acceptedWords(theirs, 2), acceptedWords(venues, 2)]).toEqual(["you accepted", "the venue recorded as accepted"]);
    expect([acceptedWords(theirs, 1), acceptedWords(venues, 1), acceptedWords(null, 2)]).toEqual([null, null, null]);
  });
});

describe("the answer the page reads", () => {
  const ANSWER = {
    title: "Autumn gala", status: "accepted", sentAt: null, venueName: null, clientMessage: null, capacityNote: null, quote: null, version: 1,
  };

  it("needs nothing new: an API from before it says who accepted, as it did", () => {
    expect(PublicProposalSchema.parse({ ...ANSWER, accepted: PRESSED }).accepted).toEqual(PRESSED);
  });

  it("carries the venue's record where there is one", () => {
    const accepted = { by: null, at: "2026-12-26T12:00:00.000Z", recorded: RECORDED };
    expect(PublicProposalSchema.parse({ ...ANSWER, accepted }).accepted).toEqual(accepted);
  });
});
