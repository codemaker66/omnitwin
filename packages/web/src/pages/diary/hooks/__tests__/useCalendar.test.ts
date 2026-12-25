import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { CalendarResponse } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { CALENDAR_REUSE_MS, NEIGHBOUR_CALM_MS, useCalendar } from "../useCalendar.js";
import { boardRange, type BoardRange } from "../../lib/board-time.js";

const { getCalendar } = vi.hoisted(() => ({ getCalendar: vi.fn() }));
vi.mock("../../../../api/diary.js", () => ({ getCalendar }));
/** Nobody is signed in unless a case signs someone in: the calendar asks the
 *  sign-in store only when a read is answered 401. */
const signOut = (): void => { useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, error: null }); };
const signIn = (): void => {
  useAuthStore.setState({
    user: { id: "user-a", email: "staff@venue.example.test", role: "staff", platformRole: "none", venueId: "venue-a", name: "Test Staff" },
    isAuthenticated: true, isLoading: false, error: null,
  });
};
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks(); signOut(); });
const first = boardRange(Date.parse("2026-09-07T12:00Z"), "week");
const second = boardRange(Date.parse("2026-09-14T12:00Z"), "week");
const response = (venueId: string): CalendarResponse => ({ venueId,
  range: { from: new Date(first.fromMs).toISOString(), to: new Date(first.toMs).toISOString() },
  rooms: [], entries: [], conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Checked" } } },
});

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: Error) => void } {
  let resolvePromise: (value: T) => void = () => { throw new Error("Promise not initialized"); };
  let rejectPromise: (reason: Error) => void = () => { throw new Error("Promise not initialized"); };
  const promise = new Promise<T>((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject; });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

describe("useCalendar request identity", () => {
  it.each(["success", "failure"] as const)("shows loading without the previous error while an initial-load retry awaits %s", async (settlement) => {
    const retry = deferred<CalendarResponse>();
    getCalendar.mockRejectedValueOnce(new Error("Offline")).mockReturnValueOnce(retry.promise);
    const { result } = renderHook(() => useCalendar("venue-a", first));
    await waitFor(() => { expect(result.current.status).toBe("error"); });
    expect(result.current.error).toBe("Unexpected error");

    act(() => { result.current.refetch(); });
    expect(result.current.status).toBe("loading");
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBeNull();
    expect(result.current.isRefreshing).toBe(false);

    await act(async () => {
      if (settlement === "success") retry.resolve(response("venue-a"));
      else retry.reject(new Error("Still offline"));
      await retry.promise.catch(() => undefined);
    });
    expect(result.current.status).toBe(settlement === "success" ? "ready" : "error");
    expect(result.current.error).toBe(settlement === "success" ? null : "Unexpected error");
    expect(result.current.data?.venueId ?? null).toBe(settlement === "success" ? "venue-a" : null);
    expect(result.current.isRefreshing).toBe(false);
  });

  it.each(["success", "failure"] as const)("ignores a superseded retry's %s while the current retry is loading", async (settlement) => {
    const oldRetry = deferred<CalendarResponse>();
    const currentRetry = deferred<CalendarResponse>();
    getCalendar.mockRejectedValueOnce(new Error("Offline"))
      .mockReturnValueOnce(oldRetry.promise).mockReturnValueOnce(currentRetry.promise);
    const { result } = renderHook(() => useCalendar("venue-a", first));
    await waitFor(() => { expect(result.current.status).toBe("error"); });
    act(() => { result.current.refetch(); });
    act(() => { result.current.refetch(); });
    expect(getCalendar).toHaveBeenCalledTimes(3);
    expect(result.current.status).toBe("loading");

    await act(async () => {
      if (settlement === "success") oldRetry.resolve(response("venue-a"));
      else oldRetry.reject(new Error("Old request failed"));
      await oldRetry.promise.catch(() => undefined);
    });
    expect(result.current.status).toBe("loading");
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBeNull();

    await act(async () => { currentRetry.resolve(response("venue-a")); await currentRetry.promise; });
    expect(result.current.status).toBe("ready");
    expect(result.current.error).toBeNull();
    expect(result.current.data?.venueId).toBe("venue-a");
    expect(result.current.isRefreshing).toBe(false);
  });

  it("ignores an old response that finishes after the new venue has loaded", async () => {
    let resolveOld: ((value: CalendarResponse) => void) | undefined;
    getCalendar.mockImplementationOnce(() => new Promise<CalendarResponse>((resolve) => { resolveOld = resolve; }));
    const { result, rerender } = renderHook(({ venueId }) => useCalendar(venueId, first), { initialProps: { venueId: "venue-a" } });
    getCalendar.mockResolvedValueOnce(response("venue-b"));
    rerender({ venueId: "venue-b" });
    await waitFor(() => { expect(result.current.data?.venueId).toBe("venue-b"); });
    await act(async () => { resolveOld?.(response("venue-a")); await Promise.resolve(); });
    expect(result.current.data?.venueId).toBe("venue-b");expect(result.current.status).toBe("ready");expect(result.current.isRefreshing).toBe(false);
  });
  it("hides previous range/venue data while a new identity loads", async () => {
    getCalendar.mockResolvedValueOnce(response("venue-a"));
    const { result, rerender } = renderHook(({ venueId, range }) => useCalendar(venueId, range), { initialProps: { venueId: "venue-a", range: first } });
    await waitFor(() => { expect(result.current.data?.venueId).toBe("venue-a"); });
    getCalendar.mockImplementation(() => new Promise(() => undefined));
    rerender({ venueId: "venue-a", range: second });
    expect(result.current.data).toBeNull();expect(result.current.status).toBe("loading");
    rerender({ venueId: "venue-b", range: second });
    expect(result.current.data).toBeNull();expect(result.current.status).toBe("loading");
  });
});

// hallkeeper-web-4: the live socket says Live only once the read its hello
// asked for is in, so that read has to say when it has ended.
describe("useCalendar refetchAndWait", () => {
  const settledFlag = (promise: Promise<void>): { done: boolean } => {
    const flag = { done: false };
    void promise.then(() => { flag.done = true; });
    return flag;
  };

  it.each(["lands", "fails"] as const)("settles once the read it asked for %s, and not before", async (outcome) => {
    const reread = deferred<CalendarResponse>();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockReturnValueOnce(reread.promise);
    const { result } = renderHook(() => useCalendar("venue-a", first));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });

    let flag = { done: false };
    act(() => { flag = settledFlag(result.current.refetchAndWait()); });
    await act(async () => { await Promise.resolve(); });
    expect(getCalendar).toHaveBeenCalledTimes(2);
    expect(flag.done).toBe(false);

    await act(async () => {
      if (outcome === "lands") reread.resolve(response("venue-a"));
      else reread.reject(new Error("Offline"));
      await reread.promise.catch(() => undefined);
      await Promise.resolve();
    });
    expect(flag.done).toBe(true);
  });

  it("is not settled by a read that set out before it", async () => {
    const before = deferred<CalendarResponse>();
    const after = deferred<CalendarResponse>();
    getCalendar.mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise);
    const { result } = renderHook(() => useCalendar("venue-a", first));
    expect(getCalendar).toHaveBeenCalledTimes(1);

    let flag = { done: false };
    act(() => { flag = settledFlag(result.current.refetchAndWait()); });
    expect(getCalendar).toHaveBeenCalledTimes(2);
    await act(async () => { before.resolve(response("venue-a")); await before.promise; await Promise.resolve(); });
    expect(flag.done).toBe(false);

    await act(async () => { after.resolve(response("venue-a")); await after.promise; await Promise.resolve(); });
    expect(flag.done).toBe(true);
    expect(result.current.status).toBe("ready");
  });

  it("settles when the board moves to another range and that range's read ends", async () => {
    const reread = deferred<CalendarResponse>();
    const next = deferred<CalendarResponse>();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockReturnValueOnce(reread.promise).mockReturnValueOnce(next.promise);
    const { result, rerender } = renderHook(({ range }) => useCalendar("venue-a", range), { initialProps: { range: first } });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });

    let flag = { done: false };
    act(() => { flag = settledFlag(result.current.refetchAndWait()); });
    rerender({ range: second });
    await act(async () => { reread.resolve(response("venue-a")); await reread.promise; await Promise.resolve(); });
    expect(flag.done).toBe(false);
    await act(async () => { next.resolve(response("venue-a")); await next.promise; await Promise.resolve(); });
    expect(flag.done).toBe(true);
  });

  it("settles on unmount, so nothing waits on a board that has gone", async () => {
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockImplementation(() => new Promise(() => undefined));
    const { result, unmount } = renderHook(() => useCalendar("venue-a", first));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let flag = { done: false };
    act(() => { flag = settledFlag(result.current.refetchAndWait()); });
    unmount();
    await act(async () => { await Promise.resolve(); });
    expect(flag.done).toBe(true);
  });
});

