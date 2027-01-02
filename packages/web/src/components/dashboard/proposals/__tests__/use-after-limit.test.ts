import { describe, expect, it } from "vitest";
import { ApiError } from "../../../../api/client.js";
import { LIMIT_WINDOW_MS, limitLeftMs, notReadWords } from "../use-after-limit.js";

// What the desk makes of a read refused because too much was asked in one
// minute. When it asks again is walked on the desk itself
// (ProposalsDesk.reads.test.tsx).

const refusal = (body?: unknown, status = 429): ApiError => new ApiError(status, "Too many requests — please slow down.", "RATE_LIMITED", undefined, body);

describe("how long is left of the minute", () => {
  it("is what the API says, and never longer than its minute", () => {
    expect(limitLeftMs(refusal({ retryAfterSeconds: 42 }))).toBe(42_000);
    expect(limitLeftMs(refusal({ retryAfterSeconds: 3_600 }))).toBe(LIMIT_WINDOW_MS);
  });

  it("is the whole minute where the answer does not say, or says nothing that can be waited for", () => {
    for (const body of [undefined, null, "later", {}, { retryAfterSeconds: "42" }, { retryAfterSeconds: 0 }, { retryAfterSeconds: -5 }]) {
      expect(limitLeftMs(refusal(body)), JSON.stringify(body)).toBe(LIMIT_WINDOW_MS);
    }
  });

  it("is nothing to wait for after any other failure", () => {
    expect(limitLeftMs(refusal({ retryAfterSeconds: 42 }, 503))).toBeNull();
    expect(limitLeftMs(new Error("offline"))).toBeNull();
  });
});

describe("what a part that could not be read says", () => {
  const PLAIN = "The deposit could not be read.";

  it("keeps its own words for a failure of its own", () => {
    expect(notReadWords("failed", PLAIN)).toBe(PLAIN);
  });

  it("says that too much was asked, and what follows: the page tries again, or the person does", () => {
    expect(notReadWords("again soon", PLAIN)).toBe("Too much was asked of Venviewer in a short time, so the deposit could not be read. This page tries again by itself in a minute.");
    expect(notReadWords("limit", PLAIN)).toBe("Too much was asked of Venviewer in a short time, so the deposit could not be read. Wait a minute, then press Try again.");
    expect(notReadWords("limit", "Couldn't load it.", "Retry history", "this proposal's history could not be read"))
      .toBe("Too much was asked of Venviewer in a short time, so this proposal's history could not be read. Wait a minute, then press Retry history.");
  });
});
