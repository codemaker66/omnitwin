import { describe, expect, it } from "vitest";
import type { AnsweredSince, SentEmail } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import {
  decidedSaid, decisionLeftSaid, earlierSaid, heldUpAwaySaid, heldUpSaid, letterProblem, notSentAgainSaid, rangNotRecordedSaid, reachedSaid, refusedSaid,
  replyLeftSaid, sinceSaid, wentSaid, whyNot,
} from "../letters-said.js";

// ---------------------------------------------------------------------------
// What the desk says of a letter: never more than is known of its email, and
// why it did not go only where somebody can do something about it.
// ---------------------------------------------------------------------------

/** Thursday 24 September 2026, 15:00 in Glasgow. */
const NOW = Date.parse("2026-09-24T14:00:00.000Z");
const email = (over: Partial<SentEmail>): SentEmail => ({ state: "not_sent", sentAt: null, why: null, canSendAgain: true, ...over });
const refused = (status: number, code: string, message = "The API's own words."): ApiError => new ApiError(status, message, code);

describe("what an earlier press came to", () => {
  it("says why a letter did not go only where somebody can act on it", () => {
    expect(earlierSaid({ replyId: "r", email: email({}) })).toBe("The letter did not go.");
    expect(earlierSaid({ replyId: "r", email: email({ why: "address_refused" }) })).toBe("The letter did not go. The address would not take it: check it with them.");
    expect(whyNot(email({ why: "service_busy" }))).toContain("try again in a little while");
    expect(whyNot(email({ why: "not_set_up" }))).toContain("ask an administrator");
  });

  it("says that nobody can tell, and offers the same letter only where it cannot make two", () => {
    expect(earlierSaid("unanswered")).toContain("nobody can tell yet whether the letter went");
    expect(earlierSaid({ replyId: "r", email: email({ state: "unknown" }) })).toContain("Send it again: it is the same letter");
    expect(earlierSaid({ replyId: "r", email: email({ state: "unknown", canSendAgain: false }) })).toContain("sending it again could make two");
    expect(earlierSaid("changed")).toContain("If it did, this one is stopped");
    expect(earlierSaid({ replyId: "r", email: email({ state: "going" }) })).toBeNull();
    expect(earlierSaid(null)).toBeNull();
  });
});

describe("a letter that has gone", () => {
  const AT = "2026-09-24T14:00:00.000Z";

  it("says to whom, when, and where the answer will come, once that is known", () => {
    expect(wentSaid("fiona@example.test", AT, NOW, { answersTo: "events@venue.test", testVenue: false }))
      .toBe("Sent to fiona@example.test at 15:00. Their answer will come to events@venue.test.");
    expect(wentSaid("fiona@example.test", AT, NOW, null)).toBe("Sent to fiona@example.test at 15:00.");
  });

  it("never says at a test venue that it went to them", () => {
    expect(wentSaid("fiona@example.test", AT, NOW, { answersTo: "events@venue.test", testVenue: true }))
      .toBe("Sent at 15:00 to the venue’s own address and not to fiona@example.test: this is a test venue.");
  });
});

