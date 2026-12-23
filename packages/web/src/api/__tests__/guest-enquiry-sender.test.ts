import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, getAuthToken } from "../client.js";
import { _resetTokenGetterForTests, setTokenGetter } from "../auth-bridge.js";

// ---------------------------------------------------------------------------
// An enquiry sent with a plan made in this browser carries the plan's claim
// secret, as the plan's reads and saves do (T-963). The API counts such a
// guest apart from everyone else on the same network, with ten an hour of
// their own, so an open evening on the venue's Wi-Fi is not refused after the
// tenth guest. Any other enquiry presents nothing, and never another plan's
// secret, nor a signed-in person's token. A refusal's code and details, from
// which the form says which limit was met and when to send again, reach it.
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const configurations = await import("../configurations.js");

const MADE_HERE = "0f0f0f0f-0000-4000-8000-000000000011";
const FROM_A_LINK = "0f0f0f0f-0000-4000-8000-000000000012";
const SECRET = "made-here-secret-0123456789abcdefghijklmnop";
const HEADER = "X-Plan-Claim-Secret";

function answer(status: number, body: unknown): Response {
  return { ok: status < 400, status, json: () => Promise.resolve(body), headers: new Headers() } as Response;
}

/** The headers of the last request, as the client passed them to fetch. */
function lastHeaders(): Record<string, string> {
  const init: unknown = fetchMock.mock.calls.at(-1)?.[1];
  if (typeof init !== "object" || init === null) throw new Error("fetch was not called with options");
  const headers = (init as RequestInit).headers;
  if (typeof headers !== "object" || headers === null || headers instanceof Headers || Array.isArray(headers)) {
    throw new Error("fetch was not called with plain headers");
  }
  return headers;
}

const SENT = { data: { enquiryId: "0e0e0e0e-0000-4000-8000-000000000001", message: "Your enquiry has been sent to the events team" } };

beforeEach(() => {
  fetchMock.mockReset();
  window.localStorage.clear();
  window.localStorage.setItem("omnitwin_my_configs", JSON.stringify([
    { configId: MADE_HERE, spaceId: "space", createdAt: "2026-12-20T18:00:00.000Z", claimSecret: SECRET },
    { configId: FROM_A_LINK, spaceId: "space", createdAt: "2026-12-20T18:05:00.000Z" },
  ]));
});

afterEach(() => { _resetTokenGetterForTests(); });

describe("who an enquiry says sent it", () => {
  it("presents the plan's claim secret with an enquiry about a plan made here, in a header only, and no sign-in", async () => {
    fetchMock.mockResolvedValue(answer(201, SENT));
    // Somebody is signed in in this browser: the enquiry still carries no token.
    setTokenGetter(() => Promise.resolve("test-only-signed-in-token"));
    expect(await getAuthToken()).toBe("test-only-signed-in-token");
    await configurations.submitGuestEnquiry({ configurationId: MADE_HERE, email: "guest@example.test" });
    expect(lastHeaders()[HEADER]).toBe(SECRET);
    const [address, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(address).not.toContain(SECRET);
    expect(typeof init.body).toBe("string");
    expect(typeof init.body === "string" ? init.body : "").not.toContain(SECRET);
    expect("Authorization" in lastHeaders()).toBe(false);
  });

  it("presents nothing for a plan opened from a link, nor for the venue's own forms, and never another plan's secret", async () => {
    fetchMock.mockResolvedValue(answer(201, SENT));
    await configurations.submitGuestEnquiry({ configurationId: FROM_A_LINK, email: "guest@example.test" });
    expect(HEADER in lastHeaders()).toBe(false);
    await configurations.submitGuestEnquiry({ venueSlug: "trades-hall-glasgow", email: "guest@example.test" });
    expect(HEADER in lastHeaders()).toBe(false);
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(SECRET);
  });

  it("hands the form the refusal's code and details, from which it says which limit was met and when to send again", async () => {
    const words = "This plan has been sent 10 times in the last hour. You can send it again in 37 minutes.";
    const details = { limit: "plan", max: 10, retryAfterSeconds: 37 * 60 };
    fetchMock.mockResolvedValue(answer(429, { error: words, code: "RATE_LIMITED", details }));
    const refused: unknown = await configurations.submitGuestEnquiry({ configurationId: MADE_HERE, email: "guest@example.test" })
      .then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect(refused).toMatchObject({ status: 429, code: "RATE_LIMITED", details });
  });
});
