import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigurationReviewStatus } from "@omnitwin/types";
import { getAvailableTransitions } from "../../../api/configuration-reviews.js";
import { SHEET_REVIEW_RETRY_MS, SHEET_REVIEW_WAIT_MS, useSheetReviewStatus } from "../useSheetReviewStatus.js";

// ---------------------------------------------------------------------------
// A sheet whose review could not be read said nothing at all: a rejected
// layout then looked like any other (T-1092). It says that it cannot tell,
// and asks again until it has been told.
// ---------------------------------------------------------------------------

vi.mock("../../../api/configuration-reviews.js", () => ({ getAvailableTransitions: vi.fn() }));

const LAYOUT = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const NO_ANSWER = new Error("no signal");

const ask = vi.mocked(getAvailableTransitions);
const says = (currentStatus: ConfigurationReviewStatus) => ({ currentStatus, availableTransitions: [], internalDemoReviewEligible: false });
const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** A question that stays on its way until it is answered here. */
function heldQuestion() {
  let answer: (status: ConfigurationReviewStatus) => void = () => undefined;
  ask.mockImplementationOnce(() => new Promise((resolve) => { answer = (status) => { resolve(says(status)); }; }));
  return { answer: (status: ConfigurationReviewStatus) => act(async () => { answer(status); await Promise.resolve(); }) };
}

/** Whether the tab is in view, as the page is told of it. */
function show(state: "visible" | "hidden"): void {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  ask.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("where a sheet's layout stands in the venue's review", () => {
  it("is told by the first answer, asked once, and stands through whatever the connection does afterwards", async () => {
    ask.mockResolvedValueOnce(says("rejected"));
    const { result } = renderHook(() => useSheetReviewStatus(LAYOUT));
    expect(result.current).toBeNull();
    await pass(0);
    expect(result.current).toBe("rejected");

    ask.mockRejectedValue(NO_ANSWER);
    window.dispatchEvent(new Event("online"));
    show("visible");
    await pass(SHEET_REVIEW_RETRY_MS * 3);
    expect(result.current).toBe("rejected");
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("cannot tell when the question fails, and asks again every half minute until it has been told", async () => {
    ask.mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(NO_ANSWER).mockResolvedValueOnce(says("rejected"));
    const { result } = renderHook(() => useSheetReviewStatus(LAYOUT));
    await pass(0);
    expect(result.current).toBe("unknown");
    await pass(SHEET_REVIEW_RETRY_MS);
    expect(result.current).toBe("unknown");
    expect(ask).toHaveBeenCalledTimes(2);
    await pass(SHEET_REVIEW_RETRY_MS);
    expect(result.current).toBe("rejected");
    await pass(SHEET_REVIEW_RETRY_MS * 3);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("does not keep silent over a question that takes long, and takes its answer when it comes", async () => {
    const question = heldQuestion();
    const { result } = renderHook(() => useSheetReviewStatus(LAYOUT));
    await pass(SHEET_REVIEW_WAIT_MS - 1);
    expect(result.current).toBeNull();
    await pass(1);
    expect(result.current).toBe("unknown");
    await question.answer("under_review");
    expect(result.current).toBe("under_review");
  });

  it("asks at once when the connection is back and when the page is shown again, and not from a page out of view", async () => {
    ask.mockRejectedValue(NO_ANSWER);
    const { result } = renderHook(() => useSheetReviewStatus(LAYOUT));
    await pass(0);
    expect(ask).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("online"));
    await pass(0);
    expect(ask).toHaveBeenCalledTimes(2);

    show("hidden");
    await pass(SHEET_REVIEW_RETRY_MS * 2);
    expect(ask).toHaveBeenCalledTimes(2);

    ask.mockResolvedValue(says("changes_requested"));
    show("visible");
    await pass(0);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(result.current).toBe("changes_requested");
  });

  it("begins again for another layout, and never takes the answer about the one before it", async () => {
    const question = heldQuestion();
    const { result, rerender } = renderHook(({ id }) => useSheetReviewStatus(id), { initialProps: { id: LAYOUT } });
    await pass(SHEET_REVIEW_WAIT_MS);
    expect(result.current).toBe("unknown");

    ask.mockRejectedValue(NO_ANSWER);
    rerender({ id: OTHER });
    expect(result.current).toBeNull();
    await pass(0);
    expect(ask).toHaveBeenLastCalledWith(OTHER);
    expect(result.current).toBe("unknown");
    await question.answer("draft");
    expect(result.current).toBe("unknown");
  });

  it("asks nothing more once the sheet has been closed", async () => {
    ask.mockRejectedValue(NO_ANSWER);
    const { unmount } = renderHook(() => useSheetReviewStatus(LAYOUT));
    await pass(0);
    unmount();
    window.dispatchEvent(new Event("online"));
    show("visible");
    await pass(SHEET_REVIEW_RETRY_MS * 2);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
