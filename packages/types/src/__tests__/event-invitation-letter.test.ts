import { describe, expect, it } from "vitest";
import { eventInvitationLetter, type InvitationLetterFacts } from "../event-invitation-letter.js";

const FACTS: InvitationLetterFacts = {
  venueName: "Trades Hall Glasgow", eventName: "The Client Wedding", day: "2026-11-14",
  name: "Ada Client", email: "ada@client.example", signedBy: "Isla Office",
};
const letter = (facts: Partial<InvitationLetterFacts> = {}): ReturnType<typeof eventInvitationLetter> => eventInvitationLetter({ ...FACTS, ...facts });
const words = (facts: Partial<InvitationLetterFacts> = {}): string => {
  const { subject, opening, button, closing } = letter(facts);
  return [subject, opening, button, closing].join("\n\n");
};

describe("the letter that tells a client their event's page is open to them", () => {
  it("says who opened what, on which day, what is there, and which address opens it", () => {
    expect(letter()).toEqual({
      subject: "Your event at Trades Hall Glasgow: The Client Wedding",
      opening: "Hello Ada,\n\nTrades Hall Glasgow has opened a page for your event, The Client Wedding, on Saturday 14 November 2026.\n\nOn it you can see the times and rooms, and ask the venue for something.",
      button: "Open your event",
      closing: "The page opens for you when you sign in with this address: ada@client.example. If you have no account yet, you can make one there with the same address.\n\nKind regards,\n\nIsla Office\nTrades Hall Glasgow",
    });
  });

  it.each([["no name", null], ["a phone number for a name", "0141 555 0100"], ["an address for a name", "ada@client.example"], ["a company", "Client & Co Ltd"]])("greets nobody by %s", (_what, name) => {
    expect(letter({ name }).opening.startsWith("Hello,\n\n")).toBe(true);
  });

  it("leaves the day out where none is known or it is no day, and does not say twice what the event is called by", () => {
    for (const day of [null, "2026-02-31"]) expect(letter({ day }).opening).toContain("for your event, The Client Wedding.\n");
    expect(letter({ eventName: "Wedding, 14 November 2026" }).opening).toContain("for your event, Wedding, 14 November 2026.\n");
    expect(letter({ eventName: "14 November 2026" }).opening).toContain("for your event, 14 November 2026.\n");
  });

  it("says the day where the event is called by another one that ends in the same figures", () => {
    expect(letter({ eventName: "Wedding, 14 March 2027", day: "2027-03-04" }).opening).toContain("for your event, Wedding, 14 March 2027, on Thursday 4 March 2027.\n");
    expect(letter({ eventName: "Wedding 21 June 2027", day: "2027-06-01" }).opening).toContain("for your event, Wedding 21 June 2027, on Tuesday 1 June 2027.\n");
  });

  it("promises nothing that somebody newly let in does not find on the page: no floor plans", () => {
    expect(words()).not.toMatch(/floor plan|layout/iu);
  });

  it("is signed by the venue alone where the colleague has no name but an address", () => {
    for (const signedBy of [null, "  ", "isla@venue.example"]) {
      expect(letter({ signedBy }).closing.endsWith("Kind regards,\n\nTrades Hall Glasgow"), String(signedBy)).toBe(true);
    }
  });

  it("keeps what somebody typed to its own line, and the subject to one of a subject's length", () => {
    expect(letter({ eventName: "The Client\r\nWedding", name: "Ada\nClient", signedBy: "Isla\u2028Office" })).toEqual(letter());
    // Wherever the cut falls among characters that are written as a pair, none is halved.
    for (const before of ["n", "nn"]) {
      const long = letter({ eventName: `${before}${"😀".repeat(100)}` }).subject;
      expect(long.length).toBeLessThanOrEqual(200);
      expect(long.length).toBeGreaterThan(190);
      expect(long).not.toMatch(/\p{Cs}/u);
    }
  });

  it("never calls its link secret or private, and names no account and no price", () => {
    expect(words()).not.toMatch(/secret|private|password|£|do not share|your account is/iu);
  });
});
