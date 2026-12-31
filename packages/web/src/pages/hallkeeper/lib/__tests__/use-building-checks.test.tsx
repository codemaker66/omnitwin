import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { BuildingCheck, BuildingCheckKind, BuildingChecksDay, ReplaceBuildingChecks } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { bareAnswer, clientFailure, unreadableAnswer } from "../../../../test/client-failure.js";
import { listKey, useBuildingChecks, type CheckOutcome } from "../use-building-checks.js";

// ---------------------------------------------------------------------------
// The building's checks for a board day: a list is saved from the ids its
// editor opened on, and a colleague's newer list is refused as stale; a tick
// answers with the check as it now stands, and a read from before it is read
// again rather than painted; why a change failed stays with its check, for
// that day only.
// ---------------------------------------------------------------------------

const api = vi.hoisted(() => ({
  get: vi.fn<(venueId: string, day: string) => Promise<BuildingChecksDay>>(),
  replace: vi.fn<(venueId: string, kind: BuildingCheckKind, body: ReplaceBuildingChecks) => Promise<BuildingCheck[]>>(),
  mark: vi.fn<(venueId: string, checkId: string, day: string) => Promise<BuildingCheck>>(),
  unmark: vi.fn<(venueId: string, checkId: string, day: string) => Promise<BuildingCheck>>(),
}));
vi.mock("../../../../api/building-checks.js", () => ({
  getBuildingChecks: (venueId: string, day: string) => api.get(venueId, day),
  replaceBuildingChecks: (venueId: string, kind: BuildingCheckKind, body: ReplaceBuildingChecks) => api.replace(venueId, kind, body),
  markBuildingCheck: (venueId: string, checkId: string, day: string) => api.mark(venueId, checkId, day),
  unmarkBuildingCheck: (venueId: string, checkId: string, day: string) => api.unmark(venueId, checkId, day),
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const DOORS = "00000000-0000-4000-8000-0000000000c1";
const ALARM = "00000000-0000-4000-8000-0000000000c2";
const KEYS = "00000000-0000-4000-8000-0000000000c3";

function check(id: string, label: string, mark: BuildingCheck["mark"] = null): BuildingCheck {
  return { id, kind: "lockup", label, retired: false, mark };
}

function day(date: string, lockup: readonly BuildingCheck[]): BuildingChecksDay {
  return { day: date, opening: [], lockup: [...lockup] };
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: Error) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const TICKED = check(ALARM, "Alarm set", { doneAt: "2026-11-14T23:40:00.000Z", doneByUserId: null, doneByName: "Jamie" });

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
});
afterEach(() => { cleanup(); });

describe("useBuildingChecks", () => {
  it("saves a list from the ids its editor opened on, not the latest read", async () => {
    api.get.mockResolvedValueOnce(day("2026-11-14", [check(DOORS, "Fire doors shut"), check(ALARM, "Alarm set")]));
    // A colleague's newer list, read while the editor was open.
    api.get.mockResolvedValue(day("2026-11-14", [check(DOORS, "Fire doors shut"), check(ALARM, "Alarm set"), check(KEYS, "Keys back")]));
    api.replace.mockResolvedValue([]);
    const { result } = renderHook(() => useBuildingChecks(VENUE, "2026-11-14", true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    act(() => { result.current.refresh(); });
    await waitFor(() => { expect(result.current.day?.lockup).toHaveLength(3); });
    let outcome: CheckOutcome | null = null;
    await act(async () => { outcome = await result.current.replace("lockup", [{ id: ALARM, label: "Alarm set" }], [DOORS, ALARM]); });
    expect(outcome).toBe("saved");
    expect(api.replace).toHaveBeenCalledWith(VENUE, "lockup", { expected: [DOORS, ALARM], items: [{ id: ALARM, label: "Alarm set" }] });
  });

  it("settles a saved list from the save's own answer, keeping today's ticks, though the read after it fails", async () => {
    api.get.mockResolvedValueOnce(day("2026-11-14", [check(DOORS, "Fire doors shut"), TICKED]));
    const { result } = renderHook(() => useBuildingChecks(VENUE, "2026-11-14", true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    // The save lands; the read after it does not.
    api.replace.mockResolvedValue([check(ALARM, "Alarm set"), check(KEYS, "Keys in the safe")]);
    api.get.mockRejectedValue(new Error("offline"));
    let outcome: CheckOutcome = "failed";
    await act(async () => { outcome = await result.current.replace("lockup", [{ id: ALARM, label: "Alarm set" }, { label: "Keys in the safe" }], [DOORS, ALARM]); });
    expect(outcome).toBe("saved");
    // The list is the one saved, so the next editor opens on it; the alarm's tick stays.
    expect(result.current.day?.lockup.map((item) => [item.id, item.mark?.doneByName ?? null])).toEqual([[ALARM, "Jamie"], [KEYS, null]]);
  });

  it("says from when the checks it last read are, from when they were asked for, and nothing before any were", async () => {
    const NOON = Date.parse("2026-11-14T12:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"], now: NOON });
    try {
      const slow = deferred<BuildingChecksDay>();
      api.get.mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(slow.promise).mockRejectedValue(new Error("offline"));
      const { result } = renderHook(() => useBuildingChecks(VENUE, "2026-11-14", true));
      await waitFor(() => { expect(result.current.status).toBe("failed"); });
      expect([result.current.day, result.current.readAtMs]).toEqual([null, null]);
      act(() => { result.current.refresh(); });
      await waitFor(() => { expect(api.get).toHaveBeenCalledTimes(2); });
      vi.setSystemTime(NOON + 40_000);
      await act(async () => { slow.resolve(day("2026-11-14", [check(DOORS, "Fire doors shut")])); await slow.promise; });
      expect([result.current.status, result.current.readAtMs]).toEqual(["ready", NOON]);
      vi.setSystemTime(NOON + 60_000);
      act(() => { result.current.refresh(); });
      await waitFor(() => { expect(result.current.status).toBe("failed"); });
      expect([result.current.day?.lockup.length, result.current.readAtMs]).toEqual([1, NOON]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("calls a refusal from a colleague's newer list stale, says so in the board's words, and reads again", async () => {
    api.get.mockResolvedValue(day("2026-11-14", [check(DOORS, "Fire doors shut")]));
    api.replace.mockRejectedValue(new ApiError(409, "Someone changed this list since you opened it.", "STALE_CHECKS"));
    const { result } = renderHook(() => useBuildingChecks(VENUE, "2026-11-14", true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let outcome: CheckOutcome | null = null;
    await act(async () => { outcome = await result.current.replace("lockup", [], [DOORS]); });
    expect(outcome).toBe("stale");
    // Plain words: the editor's own box says what is known of the list since.
    expect(result.current.failures.get(listKey("lockup"))).toBe("Couldn’t save the list: someone else changed this list meanwhile.");
    await waitFor(() => { expect(api.get).toHaveBeenCalledTimes(2); });
  });

  it("says a list refused as stale is being read until a read made after the refusal lands, and when that read fails", async () => {
    api.get.mockResolvedValueOnce(day("2026-11-14", [check(DOORS, "Fire doors shut")]));
    api.replace.mockRejectedValue(new ApiError(409, "Someone changed this list since you opened it.", "STALE_CHECKS"));
    const { result } = renderHook(() => useBuildingChecks(VENUE, "2026-11-14", true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(result.current.rereading.size).toBe(0);
    // The read after the refusal is slow, and then fails on poor Wi-Fi.
    const after = deferred<BuildingChecksDay>();
    api.get.mockReturnValueOnce(after.promise);
    let outcome: CheckOutcome | null = null;
    await act(async () => { outcome = await result.current.replace("lockup", [], [DOORS]); });
    expect(outcome).toBe("stale");
    expect([...result.current.rereading]).toEqual([[listKey("lockup"), "reading"]]);
    await act(async () => { after.reject(new Error("offline")); await after.promise.catch(() => undefined); });
    expect([...result.current.rereading]).toEqual([[listKey("lockup"), "failed"]]);
    // Read again, Try again's read or the minute's alike: after a failure it is a retry, until it lands.
    const retry = deferred<BuildingChecksDay>();
    api.get.mockReturnValueOnce(retry.promise);
    act(() => { result.current.refresh(); });
    await waitFor(() => { expect([...result.current.rereading]).toEqual([[listKey("lockup"), "retrying"]]); });
    await act(async () => { retry.reject(new Error("offline")); await retry.promise.catch(() => undefined); });
    expect([...result.current.rereading]).toEqual([[listKey("lockup"), "failed"]]);
    const again = deferred<BuildingChecksDay>();
    api.get.mockReturnValueOnce(again.promise);
    act(() => { result.current.refresh(); });
    await waitFor(() => { expect([...result.current.rereading]).toEqual([[listKey("lockup"), "retrying"]]); });
    await act(async () => { again.resolve(day("2026-11-14", [check(DOORS, "Fire doors shut"), check(KEYS, "Keys back in the safe")])); await again.promise; });
    expect(result.current.rereading.size).toBe(0);
    expect(result.current.day?.lockup.map((item) => item.label)).toEqual(["Fire doors shut", "Keys back in the safe"]);
  });

  it("never says a tick failed when the API took it and only its answer could not be read", async () => {
    api.get.mockResolvedValue(day("2026-11-14", [check(ALARM, "Alarm set")]));
    api.mark.mockRejectedValue(await clientFailure(unreadableAnswer(), "PUT"));
    const { result } = renderHook(() => useBuildingChecks(VENUE, "2026-11-14", true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.tick(check(ALARM, "Alarm set"), true); });
    expect([...result.current.failures]).toEqual([[ALARM, "It reached us, but the answer could not be read. Reload to see where it stands before you try again."]]);
  });

  it("says a tick that no clear answer came to may have gone through, and reads the list again", async () => {
    api.get.mockResolvedValue(day("2026-11-14", [check(ALARM, "Alarm set")]));
    api.mark.mockRejectedValue(await clientFailure(bareAnswer(502), "PUT"));
    const { result } = renderHook(() => useBuildingChecks(VENUE, "2026-11-14", true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    const reads = api.get.mock.calls.length;
    await act(async () => { await result.current.tick(check(ALARM, "Alarm set"), true); });
    expect([...result.current.failures]).toEqual([[ALARM, "No clear answer came back (error 502). It may or may not have gone through."]]);
    await waitFor(() => { expect(api.get.mock.calls.length).toBeGreaterThan(reads); });
  });

  it("says a tick the API refused could not be made", async () => {
    api.get.mockResolvedValue(day("2026-11-14", [check(ALARM, "Alarm set")]));
    api.mark.mockRejectedValue(new ApiError(403, "Only the venue's team can tick this.", "FORBIDDEN"));
    const { result } = renderHook(() => useBuildingChecks(VENUE, "2026-11-14", true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.tick(check(ALARM, "Alarm set"), true); });
    expect([...result.current.failures]).toEqual([[ALARM, "Couldn’t tick that: Only the venue's team can tick this."]]);
  });

  it("keeps why a tick failed against its own check, and forgets it on another day", async () => {
    api.get.mockImplementation((_venue, date) => Promise.resolve(day(date, [check(ALARM, "Alarm set")])));
    api.mark.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    const { result, rerender } = renderHook(({ date }) => useBuildingChecks(VENUE, date, true), { initialProps: { date: "2026-11-14" } });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let outcome: CheckOutcome | null = null;
    await act(async () => { outcome = await result.current.tick(check(ALARM, "Alarm set"), true); });
    expect(outcome).toBe("failed");
    expect([...result.current.failures]).toEqual([[ALARM, "That may not have gone through: Network error — check your connection."]]);
    rerender({ date: "2026-11-15" });
    await waitFor(() => { expect(result.current.day?.day).toBe("2026-11-15"); });
    expect(result.current.failures.size).toBe(0);
  });

  it("never paints a read that set out before a tick landed, and reads the day again", async () => {
    api.get.mockResolvedValueOnce(day("2026-11-14", [check(ALARM, "Alarm set")]));
    const { result } = renderHook(() => useBuildingChecks(VENUE, "2026-11-14", true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    const slow = deferred<BuildingChecksDay>();
    api.get.mockReturnValueOnce(slow.promise);
    act(() => { result.current.refresh(); });
    await waitFor(() => { expect(api.get).toHaveBeenCalledTimes(2); });
    api.mark.mockResolvedValue(TICKED);
    api.get.mockResolvedValue(day("2026-11-14", [TICKED]));
    await act(async () => { await result.current.tick(check(ALARM, "Alarm set"), true); });
    expect(result.current.day?.lockup[0]?.mark?.doneByName).toBe("Jamie");
    await act(async () => { slow.resolve(day("2026-11-14", [check(ALARM, "Alarm set")])); await slow.promise; });
    expect(result.current.day?.lockup[0]?.mark?.doneByName).toBe("Jamie");
    await waitFor(() => { expect(api.get).toHaveBeenCalledTimes(3); });
    expect(result.current.day?.lockup[0]?.mark?.doneByName).toBe("Jamie");
  });

  it("asks for checks it could not read as soon as the board's day is read again, and for others at their minute", async () => {
    api.get.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(day("2026-11-14", [check(DOORS, "Fire doors shut")]));
    const { result, rerender } = renderHook(({ dayRead }) => useBuildingChecks(VENUE, "2026-11-14", true, dayRead), { initialProps: { dayRead: "first" } });
    await waitFor(() => { expect(result.current.status).toBe("failed"); });
    expect(api.get).toHaveBeenCalledTimes(1);
    rerender({ dayRead: "second" });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    rerender({ dayRead: "third" });
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("lets a read on its way end when the board's day is read, and asks again where it fails: once for each day", async () => {
    const onItsWay = deferred<BuildingChecksDay>();
    api.get.mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(onItsWay.promise).mockRejectedValue(new Error("offline"));
    const { result, rerender } = renderHook(({ dayRead }) => useBuildingChecks(VENUE, "2026-11-14", true, dayRead), { initialProps: { dayRead: "first" } });
    await waitFor(() => { expect(result.current.status).toBe("failed"); });
    act(() => { result.current.refresh(); });
    rerender({ dayRead: "second" });
    expect(api.get).toHaveBeenCalledTimes(2);
    await act(async () => { onItsWay.reject(new Error("offline")); await onItsWay.promise.catch(() => undefined); });
    await waitFor(() => { expect([api.get.mock.calls.length, result.current.reading]).toEqual([3, false]); });
    await act(async () => { await Promise.resolve(); });
    expect(api.get).toHaveBeenCalledTimes(3);
  });

  it("reads nothing without a day, and says when a read is on its way", async () => {
    const { result, rerender } = renderHook(({ date }) => useBuildingChecks(VENUE, date, true), { initialProps: { date: "" } });
    expect(result.current.status).toBe("idle");
    expect(api.get).not.toHaveBeenCalled();
    const read = deferred<BuildingChecksDay>();
    api.get.mockReturnValueOnce(read.promise);
    rerender({ date: "2026-11-13" });
    await waitFor(() => { expect(result.current.reading).toBe(true); });
    await act(async () => { read.resolve(day("2026-11-13", [])); await read.promise; });
    expect([result.current.status, result.current.reading]).toEqual(["ready", false]);
  });
});