// After a restart of the server a whole office reads at once, and part of its
// reads can be refused for coming too often. Nothing read such a range again
// until somebody pressed Try again.
describe("useCalendar after a read refused for coming too often", () => {
  const refused = (): ApiError => new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED", { retryAfterSeconds: 20 });
  /** Runs the clock on, and lets what was answered reach the board. */
  const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
  });
  afterEach(() => { vi.useRealTimers(); });

  it("reads the range again by itself when the server allows it, and says until then that it could not", async () => {
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockRejectedValueOnce(refused()).mockResolvedValueOnce(response("venue-a"));
    const { result } = renderHook(() => useCalendar("venue-a", first));
    await pass(0);
    act(() => { result.current.refetch(); });
    await pass(0);
    expect(result.current.refreshFailedAtMs).not.toBeNull();
    expect(result.current.status).toBe("ready");
    await pass(19_999);
    expect(getCalendar).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(getCalendar).toHaveBeenCalledTimes(3);
    expect(result.current.refreshFailedAtMs).toBeNull();
    expect(result.current.isRefreshing).toBe(false);
    await pass(120_000);
    expect(getCalendar).toHaveBeenCalledTimes(3);
  });

  it("tries once by itself, then leaves it to the button", async () => {
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockRejectedValue(refused());
    const { result } = renderHook(() => useCalendar("venue-a", first));
    await pass(0);
    act(() => { result.current.refetch(); });
    await pass(20_000);
    expect(getCalendar).toHaveBeenCalledTimes(3);
    await pass(300_000);
    expect(getCalendar).toHaveBeenCalledTimes(3);
    expect(result.current.refreshFailedAtMs).not.toBeNull();
  });

  it.each([
    ["signs out", null, 2],
    ["is moved to another venue", "venue-b", 3],
  ])("asks no more for the venue of somebody who %s meanwhile", async (_what, next, reads) => {
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockRejectedValueOnce(refused()).mockResolvedValue(response("venue-b"));
    const { result, rerender } = renderHook(({ venueId }) => useCalendar(venueId, first), { initialProps: { venueId: "venue-a" as string | null } });
    await pass(0);
    act(() => { result.current.refetch(); });
    await pass(5_000);
    rerender({ venueId: next });
    await pass(120_000);
    expect(getCalendar.mock.calls.map((call): unknown => call[0])).toEqual(["venue-a", "venue-a", "venue-b"].slice(0, reads));
  });

  it("keeps the day, and tries no more by itself, when the sign-in has expired by then", async () => {
    signIn();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockRejectedValueOnce(refused())
      .mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    const { result } = renderHook(() => useCalendar("venue-a", first));
    await pass(0);
    act(() => { result.current.refetch(); });
    await pass(300_000);
    expect(getCalendar).toHaveBeenCalledTimes(3);
    expect(result.current.data?.venueId).toBe("venue-a");
    expect(result.current.refused).toBeNull();
    expect(result.current.refreshFailedAtMs).not.toBeNull();
  });

  it("does not ask twice when somebody pressed the button meanwhile, nor for a week the board has left", async () => {
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockRejectedValueOnce(refused()).mockResolvedValueOnce(response("venue-a"))
      .mockRejectedValueOnce(refused()).mockResolvedValue(response("venue-a"));
    const { result, rerender } = renderHook(({ range }) => useCalendar("venue-a", range), { initialProps: { range: first } });
    await pass(0);
    act(() => { result.current.refetch(); });
    await pass(5_000);
    act(() => { result.current.refetch(); });
    await pass(60_000);
    expect(getCalendar).toHaveBeenCalledTimes(3);
    act(() => { result.current.refetch(); });
    await pass(5_000);
    rerender({ range: second });
    await pass(120_000);
    expect(getCalendar).toHaveBeenCalledTimes(5);
    expect(getCalendar.mock.calls[4]?.[1]).toBe(new Date(second.fromMs).toISOString());
  });
});

