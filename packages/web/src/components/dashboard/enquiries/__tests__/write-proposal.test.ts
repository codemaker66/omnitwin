import { describe, expect, it } from "vitest";
import { ApiError } from "../../../../api/client.js";
import type { FromEnquiryProposal } from "../../../../api/crm.js";
import { arrivalOf, enquiryMovedOn, markUnanswered, notWrittenElsewhere, notWrittenSaid, proposalReadySaid } from "../write-proposal.js";

const answered = (created: boolean, over: Partial<FromEnquiryProposal["proposal"]> = {}): FromEnquiryProposal => ({
  created,
  proposal: { id: "proposal-1", status: "draft", currentVersion: 0, createdBy: "isla", ...over } as FromEnquiryProposal["proposal"],
  opportunity: { id: "deal-1" } as FromEnquiryProposal["opportunity"],
});

describe("whose the proposal is to start", () => {
  it("is this press's, when the press made it, and nobody's when it was there", () => {
    expect(arrivalOf(answered(true), "isla", "enquiry-1")).toEqual({ proposalId: "proposal-1", made: true });
    expect(arrivalOf(answered(false), "isla", "enquiry-1")).toEqual({ proposalId: "proposal-1", made: false });
  });

  it("is theirs still when the answer to the press that made it was lost, once", () => {
    markUnanswered("isla", "enquiry-2");
    expect(arrivalOf(answered(false), "isla", "enquiry-2").made).toBe(true);
    expect(arrivalOf(answered(false), "isla", "enquiry-2").made).toBe(false);
  });

  it.each<[string, Partial<FromEnquiryProposal["proposal"]>]>([
    ["a colleague's", { createdBy: "euan" }], ["nobody's by now", { createdBy: null }],
    ["one with a version", { currentVersion: 1 }], ["one that has gone", { status: "sent" }],
  ])("is not theirs after a lost answer when it is %s", (_name, over) => {
    markUnanswered("isla", "enquiry-3");
    expect(arrivalOf(answered(false, over), "isla", "enquiry-3").made).toBe(false);
  });

  it("does not follow another person or another enquiry", () => {
    markUnanswered("isla", "enquiry-4");
    expect(arrivalOf(answered(false, { createdBy: "euan" }), "euan", "enquiry-4").made).toBe(false);
    expect(arrivalOf(answered(false), "isla", "enquiry-5").made).toBe(false);
  });
});

describe("why the press opened nothing", () => {
  const refused = (status: number, code: string, words = "In the server's words."): ApiError => new ApiError(status, words, code);

  it.each<[string, unknown, string]>([
    ["an API from before it", refused(404, "NOT_FOUND"), "This needs a moment: the new version is still going out. Until then, Create opportunity takes you there."],
    ["no answer", refused(0, "NETWORK_ERROR"), "No clear answer came, so the proposal may have been made. Press again: it opens the one there is, or makes it."],
    ["an answer that fails half-way", refused(502, "BAD_GATEWAY"), "No clear answer came, so the proposal may have been made. Press again: it opens the one there is, or makes it."],
    ["an answer that cannot be read", new Error("not json"), "No clear answer came, so the proposal may have been made. Press again: it opens the one there is, or makes it."],
    ["an event with another open deal", refused(409, "EVENT_HAS_OPEN_DEAL"), "In the server's words."],
    ["an enquiry closed meanwhile", refused(422, "ENQUIRY_CLOSED"), "In the server's words."],
    ["a deal that is closed", refused(409, "DEAL_CLOSED"), "In the server's words."],
    ["two at the same moment", refused(409, "RETRY"), "Someone else changed this enquiry at the same moment, so no proposal was made. Press again."],
    ["a sign-in that has expired", refused(401, "UNAUTHORIZED"), "Your sign-in has expired, so no proposal was made. Sign in again in another tab, then press Write the proposal."],
    ["a role that may not", refused(403, "FORBIDDEN"), "Your account may not write a proposal for this enquiry, so none was made."],
    ["too many asked", refused(429, "RATE_LIMITED"), "Too much was asked of Venviewer in a short time, so no proposal was made. Wait a minute, then press again."],
    ["a sign-in nobody could check", refused(503, "SIGN_IN_UNAVAILABLE"), "Venviewer could not check your sign-in just now, so no proposal was made. Wait a minute, then press again."],
    ["anything else", refused(400, "VALIDATION_ERROR"), "The proposal could not be made. Nothing was changed; try again."],
  ])("is said of %s", (_name, error, words) => {
    expect(notWrittenSaid(error)).toBe(words);
  });

  it("names the client to somebody who has gone on, and claims no more than is known", () => {
    expect(notWrittenElsewhere(refused(0, "NETWORK_ERROR"), "Fiona Baird"))
      .toBe("No clear answer came, so the proposal for Fiona Baird may have been made. The Proposals desk shows it if it was.");
    expect(notWrittenElsewhere(refused(422, "ENQUIRY_CLOSED", "This enquiry was withdrawn."), "Fiona Baird"))
      .toBe("The proposal for Fiona Baird was not made. This enquiry was withdrawn.");
  });

  it("knows which refusals mean that the page is behind", () => {
    expect(enquiryMovedOn(refused(422, "ENQUIRY_CLOSED"))).toBe(true);
    expect(enquiryMovedOn(refused(404, "ENQUIRY_NOT_FOUND"))).toBe(true);
    expect(enquiryMovedOn(refused(409, "EVENT_HAS_OPEN_DEAL"))).toBe(false);
    expect(enquiryMovedOn(new Error("no"))).toBe(false);
  });

  it("says which it is, made or there already", () => {
    expect(proposalReadySaid("Fiona Baird", true)).toBe("The proposal for Fiona Baird is made.");
    expect(proposalReadySaid("Fiona Baird", false)).toBe("The enquiry from Fiona Baird already has a proposal.");
  });
});
