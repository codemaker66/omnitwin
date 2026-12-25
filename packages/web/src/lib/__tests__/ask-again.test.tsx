import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { ApiError } from "../../api/client.js";
import { useAskAgain, wasTooOften } from "../ask-again.js";

const refused = (): ApiError => new ApiError(429, "Too many requests", "RATE_LIMITED");
/** The server's window. */
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("wasTooOften", () => {
  it("knows the one refusal that waiting mends from every other failure", () => {
    expect(wasTooOften(refused())).toBe(true);
    for (const error of [new ApiError(503, "Unavailable", "DB_UNREACHABLE"), new ApiError(401, "Session expired", "UNAUTHORIZED"), new Error("Offline"), null]) {
      expect(wasTooOften(error)).toBe(false);
    }
  });
});

describe("useAskAgain", () => {
  it("asks once more when the server's minute is over, and not again after that second try is refused", () => {
    const ask = vi.fn();
    const { result } = renderHook(() => useAskAgain(ask));
    result.current.failed(refused());
    vi.advanceTimersByTime(MINUTE - 1);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
    result.current.failed(refused());
    vi.advanceTimersByTime(3 * MINUTE);
    expect(ask).toHaveBeenCalledTimes(1);
    // One that landed starts afresh.
    result.current.landed();
    result.current.failed(refused());
    vi.advanceTimersByTime(MINUTE);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("gives something else that was read a try of its own", () => {
    const ask = vi.fn();
    const { result } = renderHook(() => useAskAgain(ask));
    result.current.failed(refused(), "this week");
    vi.advanceTimersByTime(MINUTE);
    result.current.failed(refused(), "this week");
    vi.advanceTimersByTime(MINUTE);
    expect(ask).toHaveBeenCalledTimes(1);
    result.current.failed(refused(), "next week");
    vi.advanceTimersByTime(MINUTE);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("still asks by itself when something else asked meanwhile and was refused too", () => {
    const ask = vi.fn();
    const { result } = renderHook(() => useAskAgain(ask));
    result.current.failed(refused());
    vi.advanceTimersByTime(10_000);
    result.current.callOff();
    result.current.failed(refused());
    vi.advanceTimersByTime(MINUTE - 1);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("never asks for another failure, once it is called off, or for a page that has gone", () => {
    const ask = vi.fn();
    const { result, unmount } = renderHook(() => useAskAgain(ask));
    result.current.failed(new ApiError(503, "Unavailable", "DB_UNREACHABLE"));
    vi.advanceTimersByTime(3 * MINUTE);
    result.current.failed(refused());
    result.current.callOff();
    vi.advanceTimersByTime(3 * MINUTE);
    result.current.failed(refused());
    unmount();
    vi.advanceTimersByTime(3 * MINUTE);
    expect(ask).not.toHaveBeenCalled();
  });
});