describe("useCalendar keeps the board steady (roadmap N3)", () => {
  const flush = async (): Promise<void> => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); }); };

  it("keeps the venue's frame while another range loads, never its bookings", async () => {
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockImplementation(() => new Promise(() => undefined));
    const { result, rerender } = renderHook(({ range }) => useCalendar("venue-a", range), { initialProps: { range: first } });
    await waitFor(() => { expect(result.current.data?.venueId).toBe("venue-a"); });
    rerender({ range: second });
    expect(result.current.data).toBeNull();
    expect(result.current.status).toBe("loading");
    expect(result.current.frame?.venueId).toBe("venue-a");
    expect(result.current.isRefreshing).toBe(false);
  });

  it("reads the next range ahead, shows it at once on arrival, and reads it again", async () => {
    const reread = deferred<CalendarResponse>();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockResolvedValueOnce(response("venue-a")).mockReturnValueOnce(reread.promise);
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second] } });
    await waitFor(() => { expect(getCalendar).toHaveBeenCalledTimes(2); });
    expect(getCalendar.mock.calls[1]?.[1]).toBe(new Date(second.fromMs).toISOString());
    await flush();

    rerender({ range: second, next: [] });
    expect(result.current.status).toBe("ready");
    expect(result.current.data).not.toBeNull();
    expect(result.current.isRefreshing).toBe(true);
    expect(getCalendar).toHaveBeenCalledTimes(3);
    await act(async () => { reread.resolve(response("venue-a")); await reread.promise; });
    expect(result.current.isRefreshing).toBe(false);
  });

  it("keeps the range on screen when a refresh fails, and says when", async () => {
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockRejectedValueOnce(new Error("Offline"));
    const { result } = renderHook(() => useCalendar("venue-a", first));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    const readAtMs = result.current.readAtMs;
    expect(readAtMs).not.toBeNull();

    act(() => { result.current.refetch(); });
    expect(result.current.isRefreshing).toBe(true);
    await waitFor(() => { expect(result.current.refreshFailedAtMs).not.toBeNull(); });
    expect(result.current.status).toBe("ready");
    expect(result.current.data?.venueId).toBe("venue-a");
    expect(result.current.error).toBeNull();
    expect(result.current.isRefreshing).toBe(false);
    expect(result.current.readAtMs).toBe(readAtMs);
  });

  it("forgets the other ranges on a refetch, because a change can touch any week", async () => {
    getCalendar.mockResolvedValue(response("venue-a"));
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second] } });
    await waitFor(() => { expect(getCalendar).toHaveBeenCalledTimes(2); });
    await flush();

    rerender({ range: first, next: [] });
    act(() => { result.current.refetch(); });
    await waitFor(() => { expect(result.current.isRefreshing).toBe(false); });
    getCalendar.mockImplementation(() => new Promise(() => undefined));
    rerender({ range: second, next: [] });
    expect(result.current.data).toBeNull();
    expect(result.current.status).toBe("loading");
    expect(result.current.frame?.venueId).toBe("venue-a");
  });

  it("waits for a fresh read of a range read ahead too long ago", async () => {
    let now = Date.parse("2026-09-27T09:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => now);
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockResolvedValueOnce(response("venue-a"))
      .mockImplementation(() => new Promise(() => undefined));
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second] } });
    await waitFor(() => { expect(getCalendar).toHaveBeenCalledTimes(2); });
    await flush();

    now += CALENDAR_REUSE_MS + 60_000;
    rerender({ range: second, next: [] });
    expect(result.current.data).toBeNull();
    expect(result.current.status).toBe("loading");
  });

  it("keeps the range it is on however long the board stays open", async () => {
    let now = Date.parse("2026-09-27T09:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => now);
    getCalendar.mockResolvedValue(response("venue-a"));
    const { result, rerender } = renderHook(({ range }) => useCalendar("venue-a", range), { initialProps: { range: first } });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    now += 3 * CALENDAR_REUSE_MS;
    rerender({ range: first });
    expect(result.current.data?.venueId).toBe("venue-a");
  });

  it("does not keep a read ahead that set out before a refetch", async () => {
    const ahead = deferred<CalendarResponse>();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockReturnValueOnce(ahead.promise)
      .mockResolvedValueOnce(response("venue-a")).mockImplementation(() => new Promise(() => undefined));
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second] } });
    await waitFor(() => { expect(getCalendar).toHaveBeenCalledTimes(2); });

    // A colleague's change arrives while the read ahead is out, and the read
    // ahead lands in the same moment, before the board has redrawn.
    await act(async () => {
      result.current.refetch();
      ahead.resolve(response("venue-a"));
      await ahead.promise;
      await Promise.resolve();
    });
    await waitFor(() => { expect(result.current.isRefreshing).toBe(false); });
    rerender({ range: second, next: [] });
    expect(result.current.data).toBeNull();
    expect(result.current.status).toBe("loading");
  });

  it("says nothing when a read ahead fails; the visit reads the range itself", async () => {
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce(response("venue-a"));
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second] } });
    await waitFor(() => { expect(getCalendar).toHaveBeenCalledTimes(2); });
    await flush();
    expect(result.current.status).toBe("ready");
    expect(result.current.error).toBeNull();
    expect(result.current.refreshFailedAtMs).toBeNull();

    rerender({ range: second, next: [] });
    expect(result.current.status).toBe("loading");
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
  });
});

