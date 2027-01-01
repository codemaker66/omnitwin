import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HoldRule, HoldRuleStanding } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useHoldRule } from "../useHoldRule.js";

// ---------------------------------------------------------------------------
// When the venue's rule for a new hold is asked for (T-1157), and what is known
// of it while no answer comes, a late one does, or a second read fails.
// ---------------------------------------------------------------------------

const { getMock } = vi.hoisted(() => ({ getMock: vi.fn() }));
vi.mock("../../../../api/hold-rule.js", () => ({ getHoldRule: getMock }));

const VENUE = "00000000-0000-4000-8000-000000000001";
const RULE: HoldRule = { decideDays: 14, decideTime: "12:00", nextStep: "Ring them", nextStepDaysBefore: 2, fridayBefore: true };
const standing = (rule: HoldRule | null): HoldRuleStanding => ({ rule, revision: 1, changedBy: null, changedAt: null, timeZone: "Europe/London" });
const SET = { kind: "set", rule: RULE, timeZone: "Europe/London" };
const settle = async (ms = 0): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const lost = (): Error => new ApiError(0, "Network error", "NETWORK_ERROR");
const open = () => renderHook(({ venue, wanted }: { venue: string | null; wanted: boolean }) => useHoldRule(venue, wanted), { initialProps: { venue: VENUE as string | null, wanted: true } });

beforeEach(() => { vi.useFakeTimers(); getMock.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the venue's rule, as a new hold's form reads it", () => {
  it("asks nothing until a new booking is written, and afresh for each", async () => {
    getMock.mockResolvedValueOnce(standing(RULE)).mockResolvedValueOnce(standing(null));
    const { result, rerender } = renderHook(({ wanted }) => useHoldRule(VENUE, wanted), { initialProps: { wanted: false } });
    await settle();
    expect([getMock.mock.calls.length, result.current]).toEqual([0, null]);
    rerender({ wanted: true });
    expect(result.current).toEqual({ kind: "reading" });
    await settle();
    expect(result.current).toEqual(SET);
    rerender({ wanted: false });
    expect(result.current).toBeNull();
    rerender({ wanted: true });
    expect(result.current).toEqual({ kind: "reading" });
    await settle();
    expect(result.current).toEqual({ kind: "none" });
  });

  it("takes an API older than the rule for one without it, and any other failure for a rule unread", async () => {
    getMock.mockRejectedValueOnce(new ApiError(404, "Not found", "NOT_FOUND"));
    const older = open();
    await settle();
    expect(older.result.current).toBeNull();
    older.unmount();
    for (const failure of [lost(), new ApiError(500, "no", "INTERNAL"), new ApiError(403, "no", "FORBIDDEN"), new TypeError("unreadable")]) {
      getMock.mockRejectedValueOnce(failure);
      const { result, unmount } = open();
      await settle();
      expect(result.current).toEqual({ kind: "unread" });
      unmount();
    }
  });

  it("says after fifteen seconds that it could not be read, and still takes an answer that comes later", async () => {
    let answer: (value: HoldRuleStanding) => void = () => undefined;
    getMock.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const { result } = open();
    await settle(14_999);
    expect(result.current).toEqual({ kind: "reading" });
    await settle(1);
    expect(result.current).toEqual({ kind: "unread" });
    answer(standing(RULE));
    await settle();
    expect(result.current).toEqual(SET);
  });

  it("asks again when the page is come back to, while there is none or it could not be read", async () => {
    getMock.mockResolvedValueOnce(standing(null)).mockRejectedValueOnce(lost()).mockResolvedValueOnce(standing(RULE));
    const { result } = open();
    await settle();
    const comeBack = async (event = "visibilitychange"): Promise<void> => {
      (event === "online" ? window : document).dispatchEvent(new Event(event));
      await settle();
    };
    await comeBack();
    // A second read that fails takes back nothing that was known.
    expect([getMock.mock.calls.length, result.current]).toEqual([2, { kind: "none" }]);
    await comeBack("online");
    expect([getMock.mock.calls.length, result.current]).toEqual([3, SET]);
    // The dates it filled in may have been said to a client by now.
    await comeBack();
    expect(getMock).toHaveBeenCalledTimes(3);
  });

  it("hears nothing more of a venue, or a form, that was left", async () => {
    let answer: (value: HoldRuleStanding) => void = () => undefined;
    getMock.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; })).mockReturnValueOnce(new Promise(() => undefined));
    const { result, rerender, unmount } = open();
    const first = getMock.mock.calls[0]?.[1] as AbortSignal;
    rerender({ venue: "00000000-0000-4000-8000-000000000002", wanted: true });
    expect(first.aborted).toBe(true);
    answer(standing(RULE));
    await settle();
    expect(result.current).toEqual({ kind: "reading" });
    unmount();
    window.dispatchEvent(new Event("online"));
    expect(getMock).toHaveBeenCalledTimes(2);
  });
});
