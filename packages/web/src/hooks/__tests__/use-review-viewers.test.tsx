import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActiveReviewer } from "../../api/configuration-reviews.js";
import { useReviewViewers } from "../use-review-viewers.js";

// Who else has this review open: "I am here" every 10 seconds, "who else is
// here?" every 5, both once when it is opened, and neither waits for the other.

const seams = vi.hoisted(() => ({
  heartbeat: vi.fn<(configId: string) => Promise<void>>(),
  list: vi.fn<(configId: string) => Promise<readonly ActiveReviewer[]>>(),
  leave: vi.fn<(configId: string) => Promise<void>>(),
}));

vi.mock("../../api/configuration-reviews.js", () => ({
  heartbeatReviewViewers: seams.heartbeat,
  listReviewViewers: seams.list,
  endReviewViewerSession: seams.leave,
}));

const REVIEW = "00000000-0000-4000-8000-0000000000c1";
const OTHER_REVIEW = "00000000-0000-4000-8000-0000000000c2";

function viewer(displayName: string): ActiveReviewer {
  return { userId: "00000000-0000-4000-8000-0000000000a1", displayName, lastSeenAt: "2026-12-05T10:00:00.000Z" };
}

const CATHERINE = viewer("Catherine");
const ISLA = viewer("Isla");

/** Lets the answers that are due arrive, and the clock run on by so many seconds. */
async function pass(seconds: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1_000); });
}

beforeEach(() => {
  vi.useFakeTimers();
  seams.heartbeat.mockReset().mockResolvedValue(undefined);
  seams.list.mockReset().mockResolvedValue([CATHERINE]);
  seams.leave.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useReviewViewers", () => {
  it("says \"I am here\" and asks for the list as soon as a review is opened, and the list waits for no answer", async () => {
    seams.heartbeat.mockReturnValue(new Promise<void>(() => { /* never answered */ }));
    const { result } = renderHook(() => useReviewViewers(REVIEW));
    expect(seams.heartbeat.mock.calls).toEqual([[REVIEW]]);
    expect(seams.list.mock.calls).toEqual([[REVIEW]]);
    expect(result.current).toEqual({ viewers: [], loading: true });

    await pass(0);
    expect(result.current).toEqual({ viewers: [CATHERINE], loading: false });
  });

  it("in 30 seconds says \"I am here\" 4 times and asks for the list 7 times", async () => {
    renderHook(() => useReviewViewers(REVIEW));
    await pass(30);
    expect(seams.heartbeat).toHaveBeenCalledTimes(4);
    expect(seams.list).toHaveBeenCalledTimes(7);
  });

  it("shows the names, and goes on asking for them, when every \"I am here\" fails", async () => {
    seams.heartbeat.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useReviewViewers(REVIEW));
    await pass(0);
    expect(result.current).toEqual({ viewers: [CATHERINE], loading: false });

    seams.list.mockResolvedValue([CATHERINE, ISLA]);
    await pass(30);
    expect(result.current.viewers).toEqual([CATHERINE, ISLA]);
    expect(seams.heartbeat).toHaveBeenCalledTimes(4);
    expect(seams.list).toHaveBeenCalledTimes(7);
  });

  it("stops loading when the list fails, and shows the next answer", async () => {
    seams.list.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useReviewViewers(REVIEW));
    await pass(0);
    expect(result.current).toEqual({ viewers: [], loading: false });

    await pass(5);
    expect(result.current).toEqual({ viewers: [CATHERINE], loading: false });
  });

  it("keeps the names that were there, and goes on saying \"I am here\", when every later list fails", async () => {
    const { result } = renderHook(() => useReviewViewers(REVIEW));
    await pass(0);
    seams.list.mockRejectedValue(new Error("offline"));
    await pass(30);
    expect(result.current).toEqual({ viewers: [CATHERINE], loading: false });
    expect(seams.heartbeat).toHaveBeenCalledTimes(4);
    expect(seams.list).toHaveBeenCalledTimes(7);
  });

  it("says once that it leaves, and sends nothing after that", async () => {
    const { unmount } = renderHook(() => useReviewViewers(REVIEW));
    await pass(0);
    unmount();
    expect(seams.leave.mock.calls).toEqual([[REVIEW]]);
    seams.heartbeat.mockClear();
    seams.list.mockClear();

    await pass(30);
    expect(seams.leave).toHaveBeenCalledTimes(1);
    expect(seams.heartbeat).not.toHaveBeenCalled();
    expect(seams.list).not.toHaveBeenCalled();
  });

  it("does not show an answer that comes after its review was left", async () => {
    let answerLate: (viewers: readonly ActiveReviewer[]) => void = () => undefined;
    seams.list.mockReturnValueOnce(new Promise((resolve) => { answerLate = resolve; }));
    const { result, rerender } = renderHook(({ id }) => useReviewViewers(id), { initialProps: { id: REVIEW } });
    rerender({ id: OTHER_REVIEW });
    await pass(0);
    expect(result.current.viewers).toEqual([CATHERINE]);

    answerLate([ISLA]);
    await pass(0);
    expect(result.current.viewers).toEqual([CATHERINE]);
  });

  it("goes on loading when the list of a review that was left fails late", async () => {
    let failLate: (error: Error) => void = () => undefined;
    seams.list.mockReturnValueOnce(new Promise((_resolve, reject) => { failLate = reject; }))
      .mockReturnValue(new Promise(() => { /* never answered */ }));
    const { result, rerender } = renderHook(({ id }) => useReviewViewers(id), { initialProps: { id: REVIEW } });
    rerender({ id: OTHER_REVIEW });
    failLate(new Error("offline"));
    await pass(0);
    expect(result.current).toEqual({ viewers: [], loading: true });
  });

  it("names nobody once no review is open", async () => {
    const { result, rerender } = renderHook(({ id }: { readonly id: string | null }) => useReviewViewers(id), { initialProps: { id: REVIEW as string | null } });
    await pass(0);
    expect(result.current.viewers).toEqual([CATHERINE]);
    rerender({ id: null });
    expect(result.current).toEqual({ viewers: [], loading: false });
  });

  it("asks nothing and is not loading without a review", async () => {
    const { result, unmount } = renderHook(() => useReviewViewers(null));
    expect(result.current).toEqual({ viewers: [], loading: false });
    await pass(30);
    unmount();
    expect(seams.heartbeat).not.toHaveBeenCalled();
    expect(seams.list).not.toHaveBeenCalled();
    expect(seams.leave).not.toHaveBeenCalled();
  });
});
