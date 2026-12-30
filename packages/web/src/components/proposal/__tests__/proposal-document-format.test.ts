import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PublicProposalSchema, type PublicProposal } from "../../../api/proposals.js";
import {
  acceptedWords, documentFacts, guestsWords, printedDecision, standingAcceptance, standingSentence,
} from "../proposal-document-format.js";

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

  it("has its day on the venue's calendar: of the venue's record, the day it was written and not the one it was given on", () => {
    const on = (accepted: PublicProposal["accepted"]): string | null => standingAcceptance({ version: 2, accepted }).on;
    // Half past midnight in Glasgow, in summer.
    expect(on({ by: "Ada Client", at: "2027-04-06T23:30:00.000Z" })).toBe("2027-04-07");
    expect(on({ by: null, at: "2027-04-02T12:00:00.000Z", recorded: { by: "Ada Client", how: "phone", on: "2027-04-02", at: "2027-04-09T09:00:00.000Z" } })).toBe("2027-04-09");
    expect(on(null)).toBeNull();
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

// ---------------------------------------------------------------------------
// An event's two numbers as the client's page, the desk and the contract say
// them: how many are expected and how many are guaranteed. Beside a price, each
// line says the number it is for, in one way for all of them, so what the venue
// reads is what the client reads.
// ---------------------------------------------------------------------------

describe("how many are coming", () => {
  it("is the number expected alone until one is guaranteed", () => {
    expect(guestsWords(1126, null)).toBe("1,126");
    expect(guestsWords(126, undefined)).toBe("126");
    expect(guestsWords(0, null)).toBeNull();
    expect(guestsWords(null, null)).toBeNull();
  });

  it("names both once one is guaranteed, above or below, and one where they are the same or the other is not known", () => {
    expect(guestsWords(126, 110)).toBe("126 expected, 110 guaranteed");
    expect(guestsWords(1126, 1200)).toBe("1,126 expected, 1,200 guaranteed");
    expect(guestsWords(110, 110)).toBe("110 guaranteed");
    expect(guestsWords(null, 110)).toBe("110 guaranteed");
    expect(guestsWords(0, 110)).toBe("110 guaranteed");
  });

  it("stands among the event's facts in those words", () => {
    const facts = { eventDate: null, guestCount: 126, occasion: null, roomName: null, roomSlug: null };
    expect(documentFacts({ ...facts, guestsGuaranteed: 110 })).toEqual([{ label: "Guests", value: "126 expected, 110 guaranteed" }]);
    expect(documentFacts(facts)).toEqual([{ label: "Guests", value: "126" }]);
    expect(documentFacts({ ...facts, guestCount: null })).toEqual([]);
  });

  // No stylesheet is applied here, so this reads the rules the browser will.
  it("wraps where the facts are too long for their row, whose edge cuts off what passes it", () => {
    const css = readFileSync(resolve("src/components/proposal/ProposalDocument.css"), "utf8").replace(/\r\n/gu, "\n");
    const rules = [...css.matchAll(/^ *(\.pd-facts[^{\n]*) \{([^}]*)\}/gmu)].map((rule) => ({ of: rule[1] ?? "", says: rule[2] ?? "" }));
    expect(rules.find((rule) => rule.of === ".pd-facts")?.says).toMatch(/overflow: hidden;/u);
    expect(rules.find((rule) => rule.of === ".pd-facts dd" && rule.says.includes("overflow-wrap: anywhere;"))).toBeDefined();
    expect(rules.filter((rule) => rule.says.includes("nowrap"))).toEqual([]);
    // Beside the longest occasion the guests keep a place of their own.
    expect(rules.find((rule) => rule.of === '.pd-facts[data-two-numbers="true"]')?.says).toMatch(/grid-template-columns: fit-content\(60%\) 1fr;/u);
  });

  it("sets what has just changed as far above what the version comes to as that is above what follows", () => {
    const css = readFileSync(resolve("src/components/proposal/ProposalDocument.css"), "utf8").replace(/\r\n/gu, "\n");
    const below = /^\.pd-decision__what \{ margin: 0 0 (\d+px);/mu.exec(css)?.[1];
    expect(below).toBeDefined();
    expect(/^\.pd-decision__notice \+ \.pd-decision__what \{ margin-top: (\d+px); \}$/mu.exec(css)?.[1]).toBe(below);
  });
});
