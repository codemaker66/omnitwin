import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { RoomDay, RoomDaySpan } from "@omnitwin/types";
import { mergeRoomDaySpans, ROOM_DAY_READ_TIMEOUT_MS, useRoomDay, type RoomDayResult } from "../use-room-day.js";

// The room's day for the client's ribbon (goal 19 S6): two venue days asked
// for together, merged once, deduplicated where a booking crosses 04:00.

const { getRoomDayMock } = vi.hoisted(() => ({ getRoomDayMock: vi.fn() }));
vi.mock("../../api/when-window.js", () => ({ getRoomDay: getRoomDayMock }));

const EVENT = "00000000-0000-4000-8000-0000000000e1";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const OWN = "00000000-0000-4000-8000-0000000000b1";

function day(date: string, spans: readonly RoomDaySpan[], turnaroundMinutes = 90): RoomDay {
  return {
    eventId: EVENT, space: { id: ROOM, name: "Grand Hall" }, day: date, timezone: "Europe/London",
    range: { startsAt: `${date}T03:00:00.000Z`, endsAt: `${date}T03:00:00.000Z` }, turnaroundMinutes, spans: [...spans],
  };
}

const LATE = { kind: "busy" as const, startsAt: "2030-05-10T01:00:00.000Z", endsAt: "2030-05-10T04:30:00.000Z" };
const MORNING = { kind: "held" as const, startsAt: "2030-05-10T08:00:00.000Z", endsAt: "2030-05-10T10:00:00.000Z" };
const OURS = { kind: "yours" as const, bookingId: OWN, title: "Our dinner", startsAt: "2030-05-10T17:00:00.000Z", endsAt: "2030-05-10T22:00:00.000Z" };

afterEach(() => { vi.useRealTimers(); getRoomDayMock.mockReset(); });

describe("mergeRoomDaySpans", () => {
  it("keeps one copy of a span both days report and sorts by start", () => {
    expect(mergeRoomDaySpans([LATE, MORNING], [OURS, LATE])).toEqual([LATE, MORNING, OURS]);
    expect(mergeRoomDaySpans([OURS], [{ ...OURS, startsAt: "2030-05-10T18:00:00.000Z" }])).toEqual([OURS]);
  });
});

describe("useRoomDay", () => {
  it("asks for the shown venue day and the one before, merges them and reports the shown day's turnaround", async () => {
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      Promise.resolve(query.day === "2030-05-10" ? day("2030-05-10", [MORNING, OURS, LATE]) : day("2030-05-09", [LATE], 30)));
    const { result } = renderHook(() => useRoomDay(EVENT, ROOM, "2030-05-10"));
    expect(result.current.status).toBe("loading");
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(getRoomDayMock.mock.calls.map((call: unknown[]) => (call[1] as { day: string }).day).sort()).toEqual(["2030-05-09", "2030-05-10"]);
    expect(result.current.data).toEqual({ spans: [LATE, MORNING, OURS], turnaroundMinutes: 90 });
    expect(result.current.isRefreshing).toBe(false);
  });

  it("asks for nothing until it has an event, a room and a day", () => {
    const { result } = renderHook(() => useRoomDay(EVENT, null, "2030-05-10"));
    expect(result.current.status).toBe("loading");
    expect(result.current.data).toBeNull();
    expect(getRoomDayMock).not.toHaveBeenCalled();
  });

  it("reports an error, and a refetch keeps the last day on screen while it asks again", async () => {
    getRoomDayMock.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useRoomDay(EVENT, ROOM, "2030-05-10"));
    await waitFor(() => { expect(result.current.status).toBe("error"); });
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) => Promise.resolve(day(query.day, query.day === "2030-05-10" ? [OURS] : [])));
    act(() => { result.current.refetch(); });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(result.current.data?.spans).toEqual([OURS]);
    const resolvers: ((value: RoomDay) => void)[] = [];
    getRoomDayMock.mockImplementation(() => new Promise<RoomDay>((resolve) => { resolvers.push(resolve); }));
    act(() => { result.current.refetch(); });
    expect(result.current.isRefreshing).toBe(true);
    expect(result.current.data?.spans).toEqual([OURS]);
    act(() => { for (const resolve of resolvers) resolve(day("2030-05-10", [MORNING, OURS])); });
    await waitFor(() => { expect(result.current.isRefreshing).toBe(false); });
  });

  it("keeps the same day's bookings when reading them again fails, and says it failed", async () => {
    getRoomDayMock.mockImplementation(answerFor({ "2030-05-10": [OURS, MORNING] }));
    const { result } = renderHook(() => useRoomDay(EVENT, ROOM, "2030-05-10"));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    getRoomDayMock.mockRejectedValue(new Error("offline"));
    act(() => { result.current.refetch(); });
    await waitFor(() => { expect(result.current.status).toBe("error"); });
    expect(result.current.data?.spans).toEqual([MORNING, OURS]);
    expect(result.current.isRefreshing).toBe(false);
  });
});

/** The room's bookings by venue day; a day not named has none. */
function answerFor(days: Readonly<Record<string, readonly RoomDaySpan[]>>) {
  return (_event: string, query: { day: string }): Promise<RoomDay> => Promise.resolve(day(query.day, days[query.day] ?? []));
}

