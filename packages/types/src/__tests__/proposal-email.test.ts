import { describe, expect, it } from "vitest";
import { REPLY_KEY_REUSED_CODE } from "../enquiry-reply.js";
import { PROPOSAL_EMAILS_READ, ProposalEmailHeldBackSchema, ProposalEmailSchema, SendProposalEmailSchema } from "../proposal-email.js";

// A proposal sent by email: what a press gives, and what it is answered.

const ID = "00000000-0000-4000-8000-0000000006a1";
const press = { clientKey: "00000000-0000-4000-8000-0000000006A2", version: 2, to: " fiona@example.test ", seen: [ID] };
const refused = (change: Record<string, unknown>): boolean => !SendProposalEmailSchema.safeParse({ ...press, ...change }).success;

describe("a press that sends a proposal", () => {
  it("gives its own key, in one spelling, and what its page showed", () => {
    expect(SendProposalEmailSchema.parse(press)).toEqual({ clientKey: "00000000-0000-4000-8000-0000000006a2", version: 2, to: "fiona@example.test", seen: [ID] });
    expect(SendProposalEmailSchema.parse({ ...press, expectedStatus: "draft" }).expectedStatus).toBe("draft");
    // A page that shows no address says so, and is told why nothing goes.
    expect(refused({ to: "" })).toBe(false);
  });

  it("takes only a random key: the letter's link is worked out from it", () => {
    for (const clientKey of ["press-1", undefined, "00000000-0000-1000-8000-0000000006a2", "00000000-0000-7000-8000-0000000006a2", "00000000-0000-0000-0000-000000000000"]) {
      expect(refused({ clientKey }), clientKey).toBe(true);
    }
  });

  it("takes nothing it was not asked for", () => {
    for (const change of [{ subject: "x" }, { version: 0 }, { version: 1.5 }, { seen: undefined }, { to: undefined }, { expectedStatus: "cancelled" },
      { seen: Array.from({ length: PROPOSAL_EMAILS_READ + 1 }, () => ID) }]) expect(refused(change), JSON.stringify(change)).toBe(true);
  });
});

describe("what a sending is said to be", () => {
  const email = { id: ID, version: 2, to: "fiona@example.test", sentBy: null, writtenAt: "2027-01-05T10:00:00.000Z", openedAt: null,
    email: { state: "unknown", sentAt: null, why: null, canSendAgain: true } };

  it("never holds its link", () => {
    expect(ProposalEmailSchema.strict().safeParse(email).success).toBe(true);
    expect(ProposalEmailSchema.strict().safeParse({ ...email, link: "mail-x" }).success).toBe(false);
    expect(ProposalEmailSchema.parse({ ...email, link: "mail-x" })).toEqual(email);
  });

  it("is held back with what holds now, and with whether the letter may have gone before", () => {
    const heldBack = { code: REPLY_KEY_REUSED_CODE, error: "This press already sent another letter.", mayHaveGone: false, email };
    expect(ProposalEmailHeldBackSchema.safeParse(heldBack).success).toBe(true);
    expect(ProposalEmailHeldBackSchema.safeParse({ ...heldBack, mayHaveGone: undefined }).success).toBe(false);
    expect(ProposalEmailHeldBackSchema.safeParse({ code: "CLIENT_ADDRESS_CHANGED", error: "x", mayHaveGone: false }).success).toBe(false);
  });
});
