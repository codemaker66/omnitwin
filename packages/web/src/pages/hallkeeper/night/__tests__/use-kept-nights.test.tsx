import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { Night } from "@omnitwin/types";
import type { NightRow } from "../../../../lib/night-kept.js";
import type { NightRef } from "../../../../lib/night-outbox.js";
import { ELAINE, workOf } from "../../../../test/floor-people.js";
import { SATURDAY } from "../../../../test/night-board.js";
import { nightWith } from "../../../../test/quiet-nights.js";
import type { NightsApi } from "../use-nights.js";
import { OUTBOX_RETRY_MS, useKeptNights } from "../use-kept-nights.js";

// The outbox of a case: what it holds, who listens to it, and whether its code can be fetched.
const shelf = vi.hoisted(() => ({
  kept: [] as NightRow[],
  rows: [] as NightRow[],
  fetched: 0,
  offline: false,
  watched: 0,
  changed: new Set<() => void>(),
  answered: new Set<(ref: NightRef, night: Night | null) => void>(),
}));
vi.mock("../../../../lib/night-kept.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../lib/night-kept.js")>(),
  readNightRows: () => Promise.resolve(shelf.kept),
}));
vi.mock("../../../../lib/night-outbox.js", () => ({
  nightOutbox: () => ({
    state: () => ({ rows: shelf.rows }),
    subscribe: (listener: () => void) => { shelf.changed.add(listener); return () => { shelf.changed.delete(listener); }; },
    onNight: (listener: (ref: NightRef, night: Night | null) => void) => { shelf.answered.add(listener); return () => { shelf.answered.delete(listener); }; },
    watch: () => { shelf.watched += 1; return () => { shelf.watched -= 1; }; },
  }),
}));
vi.mock("../../../../route-error-boundary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../route-error-boundary.js")>(),
  loadAhead: (load: () => Promise<unknown>) => {
    shelf.fetched += 1;
    return shelf.offline ? Promise.reject(new Error("no connection")) : load();
  },
}));

const CLOSE: NightRow = {
  ...workOf(ELAINE), id: "close", day: SATURDAY, at: "2027-06-05T23:40:00.000Z", order: "1", sent: false, follows: null, refused: null, version: 1, kind: "close",
};

const refresh = vi.fn<NightsApi["refresh"]>();
const put = vi.fn<NightsApi["put"]>();
const nights: NightsApi = { of: () => ({ night: null, status: "loading", reading: false, asOfMs: null }), refresh, put };

beforeEach(() => {
  Object.assign(shelf, { kept: [], rows: [], fetched: 0, offline: false, watched: 0 });
  shelf.changed.clear();
  shelf.answered.clear();
  refresh.mockClear();
  put.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function board(opened = false, enabled = true) {
  return renderHook((now: { readonly opened: boolean }) => useKeptNights(ELAINE.venueId, nights, enabled, now.opened), { initialProps: { opened } });
}

describe("what this device holds of the nights, beside the board", () => {
  it("does without the outbox where nothing waits and no night was opened, and fetches it for the first that is", async () => {
    const { result, rerender } = board();
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual([]);
    expect(shelf.fetched).toBe(0);
    rerender({ opened: true });
    await waitFor(() => { expect(shelf.watched).toBe(1); });
    // Put away, there may still be presses to send.
    rerender({ opened: false });
    await act(async () => { await Promise.resolve(); });
    expect(shelf.watched).toBe(1);
  });

  it("shows what waits from before at once, and has it sent though no night is opened", async () => {
    shelf.kept = [CLOSE];
    shelf.rows = [CLOSE];
    const { result, unmount } = board();
    await waitFor(() => { expect(result.current).toEqual([CLOSE]); });
    await waitFor(() => { expect(shelf.watched).toBe(1); });
    shelf.rows = [];
    act(() => { for (const changed of shelf.changed) changed(); });
    expect(result.current).toEqual([]);
    unmount();
    expect(shelf.watched).toBe(0);
  });

  it("shows the night an answer brought, and reads that night again", async () => {
    board(true);
    await waitFor(() => { expect(shelf.answered.size).toBe(1); });
    const night = nightWith(SATURDAY);
    act(() => { for (const answered of shelf.answered) answered({ venueId: ELAINE.venueId, day: SATURDAY }, night); });
    expect(put).toHaveBeenCalledWith(SATURDAY, night);
    expect(refresh).toHaveBeenCalledWith(SATURDAY);
    act(() => { for (const answered of shelf.answered) answered({ venueId: "another", day: SATURDAY }, night); });
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("asks for the outbox again where it could not be fetched", async () => {
    vi.useFakeTimers();
    shelf.offline = true;
    board(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect([shelf.fetched, shelf.watched]).toEqual([1, 0]);
    shelf.offline = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(OUTBOX_RETRY_MS); });
    vi.useRealTimers();
    await waitFor(() => { expect(shelf.watched).toBe(1); });
  });

  it("reads nothing for somebody who is not on the floor", async () => {
    shelf.kept = [CLOSE];
    const { result } = board(true, false);
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual([]);
    expect(shelf.fetched).toBe(0);
  });
});