describe("somebody answered the enquiry meanwhile", () => {
  const since = (over: Partial<AnsweredSince>): AnsweredSince => ({ what: "replied", at: "2026-09-24T09:12:00.000Z", byName: "Isla Munro", channel: "email", ...over });

  it("says who, when and what, and that this letter has not gone", () => {
    const said = (over: Partial<AnsweredSince>): string => sinceSaid(since(over), NOW, "Elaine MacGregor", false);
    expect(said({})).toBe("Isla Munro sent them a letter at 10:12, so yours has not gone. What was sent is in the timeline.");
    expect(said({ what: "recorded", channel: "phone", at: "2026-09-22T08:14:00.000Z" }))
      .toBe("Isla Munro replied to them by phone on Tue 22 Sep, 09:14, so your letter has not gone.");
    expect(said({ what: "recorded", channel: null, byName: null })).toBe("Your team replied to them at 10:12, so your letter has not gone.");
    expect(said({ what: "approved", channel: null })).toBe("Isla Munro approved this enquiry at 10:12, so your letter has not gone.");
    expect(said({ what: "declined", byName: null })).toBe("Somebody declined this enquiry at 10:12, so your letter has not gone.");
    expect(said({ what: "withdrawn" })).toBe("This enquiry was withdrawn at 10:12, so your letter has not gone.");
    expect(said({ what: "archived" })).toBe("Isla Munro put this enquiry away at 10:12, so your letter has not gone.");
  });

  it("says you, when it was your own earlier letter that went", () => {
    expect(sinceSaid(since({}), NOW, "Isla Munro", false)).toBe("You sent them a letter at 10:12, so this one has not gone. What was sent is in the timeline.");
  });

  it("does not say that a colleague's letter was sent when nobody can tell", () => {
    expect(sinceSaid(since({ what: "written" }), NOW, "Elaine MacGregor", false))
      .toBe("Isla Munro wrote them a letter at 10:12, and nobody can tell yet whether it went, so yours has not gone. It is in the timeline.");
    expect(sinceSaid(since({ what: "written" }), NOW, "Isla Munro", false))
      .toBe("You wrote them a letter at 10:12, and nobody can tell yet whether it went, so this one has not gone. It is in the timeline.");
  });

  it("says of a proposal's letter that may have gone that it is with the proposal, and not in the timeline", () => {
    const proposal = since({ what: "written", channel: "proposal" });
    expect(sinceSaid(proposal, NOW, "Elaine MacGregor", false))
      .toBe("Isla Munro emailed them a proposal at 10:12, and nobody can tell yet whether it went, so yours has not gone. It is with the proposal.");
    expect(sinceSaid(proposal, NOW, "Isla Munro", false))
      .toBe("You emailed them a proposal at 10:12, and nobody can tell yet whether it went, so this one has not gone. It is with the proposal.");
    expect(sinceSaid({ ...proposal, byName: null }, NOW, "Isla Munro", true))
      .toBe("Somebody emailed them a proposal at 10:12, and nobody can tell yet whether it went. Nobody can tell whether yours went before. It is with the proposal.");
  });

  it("does not say that the letter has not gone when an earlier press of it may have", () => {
    const said = (over: Partial<AnsweredSince>): string => sinceSaid(since(over), NOW, "Elaine MacGregor", true);
    expect(said({})).toBe("Isla Munro sent them a letter at 10:12. Nobody can tell whether yours went before. What was sent is in the timeline.");
    for (const what of ["recorded", "approved", "declined", "withdrawn", "archived"] as const) {
      expect(said({ what })).toMatch(/ at 10:12\. Nobody can tell whether your letter went before\.$/u);
    }
  });
});

describe("a letter the Diary held up", () => {
  const CHANGED = "The Grand Hall was free when this letter was written and is booked now.";
  const untold = { replyId: "r", email: email({ state: "unknown" }) } as const;

  it("says what changed or that nobody could look, that nothing went, and what to do", () => {
    expect(heldUpSaid(CHANGED, null, true)).toBe(`${CHANGED} The letter is written again, and nothing has been sent.`);
    expect(heldUpSaid(CHANGED, null, false)).toBe(`${CHANGED} Your letter has not gone: change it if it needs it, then press Send.`);
    expect(heldUpSaid(null, { replyId: "r", email: email({}) }, false)).toMatch(/ It has not gone: press Send again to send it as it is\.$/u);
    expect(heldUpAwaySaid("Fiona Baird", CHANGED, null)).toBe(`The reply to Fiona Baird has not gone. ${CHANGED}`);
    expect(heldUpAwaySaid("Fiona Baird", null, null)).toBe("The reply to Fiona Baird has not gone: the Diary could not be read to check it.");
  });

  it("does not say that the letter has not gone when an earlier press of it may have", () => {
    for (const earlier of ["unanswered", "changed", untold] as const) {
      expect(heldUpSaid(CHANGED, earlier, false)).toBe(`${CHANGED} Nothing went this time, and nobody can tell yet whether the letter went before: press Send to send it as it is, or change it first.`);
      expect(heldUpSaid(null, earlier, false)).toMatch(/ Nothing went this time, and nobody can tell yet whether the letter went before: press Send to send it as it is\.$/u);
      expect(heldUpAwaySaid("Fiona Baird", CHANGED, earlier)).toBe(`Nobody can tell yet whether the reply to Fiona Baird went, and it was not sent again. ${CHANGED}`);
    }
  });
});

