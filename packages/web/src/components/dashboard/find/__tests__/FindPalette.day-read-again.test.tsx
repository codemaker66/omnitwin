import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY_STANDS_MS, FindPalette } from "../FindPalette.js";
import type { FindSource } from "../find-model.js";

// ---------------------------------------------------------------------------
// Find can stand open for a long time beside the phone. A day it has read is
// kept for a minute, and no longer once the page beneath says that something
// has changed, and a day left on the screen is read again each minute: what it
// says of a room is what the Diary says now.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ search: vi.fn(), calendar: vi.fn() }));
vi.mock("../../../../api/clients.js", () => ({ searchClients: mocks.search }));
vi.mock("../../../../api/diary.js", () => ({ getCalendar: mocks.calendar }));

const HALL = "00000000-0000-4000-8000-0000000000a1";
const NOW = Date.parse("2026-11-02T10:00:00.000Z");
const day = (booked: boolean) => ({
  rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
  entries: booked ? [{
    entryType: "booking", id: "00000000-0000-4000-8000-0000000000c1", spaceId: HALL, kind: "ink", status: "active", state: "ink",
    title: "Fraser wedding", eventType: "wedding", startsAt: "2026-11-14T13:00:00.000Z", endsAt: "2026-11-14T23:00:00.000Z",
    rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
  }] : [],
});

const listeners = new Set<() => void>();
const board: FindSource = {
  label: "Diary", find: () => [], pick: () => undefined,
  subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
};
const boardChanges = (): void => { act(() => { for (const listener of listeners) listener(); }); };
/** The typing settles, and what was asked for arrives. */
const settle = async (): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(400); }); };
const field = (): HTMLElement => screen.getByRole("combobox");
const type = (value: string): void => { fireEvent.change(field(), { target: { value } }); };
const hall = (): string | null => screen.getByRole("option", { name: /^Saturday 14 November 2026/u }).textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: NOW });
  mocks.calendar.mockReset();
  mocks.calendar.mockResolvedValue(day(false));
  listeners.clear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

function open(): void {
  render(<FindPalette places={[{ id: "diary", label: "Diary", href: "/diary" }]} canSearchClients={false} diaryVenueId="venue-a" source={board} onOpen={vi.fn()} onClose={vi.fn()} />);
}

describe("a day that Find has read", () => {
  it("stands for a minute, then is read again when it is asked for again", async () => {
    open();
    type("14 nov");
    await settle();
    expect(hall()).toContain("Free");
    mocks.calendar.mockResolvedValue(day(true));
    type("14 no");
    type("14 nov");
    await settle();
    expect(mocks.calendar).toHaveBeenCalledTimes(1);
    act(() => { vi.setSystemTime(Date.now() + DAY_STANDS_MS); });
    type("14 no");
    type("14 nov");
    await settle();
    expect(mocks.calendar).toHaveBeenCalledTimes(2);
    expect(hall()).toContain("Fraser wedding");
  });

  it("is read again at once when the board beneath changes, and stays on the screen meanwhile", async () => {
    open();
    type("14 nov");
    await settle();
    expect(hall()).toContain("Free");
    let answer: (value: ReturnType<typeof day>) => void = () => undefined;
    mocks.calendar.mockImplementation(() => new Promise((done) => { answer = done; }));
    boardChanges();
    await settle();
    expect(mocks.calendar).toHaveBeenCalledTimes(2);
    expect(hall()).toContain("Free");
    await act(async () => { answer(day(true)); await Promise.resolve(); });
    expect(hall()).toContain("Fraser wedding");
  });

  it("is read again each minute it stays on the screen, and not while the page is out of sight", async () => {
    let shown = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => shown === "visible" ? "visible" : "hidden");
    open();
    type("14 nov");
    await settle();
    expect(hall()).toContain("Free");
    mocks.calendar.mockResolvedValue(day(true));
    await act(async () => { await vi.advanceTimersByTimeAsync(DAY_STANDS_MS); });
    await settle();
    expect(mocks.calendar).toHaveBeenCalledTimes(2);
    expect(hall()).toContain("Fraser wedding");

    shown = "hidden";
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * DAY_STANDS_MS); });
    // A read asked for in those minutes would leave now, once the typing's pause is over.
    await settle();
    expect(mocks.calendar).toHaveBeenCalledTimes(2);
    mocks.calendar.mockResolvedValue(day(false));
    shown = "visible";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(mocks.calendar).toHaveBeenCalledTimes(3);
    expect(hall()).toContain("Free");
  });

  it("is no longer said of a room once two reads have had no answer", async () => {
    open();
    type("14 nov");
    await settle();
    expect(hall()).toContain("Free");
    mocks.calendar.mockImplementation(() => new Promise(() => undefined));
    await act(async () => { await vi.advanceTimersByTimeAsync(DAY_STANDS_MS); });
    await settle();
    expect(hall()).toContain("Free");
    await act(async () => { await vi.advanceTimersByTimeAsync(DAY_STANDS_MS); });
    await settle();
    expect(mocks.calendar).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(/Free/u)).toBeNull();
  });

  it("is not kept when the board changed while it was being read", async () => {
    let answer: (value: ReturnType<typeof day>) => void = () => undefined;
    mocks.calendar.mockImplementationOnce(() => new Promise((done) => { answer = done; }));
    open();
    type("14 nov");
    await settle();
    // Another date is asked for, and the board changes, before the first answer lands.
    type("15 nov");
    boardChanges();
    await act(async () => { answer(day(false)); await Promise.resolve(); });
    await settle();
    mocks.calendar.mockResolvedValue(day(true));
    type("14 nov");
    await settle();
    expect(hall()).toContain("Fraser wedding");
  });
});
