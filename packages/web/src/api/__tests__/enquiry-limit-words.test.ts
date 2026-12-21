import { beforeEach, describe, expect, it, vi } from "vitest";
import { enquiryLimitWords } from "../enquiry-limit-words.js";

// ---------------------------------------------------------------------------
// What a guest reads when the public enquiry route refuses a send for its
// limits (T-963): the forms' own words, made from the refusal's details (the
// limit met, how many it takes, the wait in seconds), never the API's message.
// A refusal without readable details, and any other failure, is left to the
// form's own words for a failure.
// Each refusal here is the body the route sends, as its PostgreSQL cases
// assert it (public-enquiry-open-evening-postgres.test.ts), read by the app's
// own client from a stand-in network, so these are the errors the forms get.
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const configurations = await import("../configurations.js");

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

beforeEach(() => { fetchMock.mockReset(); });

describe("what a guest refused for the enquiry route's limits reads", () => {
  it.each(Object.entries(ROUTE_REFUSALS))("names the %s limit met and the wait from the details, as the route's sentence says, whatever its message", async (_limit, body) => {
    expect(enquiryLimitWords(await refusedWith(429, body))).toBe(body.error);
    // The same refusal with the limiter's message: the words still come from the details, never the message.
    const otherwise = await refusedWith(429, { ...body, error: "Too many requests — please slow down." });
    expect(enquiryLimitWords(otherwise)).toBe(body.error);
  });

  it("says the number the details give, and the wait rounded up to the minute, or as an hour", async () => {
    const twelve = await refusedWith(429, { error: "-", code: "RATE_LIMITED", details: { limit: "email", max: 12, retryAfterSeconds: 61 } });
    expect(enquiryLimitWords(twelve)).toBe("This email address has sent 12 enquiries in the last hour. You can send another in 2 minutes.");
    const hour = await refusedWith(429, { error: "-", code: "RATE_LIMITED", details: { limit: "network", max: 60, retryAfterSeconds: 3541 } });
    expect(enquiryLimitWords(hour)).toBe("Many enquiries have been sent from this network in the last hour. You can send yours in an hour.");
  });

  it("never passes on the words of a limit whose refusal has no readable details: the form says its own", async () => {
    // The app's other limiter as the error normaliser passes it on, with the wait alone in its details or with no
    // details (as the route's limit answered before it gave its own), and details that name no limit of the route's.
    for (const body of [
      { error: "Too many requests — please slow down.", code: "RATE_LIMITED" },
      { error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { retryAfterSeconds: 3540 } },
      { error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: [{ path: ["email"] }] },
      { error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { limit: "venue", max: 10, retryAfterSeconds: 60 } },
    ]) {
      expect(enquiryLimitWords(await refusedWith(429, body))).toBeNull();
    }
  });

  it("leaves every other failure to the form's own words", async () => {
    expect(enquiryLimitWords(await refusedWith(400, { error: "Validation failed", code: "VALIDATION_ERROR", details: [] }))).toBeNull();
    expect(enquiryLimitWords(await refusedWith(404, { error: "Venue not found", code: "NOT_FOUND" }))).toBeNull();
    expect(enquiryLimitWords(await refusedWith(500, { error: "Failed to create enquiry", code: "INTERNAL_ERROR" }))).toBeNull();
    expect(enquiryLimitWords(await refusedWith(429, "<html>busy</html>"))).toBeNull();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const offline: unknown = await configurations.submitGuestEnquiry({ venueSlug: "trades-hall-glasgow", email: "guest@example.test" })
      .then(() => null, (error: unknown) => error);
    expect(enquiryLimitWords(offline)).toBeNull();
    expect(enquiryLimitWords(new Error("Too many requests"))).toBeNull();
  });
});