describe("a press that was refused", () => {
  it("says what the person can do, in the API's words where they are written for the desk", () => {
    expect(refusedSaid(refused(401, "UNAUTHORIZED"), null)).toContain("Your sign-in has expired, so the letter has not gone.");
    expect(refusedSaid(refused(403, "FORBIDDEN"), null)).toBe("Your account may not write to this venue’s clients, so the letter has not gone.");
    expect(refusedSaid(refused(429, "TOO_MANY_REPLIES"), null)).toBe("The API's own words.");
    expect(refusedSaid(refused(404, "NOT_FOUND"), null)).toBe("The API's own words.");
    expect(refusedSaid(refused(429, "RATE_LIMITED"), null)).toContain("Wait a minute, then press Send.");
    expect(refusedSaid(refused(503, "SIGN_IN_UNAVAILABLE"), null)).toContain("could not check your sign-in");
    expect(refusedSaid(refused(418, "ODD"), null)).toBe("Venviewer could not take the letter as it is, so the letter has not gone.");
  });

  it("does not say that nothing went when an earlier press may have", () => {
    expect(refusedSaid(refused(401, "UNAUTHORIZED"), "unanswered")).toContain("nobody can tell yet whether the letter went");
    expect(refusedSaid(refused(404, "NOT_FOUND"), "changed")).toBe("The API's own words. Nobody can tell yet whether the letter went before.");
    expect(refusedSaid(refused(401, "UNAUTHORIZED"), { replyId: "r", email: email({}) })).toContain("the letter has not gone");
  });
});

describe("the email of a decision", () => {
  it("is said with the decision, and never as more than is known", () => {
    expect(decidedSaid("approved", undefined)).toBe("Approved.");
    expect(decidedSaid("rejected", null)).toBe("Declined. No email was sent.");
    expect(decidedSaid("approved", email({ state: "sent" }))).toBe("Approved, and the email telling them has gone.");
    expect(decidedSaid("approved", email({ state: "going" }))).toBe("Approved. The email telling them is on its way.");
    expect(decidedSaid("rejected", email({}))).toBe("Declined, but the email telling them did not go.");
    expect(decidedSaid("approved", email({ state: "unknown" }))).toBe("Approved, but nobody can tell whether the email telling them went.");
  });

  it("is said not to have been sent again only where that is known", () => {
    expect(notSentAgainSaid(new TypeError("offline"))).toContain("nobody can tell yet whether the email went");
    expect(notSentAgainSaid(refused(502, "BAD_GATEWAY"))).toContain("nobody can tell yet");
    expect(notSentAgainSaid(refused(401, "UNAUTHORIZED"))).toContain("nothing was sent. Sign in again");
    expect(notSentAgainSaid(refused(404, "NOT_FOUND"))).toBe("The API's own words.");
    expect(notSentAgainSaid(refused(429, "RATE_LIMITED"))).toContain("Wait a minute");
    expect(notSentAgainSaid(refused(403, "FORBIDDEN"))).toBe("The email could not be sent again, and nothing was sent.");
  });
});

