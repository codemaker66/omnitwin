import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { Night } from "@omnitwin/types";
import { SATURDAY } from "../../../../test/night-board.js";
import { nightWith } from "../../../../test/quiet-nights.js";
import { NIGHT_READ_TIMEOUT_MS, NIGHTS_INTERVAL_MS, useNights } from "../use-nights.js";

const { getNightMock } = vi.hoisted(() => ({ getNightMock: vi.fn<(venueId: string, day: string, signal?: AbortSignal) => Promise<Night>>() }));
vi.mock("../../../../api/night-close.js", () => ({ getNight: getNightMock }));

const SUNDAY = "2027-06-06";
const HALL = "hall";

/** The reads as they were asked for, each answered when a case says so. */
interface Asked { readonly venueId: string; readonly day: string; readonly signal: AbortSignal | undefined; readonly answer: (night: Night) => Promise<void>; readonly fail: () => Promise<void> }
let asked: Asked[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  getNightMock.mockImplementation((venueId, day, signal) => new Promise<Night>((resolve, reject) => {
    asked.push({
      venueId, day, signal,
      answer: (night) => act(async () => { resolve(night); await Promise.resolve(); }),
      fail: () => act(async () => { reject(new Error("no answer")); await Promise.resolve(); }),
    });
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  getNightMock.mockReset();
});

function board(days: readonly string[], venueId: string | null = HALL, enabled = true) {
  return renderHook((shown: { readonly days: readonly string[]; readonly venueId: string | null; readonly enabled: boolean }) => useNights(shown.venueId, shown.days, shown.enabled), {
    initialProps: { days, venueId, enabled },
  });
}

/** The read asked for at that place, which the case knows is there. */
function ask(index: number): Asked {
  const one = asked[index];
  if (one === undefined) throw new Error(`No read ${String(index)} was asked for.`);
  return one;
}

const guestAt = (leftAt: string): Partial<Night> => ({ lastGuest: { leftAt, saidByName: "Graham" } });
const EARLIER = nightWith(SATURDAY, guestAt("2027-06-05T22:30:00.000Z"));
const LATER = nightWith(SATURDAY, guestAt("2027-06-05T22:45:00.000Z"));

describe("the nights the board speaks of", () => {
  it("keeps what it read on screen while it reads again, and when that fails", async () => {
    const { result } = board([SATURDAY]);
    expect(result.current.of(SATURDAY)).toMatchObject({ night: null, status: "loading", reading: true });
    await ask(0).answer(EARLIER);
    expect(result.current.of(SATURDAY)).toMatchObject({ night: EARLIER, status: "ready", reading: false });
    act(() => { result.current.refresh(SATURDAY); });
    expect(result.current.of(SATURDAY)).toMatchObject({ night: EARLIER, status: "ready", reading: true });
    await ask(1).fail();
    expect(result.current.of(SATURDAY)).toMatchObject({ night: EARLIER, status: "failed", reading: false });
  });

  it("knows a night by its date: tonight's stays when it becomes last night's", async () => {
    const { result, rerender } = board([SATURDAY]);
    await ask(0).answer(EARLIER);
    rerender({ days: [SATURDAY, SUNDAY], venueId: HALL, enabled: true });
    expect(asked.map(({ day }) => day)).toEqual([SATURDAY, SUNDAY]);
    expect(result.current.of(SATURDAY).night).toBe(EARLIER);
  });

  it("never paints a read over the answer to a write that came after it set out", async () => {
    const { result } = board([SATURDAY]);
    act(() => { result.current.put(SATURDAY, LATER); });
    expect(result.current.of(SATURDAY).night).toBe(LATER);
    // It was on its way before the write was answered: it is asked for again instead.
    await ask(0).answer(EARLIER);
    expect(result.current.of(SATURDAY).night).toBe(LATER);
    expect(asked).toHaveLength(2);
    await ask(1).answer(LATER);
    expect(result.current.of(SATURDAY)).toMatchObject({ night: LATER, reading: false });
  });

  it("calls a read failed that nobody answers, and hears nothing of it afterwards", async () => {
    const { result } = board([SATURDAY]);
    await act(async () => { await vi.advanceTimersByTimeAsync(NIGHT_READ_TIMEOUT_MS); });
    expect(result.current.of(SATURDAY)).toMatchObject({ night: null, status: "failed", reading: false });
    expect(ask(0).signal?.aborted).toBe(true);
    await ask(0).answer(EARLIER);
    expect(result.current.of(SATURDAY).night).toBeNull();
  });

  it("reads every minute while the page is in view, and as soon as the device is online again", async () => {
    board([SATURDAY]);
    await ask(0).answer(EARLIER);
    await act(async () => { await vi.advanceTimersByTimeAsync(NIGHTS_INTERVAL_MS); });
    expect(asked).toHaveLength(2);
    await ask(1).answer(EARLIER);
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(asked).toHaveLength(3);
    const view = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await ask(2).answer(EARLIER);
    await act(async () => { await vi.advanceTimersByTimeAsync(NIGHTS_INTERVAL_MS); });
    expect(asked).toHaveLength(3);
    view.mockRestore();
  });

  it("shows nothing of one venue's nights on another's board", async () => {
    const { result, rerender } = board([SATURDAY]);
    await ask(0).answer(EARLIER);
    act(() => { result.current.refresh(SATURDAY); });
    rerender({ days: [SATURDAY], venueId: "other", enabled: true });
    expect(ask(1).signal?.aborted).toBe(true);
    expect(result.current.of(SATURDAY).night).toBeNull();
    expect(ask(2)).toMatchObject({ venueId: "other", day: SATURDAY });
    await ask(1).answer(LATER);
    expect(result.current.of(SATURDAY).night).toBeNull();
  });

  it("never lays one venue's night on another's board, not for a single draw, nor on the board of somebody who may not read it any more", async () => {
    const drawn: (Night | null)[] = [];
    const { rerender } = renderHook(({ venueId, enabled }: { readonly venueId: string | null; readonly enabled: boolean }) => {
      drawn.push(useNights(venueId, [SATURDAY], enabled).of(SATURDAY).night);
    }, { initialProps: { venueId: HALL, enabled: true } as { readonly venueId: string | null; readonly enabled: boolean } });
    await ask(0).answer(EARLIER);
    expect(drawn.at(-1)).toBe(EARLIER);
    for (const next of [{ venueId: "other", enabled: true }, { venueId: HALL, enabled: false }, { venueId: null, enabled: true }]) {
      drawn.length = 0;
      rerender(next);
      expect(drawn.length).toBeGreaterThan(0);
      expect(drawn.every((night) => night === null)).toBe(true);
    }
  });

  it("says from when a night is by the moment it was asked for, not by when the answer came", async () => {
    const { result } = board([SATURDAY]);
    const askedAtMs = Date.now();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    await ask(0).answer(EARLIER);
    expect([result.current.of(SATURDAY).asOfMs, Date.now() - askedAtMs]).toEqual([askedAtMs, 5000]);
  });

  it("reads again as soon as somebody comes back to the page", async () => {
    board([SATURDAY]);
    await ask(0).answer(EARLIER);
    const view = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(asked).toHaveLength(1);
    view.mockReturnValue("visible");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(asked).toHaveLength(2);
    view.mockRestore();
  });

  it("asks for nothing where nobody may read it", () => {
    board([SATURDAY], HALL, false);
    board([SATURDAY], null);
    expect(asked).toEqual([]);
  });
});