// A page that must tell a read begun after some moment from one begun before
// it (the When ribbon, after a write that got no answer) goes by these numbers,
// not by the device's clock.
describe("useCalendar numbers its reads", () => {
  const flush = async (): Promise<void> => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); }); };

  it("numbers every read as it sets out, a read ahead included: readNumber is the number of the read on screen, and latestReadNumber the latest to set out, landed or not", async () => {
    const own = deferred<CalendarResponse>();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockResolvedValueOnce(response("venue-a")).mockReturnValueOnce(own.promise);
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second] } });
    expect(result.current.readNumber).toBeNull();
    expect(result.current.latestReadNumber()).toBe(1);
    await waitFor(() => { expect(getCalendar).toHaveBeenCalledTimes(2); });
    await flush();
    // The range's own read is on screen; the read ahead of the next range set out after it landed.
    expect(result.current.readNumber).toBe(1);
    expect(result.current.latestReadNumber()).toBe(2);

    // On arrival the read ahead shows at once, under its own number, while the range's own read sets out.
    rerender({ range: second, next: [] });
    expect(result.current.readNumber).toBe(2);
    expect(result.current.latestReadNumber()).toBe(3);
    await act(async () => { own.resolve(response("venue-a")); await own.promise; });
    expect(result.current.readNumber).toBe(3);
    expect(result.current.latestReadNumber()).toBe(3);
  });
});

