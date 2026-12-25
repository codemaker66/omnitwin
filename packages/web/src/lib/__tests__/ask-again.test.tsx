import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { ApiError } from "../../api/client.js";
import { mayAskAgainInMs, useAskAgain } from "../ask-again.js";

const refused = (details?: unknown): ApiError => new ApiError(429, "Too many requests", "RATE_LIMITED", details);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("mayAskAgainInMs", () => {
  it("waits as long as the server says, and its whole minute where it says nothing it can go by", () => {
    expect(mayAskAgainInMs(refused({ retryAfterSeconds: 12 }))).toBe(12_000);
    for (const details of [undefined, {}, { retryAfterSeconds: "12" }, { retryAfterSeconds: 0 }, { retryAfterSeconds: 86_400 }]) {
      expect(mayAskAgainInMs(refused(details))).toBe(60_000);
    }
  });

  it("says nothing of a failure that is no such refusal", () => {
    for (const error of [new ApiError(503, "Unavailable", "DB_UNREACHABLE"), new ApiError(401, "Session expired", "UNAUTHORIZED"), new Error("Offline"), null]) {
      expect(mayAskAgainInMs(error)).toBeNull();
    }
  });
});

describe("useAskAgain", () => {
  it("asks once more when the server allows it, and not again after that second try is refused", () => {
    const ask = vi.fn();
    const { result } = renderHook(() => useAskAgain(ask));
    result.current.failed(refused({ retryAfterSeconds: 5 }));
    vi.advanceTimersByTime(4_999);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
    result.current.failed(refused({ retryAfterSeconds: 5 }));
    vi.advanceTimersByTime(120_000);
    expect(ask).toHaveBeenCalledTimes(1);
    // One that landed starts afresh.
    result.current.landed();
    result.current.failed(refused({ retryAfterSeconds: 5 }));
    vi.advanceTimersByTime(5_000);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("gives something else that was read a try of its own", () => {
    const ask = vi.fn();
    const { result } = renderHook(() => useAskAgain(ask));
    result.current.failed(refused({ retryAfterSeconds: 5 }), "this week");
    vi.advanceTimersByTime(5_000);
    result.current.failed(refused({ retryAfterSeconds: 5 }), "this week");
    vi.advanceTimersByTime(5_000);
    expect(ask).toHaveBeenCalledTimes(1);
    result.current.failed(refused({ retryAfterSeconds: 5 }), "next week");
    vi.advanceTimersByTime(5_000);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("still asks by itself when something else asked meanwhile and was refused too", () => {
    const ask = vi.fn();
    const { result } = renderHook(() => useAskAgain(ask));
    result.current.failed(refused({ retryAfterSeconds: 30 }));
    vi.advanceTimersByTime(10_000);
    result.current.callOff();
    result.current.failed(refused({ retryAfterSeconds: 20 }));
    vi.advanceTimersByTime(19_999);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("never asks for another failure, once it is called off, or for a page that has gone", () => {
    const ask = vi.fn();
    const { result, unmount } = renderHook(() => useAskAgain(ask));
    result.current.failed(new ApiError(503, "Unavailable", "DB_UNREACHABLE"));
    vi.advanceTimersByTime(120_000);
    result.current.failed(refused());
    result.current.callOff();
    vi.advanceTimersByTime(120_000);
    result.current.failed(refused());
    unmount();
    vi.advanceTimersByTime(120_000);
    expect(ask).not.toHaveBeenCalled();
  });
});
