import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import type { CreateSupplierArrival, SupplierArrival, SupplierArrivalStep, SupplierArrivalsOfBooking, UpdateSupplierArrival } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { bareAnswer, clientFailure, unreadableAnswer } from "../../../../test/client-failure.js";
import { onEachDrawing } from "../../../../test/each-drawing.js";
import { SuppliersSection, useSupplierForms, type SupplierTaps } from "../../DayBoardSuppliers.js";
import type { DayBoardSlot } from "../day-board-state.js";
import { newArrivalKey, useSupplierArrivals, type AddOutcome, type ArrivalOutcome } from "../use-supplier-arrivals.js";

// ---------------------------------------------------------------------------
// The board's arrivals: a change answers with the arrival as it now stands
// (off the day if it is not due on it); a read that set out before a change
// landed is read again, never painted; a change goes from the revision the
// form opened on, and a refusal reads the day again and says so beside the
// arrival, for that day only.
// ---------------------------------------------------------------------------

const api = vi.hoisted(() => ({
  list: vi.fn<(venueId: string, fromMs: number, toMs: number) => Promise<SupplierArrival[]>>(),
  listBooking: vi.fn<(venueId: string, bookingId: string) => Promise<SupplierArrivalsOfBooking>>(),
  create: vi.fn<(venueId: string, body: CreateSupplierArrival, idempotencyKey: string) => Promise<SupplierArrival>>(),
  update: vi.fn<(venueId: string, id: string, body: UpdateSupplierArrival) => Promise<SupplierArrival>>(),
  remove: vi.fn<(venueId: string, arrival: Pick<SupplierArrival, "id" | "revision">) => Promise<void>>(),
  step: vi.fn<(venueId: string, id: string, step: SupplierArrivalStep) => Promise<SupplierArrival>>(),
  undo: vi.fn<(venueId: string, id: string, step: SupplierArrivalStep) => Promise<SupplierArrival>>(),
}));
vi.mock("../../../../api/supplier-arrivals.js", () => ({
  listSupplierArrivals: (venueId: string, fromMs: number, toMs: number) => api.list(venueId, fromMs, toMs),
  listBookingSupplierArrivals: (venueId: string, bookingId: string) => api.listBooking(venueId, bookingId),
  createSupplierArrival: (venueId: string, body: CreateSupplierArrival, idempotencyKey: string) => api.create(venueId, body, idempotencyKey),
  updateSupplierArrival: (venueId: string, id: string, body: UpdateSupplierArrival) => api.update(venueId, id, body),
  removeSupplierArrival: (venueId: string, arrival: Pick<SupplierArrival, "id" | "revision">) => api.remove(venueId, arrival),
  recordSupplierArrivalStep: (venueId: string, id: string, step: SupplierArrivalStep) => api.step(venueId, id, step),
  undoSupplierArrivalStep: (venueId: string, id: string, step: SupplierArrivalStep) => api.undo(venueId, id, step),
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const BAND = "00000000-0000-4000-8000-0000000005a1";
const SAT = { fromMs: Date.parse("2026-11-14T00:00:00.000Z"), toMs: Date.parse("2026-11-15T04:00:00.000Z") };
const SUN = { fromMs: Date.parse("2026-11-15T00:00:00.000Z"), toMs: Date.parse("2026-11-16T04:00:00.000Z") };

function arrival(overrides: Partial<SupplierArrival> = {}): SupplierArrival {
  return {
    id: BAND, venueId: VENUE, bookingId: BOOKING,
    supplierName: "The Kelvin Reelers", category: "band", arrivesAt: "2026-11-14T20:30:00.000Z", leavesBy: "2026-11-15T00:45:00.000Z",
    entrance: "the Glassford Street door", contact: "Siobhan", note: "Five players", arrivedAt: null, arrivedByName: null,
    leftAt: null, leftByName: null, revision: 1, updatedAt: "2026-11-14T09:00:00.000Z", ...overrides,
  };
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

/** The booking's hours, Saturday 18:00 to 01:00, as its own read finds them. */
const HOURS = { startsAt: "2026-11-14T18:00:00.000Z", endsAt: "2026-11-15T01:00:00.000Z" };
/** A booking read answering with these suppliers. */
function ofIt(arrivals: SupplierArrival[]): SupplierArrivalsOfBooking {
  return { booking: HOURS, arrivals };
}

const MARKED = arrival({ arrivedAt: "2026-11-14T20:31:00.000Z", arrivedByName: "Jamie" });

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
});
afterEach(() => { cleanup(); });

describe("useSupplierArrivals", () => {
  it("keeps why a tap failed against its own arrival, and forgets it on another day", async () => {
    api.list.mockResolvedValue([arrival()]);
    api.step.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    const { result, rerender } = renderHook(({ range }) => useSupplierArrivals(VENUE, range, true), { initialProps: { range: SAT } });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let outcome: ArrivalOutcome | null = null;
    await act(async () => { outcome = await result.current.step(arrival(), "arrived"); });
    expect(outcome).toBe("failed");
    expect([...result.current.failures]).toEqual([[BAND, "That may not have gone through: Network error — check your connection."]]);
    api.list.mockResolvedValue([]);
    rerender({ range: SUN });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(result.current.failures.size).toBe(0);
  });

  it("says a tap that no clear answer came to may have gone through, in the client's words alone", async () => {
    api.list.mockResolvedValue([arrival()]);
    api.step.mockRejectedValue(await clientFailure(bareAnswer(502), "POST"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.step(arrival(), "arrived"); });
    expect([...result.current.failures]).toEqual([[BAND, "No clear answer came back (error 502). It may or may not have gone through."]]);
  });

  it("calls a refusal from someone's newer change stale, says so in the board's words, and reads the day again", async () => {
    api.list.mockResolvedValue([arrival()]);
    api.update.mockRejectedValue(new ApiError(409, "Someone changed this arrival since you opened it. Read it again.", "STALE_ARRIVAL"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let outcome: ArrivalOutcome | null = null;
    await act(async () => { outcome = await result.current.change(arrival({ revision: 3 }), 1, { note: "Six players" }); });
    expect(outcome).toBe("stale");
    expect(api.update).toHaveBeenCalledWith(VENUE, BAND, { note: "Six players", expectedRevision: 1 });
    expect(result.current.failures.get(BAND)).toBe("Couldn’t save that: someone else changed it meanwhile, so it now shows as it stands.");
    await waitFor(() => { expect(api.list).toHaveBeenCalledTimes(2); });
  });

  it("shows an arrival saved for the day at once, and takes one saved onto another day off it", async () => {
    api.list.mockResolvedValue([]);
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    const body = { bookingId: BOOKING, supplierName: "The Kelvin Reelers", category: null, arrivesAt: arrival().arrivesAt, leavesBy: null, entrance: null, contact: null, note: null };
    api.create.mockResolvedValueOnce(arrival());
    let made: AddOutcome | null = null;
    await act(async () => { made = await result.current.add(body, "00000000-0000-4000-8000-00000000ce01"); });
    // The add's key goes with it, so a resend is the same add on the server,
    // and the answer is the supplier as the server keeps them.
    expect(api.create).toHaveBeenCalledWith(VENUE, body, "00000000-0000-4000-8000-00000000ce01");
    expect(made).toEqual({ outcome: "saved", arrival: arrival() });
    expect(result.current.byBooking.get(BOOKING)?.map((item) => item.id)).toEqual([BAND]);
    // Moved to Friday: it leaves Saturday's board at once rather than at the next read.
    api.update.mockResolvedValueOnce(arrival({ arrivesAt: "2026-11-13T11:00:00.000Z", leavesBy: null, revision: 2 }));
    await act(async () => { await result.current.change(arrival(), 1, { arrivesAt: "2026-11-13T11:00:00.000Z", leavesBy: null }); });
    expect(result.current.arrivals).toEqual([]);
  });

  it("never paints a read that set out before a tap landed, and reads the day again", async () => {
    api.list.mockResolvedValueOnce([arrival()]);
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    // The minute's read leaves, slow; the floor taps Arrived meanwhile.
    const slow = deferred<SupplierArrival[]>();
    api.list.mockReturnValueOnce(slow.promise);
    act(() => { result.current.refresh(); });
    await waitFor(() => { expect(api.list).toHaveBeenCalledTimes(2); });
    api.step.mockResolvedValue(MARKED);
    api.list.mockResolvedValue([MARKED]);
    await act(async () => { await result.current.step(arrival(), "arrived"); });
    expect(result.current.arrivals[0]?.arrivedAt).toBe(MARKED.arrivedAt);
    // The read from before the tap lands now: it is dropped, and the day read again.
    await act(async () => { slow.resolve([arrival()]); await slow.promise; });
    expect(result.current.arrivals[0]?.arrivedAt).toBe(MARKED.arrivedAt);
    await waitFor(() => { expect(api.list).toHaveBeenCalledTimes(3); });
    expect(result.current.arrivals[0]?.arrivedAt).toBe(MARKED.arrivedAt);
  });

  it("says a change to an arrival gone from the board against its booking, where it is still there to read", async () => {
    api.list.mockResolvedValueOnce([arrival({ supplierName: "Govan Hire" })]);
    api.list.mockResolvedValue([]);
    api.update.mockRejectedValue(new ApiError(404, "That arrival is not on this venue's board.", "ARRIVAL_NOT_FOUND"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let outcome: ArrivalOutcome | null = null;
    await act(async () => { outcome = await result.current.change(arrival({ supplierName: "Govan Hire" }), 1, { note: "Two vans" }); });
    expect(outcome).toBe("gone");
    expect(result.current.failures.get(BAND)).toBeUndefined();
    expect(result.current.failures.get(newArrivalKey(BOOKING))).toBe("Couldn’t save that: Govan Hire is no longer on the board.");
    // And the day is read again, so the board loses it too.
    await waitFor(() => { expect(result.current.arrivals).toEqual([]); });
  });

  it("keeps the answer to a door tap for the day it was made on, even once it is due on another day", async () => {
    api.list.mockResolvedValue([MARKED]);
    const moved = arrival({ arrivesAt: "2026-11-13T20:30:00.000Z", leavesBy: null, revision: 2 });
    api.undo.mockResolvedValue(moved);
    const { result, rerender } = renderHook(({ range }) => useSupplierArrivals(VENUE, range, true), { initialProps: { range: SAT } });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.undo(MARKED, "arrived"); });
    // Off Saturday's read, and still answered there.
    expect(result.current.arrivals).toEqual([]);
    expect(result.current.answered.get(BAND)).toEqual(moved);
    // Another day keeps no answer of Saturday's.
    api.list.mockResolvedValue([]);
    rerender({ range: SUN });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(result.current.answered.size).toBe(0);
  });

  it("never says a tap failed when the API took it and only its answer could not be read", async () => {
    api.list.mockResolvedValue([arrival()]);
    api.step.mockRejectedValue(await clientFailure(unreadableAnswer(), "POST"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.step(arrival(), "arrived"); });
    expect([...result.current.failures]).toEqual([[BAND, "It reached us, but the answer could not be read. Reload to see where it stands before you try again."]]);
  });

  it("says beside its booking, naming the supplier, a change the API took whose answer could not be read", async () => {
    api.list.mockResolvedValue([arrival()]);
    api.update.mockRejectedValue(await clientFailure(unreadableAnswer(), "PATCH"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.change(arrival(), 1, { note: "Six players" }); });
    expect(result.current.failures.get(BAND)).toBe("It reached us, but the answer could not be read. Reload to see where it stands before you try again.");
    act(() => { result.current.sayAgainstBooking(BAND); });
    expect(result.current.failures.get(newArrivalKey(BOOKING))).toBe("For The Kelvin Reelers: It reached us, but the answer could not be read. Reload to see where it stands before you try again.");
  });

  it("says a refusal beside its booking, naming the supplier, once the panel no longer draws them", async () => {
    api.list.mockResolvedValue([arrival()]);
    api.update.mockRejectedValue(new ApiError(409, "Someone changed this arrival since you opened it. Read it again.", "STALE_ARRIVAL"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.change(arrival(), 1, { note: "Six players" }); });
    expect(result.current.failedAbout.get(BAND)).toBe(BOOKING);
    act(() => { result.current.sayAgainstBooking(BAND); });
    expect(result.current.failures.get(BAND)).toBeUndefined();
    expect(result.current.failedAbout.has(BAND)).toBe(false);
    expect(result.current.failures.get(newArrivalKey(BOOKING))).toBe("Couldn’t save that for The Kelvin Reelers: someone else changed it meanwhile, so it now shows as it stands.");
  });

  it("takes a mistaken tap back through the floor's own call", async () => {
    api.list.mockResolvedValue([MARKED]);
    api.undo.mockResolvedValue(arrival({ revision: 1 }));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let outcome: ArrivalOutcome | null = null;
    await act(async () => { outcome = await result.current.undo(MARKED, "arrived"); });
    expect(outcome).toBe("saved");
    expect(api.undo).toHaveBeenCalledWith(VENUE, BAND, "arrived");
    expect(result.current.arrivals[0]?.arrivedAt).toBeNull();
  });

  it("reads a look-back before the day, kept apart from the day's own", async () => {
    const lookBack = 36 * 3_600_000;
    const overnight = arrival({ id: "00000000-0000-4000-8000-0000000005a9", supplierName: "Clyde Staging", arrivesAt: "2026-11-13T20:00:00.000Z", leavesBy: null,
      arrivedAt: "2026-11-13T20:05:00.000Z", arrivedByName: "Ngozi" });
    api.list.mockResolvedValue([overnight, arrival()]);
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true, { lookBackMs: lookBack }));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(api.list).toHaveBeenCalledWith(VENUE, SAT.fromMs - lookBack, SAT.toMs);
    expect(result.current.earlier.map((item) => item.supplierName)).toEqual(["Clyde Staging"]);
    expect(result.current.arrivals.map((item) => item.supplierName)).toEqual(["The Kelvin Reelers"]);
    expect(result.current.byBooking.get(BOOKING)?.map((item) => item.supplierName)).toEqual(["The Kelvin Reelers"]);
    // Marked gone from the building's list, it stays read and leaves "still in".
    api.step.mockResolvedValue({ ...overnight, leftAt: "2026-11-14T09:00:00.000Z", leftByName: "Jamie" });
    await act(async () => { await result.current.step(overnight, "left"); });
    expect(result.current.earlier[0]?.leftAt).toBe("2026-11-14T09:00:00.000Z");
  });

  it("reads the open booking's suppliers by its id beside the day, and puts a change or a removal made on the board into both at once", async () => {
    // The crew is due on Friday, a day the booking no longer covers.
    const crew = arrival({ id: "00000000-0000-4000-8000-0000000005c1", supplierName: "Clyde Staging", arrivesAt: "2026-11-13T07:00:00.000Z", leavesBy: null });
    api.list.mockResolvedValue([arrival()]);
    api.listBooking.mockResolvedValue(ofIt([arrival(), crew]));
    const { result, rerender } = renderHook(({ bookingId }) => useSupplierArrivals(VENUE, SAT, true, { bookingId }), { initialProps: { bookingId: null as string | null } });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    // No booking open: none is read.
    expect(result.current.ofBooking).toBeNull();
    expect(api.listBooking).not.toHaveBeenCalled();
    rerender({ bookingId: BOOKING });
    await waitFor(() => { expect(result.current.ofBooking?.status).toBe("ready"); });
    expect(api.listBooking).toHaveBeenCalledWith(VENUE, BOOKING);
    expect(result.current.ofBooking?.bookingId).toBe(BOOKING);
    expect(result.current.ofBooking?.booking).toEqual({ startsAtMs: Date.parse(HOURS.startsAt), endsAtMs: Date.parse(HOURS.endsAt) });
    expect(result.current.ofBooking?.arrivals.map((item) => item.supplierName)).toEqual(["Clyde Staging", "The Kelvin Reelers"]);
    // The office puts the crew on Saturday: on the day at once, and moved in the booking's read.
    const moved = { ...crew, arrivesAt: "2026-11-14T07:00:00.000Z", revision: 2 };
    api.update.mockResolvedValueOnce(moved);
    await act(async () => { await result.current.change(crew, 1, { arrivesAt: moved.arrivesAt, leavesBy: null }); });
    expect(result.current.arrivals.map((item) => item.id)).toEqual([crew.id, BAND]);
    expect(result.current.ofBooking?.arrivals.find((item) => item.id === crew.id)?.arrivesAt).toBe(moved.arrivesAt);
    // Removed: gone from both.
    api.remove.mockResolvedValueOnce(undefined);
    await act(async () => { await result.current.remove(moved); });
    expect(result.current.arrivals.map((item) => item.id)).toEqual([BAND]);
    expect(result.current.ofBooking?.arrivals.map((item) => item.id)).toEqual([BAND]);
  });

  it("reads the look-back and the open booking together: an overnight arrival is in both, a Gone settles both, and a refresh reads both", async () => {
    const lookBack = 36 * 3_600_000;
    const overnight = arrival({ id: "00000000-0000-4000-8000-0000000005a9", supplierName: "Clyde Staging", arrivesAt: "2026-11-13T20:00:00.000Z", leavesBy: null,
      arrivedAt: "2026-11-13T20:05:00.000Z", arrivedByName: "Ngozi" });
    api.list.mockResolvedValue([overnight, arrival()]);
    api.listBooking.mockResolvedValue(ofIt([overnight, arrival()]));
    const { result, rerender } = renderHook(({ range }) => useSupplierArrivals(VENUE, range, true, { lookBackMs: lookBack, bookingId: BOOKING }), { initialProps: { range: SAT } });
    await waitFor(() => { expect([result.current.status, result.current.ofBooking?.status]).toEqual(["ready", "ready"]); });
    expect(api.list).toHaveBeenCalledWith(VENUE, SAT.fromMs - lookBack, SAT.toMs);
    expect(api.listBooking).toHaveBeenCalledWith(VENUE, BOOKING);
    // In since Friday evening, for the open booking: still in on the building, and on its panel.
    expect(result.current.earlier.map((item) => item.id)).toEqual([overnight.id]);
    expect(result.current.ofBooking?.arrivals.map((item) => item.id)).toEqual([overnight.id, BAND]);
    // Marked gone: settled into the look-back and the booking's read at once.
    const gone = { ...overnight, leftAt: "2026-11-14T09:00:00.000Z", leftByName: "Jamie", revision: 2 };
    api.step.mockResolvedValueOnce(gone);
    await act(async () => { await result.current.step(overnight, "left"); });
    expect(result.current.earlier.map((item) => [item.id, item.leftAt])).toEqual([[overnight.id, gone.leftAt]]);
    expect(result.current.ofBooking?.arrivals.find((item) => item.id === overnight.id)?.leftAt).toBe(gone.leftAt);
    // A refresh reads both again.
    const reads = [api.list.mock.calls.length, api.listBooking.mock.calls.length];
    api.list.mockResolvedValue([gone, arrival()]);
    api.listBooking.mockResolvedValue(ofIt([gone, arrival()]));
    act(() => { result.current.refresh(); });
    await waitFor(() => { expect([api.list.mock.calls.length > (reads[0] ?? 0), api.listBooking.mock.calls.length > (reads[1] ?? 0)]).toEqual([true, true]); });
    // Another day is read with its own look-back; the booking's read, by its id, does not follow the day.
    const bookingReads = api.listBooking.mock.calls.length;
    rerender({ range: SUN });
    await waitFor(() => { expect(api.list).toHaveBeenCalledWith(VENUE, SUN.fromMs - lookBack, SUN.toMs); });
    expect(api.listBooking.mock.calls.length).toBe(bookingReads);
  });

  it("keeps what a booking's read last knew while its panel is closed and opened again, and waits for another booking's", async () => {
    const crew = arrival({ id: "00000000-0000-4000-8000-0000000005c1", supplierName: "Clyde Staging", arrivesAt: "2026-11-13T07:00:00.000Z", leavesBy: null });
    const OTHER = "00000000-0000-4000-8000-0000000000b9";
    api.list.mockResolvedValue([]);
    api.listBooking.mockResolvedValueOnce(ofIt([crew]));
    const { result, rerender } = renderHook(({ bookingId }) => useSupplierArrivals(VENUE, SAT, true, { bookingId }), { initialProps: { bookingId: BOOKING as string | null } });
    await waitFor(() => { expect(result.current.ofBooking?.status).toBe("ready"); });
    rerender({ bookingId: null });
    expect(result.current.ofBooking).toBeNull();
    // Opened again: what was read stands at once while it is read again.
    const again = deferred<SupplierArrivalsOfBooking>();
    api.listBooking.mockReturnValueOnce(again.promise);
    rerender({ bookingId: BOOKING });
    expect(result.current.ofBooking).toEqual({ bookingId: BOOKING, status: "ready", arrivals: [crew], booking: { startsAtMs: Date.parse(HOURS.startsAt), endsAtMs: Date.parse(HOURS.endsAt) } });
    await act(async () => { again.resolve(ofIt([crew])); await again.promise; });
    // Another booking's panel waits for its own read, with nothing of this one's.
    api.listBooking.mockReturnValueOnce(new Promise(() => undefined));
    rerender({ bookingId: OTHER });
    expect(result.current.ofBooking).toEqual({ bookingId: OTHER, status: "loading", arrivals: [], booking: null });
  });

  it("never paints a booking's read that set out before a change landed, and reads it again", async () => {
    const crew = arrival({ id: "00000000-0000-4000-8000-0000000005c1", supplierName: "Clyde Staging", arrivesAt: "2026-11-13T07:00:00.000Z", leavesBy: null });
    api.list.mockResolvedValue([]);
    api.listBooking.mockResolvedValueOnce(ofIt([crew]));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true, { bookingId: BOOKING }));
    await waitFor(() => { expect(result.current.ofBooking?.status).toBe("ready"); });
    const slow = deferred<SupplierArrivalsOfBooking>();
    api.listBooking.mockReturnValueOnce(slow.promise);
    act(() => { result.current.refresh(); });
    await waitFor(() => { expect(api.listBooking).toHaveBeenCalledTimes(2); });
    const changed = { ...crew, note: "Use the lane", revision: 2 };
    api.update.mockResolvedValueOnce(changed);
    api.listBooking.mockResolvedValue(ofIt([changed]));
    await act(async () => { await result.current.change(crew, 1, { note: "Use the lane" }); });
    expect(result.current.ofBooking?.arrivals[0]?.note).toBe("Use the lane");
    await act(async () => { slow.resolve(ofIt([crew])); await slow.promise; });
    expect(result.current.ofBooking?.arrivals[0]?.note).toBe("Use the lane");
    await waitFor(() => { expect(api.listBooking).toHaveBeenCalledTimes(3); });
    expect(result.current.ofBooking?.arrivals[0]?.note).toBe("Use the lane");
  });

  it("says a read is on its way, while what it last knew stands", async () => {
    api.list.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("failed"); });
    expect(result.current.reading).toBe(false);
    const again = deferred<SupplierArrival[]>();
    api.list.mockReturnValueOnce(again.promise);
    act(() => { result.current.refresh(); });
    await waitFor(() => { expect(result.current.reading).toBe(true); });
    expect(result.current.status).toBe("failed");
    await act(async () => { again.resolve([arrival()]); await again.promise; });
    expect(result.current.status).toBe("ready");
    expect(result.current.reading).toBe(false);
  });
});