// A read answered 401 while someone is still signed in is a passing one: the
// request went without a token because the sign-in provider could not be
// reached for a moment, or with one that had expired. It is a read that
// failed on its way: the board keeps what it read, says when the refresh
// failed, and the read is tried again like any other that failed.
describe("useCalendar keeps the board through a 401 while the person is still signed in", () => {
  const flush = async (): Promise<void> => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); }); };
  const sessionExpired = (): ApiError => new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED");

  it("keeps the range on screen, the week just left and the frame when a read is answered 401, and says when the refresh failed", async () => {
    signIn();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockResolvedValueOnce(response("venue-a"))
      .mockRejectedValueOnce(sessionExpired()).mockImplementation(() => new Promise(() => undefined));
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second] } });
    await waitFor(() => { expect(getCalendar).toHaveBeenCalledTimes(2); });
    await flush();

    // On to the week read ahead: shown at once and read again, which is answered 401.
    rerender({ range: second, next: [] });
    expect(result.current.data).not.toBeNull();
    await waitFor(() => { expect(result.current.refreshFailedAtMs).not.toBeNull(); });
    expect(result.current.refused).toBeNull();
    expect(result.current.status).toBe("ready");
    expect(result.current.data?.venueId).toBe("venue-a");
    expect(result.current.frame?.venueId).toBe("venue-a");
    expect(result.current.error).toBeNull();
    expect(result.current.isRefreshing).toBe(false);

    // The week just left, read moments ago, still shows at once.
    rerender({ range: first, next: [] });
    expect(result.current.data?.venueId).toBe("venue-a");
    expect(result.current.refused).toBeNull();
  });

  it("reads the range again after a 401, by the path any failed refresh takes, and the failure goes once it lands", async () => {
    signIn();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockRejectedValueOnce(sessionExpired()).mockResolvedValueOnce(response("venue-a"));
    const { result } = renderHook(() => useCalendar("venue-a", first));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });

    act(() => { result.current.refetch(); });
    await waitFor(() => { expect(result.current.refreshFailedAtMs).not.toBeNull(); });
    expect(result.current.refused).toBeNull();
    expect(result.current.data?.venueId).toBe("venue-a");

    act(() => { result.current.refetch(); });
    expect(result.current.refreshFailedAtMs).toBeNull();
    expect(result.current.isRefreshing).toBe(true);
    await waitFor(() => { expect(result.current.isRefreshing).toBe(false); });
    expect(getCalendar).toHaveBeenCalledTimes(3);
    expect(result.current.refreshFailedAtMs).toBeNull();
    expect(result.current.refused).toBeNull();
    expect(result.current.status).toBe("ready");
  });

  it("says nothing when a read ahead is answered 401: the range on screen stays, and the visit reads the range itself", async () => {
    signIn();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockRejectedValueOnce(sessionExpired())
      .mockResolvedValueOnce(response("venue-a"));
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second] } });
    await waitFor(() => { expect(getCalendar).toHaveBeenCalledTimes(2); });
    await flush();
    expect(result.current.status).toBe("ready");
    expect(result.current.data?.venueId).toBe("venue-a");
    expect(result.current.frame?.venueId).toBe("venue-a");
    expect(result.current.refused).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.refreshFailedAtMs).toBeNull();

    rerender({ range: second, next: [] });
    expect(result.current.status).toBe("loading");
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(getCalendar).toHaveBeenCalledTimes(3);
  });
});

