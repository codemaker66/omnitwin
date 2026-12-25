import { describe, expect, it } from "vitest";
import { ApiError } from "../../../api/client.js";
import { answerUnknown } from "../answer-unknown.js";

describe("whether nobody can tell what became of a request", () => {
  it("is so with no answer, and with a failure of the server's that does not say", () => {
    expect(answerUnknown(new TypeError("Failed to fetch"))).toBe(true);
    expect(answerUnknown(new ApiError(0, "Network error", "NETWORK_ERROR"))).toBe(true);
    expect(answerUnknown(new ApiError(503, "Every connection is in use", "DB_POOL_FULL"))).toBe(true);
  });

  it("is not so with a refusal, nor when the API could not check who sent it: nothing was done", () => {
    expect(answerUnknown(new ApiError(409, "Changed", "RETRY"))).toBe(false);
    expect(answerUnknown(new ApiError(503, "The sign-in service is slow or not answering", "SIGN_IN_UNAVAILABLE"))).toBe(false);
  });
});
