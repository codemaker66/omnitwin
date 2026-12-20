import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { RoomDay, RoomDaySpan } from "@omnitwin/types";
import { mergeRoomDaySpans, useRoomDay } from "../use-room-day.js";

// The room's day for the client's ribbon (goal 19 S6): three venue days asked
// for together, merged once, deduplicated where a booking crosses 04:00. The
// day after may fail alone: then from when the room is not known is said.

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
/** Starts at 04:30 in Glasgow the next morning: only the next venue day holds it. */
const NEXT_MORNING = { kind: "busy" as const, startsAt: "2030-05-11T03:30:00.000Z", endsAt: "2030-05-11T08:00:00.000Z" };
const OURS = { kind: "yours" as const, bookingId: OWN, title: "Our dinner", startsAt: "2030-05-10T17:00:00.000Z", endsAt: "2030-05-10T22:00:00.000Z" };

afterEach(() => { getRoomDayMock.mockReset(); });

describe("mergeRoomDaySpans", () => {
  it("keeps one copy of a span both days report and sorts by start", () => {
    expect(mergeRoomDaySpans([LATE, MORNING], [OURS, LATE])).toEqual([LATE, MORNING, OURS]);
    expect(mergeRoomDaySpans([OURS], [{ ...OURS, startsAt: "2030-05-10T18:00:00.000Z" }])).toEqual([OURS]);
  });
});

describe("useRoomDay", () => {
  it("asks for the shown venue day, the one before and the one after, merges them and reports the shown day's turnaround", async () => {
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      Promise.resolve(query.day === "2030-05-10" ? day("2030-05-10", [MORNING, OURS, LATE])
        : query.day === "2030-05-09" ? day("2030-05-09", [LATE], 30) : day("2030-05-11", [NEXT_MORNING], 45)));
    const { result } = renderHook(() => useRoomDay(EVENT, ROOM, "2030-05-10"));
    expect(result.current.status).toBe("loading");
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(getRoomDayMock.mock.calls.map((call: unknown[]) => (call[1] as { day: string }).day).sort()).toEqual(["2030-05-09", "2030-05-10", "2030-05-11"]);
    expect(result.current.data).toEqual({ spans: [LATE, MORNING, OURS, NEXT_MORNING], turnaroundMinutes: 90, unreadFromMs: null });
    expect(result.current.isRefreshing).toBe(false);
  });

  it("with only the day after not read, the shown day stands and from when the room is not known is said; read again, it is known", async () => {
    const shown: RoomDay = { ...day("2030-05-10", [MORNING, OURS]), range: { startsAt: "2030-05-10T03:00:00.000Z", endsAt: "2030-05-11T03:00:00.000Z" } };
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      (query.day === "2030-05-11" ? Promise.reject(new Error("offline")) : Promise.resolve(query.day === "2030-05-10" ? shown : day(query.day, []))));
    const { result } = renderHook(() => useRoomDay(EVENT, ROOM, "2030-05-10"));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(result.current.data).toEqual({ spans: [MORNING, OURS], turnaroundMinutes: 90, unreadFromMs: Date.parse("2030-05-11T03:00:00.000Z") });
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      Promise.resolve(query.day === "2030-05-10" ? shown : day(query.day, query.day === "2030-05-11" ? [NEXT_MORNING] : [])));
    act(() => { result.current.refetch(); });
    await waitFor(() => { expect(result.current.data?.unreadFromMs).toBeNull(); });
    expect(result.current.data?.spans).toEqual([MORNING, OURS, NEXT_MORNING]);
  });

  /** The room's day as the API bounds it in summer time, 04:00 to 04:00. */
  const bounded = (date: string, spans: readonly RoomDaySpan[] = []): RoomDay => ({
    ...day(date, spans), range: { startsAt: `${date}T03:00:00.000Z`, endsAt: new Date(Date.parse(`${date}T03:00:00.000Z`) + 24 * 3_600_000).toISOString() },
  });
  const askedDays = (): string[] => getRoomDayMock.mock.calls.map((call: unknown[]) => (call[1] as { day: string }).day).sort();

  it("a bar of several days asks for each of them and the one after its last, and knows the room up to the first that was not read", async () => {
    const lastDay = { kind: "busy" as const, startsAt: "2030-05-12T10:00:00.000Z", endsAt: "2030-05-12T12:00:00.000Z" };
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) => Promise.resolve(bounded(query.day, query.day === "2030-05-12" ? [lastDay] : [])));
    const { result } = renderHook(() => useRoomDay(EVENT, ROOM, "2030-05-10", "2030-05-12"));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(askedDays()).toEqual(["2030-05-09", "2030-05-10", "2030-05-11", "2030-05-12", "2030-05-13"]);
    expect(result.current.data).toMatchObject({ spans: [lastDay], unreadFromMs: null });
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      (query.day === "2030-05-12" ? Promise.reject(new Error("offline")) : Promise.resolve(bounded(query.day))));
    act(() => { result.current.refetch(); });
    await waitFor(() => { expect(result.current.data?.unreadFromMs).toBe(Date.parse("2030-05-12T03:00:00.000Z")); });
  });

  it("a bar of a month asks for a week of it, and says from when the room is not known", async () => {
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) => Promise.resolve(bounded(query.day)));
    const { result } = renderHook(() => useRoomDay(EVENT, ROOM, "2030-05-10", "2030-06-10"));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(askedDays()).toHaveLength(9);
    expect(result.current.data?.unreadFromMs).toBe(Date.parse("2030-05-18T03:00:00.000Z"));
  });

  it("a last day before the first, or none given, asks for the three days", async () => {
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) => Promise.resolve(bounded(query.day)));
    const { result } = renderHook(() => useRoomDay(EVENT, ROOM, "2030-05-10", "2030-05-09"));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(askedDays()).toEqual(["2030-05-09", "2030-05-10", "2030-05-11"]);
  });

  it.each([["the shown day", "2030-05-10"], ["the day before", "2030-05-09"]])("%s not read is an error, as it was: nothing of the day is shown", async (_which, failing) => {
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      (query.day === failing ? Promise.reject(new Error("offline")) : Promise.resolve(day(query.day, []))));
    const { result } = renderHook(() => useRoomDay(EVENT, ROOM, "2030-05-10"));
    await waitFor(() => { expect(result.current.status).toBe("error"); });
    expect(result.current.data).toBeNull();
  });

  it("asks for nothing until it has an event, a room and a day", () => {
    const { result } = renderHook(() => useRoomDay(EVENT, null, "2030-05-10"));
    expect(result.current.status).toBe("loading");
    expect(result.current.data).toBeNull();
    expect(getRoomDayMock).not.toHaveBeenCalled();
  });

  it("reports an error, and a refetch keeps the last day on screen while it asks again", async () => {
    getRoomDayMock.mockRejectedValue(new Error("offline"));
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
});
