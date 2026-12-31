import { act, cleanup, renderHook } from "@testing-library/react";
import type { GangwaysWaiting, GangwaysWaitingLayout } from "@omnitwin/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../api/client.js";
import { GANGWAYS_WAITING_INTERVAL_MS, gangwaysAddress, gangwaysWaitWords, gangwaysWhoseWords, useGangwaysWaiting } from "../gangways-waiting.js";

// ---------------------------------------------------------------------------
// Which layouts have a tight gangway that nobody has decided, kept up to date
// for the Day Board: when it is asked, what an answer that did not come does,
// and the words of its line.
// ---------------------------------------------------------------------------

const ask = vi.hoisted(() => vi.fn<(signal?: AbortSignal) => Promise<GangwaysWaiting>>());
vi.mock("../../../../api/gangways-on-the-floor.js", () => ({ getGangwaysWaiting: ask }));

const GRAHAM = "graham trades-hall", ELAINE = "elaine trades-hall";

function layout(overrides: Partial<GangwaysWaitingLayout> = {}): GangwaysWaitingLayout {
  return {
    configurationId: "00000000-0000-4000-8000-0000000000c1", name: "Anderson wedding", eventId: "00000000-0000-4000-8000-0000000000e1",
    startsAt: "2027-01-09T14:00:00.000Z", roomId: "00000000-0000-4000-8000-0000000000a1", roomName: "Grand Hall", gangways: 2, ...overrides,
  };
}
const ONE: GangwaysWaiting = { layouts: [layout()], total: 1 };
const NONE: GangwaysWaiting = { layouts: [], total: 0 };

async function pass(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
function seen(state: "visible" | "hidden"): void {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}
interface Asked { readonly by: string | null; readonly day: unknown }
const board = (first: Asked) => renderHook(({ by, day }: Asked) => useGangwaysWaiting(by, day), { initialProps: first });

beforeEach(() => {
  vi.useFakeTimers();
  ask.mockReset();
  ask.mockResolvedValue(ONE);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("which gangways wait for a decision", () => {
  it("is asked at once, before the day is there, and not again by the day's first answer", async () => {
    const { result, rerender } = board({ by: GRAHAM, day: null });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ answered: false, waiting: null });
    await pass(0);
    expect(result.current).toEqual({ answered: true, waiting: ONE });
    rerender({ by: GRAHAM, day: { read: 1 } });
    await pass(0);
    expect(ask).toHaveBeenCalledTimes(1);
    rerender({ by: GRAHAM, day: { read: 2 } });
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("is asked every minute while the board is in view, when it is shown again, and once the connection is back", async () => {
    board({ by: GRAHAM, day: null });
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(ask).toHaveBeenCalledTimes(2);
    seen("hidden");
    await pass(3 * GANGWAYS_WAITING_INTERVAL_MS);
    expect(ask).toHaveBeenCalledTimes(2);
    seen("visible");
    expect(ask).toHaveBeenCalledTimes(3);
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(ask).toHaveBeenCalledTimes(4);
  });

  it("is not asked for nobody, nor after the board has gone", async () => {
    const { result, unmount } = board({ by: null, day: null });
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(ask).not.toHaveBeenCalled();
    expect(result.current).toEqual({ answered: true, waiting: null });
    unmount();
    const other = board({ by: GRAHAM, day: null });
    other.unmount();
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]?.[0]?.aborted).toBe(true);
  });

  it("keeps what was last known where a later read fails, and is nothing where the first one does", async () => {
    ask.mockRejectedValueOnce(new ApiError(0, "No connection", "NETWORK_ERROR"));
    const { result } = board({ by: GRAHAM, day: null });
    await pass(0);
    expect(result.current).toEqual({ answered: true, waiting: null });
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(result.current.waiting).toEqual(ONE);
    ask.mockRejectedValueOnce(new ApiError(502, "No clear answer came back", "HTTP_502"));
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(result.current.waiting).toEqual(ONE);
  });

  it.each([
    [403, "FORBIDDEN", "Insufficient permissions"], [404, "NOT_FOUND", "Route GET /configurations/reviews/gangways-waiting not found."],
  ])("is nothing once the reader may not decide, or the server is from before it (%i)", async (status, code, message) => {
    const { result } = board({ by: GRAHAM, day: null });
    await pass(0);
    ask.mockRejectedValueOnce(new ApiError(status, message, code));
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(result.current).toEqual({ answered: true, waiting: null });
  });

  it("is nothing once none waits, and stays the same value while its news is the same", async () => {
    const { result } = board({ by: GRAHAM, day: null });
    await pass(0);
    const before = result.current;
    ask.mockResolvedValueOnce({ layouts: [layout()], total: 1 });
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(result.current).toBe(before);
    ask.mockResolvedValue(NONE);
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(result.current).toEqual({ answered: true, waiting: null });
  });

  it("shows the next person nothing of what the last was told, nor what was on its way to them", async () => {
    const { result, rerender } = board({ by: GRAHAM, day: null });
    await pass(0);
    let late: (value: GangwaysWaiting) => void = () => undefined;
    ask.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
    act(() => { window.dispatchEvent(new Event("online")); });
    ask.mockResolvedValue(NONE);
    rerender({ by: ELAINE, day: null });
    expect(result.current).toEqual({ answered: false, waiting: null });
    await pass(0);
    act(() => { late(ONE); });
    await pass(0);
    expect(result.current).toEqual({ answered: true, waiting: null });
  });
});

describe("the words of the line", () => {
  const NOW = Date.parse("2027-01-04T12:00:00.000Z");

  it("count the gangways, and name the event, its day and its room", () => {
    expect([gangwaysWaitWords(1), gangwaysWaitWords(2)]).toEqual(["1 gangway waits for your decision", "2 gangways wait for your decision"]);
    expect(gangwaysWhoseWords(layout(), NOW, "Europe/London")).toBe("Anderson wedding, Saturday 9 January, Grand Hall");
    expect(gangwaysWhoseWords(layout({ startsAt: "2028-01-08T14:00:00.000Z" }), NOW, "Europe/London")).toBe("Anderson wedding, Saturday 8 January 2028, Grand Hall");
  });

  it("say so where no day is recorded, and leave out a room that nobody can name", () => {
    expect(gangwaysWhoseWords(layout({ startsAt: null }), NOW, "Europe/London")).toBe("Anderson wedding, no day recorded, Grand Hall");
    expect(gangwaysWhoseWords(layout({ roomName: null }), NOW, "Europe/London")).toBe("Anderson wedding, Saturday 9 January");
  });

  it("take the day from the venue's own clock", () => {
    expect(gangwaysWhoseWords(layout({ startsAt: "2027-01-09T23:30:00.000Z" }), NOW, "Europe/Berlin")).toContain("Sunday 10 January");
  });

  it("lead to the page where they are decided", () => {
    expect(gangwaysAddress("one")).toBe("/hallkeeper/gangways/one");
  });
});