// A read the server refuses (the person may no longer read the venue's diary,
// or it is answered 401 with nobody signed in any more) is not one that failed
// on its way: nothing read before is kept, neither the range on screen, the
// ranges kept for a return, nor the venue's frame. A read that failed on its
// way, a 401 while someone is still signed in among them, keeps the board
// (above).
describe("useCalendar lets go of the venue's diary when the server refuses it", () => {
  const flush = async (): Promise<void> => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); }); };
  const third = boardRange(Date.parse("2026-08-31T12:00Z"), "week");

  it.each([
    [403, "while the person is signed in", true, new ApiError(403, "Forbidden", "FORBIDDEN")],
    [401, "with nobody signed in any more", false, new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED")],
  ] as const)("drops the range on screen, the week just left and the frame when a read is answered %i %s", async (status, _who, signedIn, refusal) => {
    if (signedIn) signIn();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockResolvedValueOnce(response("venue-a"))
      .mockRejectedValueOnce(refusal).mockImplementation(() => new Promise(() => undefined));
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second] } });
    await waitFor(() => { expect(getCalendar).toHaveBeenCalledTimes(2); });
    await flush();
    expect(result.current.refused).toBeNull();

    // On to the week read ahead: shown at once and read again, which is refused.
    rerender({ range: second, next: [] });
    expect(result.current.data).not.toBeNull();
    await waitFor(() => { expect(result.current.status).toBe("error"); });
    expect(result.current.data).toBeNull();
    expect(result.current.frame).toBeNull();
    expect(result.current.refused).toBe(status);
    expect(result.current.error).toBe(refusal.message);
    expect(result.current.refreshFailedAtMs).toBeNull();

    // The week just left, read moments ago, waits for a read of its own.
    rerender({ range: first, next: [] });
    expect(result.current.data).toBeNull();
    expect(result.current.frame).toBeNull();
    expect(result.current.status).toBe("loading");
  });

  it("lets go when a read ahead is refused, and keeps nothing another read ahead brings in after", async () => {
    const later = deferred<CalendarResponse>();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockRejectedValueOnce(new ApiError(403, "Forbidden", "FORBIDDEN"))
      .mockReturnValueOnce(later.promise).mockImplementation(() => new Promise(() => undefined));
    const { result } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second, third] } });
    await waitFor(() => { expect(result.current.refused).toBe(403); });
    expect(result.current.data).toBeNull();
    expect(result.current.frame).toBeNull();
    expect(result.current.status).toBe("error");

    await act(async () => { later.resolve(response("venue-a")); await later.promise; });
    expect(result.current.data).toBeNull();
    expect(result.current.frame).toBeNull();
  });

  it("keeps nothing a read ahead brings in when it lands just after the refusal, before the board renders", async () => {
    const refusedAhead = deferred<CalendarResponse>();
    const later = deferred<CalendarResponse>();
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockReturnValueOnce(refusedAhead.promise)
      .mockReturnValueOnce(later.promise).mockImplementation(() => new Promise(() => undefined));
    const { result } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: [second, third] } });
    await waitFor(() => { expect(getCalendar).toHaveBeenCalledTimes(3); });

    // Both answers come before the board renders again: the refusal is
    // handled first, and the other read ahead lands straight after it.
    await act(async () => {
      refusedAhead.reject(new ApiError(403, "Forbidden", "FORBIDDEN"));
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
      later.resolve(response("venue-a"));
      await Promise.allSettled([refusedAhead.promise, later.promise]);
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    });
    expect(result.current.refused).toBe(403);
    expect(result.current.data).toBeNull();
    expect(result.current.frame).toBeNull();
    expect(result.current.ahead).toHaveLength(0);
  });

  it("reads the venue again on Try again, and shows it once allowed", async () => {
    getCalendar.mockRejectedValueOnce(new ApiError(403, "Forbidden", "FORBIDDEN")).mockResolvedValueOnce(response("venue-a"));
    const { result } = renderHook(() => useCalendar("venue-a", first));
    await waitFor(() => { expect(result.current.refused).toBe(403); });
    act(() => { result.current.refetch(); });
    expect(result.current.refused).toBeNull();
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(result.current.data?.venueId).toBe("venue-a");
    expect(result.current.refused).toBeNull();
  });
});

