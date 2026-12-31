import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import type { CreateSupplierArrival, SupplierArrival, SupplierArrivalStep, SupplierArrivalsOfBooking, UpdateSupplierArrival } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { forgetUnsentWords, unsentWordsNamed } from "../../../../lib/unsent-words.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { bareAnswer, clientFailure, unreadableAnswer } from "../../../../test/client-failure.js";
import { onEachDrawing } from "../../../../test/each-drawing.js";
import { SuppliersSection, useSupplierForms, type SupplierTaps } from "../../DayBoardSuppliers.js";
import type { DayBoardSlot } from "../day-board-state.js";
import { newArrivalKey, useSupplierArrivals, type AddOutcome, type ArrivalOutcome, type TypedIn } from "../use-supplier-arrivals.js";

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

/** The supplier that "Night porter" at 22:00 makes. */
const PORTER = arrival({
  id: "00000000-0000-4000-8000-0000000005af", supplierName: "Night porter", category: null, arrivesAt: "2026-11-14T22:00:00.000Z", leavesBy: null,
  entrance: null, contact: null, note: null,
});

/** A form still open, with no Save before this one. */
const TYPED: TypedIn = { kept: () => true, earlierUnanswered: false };

const MARKED = arrival({ arrivedAt: "2026-11-14T20:31:00.000Z", arrivedByName: "Jamie" });

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
});
// A form left open by one case is kept, as it is for the person; the next case begins without it.
afterEach(() => { cleanup(); forgetUnsentWords(); });

