import { describe, expect, it } from "vitest";
import { ENQUIRY_REPLY_LIMITS, SendEnquiryReplySchema, SentEmailSchema } from "../enquiry-reply.js";

// T-1025: what a reply sent from the desk may hold. Its words go to a client in
// the venue's name, so they are taken as they were written, but for the line
// ends one browser writes and another does not.

const letter = {
  clientKey: "00000000-0000-4000-8000-000000001025",
  subject: "  Your enquiry to Trades Hall Glasgow ",
  body: "Dear Fiona,\r\n\r\nThank you.\rMoira\n",
  seen: { replyIds: [], firstResponseAt: null, proposalSentAt: null, status: "submitted" },
} as const;

describe("a reply to be sent", () => {
  it("keeps its words, with one kind of line end and no blank space round them", () => {
    expect(SendEnquiryReplySchema.parse(letter)).toEqual({
      ...letter, subject: "Your enquiry to Trades Hall Glasgow", body: "Dear Fiona,\n\nThank you.\nMoira",
    });
  });

  it("has a subject of one line, and words, each within its limit", () => {
    const refused = (change: Record<string, unknown>): boolean => !SendEnquiryReplySchema.safeParse({ ...letter, ...change }).success;
    expect(refused({ subject: "Your enquiry\r\nBcc: someone@example.test" })).toBe(true);
    expect(refused({ subject: " " })).toBe(true);
    expect(refused({ body: " \n " })).toBe(true);
    expect(refused({ subject: "x".repeat(ENQUIRY_REPLY_LIMITS.subject) })).toBe(false);
    expect(refused({ subject: "x".repeat(ENQUIRY_REPLY_LIMITS.subject + 1) })).toBe(true);
    expect(refused({ body: "x".repeat(ENQUIRY_REPLY_LIMITS.body) })).toBe(false);
    expect(refused({ body: "x".repeat(ENQUIRY_REPLY_LIMITS.body + 1) })).toBe(true);
  });

  it("carries the press's own key and what its page knew, and nothing it was not asked for", () => {
    const { seen: _seen, ...unseen } = letter;
    expect(SendEnquiryReplySchema.safeParse(unseen).success).toBe(false);
    expect(SendEnquiryReplySchema.safeParse({ ...letter, clientKey: "press-1" }).success).toBe(false);
    expect(SendEnquiryReplySchema.safeParse({ ...letter, to: "someone@example.test" }).success).toBe(false);
  });
});

describe("what is said of an email", () => {
  it("is one of four things, and never that it was delivered or read", () => {
    const said = (state: string): boolean => SentEmailSchema.safeParse({ state, sentAt: null, why: null, canSendAgain: false }).success;
    expect(["sent", "not_sent", "going", "unknown", "delivered", "read"].filter(said)).toEqual(["sent", "not_sent", "going", "unknown"]);
  });
});