/** The hook on a day and a room that change, with everything it gave at each render. */
function renderMoving() {
  const given: { readonly at: string; readonly result: RoomDayResult }[] = [];
  const view = renderHook(({ room, date }: { room: string; date: string }) => {
    const result = useRoomDay(EVENT, room, date);
    given.push({ at: `${room}|${date}`, result });
    return result;
  }, { initialProps: { room: ROOM, date: "2030-05-10" } });
  return { ...view, given };
}

// What is not known must never read as free: the bookings of one day (or room)
// are never given for another, whichever read fails or comes late.
describe("useRoomDay when the day or the room changes", () => {
  const NEXT_DAY = { kind: "busy" as const, startsAt: "2030-05-11T09:00:00.000Z", endsAt: "2030-05-11T13:00:00.000Z" };

  it("gives nothing of the old day while the new one is read, from the first render", async () => {
    getRoomDayMock.mockImplementation(answerFor({ "2030-05-10": [OURS, MORNING] }));
    const { result, rerender, given } = renderMoving();
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    getRoomDayMock.mockImplementation(() => new Promise<RoomDay>(() => undefined));
    rerender({ room: ROOM, date: "2030-05-11" });
    expect(result.current).toMatchObject({ data: null, status: "loading", isRefreshing: false });
    for (const { at, result: one } of given) {
      if (at.endsWith("2030-05-11")) expect(one).toMatchObject({ data: null, status: "loading" });
    }
  });

  it.each([
    ["both reads of the new day fail", ["2030-05-11", "2030-05-10"]],
    ["only the new day's own read fails", ["2030-05-11"]],
    ["only the read of the small hours before it fails", ["2030-05-10"]],
  ])("holds no bookings and says so when %s, and Try again reads them", async (_case, failing) => {
    getRoomDayMock.mockImplementation(answerFor({ "2030-05-10": [OURS, MORNING] }));
    const { result, rerender } = renderMoving();
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      (failing.includes(query.day) ? Promise.reject(new Error("offline")) : Promise.resolve(day(query.day, []))));
    rerender({ room: ROOM, date: "2030-05-11" });
    await waitFor(() => { expect(result.current.status).toBe("error"); });
    expect(result.current.data).toBeNull();
    getRoomDayMock.mockImplementation(answerFor({ "2030-05-11": [NEXT_DAY] }));
    act(() => { result.current.refetch(); });
    expect(result.current).toMatchObject({ data: null, status: "loading" });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(result.current.data?.spans).toEqual([NEXT_DAY]);
  });

  it("holds no bookings when another room's day cannot be read", async () => {
    getRoomDayMock.mockImplementation(answerFor({ "2030-05-10": [OURS, MORNING] }));
    const { result, rerender } = renderMoving();
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    getRoomDayMock.mockRejectedValue(new Error("offline"));
    rerender({ room: "00000000-0000-4000-8000-0000000000a2", date: "2030-05-10" });
    await waitFor(() => { expect(result.current.status).toBe("error"); });
    expect(result.current.data).toBeNull();
  });

  it("drops an answer for the old day that comes after the new day was asked for", async () => {
    const waiting: { readonly day: string; readonly answer: (value: RoomDay) => void }[] = [];
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      new Promise<RoomDay>((resolve) => { waiting.push({ day: query.day, answer: resolve }); }));
    const { result, rerender } = renderMoving();
    const old = waiting.splice(0);
    rerender({ room: ROOM, date: "2030-05-11" });
    await act(async () => { for (const one of old) one.answer(day(one.day, [OURS])); await Promise.resolve(); });
    expect(result.current).toMatchObject({ data: null, status: "loading" });
    await act(async () => { for (const one of waiting) one.answer(day(one.day, one.day === "2030-05-11" ? [NEXT_DAY] : [])); await Promise.resolve(); });
    expect(result.current.status).toBe("ready");
    expect(result.current.data?.spans).toEqual([NEXT_DAY]);
  });

  it("back on the first day after a failure, waits for that day to be read again", async () => {
    getRoomDayMock.mockImplementation(answerFor({ "2030-05-10": [OURS] }));
    const { result, rerender } = renderMoving();
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    getRoomDayMock.mockRejectedValue(new Error("offline"));
    rerender({ room: ROOM, date: "2030-05-11" });
    await waitFor(() => { expect(result.current.status).toBe("error"); });
    getRoomDayMock.mockImplementation(answerFor({ "2030-05-10": [MORNING, OURS] }));
    rerender({ room: ROOM, date: "2030-05-10" });
    expect(result.current).toMatchObject({ data: null, status: "loading" });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(result.current.data?.spans).toEqual([MORNING, OURS]);
  });

  it("counts a day that never answers as not read, so there is a way on, and drops an answer after that", async () => {
    vi.useFakeTimers();
    const waiting: (() => void)[] = [];
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      new Promise<RoomDay>((resolve) => { waiting.push(() => { resolve(day(query.day, [OURS])); }); }));
    const { result } = renderMoving();
    act(() => { vi.advanceTimersByTime(ROOM_DAY_READ_TIMEOUT_MS - 1); });
    expect(result.current.status).toBe("loading");
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toMatchObject({ data: null, status: "error" });
    await act(async () => { for (const answer of waiting) answer(); await Promise.resolve(); });
    expect(result.current).toMatchObject({ data: null, status: "error" });
  });
});
