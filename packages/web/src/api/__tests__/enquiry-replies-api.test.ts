import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnsweredSinceRefusal, EnquiryReply, ReplyKeyReused, SendEnquiryReplyInput, SentEmail, SentEnquiryReply } from "@omnitwin/types";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { ApiError } from "../client.js";
import {
  getDecisionEmail,
  getEnquiryReplies,
  replyHeldBack,
  sendDecisionEmailAgain,
  sendEnquiryReply,
  transitionEnquiry,
} from "../enquiries.js";

// ---------------------------------------------------------------------------
// The desk's letters as the page asks for them: one key for one letter, what
// the API says of a letter it held back, and a decision that is told as made
// whatever is said of its email.
// ---------------------------------------------------------------------------

const ENQUIRY = "00000000-0000-4000-8000-0000000000e1";
const REPLY = "00000000-0000-4000-8000-0000000000f1";
const AT = "2026-12-26T10:15:00.000Z";

const SENT: SentEmail = { state: "sent", sentAt: AT, why: null, canSendAgain: false };
const NOT_SENT: SentEmail = { state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: true };
const seen = { replyIds: [REPLY], firstResponseAt: AT, proposalSentAt: null, status: "submitted" as const };
const reply: EnquiryReply = {
  id: REPLY, enquiryId: ENQUIRY, sentBy: { id: "00000000-0000-4000-8000-0000000000a1", name: "Isla Munro" }, to: "fiona@example.test",
  subject: "Your enquiry", body: "Dear Fiona,", writtenAt: AT, email: SENT,
};
const letter: SendEnquiryReplyInput = {
  clientKey: "00000000-0000-4000-8000-0000000000c1", subject: "Your enquiry", body: "Dear Fiona,",
  seen: { replyIds: [], firstResponseAt: null, proposalSentAt: null, status: "submitted" },
};

const fetchMock = vi.fn<typeof fetch>();
const answers = (body: unknown, status = 200): void => {
  fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
};
const asked = (): { readonly url: string; readonly init: RequestInit | undefined } => {
  const [url, init] = fetchMock.mock.calls.at(-1) ?? [];
  return { url: typeof url === "string" ? url : "", init };
};
async function failureOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  throw new Error("It did not fail");
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  _resetTokenGetterForTests();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("the replies to an enquiry", () => {
  it("reads them with what the next letter gives back as seen", async () => {
    const read = { enquiryId: ENQUIRY, replies: [reply], seen, sending: { refusal: null, to: "fiona@example.test", answersTo: "events@example.test", testVenue: false } };
    answers({ data: read });
    expect(await getEnquiryReplies(ENQUIRY)).toEqual(read);
    expect(asked().url.endsWith(`/enquiries/${ENQUIRY}/replies`)).toBe(true);
  });

  it("sends a letter under its own key, in the letter and beside it", async () => {
    const kept: SentEnquiryReply = { reply, replay: false, firstResponse: null, seen };
    answers({ data: kept }, 201);
    expect(await sendEnquiryReply(ENQUIRY, letter)).toEqual(kept);
    const { url, init } = asked();
    expect(url.endsWith(`/enquiries/${ENQUIRY}/replies`)).toBe(true);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(typeof init?.body === "string" ? init.body : "null")).toEqual(letter);
    expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(letter.clientKey);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("replyHeldBack", () => {
  const since: AnsweredSinceRefusal = {
    error: "They have been sent a reply since you opened this, so your letter has not gone.", code: "ENQUIRY_ANSWERED_SINCE",
    since: { what: "replied", at: AT, byName: "Isla Munro", channel: "email" }, mayHaveGone: false, seen,
  };
  const reused: ReplyKeyReused = { error: "This letter was already sent with other words, so these have not gone.", code: "IDEMPOTENCY_KEY_REUSED", reply };

  it.each([["somebody answered since", since], ["the key had sent other words", reused]] as const)("says what the API said when %s", async (_what, refusal) => {
    answers(refusal, 409);
    expect(replyHeldBack(await failureOf(sendEnquiryReply(ENQUIRY, letter)))).toEqual(refusal);
  });

  it("is null for a refusal with nothing more to say, a body it cannot read, and no answer at all", async () => {
    answers({ error: "This enquiry has no email address, so a reply cannot be sent from here.", code: "NO_ADDRESS" }, 422);
    expect(replyHeldBack(await failureOf(sendEnquiryReply(ENQUIRY, letter)))).toBeNull();
    answers({ error: "Changed", code: "ENQUIRY_ANSWERED_SINCE" }, 409);
    expect(replyHeldBack(await failureOf(sendEnquiryReply(ENQUIRY, letter)))).toBeNull();
    fetchMock.mockImplementation(() => Promise.reject(new TypeError("Failed to fetch")));
    const unheard = await failureOf(sendEnquiryReply(ENQUIRY, letter));
    expect(unheard).toBeInstanceOf(ApiError);
    expect(replyHeldBack(unheard)).toBeNull();
  });
});

describe("the email of a decision", () => {
  const enquiry = {
    id: ENQUIRY, venueId: "v", spaceId: "s", configurationId: null, userId: null, guestEmail: null, guestPhone: null, guestName: null,
    state: "approved", name: "Fiona Baird", email: "fiona@example.test", preferredDate: null, eventType: null, estimatedGuests: null, message: null,
    createdAt: AT, updatedAt: AT,
  };

  it.each([["went", SENT], ["did not go", NOT_SENT], ["was written to nobody", null]] as const)("comes with the decision when it %s", async (_what, email) => {
    answers({ data: enquiry, email });
    expect(await transitionEnquiry(ENQUIRY, "approved", undefined, "under_review")).toEqual({ ...enquiry, decisionEmail: email });
  });

  it.each([["an API that says nothing of it", {}], ["words that cannot be read", { email: { state: "delivered" } }]] as const)(
    "is left unsaid, and the decision told as made, by %s", async (_what, extra) => {
      answers({ data: enquiry, ...extra });
      const moved = await transitionEnquiry(ENQUIRY, "approved");
      expect(moved).toEqual(enquiry);
      expect(moved.decisionEmail).toBeUndefined();
    });

  it("is read, and sent again, as the decision the enquiry stands at", async () => {
    answers({ data: { enquiryId: ENQUIRY, decision: "approved", email: NOT_SENT, toldSince: null } });
    expect((await getDecisionEmail(ENQUIRY)).email).toEqual(NOT_SENT);
    expect(asked().init?.method).toBe("GET");
    answers({ data: { enquiryId: ENQUIRY, decision: "approved", email: SENT, toldSince: null } });
    expect((await sendDecisionEmailAgain(ENQUIRY)).email).toEqual(SENT);
    const { url, init } = asked();
    expect([init?.method, url.endsWith(`/enquiries/${ENQUIRY}/decision-email`)]).toEqual(["POST", true]);
  });
});
