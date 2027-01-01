import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../client.js";
import {
  enquiryFailureTeller,
  enquiryFailureWords,
  enquiryLimitMet,
  enquiryLimitRefusal,
  enquiryLimitWords,
  enquirySendAgainWhen,
  enquiryWasRefused,
  type EnquiryLimitRefusal,
} from "../enquiry-limit-words.js";

// ---------------------------------------------------------------------------
// What a person reads when an enquiry they sent did not go through (T-963):
// for one of the public enquiry route's limits, the forms' own words made from
// the refusal's details (the limit met, how many it takes, the wait in
// seconds), never the API's message; for any other refusal, the form's own;
// and for a send with no answer, never that it was not sent.
// Each refusal here is the body the route sends, as its PostgreSQL cases
// assert it (public-enquiry-open-evening-postgres.test.ts), read by the app's
// own client from a stand-in network, so these are the errors the forms get.
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const configurations = await import("../configurations.js");

const NOW = Date.parse("2026-12-22T19:30:00Z");
const MINUTE = 60_000;
/** What a form passes for the ends that are not a limit's. */
const FORM = { refused: "It was not sent.", unanswered: "It may have arrived." };

function answer(status: number, body: unknown): Response {
  return { ok: status < 400, status, json: () => Promise.resolve(body), headers: new Headers() } as Response;
}

/** The error the app's client raises for an enquiry the route answered with this body. */
async function refusedWith(status: number, body: unknown): Promise<unknown> {
  fetchMock.mockResolvedValueOnce(answer(status, body));
  return configurations.submitGuestEnquiry({ venueSlug: "trades-hall-glasgow", email: "guest@example.test" })
    .then(() => { throw new Error("the enquiry was taken"); }, (error: unknown) => error);
}

/** The route's refusals, each as its PostgreSQL case asserts the body. */
const ROUTE_REFUSALS = {
  plan: {
    error: "This plan has been sent 10 times in the last hour. You can send it again in 37 minutes.",
    code: "RATE_LIMITED", details: { limit: "plan", max: 10, retryAfterSeconds: 37 * 60 },
  },
  email: {
    error: "This email address has sent 10 enquiries in the last hour. You can send another in 55 minutes.",
    code: "RATE_LIMITED", details: { limit: "email", max: 10, retryAfterSeconds: 55 * 60 },
  },
  network: {
    error: "Many enquiries have been sent from this network in the last hour. You can send yours in 40 minutes.",
    code: "RATE_LIMITED", details: { limit: "network", max: 60, retryAfterSeconds: 40 * 60 },
  },
  posts: {
    error: "Too many enquiries are coming from this network just now. You can send yours in a minute.",
    code: "RATE_LIMITED", details: { limit: "posts", max: 100, retryAfterSeconds: 40 },
  },
} as const;

beforeEach(() => {
  fetchMock.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); });

describe("what a form says of an enquiry the route refused for its limits", () => {
  it.each([
    ["plan", "This enquiry was not sent. The team already has this plan: it has been sent 10 times in the last hour. You can send it again in 37 minutes."],
    ["email", "This enquiry was not sent. This email address has sent 10 enquiries in the last hour. You can send it again in 55 minutes."],
    ["network", "This enquiry was not sent. Many enquiries have been sent from this network in the last hour. You can send it again in 40 minutes."],
    ["posts", "This enquiry was not sent. Too many enquiries are coming from this network just now. You can send it again in a minute."],
  ] as const)("says that it was not sent, that the %s limit was met and the wait, from the details, whatever the message", async (limit, words) => {
    const body = ROUTE_REFUSALS[limit];
    expect(enquiryFailureWords(await refusedWith(429, body), FORM)).toBe(words);
    expect(enquiryFailureWords(await refusedWith(429, { ...body, error: "Too many requests — please slow down." }), FORM)).toBe(words);
  });

  it.each([
    ["email", "This email address has sent 12 enquiries in the last hour.", "The email address it gave had sent 12 enquiries in an hour."],
    ["plan", "The team already has this plan: it has been sent 12 times in the last hour.", "The team already has this plan: it had been sent 12 times in an hour."],
  ] as const)("says the number the details give, for the %s limit, now and later", async (limit, now, later) => {
    const twelve = await refusedWith(429, { error: "-", code: "RATE_LIMITED", details: { limit, max: 12, retryAfterSeconds: 61 } });
    expect(enquiryFailureWords(twelve, FORM)).toBe(`This enquiry was not sent. ${now} You can send it again in 2 minutes.`);
    expect(enquiryLimitMet({ limit, max: 12, clearsAt: NOW }, "before")).toBe(later);
  });

  it("reads the limit and when it clears by this browser's clock, for a form that says it later", async () => {
    expect(enquiryLimitRefusal(await refusedWith(429, ROUTE_REFUSALS.network), NOW)).toEqual({ limit: "network", max: 60, clearsAt: NOW + 40 * MINUTE });
  });

  it("speaks later of the time of that send, and never of the network or the hour the person is in by then", () => {
    const met = (limit: EnquiryLimitRefusal["limit"], max: number): string => enquiryLimitMet({ limit, max, clearsAt: NOW }, "before");
    expect(met("plan", 10)).toBe("The team already has this plan: it had been sent 10 times in an hour.");
    expect(met("email", 10)).toBe("The email address it gave had sent 10 enquiries in an hour.");
    expect(met("network", 60)).toBe("Many enquiries had been sent from the same network in an hour.");
    expect(met("posts", 100)).toBe("Too many enquiries were coming from the same network at once.");
  });

  it.each([
    [-1, "now"], [0, "now"], [1, "in a minute"], [MINUTE, "in a minute"], [MINUTE + 1, "in 2 minutes"], [37 * MINUTE, "in 37 minutes"],
    [59 * MINUTE, "in 59 minutes"], [59 * MINUTE + 1, "in an hour"], [60 * MINUTE, "in an hour"],
  ])("rounds a wait of %i ms up, and says now once it has run out: %s", (left, when) => {
    const refusal: EnquiryLimitRefusal = { limit: "network", max: 60, clearsAt: NOW + left };
    expect(enquirySendAgainWhen(refusal, NOW)).toBe(when);
    expect(enquiryLimitWords(refusal, "before", NOW)).toBe(`Many enquiries had been sent from the same network in an hour. You can send it again ${when}.`);
  });
});