describe("useSupplierArrivals with the panel", () => {
  const SLOT = { bookingId: BOOKING, startsAtMs: Date.parse("2026-11-14T18:00:00.000Z") } as DayBoardSlot;

  function Panel(): ReactElement {
    const arrivals = useSupplierArrivals(VENUE, SAT, true);
    const forms = useSupplierForms();
    const [taps] = useState<SupplierTaps>(() => new Map());
    return (
      <SuppliersSection slot={SLOT} arrivals={arrivals.byBooking.get(BOOKING) ?? []} boardDate="2026-11-14" dayBoundaryHour={4} boundary="known"
        timeZone="Europe/London" nowMs={Date.parse("2026-11-14T12:00:00.000Z")} today canPlan canMark={false} actions={arrivals} forms={forms} taps={taps} />
    );
  }

  it("sends a change from the copy the form opened on, and after a refusal shows the colleague's", async () => {
    api.list.mockResolvedValueOnce([arrival()]);
    api.list.mockResolvedValue([arrival({ revision: 2, entrance: "the Hutcheson Street door" })]);
    api.update.mockRejectedValueOnce(new ApiError(409, "Someone changed this arrival since you opened it. Read it again.", "STALE_ARRIVAL"));
    render(<Panel />);
    fireEvent.click(await screen.findByRole("button", { name: "Change The Kelvin Reelers" }));
    // A colleague moves them to another door; the board reads it while the form is open.
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(api.list).toHaveBeenCalledTimes(2); });
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Six players" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(api.update).toHaveBeenCalledTimes(1); });
    expect(api.update.mock.calls[0]?.[2]).toMatchObject({ expectedRevision: 1, note: "Six players" });
    // Refused: the form closes, says why beside the supplier, and the board shows the colleague's door.
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Change The Kelvin Reelers" })).toBeNull(); });
    expect(await screen.findByText("20:30–00:45 · the Hutcheson Street door")).toBeTruthy();
    expect(screen.getByText("Couldn’t save that: someone else changed it meanwhile, so it now shows as it stands.")).toBeTruthy();
  });

  it("says against the booking that a change was not saved when its supplier leaves the board while the form is open", async () => {
    api.list.mockResolvedValueOnce([arrival({ supplierName: "Govan Hire" })]);
    api.list.mockResolvedValue([]);
    render(<Panel />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Govan Hire" }));
    const note = within(screen.getByRole("form", { name: "Change Govan Hire" })).getByLabelText("Note");
    note.focus();
    fireEvent.change(note, { target: { value: "Two vans" } });
    // The sentence comes in the drawing that takes the form away: what was typed never goes without a word.
    const NOT_SAVED = "Govan Hire is no longer on the board, so the change was not saved.";
    let wordless = false;
    onEachDrawing(() => {
      if (screen.queryByRole("form", { name: "Change Govan Hire" }) === null && screen.queryByText(NOT_SAVED) === null) wordless = true;
    });
    // A colleague removes them at another desk; the board reads the day again.
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Change Govan Hire" })).toBeNull(); });
    expect(screen.getByText(NOT_SAVED).getAttribute("role")).toBe("status");
    expect(wordless).toBe(false);
    expect(api.update).not.toHaveBeenCalled();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a supplier" })); });
  });
});