describe("an email that is told of by a notice, to somebody who has gone on", () => {
  it("names whose it was and what to do, and says nothing where it went or is on its way", () => {
    expect(replyLeftSaid("Fiona Baird", email({ why: "service_busy" })))
      .toBe("The reply to Fiona Baird did not go. The email service takes no more for now: try again in a little while. It is kept with their enquiry.");
    expect(replyLeftSaid("Fiona Baird", email({ state: "unknown" }))).toBe("Nobody can tell whether the reply to Fiona Baird went. It is kept with their enquiry.");
    expect(replyLeftSaid("Fiona Baird", null)).toBe("Nobody can tell yet whether the reply to Fiona Baird went. Open their enquiry to see.");
    expect(decisionLeftSaid("Fiona Baird", "rejected", email({}))).toBe("For Fiona Baird: Declined, but the email telling them did not go. Their enquiry says what to do.");
    expect(decisionLeftSaid("Fiona Baird", "approved", null)).toBe("Nobody can tell yet whether the email telling Fiona Baird of the decision went. Open their enquiry to see.");
    for (const state of ["sent", "going"] as const) {
      expect([replyLeftSaid("Fiona Baird", email({ state })), decisionLeftSaid("Fiona Baird", "approved", email({ state }))]).toEqual([null, null]);
    }
  });
});

describe("a decision they heard of another way", () => {
  const ISLA = { id: "user-isla", name: "Isla Munro" };

  it("says who told them, how and when, and you for the reader's own", () => {
    const said = (channel: Parameters<typeof reachedSaid>[0]["channel"], by: typeof ISLA | null, viewer = "user-elaine"): string =>
      reachedSaid({ at: "2026-09-24T13:02:00.000Z", channel, by }, NOW, viewer);
    expect(said("phone", ISLA)).toBe("Isla Munro rang them at 14:02.");
    expect(said("phone", ISLA, "user-isla")).toBe("You rang them at 14:02.");
    expect(said("email", ISLA)).toBe("Isla Munro wrote to them at 14:02.");
    expect(said("in_person", ISLA)).toBe("Isla Munro spoke to them in person at 14:02.");
    expect(said("proposal", null)).toBe("Your team sent them a proposal at 14:02.");
    expect(reachedSaid({ at: "2026-09-22T08:14:00.000Z", channel: "phone", by: ISLA }, NOW, null)).toBe("Isla Munro rang them on Tue 22 Sep, 09:14.");
  });

  it("says that a call was not recorded only where that is known", () => {
    for (const lost of [new TypeError("offline"), refused(0, "NETWORK_ERROR"), refused(502, "BAD_GATEWAY")]) {
      expect(rangNotRecordedSaid(lost)).toContain("your call may or may not be recorded");
    }
    expect(rangNotRecordedSaid(refused(401, "UNAUTHORIZED"))).toBe("Your sign-in has expired, so your call is not recorded. Sign in again in another tab, then press I rang them.");
    expect(rangNotRecordedSaid(refused(409, "ENQUIRY_CHANGED"))).toBe("The API's own words.");
    expect(rangNotRecordedSaid(refused(403, "FORBIDDEN"))).toBe("Your call could not be recorded, and nothing was changed. Try again in a moment.");
  });
});

describe("a letter that cannot be sent as it is written", () => {
  it("is told at the field that needs it, with how long it is", () => {
    expect(letterProblem({ subject: "Your enquiry", body: "Dear Fiona," })).toBeNull();
    expect(letterProblem({ subject: "  ", body: "Dear Fiona," })).toEqual({ at: "subject", says: "Give the letter a subject." });
    expect(letterProblem({ subject: "a".repeat(201), body: "Dear Fiona," })).toEqual({ at: "subject", says: "The subject is 201 characters long, and can be 200." });
    expect(letterProblem({ subject: "Your enquiry", body: " \n " })).toEqual({ at: "body", says: "Write the letter first." });
    expect(letterProblem({ subject: "Your enquiry", body: "a".repeat(8214) })).toEqual({ at: "body", says: "The letter is 8,214 characters long, and can be 8,000." });
  });
});