describe("what a form says of any other end", () => {
  it.each([
    ["no details, as the API's other limiter answers", { error: "Too many requests — please slow down.", code: "RATE_LIMITED" }],
    ["a wait with no limit named", { error: "-", code: "RATE_LIMITED", details: { retryAfterSeconds: 3540 } }],
    ["details that are a list", { error: "-", code: "RATE_LIMITED", details: [{ path: ["email"] }] }],
    ["a limit that is not the route's", { error: "-", code: "RATE_LIMITED", details: { limit: "venue", max: 10, retryAfterSeconds: 60 } }],
    ["no wait", { error: "-", code: "RATE_LIMITED", details: { limit: "network", max: 60, retryAfterSeconds: 0 } }],
    ["a wait past the hour the limits are counted over", { error: "-", code: "RATE_LIMITED", details: { limit: "network", max: 60, retryAfterSeconds: 3601 } }],
  ])("says the form's own words for a refusal, with no wait claimed, where the limit's has %s", async (_case, body) => {
    const refusal = await refusedWith(429, body);
    expect(enquiryLimitRefusal(refusal, NOW)).toBeNull();
    expect(enquiryFailureWords(refusal, FORM)).toBe(FORM.refused);
  });

  it("says the form's own words for a refusal that is not a limit's", async () => {
    expect(enquiryFailureWords(await refusedWith(400, { error: "Validation failed", code: "VALIDATION_ERROR", details: [] }), FORM)).toBe(FORM.refused);
    expect(enquiryFailureWords(await refusedWith(404, { error: "Venue not found", code: "NOT_FOUND" }), FORM)).toBe(FORM.refused);
    // Details of a limit under another code or status are not the route's refusal for a limit.
    expect(enquiryFailureWords(await refusedWith(403, ROUTE_REFUSALS.network), FORM)).toBe(FORM.refused);
    expect(enquiryFailureWords(await refusedWith(429, { ...ROUTE_REFUSALS.network, code: "UNKNOWN" }), FORM)).toBe(FORM.refused);
  });

  it("never says that an enquiry with no answer was not sent: a server error, an answer cut off or unread, or none at all", async () => {
    const ends: unknown[] = [
      await refusedWith(500, { error: "Failed to create enquiry", code: "INTERNAL_ERROR" }),
      await refusedWith(503, ROUTE_REFUSALS.network),
      await refusedWith(502, "<html>busy</html>"),
      // Whatever stands in front of the API waited too long for it.
      await refusedWith(408, "<html>timeout</html>"),
      new SyntaxError("Unexpected end of JSON input"),
      new ApiError(0, "Server returned an unexpected response shape for POST /public/enquiries", "RESPONSE_VALIDATION_ERROR"),
    ];
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    ends.push(await configurations.submitGuestEnquiry({ venueSlug: "trades-hall-glasgow", email: "guest@example.test" }).catch((error: unknown) => error));
    for (const end of ends) {
      expect(enquiryWasRefused(end)).toBe(false);
      expect(enquiryLimitRefusal(end, NOW)).toBeNull();
      expect(enquiryFailureWords(end, FORM)).toBe(FORM.unanswered);
    }
  });
});

describe("what an open form says of one send after another", () => {
  it("says beside a refusal that an earlier send may have arrived, once one had no answer, and not before", async () => {
    const said = enquiryFailureTeller(FORM);
    const limit = "This enquiry was not sent. Many enquiries have been sent from this network in the last hour. You can send it again in 40 minutes.";
    expect(said(await refusedWith(429, ROUTE_REFUSALS.network))).toBe(limit);
    expect(said(await refusedWith(500, { error: "Failed to create enquiry", code: "INTERNAL_ERROR" }))).toBe(FORM.unanswered);
    // "Not sent" is true of the press it answers; the one before it is still unknown, however many refusals follow.
    expect(said(await refusedWith(429, ROUTE_REFUSALS.network))).toBe(`${limit} An earlier one you sent may have arrived.`);
    expect(said(await refusedWith(400, { error: "Validation failed", code: "VALIDATION_ERROR", details: [] })))
      .toBe(`${FORM.refused} An earlier one you sent may have arrived.`);
    expect(said(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))).toBe(FORM.unanswered);
    // Another form remembers nothing of this one's.
    expect(enquiryFailureTeller(FORM)(await refusedWith(429, ROUTE_REFUSALS.network))).toBe(limit);
  });
});
