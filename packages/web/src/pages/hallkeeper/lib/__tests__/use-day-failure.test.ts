import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY_AGAIN_MS, useDayFailure, type DayFailure } from "../use-day-failure.js";

// ---------------------------------------------------------------------------
// What the board says of a day that could not be read, while it is asked for
// again: the same words until a read lands, and an answer to whoever pressed.
// ---------------------------------------------------------------------------

type Day = Parameters<typeof useDayFailure>[1];

const at = (clock: string): number => Date.parse(`2026-12-30T${clock}:00.000Z`);
const TODAY = "hall|2026-12-30";

/** The calendar as the board has it, one state after another. */
function board(first: Partial<Day> = {}): {
  readonly refetch: ReturnType<typeof vi.fn>;
  readonly said: () => Pick<DayFailure, "unread" | "refresh">;
  readonly put: (next: Partial<Day>, shown?: string) => void;
  readonly press: () => void;
} {
  const refetch = vi.fn();
  let day: Day = { status: "ready", error: null, refused: null, readAtMs: at("12:00"), isRefreshing: false, refreshFailedAtMs: null, refetch, ...first };
  let shown = TODAY;
  const view = renderHook((props: { readonly shown: string; readonly day: Day }) => useDayFailure(props.shown, props.day), { initialProps: { shown, day } });
  return {
    refetch,
    said: () => ({ unread: view.result.current.unread, refresh: view.result.current.refresh }),
    put: (next, where = shown) => { day = { ...day, ...next }; shown = where; view.rerender({ shown, day }); },
    press: () => { act(() => { view.result.current.press(); }); },
  };
}

const READING: Partial<Day> = { isRefreshing: true, refreshFailedAtMs: null };
const failed = (clock: string): Partial<Day> => ({ isRefreshing: false, refreshFailedAtMs: at(clock) });
const landed = (clock: string): Partial<Day> => ({ status: "ready", error: null, isRefreshing: false, refreshFailedAtMs: null, readAtMs: at(clock) });

beforeEach(() => { vi.useFakeTimers({ now: at("12:10") }); });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a day on screen that could not be read again", () => {
  it("keeps when the first try failed while the board tries again and again, until a read lands", () => {
    const { put, said } = board();
    expect(said()).toEqual({ unread: null, refresh: null });
    put(READING);
    expect(said().refresh).toBeNull();
    put(failed("12:05"));
    expect(said().refresh).toMatchObject({ atMs: at("12:05"), pressed: false });
    // Asked for again it is no fresher, and one more failure is not news.
    put(READING);
    expect(said().refresh).toMatchObject({ atMs: at("12:05"), pressed: false });
    put(failed("12:06"));
    expect(said().refresh).toMatchObject({ atMs: at("12:05"), pressed: false });
    put(READING);
    put(landed("12:07"));
    expect(said()).toEqual({ unread: null, refresh: null });
  });

  it("answers a press with when that try failed, and only a press", () => {
    const { put, said, press } = board(failed("12:05"));
    press();
    put(READING);
    expect(said().refresh).toMatchObject({ atMs: at("12:05"), pressed: false });
    put(failed("12:20"));
    expect(said().refresh).toMatchObject({ atMs: at("12:20"), pressed: true });
    // The board's own next try says nothing new.
    put(READING);
    put(failed("12:21"));
    expect(said().refresh).toMatchObject({ atMs: at("12:20"), pressed: true });
  });

  it("takes a press while a read is on its way as one for that read", () => {
    const { put, said, press } = board(failed("12:05"));
    put(READING);
    press();
    put(failed("12:06"));
    expect(said().refresh).toMatchObject({ atMs: at("12:06"), pressed: true });
  });

  it("lets a read that lands answer the press, so the next failure is nobody's", () => {
    const { put, said, press } = board(failed("12:05"));
    press();
    put(READING);
    put(landed("12:07"));
    put(READING);
    put(failed("12:30"));
    expect(said().refresh).toMatchObject({ atMs: at("12:30"), pressed: false });
  });

  it("says nothing of one day on another", () => {
    const { put, said, press } = board(failed("12:05"));
    press();
    put({ status: "loading", readAtMs: null, isRefreshing: false, refreshFailedAtMs: null }, "hall|2026-12-31");
    expect(said()).toEqual({ unread: null, refresh: null });
    put({ status: "error", error: "Network error" });
    expect(said().unread).toMatchObject({ words: "Network error", triedAtMs: null });
  });
});

describe("a day that could not be read at all", () => {
  const NEVER: Partial<Day> = { status: "loading", readAtMs: null };

  it("keeps saying why while it is asked for again, and tells whoever pressed when", () => {
    const { put, said, press } = board(NEVER);
    expect(said().unread).toBeNull();
    put({ status: "error", error: "Network error" });
    expect(said().unread).toMatchObject({ words: "Network error", triedAtMs: null });
    // The words, and Try again under them, stay where they are.
    put({ status: "loading", error: null });
    expect(said().unread).toMatchObject({ words: "Network error", triedAtMs: null });
    put({ status: "error", error: "Network error" });
    expect(said().unread).toMatchObject({ words: "Network error", triedAtMs: null });
    press();
    put({ status: "loading", error: null });
    put({ status: "error", error: "The server is busy" });
    expect(said().unread).toMatchObject({ words: "The server is busy", triedAtMs: at("12:10") });
    // The board's own next try leaves the time of the press.
    put({ status: "loading", error: null });
    put({ status: "error", error: "The server is busy" });
    expect(said().unread).toMatchObject({ triedAtMs: at("12:10") });
    put(landed("12:12"));
    expect(said()).toEqual({ unread: null, refresh: null });
  });

  it("says neither why nor that somebody pressed for it on another day", () => {
    const { put, said, press } = board({ ...NEVER, status: "error", error: "Network error" });
    expect(said().unread).toMatchObject({ words: "Network error" });
    press();
    put(NEVER, "hall|2026-12-31");
    expect(said()).toEqual({ unread: null, refresh: null });
    put({ status: "error", error: "The server is busy" });
    expect(said().unread).toMatchObject({ words: "The server is busy", triedAtMs: null });
  });
});

describe("asking for the day again", () => {
  it.each<[string, Partial<Day>]>([
    ["a day never read", { status: "error", error: "Network error", readAtMs: null }],
    ["a day as last read", failed("12:05")],
  ])("asks for %s each minute, when the screen is shown again and when the network returns, until a read lands", (_day, first) => {
    const { refetch, put } = board(first);
    expect(refetch).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(DAY_AGAIN_MS); });
    expect(refetch).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(2 * DAY_AGAIN_MS); });
    expect(refetch).toHaveBeenCalledTimes(3);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(refetch).toHaveBeenCalledTimes(4);
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(refetch).toHaveBeenCalledTimes(5);
    put(landed("12:12"));
    act(() => { vi.advanceTimersByTime(3 * DAY_AGAIN_MS); });
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(refetch).toHaveBeenCalledTimes(5);
  });

  it("does not ask while nobody can see the screen", () => {
    const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { refetch } = board(failed("12:05"));
    act(() => { vi.advanceTimersByTime(3 * DAY_AGAIN_MS); });
    expect(refetch).not.toHaveBeenCalled();
    seen.mockReturnValue("visible");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("does not ask for a day this account may not read", () => {
    const { refetch, said } = board({ status: "error", error: "Not your venue", refused: 403, readAtMs: null });
    expect(said().unread).toMatchObject({ words: "Not your venue" });
    act(() => { vi.advanceTimersByTime(3 * DAY_AGAIN_MS); });
    expect(refetch).not.toHaveBeenCalled();
  });
});