// A device's clock can be put right while the Diary is open: an hour back, or a
// day. What the board shows as this visit's own read cannot hang on it.
describe("useCalendar when the device's clock changes", () => {
  const settle = async (): Promise<void> => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); }); };

  it("shows a range's own read when the clock was set back while it was on its way", async () => {
    let atMs = Date.parse("2026-09-07T12:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => atMs);
    const own = deferred<CalendarResponse>();
    getCalendar.mockReturnValueOnce(own.promise).mockResolvedValue(response("venue-a"));
    const { result } = renderHook(() => useCalendar("venue-a", first));
    atMs -= 24 * 60 * 60_000;
    await act(async () => { own.resolve(response("venue-a")); await own.promise; });
    expect(result.current.status).toBe("ready");
    expect(result.current.data?.venueId).toBe("venue-a");
  });

  it("keeps that read on screen however far the clock moves after it, and still reads the neighbours ahead", async () => {
    let atMs = Date.parse("2026-09-07T12:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => atMs);
    getCalendar.mockResolvedValue(response("venue-a"));
    const { result, rerender } = renderHook(() => useCalendar("venue-a", first, [second]));
    await settle();
    expect(getCalendar).toHaveBeenCalledTimes(2);
    for (const step of [-3 * 60 * 60_000, 6 * 60 * 60_000]) {
      atMs += step;
      rerender();
      expect(result.current.data?.venueId).toBe("venue-a");
    }
  });

  it("does not call a kept read recent when the clock puts it in the future: its age is not known", async () => {
    let atMs = Date.parse("2026-09-07T12:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => atMs);
    getCalendar.mockResolvedValueOnce(response("venue-a")).mockResolvedValueOnce(response("venue-a")).mockImplementation(() => new Promise(() => undefined));
    const { result, rerender } = renderHook(({ range }) => useCalendar("venue-a", range), { initialProps: { range: first } });
    await settle();
    rerender({ range: second });
    await settle();
    atMs -= 60 * 60_000;
    rerender({ range: first });
    expect(result.current.data).toBeNull();
    expect(result.current.status).toBe("loading");
  });
});

describe("useCalendar's count of the range's own reads", () => {
  it("counts each read of the range on screen as it sets out, and none read ahead for a neighbour", async () => {
    getCalendar.mockResolvedValue(response("venue-a"));
    const { result } = renderHook(() => useCalendar("venue-a", first, [second]));
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(getCalendar).toHaveBeenCalledTimes(2);
    expect(result.current.readsSetOut()).toBe(1);
    await act(async () => { result.current.refetch(); await Promise.resolve(); });
    expect(result.current.readsSetOut()).toBe(2);
  });
});

// Each change used to read the shown week and both weeks beside it again, and
// changes come in bursts.
describe("useCalendar reads the neighbours again only once the board is calm", () => {
  const settle = async (): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(0); }); };
  const third = boardRange(Date.parse("2026-08-31T12:00Z"), "week");
  const beside: readonly BoardRange[] = [second, third];
  const froms = (): readonly unknown[] => getCalendar.mock.calls.map((call: readonly unknown[]) => call[1]);
  const startOf = (range: BoardRange): string => new Date(range.fromMs).toISOString();
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("reads them at once on arrival, and once more after a burst of changes, when the last of it has been calm a while", async () => {
    getCalendar.mockImplementation(() => Promise.resolve(response("venue-a")));
    const { result } = renderHook(() => useCalendar("venue-a", first, beside));
    await settle();
    expect(froms()).toEqual([startOf(first), startOf(second), startOf(third)]);
    for (let change = 0; change < 4; change += 1) {
      act(() => { result.current.refetch(); });
      await settle();
      await act(async () => { await vi.advanceTimersByTimeAsync(NEIGHBOUR_CALM_MS - 1); });
    }
    expect(froms().slice(3)).toEqual([startOf(first), startOf(first), startOf(first), startOf(first)]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(froms().slice(7)).toEqual([startOf(second), startOf(third)]);
  });

  it("goes by the last read of each past the edges until then, but does not open on one", async () => {
    const before = { ...response("venue-a"), entries: [] };
    getCalendar.mockImplementation(() => Promise.resolve(before));
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: beside } });
    await settle();
    expect(result.current.ahead).toHaveLength(2);
    act(() => { result.current.refetch(); });
    await settle();
    expect(result.current.ahead).toEqual([before, before]);
    getCalendar.mockImplementation(() => new Promise(() => undefined));
    rerender({ range: second, next: [first] });
    expect(result.current.data).toBeNull();
    expect(result.current.status).toBe("loading");
  });

  it("reads the neighbours of another week at once, however soon after a change", async () => {
    getCalendar.mockImplementation(() => Promise.resolve(response("venue-a")));
    const { result, rerender } = renderHook(({ range, next }) => useCalendar("venue-a", range, next),
      { initialProps: { range: first, next: beside } });
    await settle();
    act(() => { result.current.refetch(); });
    await settle();
    const later = boardRange(Date.parse("2026-09-21T12:00Z"), "week");
    rerender({ range: second, next: [later] });
    await settle();
    expect(froms().slice(-2)).toEqual([startOf(second), startOf(later)]);
  });
});