describe("useSupplierArrivals", () => {
  it("keeps why a tap failed against its own arrival, and forgets it on another day", async () => {
    api.list.mockResolvedValue([arrival()]);
    api.step.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    const { result, rerender } = renderHook(({ range }) => useSupplierArrivals(VENUE, range, true), { initialProps: { range: SAT } });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let outcome: ArrivalOutcome | null = null;
    await act(async () => { outcome = await result.current.step(arrival(), "arrived"); });
    expect(outcome).toBe("unsure");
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
    await act(async () => { outcome = await result.current.change(arrival({ revision: 3 }), 1, { note: "Six players" }, TYPED); });
    expect(outcome).toBe("stale");
    expect(api.update).toHaveBeenCalledWith(VENUE, BAND, { note: "Six players", expectedRevision: 1 });
    // It may be their own earlier Save, whose answer never came: no colleague is named.
    expect(result.current.failures.get(BAND)).toBe("Couldn’t save that: it has changed since you opened it.");
    await waitFor(() => { expect(api.list).toHaveBeenCalledTimes(2); });
    act(() => { result.current.forgetRefusal(BAND); });
    expect(result.current.failures.size).toBe(0);
  });

  it("cannot tell of a change whose answer was cut short, and says so in its own words", async () => {
    api.list.mockResolvedValue([arrival()]);
    api.update.mockRejectedValue(new SyntaxError("Unexpected end of JSON input"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let outcome: ArrivalOutcome | null = null;
    await act(async () => { outcome = await result.current.change(arrival(), 1, { note: "Six players" }, TYPED); });
    expect(outcome).toBe("unsure");
    expect(result.current.failures.get(BAND)).toBe("That may not have gone through: no clear answer came back.");
  });

  it.each([
    [401, "UNAUTHORIZED", true],
    [403, "FORBIDDEN", true],
    [429, "RATE_LIMITED", true],
    [400, "VALIDATION_ERROR", true],
    // Looked at, and refused: it is not saved, and neither was the one before it.
    [409, "ARRIVAL_MARKED", false],
  ])("after a Save with no answer, a refusal with %i speaks of itself alone only where it says nothing of the one before", async (status, code, saysSo) => {
    api.list.mockResolvedValue([arrival()]);
    api.update.mockRejectedValue(new ApiError(status, "Not this time.", code));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.change(arrival(), 1, { note: "Six players" }, { kept: () => true, earlierUnanswered: true }); });
    expect(result.current.failures.get(BAND)).toBe(`Couldn’t save that: Not this time.${saysSo ? " This try was not saved; the one before it may have been." : ""}`);
    await act(async () => { await result.current.change(arrival(), 1, { note: "Six players" }, TYPED); });
    expect(result.current.failures.get(BAND)).toBe("Couldn’t save that: Not this time.");
  });

  it("says of a removal refused as made from an older copy that the board had not read the newer one", async () => {
    api.list.mockResolvedValue([arrival()]);
    api.remove.mockRejectedValue(new ApiError(409, "Someone changed this arrival since you opened it. Read it again.", "STALE_ARRIVAL"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.remove(arrival()); });
    expect(result.current.failures.get(BAND)).toBe("Couldn’t remove that: it has changed since the board last read it, so it now shows as it stands.");
  });

  it("shows an arrival saved for the day at once, and takes one saved onto another day off it", async () => {
    api.list.mockResolvedValue([]);
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    const body = { bookingId: BOOKING, supplierName: "The Kelvin Reelers", category: null, arrivesAt: arrival().arrivesAt, leavesBy: null, entrance: null, contact: null, note: null };
    api.create.mockResolvedValueOnce(arrival());
    let made: AddOutcome | null = null;
    await act(async () => { made = await result.current.add(body, "00000000-0000-4000-8000-00000000ce01", TYPED); });
    // The add's key goes with it, so a resend is the same add on the server,
    // and the answer is the supplier as the server keeps them.
    expect(api.create).toHaveBeenCalledWith(VENUE, body, "00000000-0000-4000-8000-00000000ce01");
    expect(made).toEqual({ outcome: "saved", arrival: arrival() });
    expect(result.current.byBooking.get(BOOKING)?.map((item) => item.id)).toEqual([BAND]);
    // Moved to Friday: it leaves Saturday's board at once rather than at the next read.
    api.update.mockResolvedValueOnce(arrival({ arrivesAt: "2026-11-13T11:00:00.000Z", leavesBy: null, revision: 2 }));
    await act(async () => { await result.current.change(arrival(), 1, { arrivesAt: "2026-11-13T11:00:00.000Z", leavesBy: null }, TYPED); });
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
    await act(async () => { outcome = await result.current.change(arrival({ supplierName: "Govan Hire" }), 1, { note: "Two vans" }, TYPED); });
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
    await act(async () => { await result.current.change(arrival(), 1, { note: "Six players" }, TYPED); });
    expect(result.current.failures.get(BAND)).toBe("It reached us, but the answer could not be read. Save again to see where it stands: it goes in only once.");
    act(() => { result.current.sayAgainstBooking(BAND); });
    expect(result.current.failures.get(newArrivalKey(BOOKING))).toBe("For The Kelvin Reelers: It reached us, but the answer could not be read. Save again to see where it stands: it goes in only once.");
  });

  it("says a refusal beside its booking, naming the supplier, once the panel no longer draws them", async () => {
    api.list.mockResolvedValue([arrival()]);
    api.update.mockRejectedValue(new ApiError(409, "Someone changed this arrival since you opened it. Read it again.", "STALE_ARRIVAL"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.change(arrival(), 1, { note: "Six players" }, TYPED); });
    expect(result.current.failedAbout.get(BAND)).toBe(BOOKING);
    act(() => { result.current.sayAgainstBooking(BAND); });
    expect(result.current.failures.get(BAND)).toBeUndefined();
    expect(result.current.failedAbout.has(BAND)).toBe(false);
    expect(result.current.failures.get(newArrivalKey(BOOKING))).toBe("Couldn’t save that for The Kelvin Reelers: it has changed since you opened it.");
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
    await act(async () => { await result.current.change(crew, 1, { arrivesAt: moved.arrivesAt, leavesBy: null }, TYPED); });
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
    await act(async () => { await result.current.change(crew, 1, { note: "Use the lane" }, TYPED); });
    expect(result.current.ofBooking?.arrivals[0]?.note).toBe("Use the lane");
    await act(async () => { slow.resolve(ofIt([crew])); await slow.promise; });
    expect(result.current.ofBooking?.arrivals[0]?.note).toBe("Use the lane");
    await waitFor(() => { expect(api.listBooking).toHaveBeenCalledTimes(3); });
    expect(result.current.ofBooking?.arrivals[0]?.note).toBe("Use the lane");
  });

  it("reads nothing without a day, and says from its first drawing of a day that it is being read", async () => {
    const read = deferred<SupplierArrival[]>();
    api.list.mockReturnValue(read.promise);
    const said: (readonly [string, boolean])[] = [];
    const { result, rerender } = renderHook(({ range }: { range: typeof SAT | null }) => {
      const suppliers = useSupplierArrivals(range === null ? null : VENUE, range ?? SAT, true);
      said.push([suppliers.status, suppliers.reading]);
      return suppliers;
    }, { initialProps: { range: null } as { range: typeof SAT | null } });
    expect([...new Set(said.map(String))]).toEqual(["idle,false"]);
    expect(api.list).not.toHaveBeenCalled();
    said.length = 0;
    rerender({ range: SAT });
    expect([...new Set(said.map(String))]).toEqual(["loading,true"]);
    await act(async () => { read.resolve([]); await read.promise; });
    expect([result.current.status, result.current.reading]).toEqual(["ready", false]);
  });

  it("shows a supplier saved before the day's first read has come, and still when that read fails", async () => {
    const slow = deferred<SupplierArrival[]>();
    api.list.mockReturnValueOnce(slow.promise).mockRejectedValue(new ApiError(502, "No clear answer came back (error 502).", "HTTP_502"));
    api.create.mockResolvedValueOnce(arrival());
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    const body = { bookingId: BOOKING, supplierName: "The Kelvin Reelers", category: null, arrivesAt: arrival().arrivesAt, leavesBy: null, entrance: null, contact: null, note: null };
    await act(async () => { await result.current.add(body, "00000000-0000-4000-8000-00000000ce01", TYPED); });
    expect([result.current.status, result.current.arrivals.map((item) => item.id)]).toEqual(["loading", [BAND]]);
    // The read from before the save lands without them: it is dropped, and the one after it fails.
    await act(async () => { slow.resolve([]); await slow.promise; });
    await waitFor(() => { expect(result.current.status).toBe("failed"); });
    expect(result.current.arrivals.map((item) => item.id)).toEqual([BAND]);
  });

  it("says a read is on its way, while what it last knew stands", async () => {
    api.list.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
    await waitFor(() => { expect(result.current.status).toBe("failed"); });
    expect([result.current.reading, result.current.readAtMs]).toEqual([false, null]);
    const again = deferred<SupplierArrival[]>();
    api.list.mockReturnValueOnce(again.promise);
    act(() => { result.current.refresh(); });
    await waitFor(() => { expect(result.current.reading).toBe(true); });
    expect(result.current.status).toBe("failed");
    await act(async () => { again.resolve([arrival()]); await again.promise; });
    expect(result.current.status).toBe("ready");
    expect(result.current.reading).toBe(false);
  });

  it("says from when what it last read is: from when it was asked for, however slow the answer, through every failure since", async () => {
    const NOON = Date.parse("2026-11-14T12:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"], now: NOON });
    try {
      const slow = deferred<SupplierArrival[]>();
      api.list.mockReturnValueOnce(slow.promise).mockRejectedValueOnce(new Error("offline")).mockResolvedValue([arrival()]);
      const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true));
      await waitFor(() => { expect(api.list).toHaveBeenCalledTimes(1); });
      // A tap at the door in these forty seconds may not be in the answer.
      vi.setSystemTime(NOON + 40_000);
      await act(async () => { slow.resolve([arrival()]); await slow.promise; });
      expect([result.current.status, result.current.readAtMs]).toEqual(["ready", NOON]);
      vi.setSystemTime(NOON + 60_000);
      act(() => { result.current.refresh(); });
      await waitFor(() => { expect(result.current.status).toBe("failed"); });
      expect([result.current.readAtMs, result.current.arrivals.map((item) => item.id)]).toEqual([NOON, [BAND]]);
      vi.setSystemTime(NOON + 120_000);
      act(() => { result.current.refresh(); });
      await waitFor(() => { expect(result.current.status).toBe("ready"); });
      expect(result.current.readAtMs).toBe(NOON + 120_000);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------------------
// The board is left with a supplier half written, or with a Save or a tap still
// on its way: what was typed is there on coming back, for whoever typed it, and
// what could not be done is said over the page they went to.
// ---------------------------------------------------------------------------
describe("the board left and come back to", () => {
  const SLOT = { bookingId: BOOKING, title: "Dinner", startsAtMs: Date.parse("2026-11-14T18:00:00.000Z") } as DayBoardSlot;
  const FIONA: AuthUser = { id: "00000000-0000-4000-8000-0000000000f1", name: "Fiona", email: "fiona@example.test", role: "staff", platformRole: "none", venueId: VENUE };

  function Board({ venueId = VENUE }: { readonly venueId?: string }): ReactElement {
    const arrivals = useSupplierArrivals(venueId, SAT, true);
    const forms = useSupplierForms(venueId);
    const [taps] = useState<SupplierTaps>(() => new Map());
    return (
      <SuppliersSection slot={SLOT} arrivals={arrivals.byBooking.get(BOOKING) ?? []} boardDate="2026-11-14" dayBoundaryHour={4} boundary="known"
        timeZone="Europe/London" nowMs={Date.parse("2026-11-14T12:00:00.000Z")} today canPlan canMark actions={arrivals} forms={forms} taps={taps} />
    );
  }
  /** Whether the browser would ask before the page is reloaded or closed. */
  const asksBeforeReload = (): boolean => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const addForm = (): HTMLElement => screen.getByRole("form", { name: "Add a supplier" });
  const bandForm = (): HTMLElement => screen.getByRole("form", { name: "Change The Kelvin Reelers" });
  const note = (form: HTMLElement): HTMLTextAreaElement => within(form).getByLabelText<HTMLTextAreaElement>("Note");
  async function writeAdd(): Promise<void> {
    fireEvent.click(await screen.findByRole("button", { name: "Add a supplier" }));
    fireEvent.change(within(addForm()).getByLabelText("Supplier"), { target: { value: "Night porter" } });
    fireEvent.change(within(addForm()).getByLabelText("Arrives"), { target: { value: "22:00" } });
  }
  async function writeChange(): Promise<void> {
    fireEvent.click(await screen.findByRole("button", { name: "Change The Kelvin Reelers" }));
    fireEvent.change(note(bandForm()), { target: { value: "Six players" } });
  }
  function held<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (cause: unknown) => void } {
    let resolve: (value: T) => void = () => undefined;
    let reject: (cause: unknown) => void = () => undefined;
    const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject };
  }
  const settled = async (): Promise<void> => { await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); }); };
  const lost = (): ApiError => new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
  const said = (): readonly string[] => useToastStore.getState().toasts.map((toast) => toast.message);

  beforeEach(() => {
    api.list.mockResolvedValue([arrival()]);
    useAuthStore.getState().setUser(FIONA);
  });
  afterEach(() => {
    cleanup();
    forgetUnsentWords();
    useToastStore.setState({ toasts: [] });
    useAuthStore.getState().setUser(null);
  });

  it("keeps a supplier being added, for the person who typed them, and asks before a reload would take them", async () => {
    const first = render(<Board />);
    await writeAdd();
    first.unmount();
    expect(asksBeforeReload()).toBe(true);
    expect(unsentWordsNamed(FIONA.id)).toEqual(["a supplier's details"]);

    useAuthStore.getState().setUser({ ...FIONA, id: "00000000-0000-4000-8000-0000000000f2", name: "Graham" });
    const colleagues = render(<Board />);
    expect(await screen.findByRole("button", { name: "Add a supplier" })).toBeTruthy();
    expect(asksBeforeReload()).toBe(false);
    colleagues.unmount();

    useAuthStore.getState().setUser(FIONA);
    render(<Board />);
    expect(within(addForm()).getByLabelText<HTMLInputElement>("Supplier").value).toBe("Night porter");
    expect(within(addForm()).getByLabelText<HTMLInputElement>("Arrives").value).toBe("22:00");
    fireEvent.click(within(addForm()).getByRole("button", { name: "Cancel" }));
    expect(asksBeforeReload()).toBe(false);
  });

  it("keeps a change half written, and saves it from the copy it was opened on", async () => {
    const first = render(<Board />);
    await writeChange();
    first.unmount();
    api.list.mockResolvedValue([arrival({ revision: 2, entrance: "the Hutcheson Street door" })]);
    api.update.mockResolvedValue(arrival({ revision: 3, note: "Six players" }));
    render(<Board />);
    await waitFor(() => { expect(note(bandForm()).value).toBe("Six players"); });
    fireEvent.click(within(bandForm()).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(api.update.mock.calls[0]?.[2]).toMatchObject({ expectedRevision: 1, note: "Six players" }); });
  });

  it("sends a change once when Save is pressed twice before the board could show it", async () => {
    const sent = held<SupplierArrival>();
    api.update.mockReturnValue(sent.promise);
    render(<Board />);
    await writeChange();
    const form = bandForm();
    act(() => { fireEvent.submit(form); fireEvent.submit(form); });
    expect(api.update).toHaveBeenCalledTimes(1);
    sent.resolve(arrival({ revision: 2, note: "Six players" }));
    await settled();
    expect(screen.queryByRole("form", { name: "Change The Kelvin Reelers" })).toBeNull();
  });

  it("shows what a Save sent from the board before it did, though that board has gone", async () => {
    const sent = held<SupplierArrival>();
    api.update.mockReturnValue(sent.promise);
    const first = render(<Board />);
    await writeChange();
    fireEvent.click(within(bandForm()).getByRole("button", { name: "Save" }));
    first.unmount();
    render(<Board />);
    await settled();
    api.list.mockResolvedValue([arrival({ revision: 2, note: "Six players" })]);
    sent.resolve(arrival({ revision: 2, note: "Six players" }));
    await settled();
    expect(await screen.findByText(/Six players/u)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Change The Kelvin Reelers" })).toBeNull();
  });

  it("keeps one venue's forms from another's board", async () => {
    const first = render(<Board />);
    await writeAdd();
    first.unmount();
    render(<Board venueId="00000000-0000-4000-8000-000000000002" />);
    expect(await screen.findByRole("button", { name: "Add a supplier" })).toBeTruthy();
  });

  it("lets a form nothing was typed in go with the board, and never asks before a reload for it", async () => {
    const first = render(<Board />);
    fireEvent.click(await screen.findByRole("button", { name: "Change The Kelvin Reelers" }));
    expect(asksBeforeReload()).toBe(false);
    first.unmount();
    render(<Board />);
    // Opened again it is today's copy, not the one from before.
    expect(await screen.findByRole("button", { name: "Change The Kelvin Reelers" })).toBeTruthy();
  });

  it("says over the page that a change may not have gone through, and keeps what was typed", async () => {
    const answer = held<SupplierArrival>();
    api.update.mockReturnValueOnce(answer.promise);
    const first = render(<Board />);
    await writeChange();
    fireEvent.click(within(bandForm()).getByRole("button", { name: "Save" }));
    first.unmount();
    expect(asksBeforeReload()).toBe(true);
    answer.reject(lost());
    await settled();
    expect(useToastStore.getState().toasts).toEqual([expect.objectContaining({
      message: "That may not have gone through for The Kelvin Reelers: Network error — check your connection. Anything you typed is kept on the booking, on the Day Board.",
      stays: true, person: FIONA.id,
    })]);
    render(<Board />);
    await waitFor(() => { expect(note(bandForm()).value).toBe("Six players"); });
  });

  it("says that nobody can tell whether a change was saved, when no answer came and its supplier has left the board since", async () => {
    const answer = held<SupplierArrival>();
    api.update.mockReturnValueOnce(answer.promise);
    const first = render(<Board />);
    await writeChange();
    fireEvent.click(within(bandForm()).getByRole("button", { name: "Save" }));
    first.unmount();
    answer.reject(lost());
    await settled();
    api.list.mockResolvedValue([]);
    render(<Board />);
    expect(await screen.findByText("The Kelvin Reelers is no longer on the board. No answer came to say that the change was saved, so nobody can tell from here whether it was. Look for them on the booking’s other days before you make it again.")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Change The Kelvin Reelers" })).toBeNull();
    expect(screen.queryByText(/was not saved/u)).toBeNull();
  });

  it("says over the page why a supplier was not added, by their name, and adds them once when it is saved again", async () => {
    const answer = held<SupplierArrival>();
    api.create.mockReturnValueOnce(answer.promise);
    const first = render(<Board />);
    await writeAdd();
    fireEvent.click(within(addForm()).getByRole("button", { name: "Add" }));
    first.unmount();
    answer.reject(new ApiError(403, "Suppliers are the office's to add.", "FORBIDDEN"));
    await settled();
    expect(said()).toEqual(["Couldn’t add Night porter: Suppliers are the office's to add. Anything you typed is kept on the booking, on the Day Board."]);
    api.create.mockResolvedValueOnce(PORTER);
    render(<Board />);
    fireEvent.click(within(addForm()).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Add a supplier" })).toBeNull(); });
    expect(api.create.mock.calls[1]?.[2]).toBe(api.create.mock.calls[0]?.[2]);
    expect(asksBeforeReload()).toBe(false);
  });

  it("says over the page that a tap at the door did not go through, with nothing typed to speak of", async () => {
    const answer = held<SupplierArrival>();
    api.step.mockReturnValueOnce(answer.promise);
    const first = render(<Board />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark The Kelvin Reelers arrived" }));
    first.unmount();
    answer.reject(new ApiError(403, "The door is the floor's to mark.", "FORBIDDEN"));
    await settled();
    expect(said()).toEqual(["Couldn’t mark that for The Kelvin Reelers: The door is the floor's to mark."]);
  });

  it("says over the page why a tap failed when another day, or another booking, is shown by then, and keeps that day's own refusals", async () => {
    const answer = held<SupplierArrival>();
    api.step.mockReturnValueOnce(answer.promise);
    api.listBooking.mockResolvedValue(ofIt([]));
    const shown = { range: SAT, bookingId: BOOKING as string | null };
    const { result, rerender } = renderHook(({ range, bookingId }) => useSupplierArrivals(VENUE, range, true, { bookingId }), { initialProps: shown });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let outcome: Promise<ArrivalOutcome> | null = null;
    act(() => { outcome = result.current.step(arrival(), "arrived"); });
    rerender({ range: SUN, bookingId: BOOKING });
    api.step.mockRejectedValueOnce(new ApiError(403, "Not on Sunday.", "FORBIDDEN"));
    await act(async () => { await result.current.step(arrival({ id: "00000000-0000-4000-8000-0000000005a9" }), "arrived"); });
    expect(said()).toEqual([]);
    await act(async () => { answer.reject(new ApiError(403, "The door is the floor's to mark.", "FORBIDDEN")); await outcome; });
    expect(said()).toEqual(["Couldn’t mark that for The Kelvin Reelers: The door is the floor's to mark."]);
    expect([...result.current.failures.values()]).toEqual(["Couldn’t mark that: Not on Sunday."]);

    // The same day with the slot closed: said over the page, and there beside it when it is opened again.
    useToastStore.setState({ toasts: [] });
    rerender({ range: SUN, bookingId: null });
    api.step.mockRejectedValueOnce(new ApiError(403, "Not on Sunday.", "FORBIDDEN"));
    await act(async () => { await result.current.step(arrival(), "arrived"); });
    expect(said()).toEqual(["Couldn’t mark that for The Kelvin Reelers: Not on Sunday."]);
    expect(result.current.failures.get(BAND)).toBe("Couldn’t mark that: Not on Sunday.");
  });

  it("says nothing over the page of what was saved, and has let its form go", async () => {
    const answer = held<SupplierArrival>();
    api.update.mockReturnValueOnce(answer.promise);
    const first = render(<Board />);
    await writeChange();
    fireEvent.click(within(bandForm()).getByRole("button", { name: "Save" }));
    first.unmount();
    answer.resolve(arrival({ revision: 2, note: "Six players" }));
    await settled();
    expect(said()).toEqual([]);
    expect(asksBeforeReload()).toBe(false);
    render(<Board />);
    expect(await screen.findByRole("button", { name: "Change The Kelvin Reelers" })).toBeTruthy();
  });

  it.each([
    ["change", writeChange, bandForm, "Save"],
    ["add", writeAdd, addForm, "Add"],
  ] as const)("shows the %s still being saved when the board is opened again before its answer, and closes with it", async (kind, write, form, press) => {
    const answer = held<SupplierArrival>();
    (kind === "change" ? api.update : api.create).mockReturnValueOnce(answer.promise);
    const first = render(<Board />);
    await write();
    fireEvent.click(within(form()).getByRole("button", { name: press }));
    first.unmount();
    render(<Board />);
    await waitFor(() => { expect(form()).toBeTruthy(); });
    const again = within(form()).getByRole("button", { name: press });
    expect(again.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(again);
    expect(kind === "change" ? api.update : api.create).toHaveBeenCalledTimes(1);
    answer.resolve(kind === "change" ? arrival({ revision: 2, note: "Six players" }) : PORTER);
    await settled();
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("goes on with what is typed while an add is on its way as a change of them, and never says that they have left the board", async () => {
    const answer = held<SupplierArrival>();
    api.create.mockReturnValueOnce(answer.promise);
    render(<Board />);
    await writeAdd();
    fireEvent.click(within(addForm()).getByRole("button", { name: "Add" }));
    fireEvent.change(note(addForm()), { target: { value: "Keys at the desk" } });
    let lost = false;
    onEachDrawing(() => { if (screen.queryByRole("form") === null || screen.queryByText(/no longer on the board/u) !== null) lost = true; });
    answer.resolve(PORTER);
    const going = await screen.findByRole("form", { name: "Change Night porter" });
    expect(note(going).value).toBe("Keys at the desk");
    await settled();
    expect(lost).toBe(false);
    api.update.mockResolvedValueOnce({ ...PORTER, revision: 2, note: "Keys at the desk" });
    fireEvent.click(within(going).getByRole("button", { name: "Save" }));
    await settled();
    expect(api.update).toHaveBeenCalledWith(VENUE, PORTER.id, expect.objectContaining({ expectedRevision: 1, supplierName: "Night porter", note: "Keys at the desk" }));
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText("Keys at the desk")).toBeTruthy();
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["its form was cancelled since", new ApiError(403, "Changes are the office's to make.", "FORBIDDEN"), false,
      "Couldn’t save that for The Kelvin Reelers: Changes are the office's to make."],
    ["its booking is off the board, and its form with it", new ApiError(409, "This booking is no longer on the Day Board.", "BOOKING_NOT_ACTIVE"), true,
      "Couldn’t save that for The Kelvin Reelers: This booking is no longer on the Day Board."],
  ])("does not say that what was typed is kept on the booking when %s", async (_why, refusal, kept, words) => {
    api.update.mockRejectedValueOnce(refusal);
    const { result } = renderHook(() => useSupplierArrivals(VENUE, SAT, true, { bookingId: null }));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.change(arrival(), 1, { note: "Six players" }, { kept: () => kept, earlierUnanswered: false }); });
    expect(said()).toEqual([words]);
  });

  it("leaves alone a form opened since, when an earlier one's answer comes", async () => {
    const answer = held<SupplierArrival>();
    api.update.mockReturnValueOnce(answer.promise);
    const first = render(<Board />);
    await writeChange();
    fireEvent.click(within(bandForm()).getByRole("button", { name: "Save" }));
    first.unmount();
    const second = render(<Board />);
    await waitFor(() => { expect(bandForm()).toBeTruthy(); });
    fireEvent.click(within(bandForm()).getByRole("button", { name: "Cancel" }));
    await writeAdd();
    answer.resolve(arrival({ revision: 2, note: "Six players" }));
    await settled();
    expect(within(addForm()).getByLabelText<HTMLInputElement>("Supplier").value).toBe("Night porter");
    second.unmount();
    render(<Board />);
    expect(within(addForm()).getByLabelText<HTMLInputElement>("Supplier").value).toBe("Night porter");
  });
});

describe("useSupplierArrivals with the panel", () => {
  const SLOT = { bookingId: BOOKING, startsAtMs: Date.parse("2026-11-14T18:00:00.000Z") } as DayBoardSlot;

  function Panel(): ReactElement {
    const arrivals = useSupplierArrivals(VENUE, SAT, true);
    const forms = useSupplierForms(VENUE);
    const [taps] = useState<SupplierTaps>(() => new Map());
    return (
      <SuppliersSection slot={SLOT} arrivals={arrivals.byBooking.get(BOOKING) ?? []} boardDate="2026-11-14" dayBoundaryHour={4} boundary="known"
        timeZone="Europe/London" nowMs={Date.parse("2026-11-14T12:00:00.000Z")} today canPlan canMark={false} actions={arrivals} forms={forms} taps={taps} />
    );
  }

  it("sends a change from the copy the form opened on, and after a refusal has the colleague's change with what was typed", async () => {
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
    // Refused: the form keeps the note, takes the colleague's door, and says it is not saved yet.
    await waitFor(() => { expect(within(form).getByLabelText<HTMLInputElement>("Door").value).toBe("the Hutcheson Street door"); });
    expect(within(form).getByLabelText<HTMLTextAreaElement>("Note").value).toBe("Six players");
    expect(within(form).getByText("Not saved yet: this supplier was changed since you opened it. The form has those changes now, with what you typed: check it, then save again.")).toBeTruthy();
    expect(screen.queryByText("Couldn’t save that: it has changed since you opened it.")).toBeNull();
    // The next Save goes from the colleague's copy, and leaves their door as it is.
    api.update.mockResolvedValueOnce(arrival({ revision: 3, entrance: "the Hutcheson Street door", note: "Six players" }));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Change The Kelvin Reelers" })).toBeNull(); });
    expect(api.update.mock.calls[1]?.[2]).toMatchObject({ expectedRevision: 2, note: "Six players", entrance: "the Hutcheson Street door" });
  });

  it("takes down that a change is not saved yet when Save is pressed again, and leaves it down when that Save has no answer", async () => {
    api.list.mockResolvedValueOnce([arrival()]);
    api.list.mockResolvedValue([arrival({ revision: 2, entrance: "the Hutcheson Street door" })]);
    api.update.mockRejectedValueOnce(new ApiError(409, "Someone changed this arrival since you opened it. Read it again.", "STALE_ARRIVAL"));
    render(<Panel />);
    fireEvent.click(await screen.findByRole("button", { name: "Change The Kelvin Reelers" }));
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Six players" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText(/^Not saved yet:/u)).toBeTruthy();
    // Sent again, from the copy it has taken in: whether it is saved is that Save's to say.
    let lose: () => void = () => undefined;
    api.update.mockReturnValueOnce(new Promise((_, fail) => { lose = () => { fail(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")); }; }));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(api.update.mock.calls[1]?.[2]).toMatchObject({ expectedRevision: 2, note: "Six players" });
    expect(screen.queryByText(/^Not saved yet:/u)).toBeNull();
    act(() => { lose(); });
    expect(await screen.findByText("That may not have gone through: Network error — check your connection.")).toBeTruthy();
    await waitFor(() => { expect(within(form).getByRole("button", { name: "Save" }).getAttribute("aria-busy")).toBe("false"); });
    expect(within(form).getByLabelText<HTMLTextAreaElement>("Note").value).toBe("Six players");
    expect(screen.queryByText(/^Not saved yet:/u)).toBeNull();
  });

  it("closes a change whose Save had gone in after all, once the board has read it", async () => {
    api.list.mockResolvedValueOnce([arrival()]);
    api.list.mockResolvedValue([arrival({ revision: 2, note: "Six players" })]);
    api.update.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    render(<Panel />);
    fireEvent.click(await screen.findByRole("button", { name: "Change The Kelvin Reelers" }));
    const form = screen.getByRole("form", { name: "Change The Kelvin Reelers" });
    fireEvent.change(within(form).getByLabelText("Note"), { target: { value: "Six players" } });
    // The form and the sentence that takes its place change over in one drawing.
    const DONE = "Nothing left to save: The Kelvin Reelers stands as you typed it.";
    let wordless = false;
    onEachDrawing(() => { if (screen.queryByRole("form") === null && screen.queryByText(DONE) === null) wordless = true; });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.queryByRole("form", { name: "Change The Kelvin Reelers" })).toBeNull(); });
    expect(screen.getByText(DONE)).toBeTruthy();
    expect(wordless).toBe(false);
    expect(screen.getByText("Siobhan · Six players")).toBeTruthy();
    expect(screen.queryByText(/That may not have gone through/u)).toBeNull();
    expect(api.update).toHaveBeenCalledTimes(1);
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
