import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ObservationKind, RecordObservation, SlotObservation } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { enqueueEventDayObservation, listPendingEventDayOps } from "../../../../lib/event-day-offline-queue.js";
import type { RequestsLiveEvent } from "../../../../lib/requests-live.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { deviceStoreRows, emptyDeviceStores, failDeviceWrites, failStoreWrites } from "../../../../test/device-store.js";
import { KeptFacts } from "../../DayBoardKeptFacts.js";
import { useSlotObservations } from "../use-slot-observations.js";

// ---------------------------------------------------------------------------
// One tablet, two people in turn: a fact about a room is recorded under the
// person who saw it.
//
// The real queue runs over a stand-in device that keeps what it is given.
// Elaine taps with no connection and puts the tablet down; Graham signs in.
// His page sends nothing of hers, tells him that it waits, whose it is and
// what it says, and draws nothing of it as done. She signs in again, and it
// goes once, under its first key and time.
// ---------------------------------------------------------------------------

vi.mock("../../../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../../../test/device-store.js")).withDeviceStores(await importOriginal()));

const api = vi.hoisted(() => ({ listVenueObservations: vi.fn(), recordVenueObservation: vi.fn() }));
vi.mock("../../../../api/observations.js", () => api);
const live = vi.hoisted((): { listener: ((event: RequestsLiveEvent) => void) | null } => ({ listener: null }));
vi.mock("../../../../lib/requests-live.js", () => ({
  subscribeRequestsLive: (listener: (event: RequestsLiveEvent) => void) => {
    live.listener = listener;
    return () => { live.listener = null; };
  },
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const OTHER_VENUE = "00000000-0000-4000-8000-000000000002";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const KEY = "00000000-0000-4000-8000-00000000c001";
const ELAINE = "00000000-0000-4000-8000-0000000000e1";
const GRAHAM = "00000000-0000-4000-8000-0000000000e2";
const TAPPED_AT = "2026-10-10T18:52:00.000Z";
/** Half past eight that evening, by the venue's clock. */
const THAT_EVENING = Date.parse("2026-10-10T19:30:00.000Z");
const RANGE = { fromMs: Date.parse("2026-10-10T04:00:00.000Z"), toMs: Date.parse("2026-10-11T04:00:00.000Z") };
const DOORS_OPEN: RecordObservation = { bookingId: BOOKING, kind: "doors-open", observedAt: TAPPED_AT, idempotencyKey: KEY };

function signIn(id: string, name: string, venueId: string = VENUE): void {
  act(() => { useAuthStore.getState().setUser({ id, name, email: `${id}@example.com`, role: "hallkeeper", platformRole: "none", venueId }); });
}

function fact(kind: ObservationKind, observedAt: string, idempotencyKey: string = crypto.randomUUID()): SlotObservation {
  return {
    id: crypto.randomUUID(), venueId: VENUE, bookingId: BOOKING, spaceId: null, kind, observedAt, recordedAt: observedAt,
    actorUserId: GRAHAM, actorName: "Graham", actorRole: "hallkeeper", idempotencyKey,
  };
}

/** The Day Board of whoever is signed in, with the lines a room's slot has. */
function Board({ venueId = VENUE, nowMs = THAT_EVENING }: { readonly venueId?: string; readonly nowMs?: number }): React.ReactElement {
  const observations = useSlotObservations(venueId, RANGE, true, useAuthStore((store) => store.user?.name ?? ""));
  return (
    <div>
      <p data-testid="drawn">{observations.observations.map((row) => `${row.kind} ${row.actorName}`).join(", ")}</p>
      <p data-testid="pending">{observations.pendingCount}</p>
      <button type="button" onClick={() => { void observations.record(BOOKING, "doors-open"); }}>Doors open</button>
      <KeptFacts observations={observations} concerns={(bookingId) => bookingId === BOOKING} nowMs={nowMs} timeZone="Europe/London" />
    </div>
  );
}

const settle = (ms = 60): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });
const elaineTapped = (): Promise<void> => enqueueEventDayObservation(VENUE, DOORS_OPEN, { authorUserId: ELAINE, authorName: "Elaine", venueId: VENUE });
/** Everything that sends the queue without anybody's press. */
async function everyChance(): Promise<void> {
  act(() => { live.listener?.({ kind: "reconnected" }); });
  await settle();
  act(() => { window.dispatchEvent(new Event("online")); });
  await settle();
}

describe("a fact about a room waits for the person who saw it", () => {
  beforeEach(() => {
    api.listVenueObservations.mockReset().mockResolvedValue([]);
    api.recordVenueObservation.mockReset().mockImplementation((_venue: string, input: RecordObservation) => Promise.resolve(fact(input.kind, input.observedAt, input.idempotencyKey)));
  });
  afterEach(async () => {
    cleanup();
    act(() => { useAuthStore.getState().logout(); });
    await emptyDeviceStores();
  });

  it("keeps who tapped, and where, with a tap that could not be sent", async () => {
    signIn(ELAINE, "Elaine");
    api.recordVenueObservation.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    const { result } = renderHook(() => useSlotObservations(VENUE, RANGE, true, "Elaine"));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    await act(async () => { await result.current.record(BOOKING, "doors-open"); });
    expect(await listPendingEventDayOps()).toEqual([expect.objectContaining({ kind: "observation_record", authorUserId: ELAINE, authorName: "Elaine", venueId: VENUE })]);
    // Beside what is sent, never in it: a page of before this reads the row as its own.
    expect(Object.keys((await listPendingEventDayOps()).flatMap((op) => (op.kind === "observation_record" ? [op.input] : []))[0] ?? {}).sort())
      .toEqual(["bookingId", "idempotencyKey", "kind", "observedAt"]);
  });

  it("keeps the name of who tapped when somebody else is signed in by the time the send has failed", async () => {
    signIn(ELAINE, "Elaine");
    let fail: (cause: unknown) => void = () => undefined;
    api.recordVenueObservation.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    const { result } = renderHook(() => useSlotObservations(VENUE, RANGE, true, "Elaine"));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    let recorded: Promise<unknown> = Promise.resolve();
    act(() => { recorded = result.current.record(BOOKING, "doors-open"); });
    signIn(GRAHAM, "Graham");
    await act(async () => { fail(new ApiError(0, "Network error", "NETWORK_ERROR")); await recorded; });
    expect(await listPendingEventDayOps()).toEqual([expect.objectContaining({ authorUserId: ELAINE, authorName: "Elaine" })]);
  });

  it("sends nothing of Elaine's under Graham, tells him that it waits, and sends it once when she signs in again", async () => {
    await elaineTapped();
    signIn(GRAHAM, "Graham");
    render(<Board />);
    expect(await screen.findByText("Elaine recorded “Doors open” at 19:52 on this tablet. It is sent when Elaine signs in here. To have it on the board now, record it yourself.")).toBeTruthy();
    await everyChance();
    expect(api.recordVenueObservation).not.toHaveBeenCalled();
    // Not drawn as done for him, and not counted as his.
    expect(screen.getByTestId("drawn").textContent).toBe("");
    expect(screen.getByTestId("pending").textContent).toBe("0");
    // Tonight it is hers alone: he has no button to take it away.
    expect(within(screen.getByRole("group", { name: "“Doors open” by Elaine waits on this tablet" })).queryAllByRole("button")).toEqual([]);
    expect(await deviceStoreRows("omnitwin-event-day/ops-queue")).toHaveLength(1);

    signIn(ELAINE, "Elaine");
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    expect(api.recordVenueObservation.mock.calls).toEqual([[VENUE, DOORS_OPEN]]);
    expect(screen.queryByText(/on this tablet/u)).toBeNull();
  });

  it("sends nothing while nobody is signed in", async () => {
    await elaineTapped();
    render(<Board />);
    await everyChance();
    expect(api.recordVenueObservation).not.toHaveBeenCalled();
    expect(await listPendingEventDayOps()).toHaveLength(1);
  });

  it("asks who is signed in again before each tap of a replay", async () => {
    await elaineTapped();
    await enqueueEventDayObservation(VENUE, { ...DOORS_OPEN, kind: "live", idempotencyKey: "00000000-0000-4000-8000-00000000c002" }, { authorUserId: ELAINE, authorName: "Elaine", venueId: VENUE });
    // Graham signs in while Elaine's first tap is on its way.
    api.recordVenueObservation.mockImplementation((_venue: string, input: RecordObservation) => {
      useAuthStore.getState().setUser({ id: GRAHAM, name: "Graham", email: "g@example.com", role: "hallkeeper", platformRole: "none", venueId: VENUE });
      return Promise.resolve(fact(input.kind, input.observedAt, input.idempotencyKey));
    });
    signIn(ELAINE, "Elaine");
    render(<Board />);
    await waitFor(async () => { expect(await listPendingEventDayOps()).toHaveLength(1); });
    await everyChance();
    // The first was hers and has landed; the second still waits for her.
    expect(api.recordVenueObservation).toHaveBeenCalledTimes(1);
    expect((await listPendingEventDayOps()).map((op) => op.kind === "observation_record" && op.input.kind)).toEqual(["live"]);
  });

  it("shows another venue's person nothing of it", async () => {
    await elaineTapped();
    signIn(GRAHAM, "Graham", OTHER_VENUE);
    render(<Board venueId={OTHER_VENUE} />);
    await everyChance();
    expect(screen.queryByText(/Elaine|Doors open”/u)).toBeNull();
    expect(api.recordVenueObservation).not.toHaveBeenCalled();
    expect(await listPendingEventDayOps()).toHaveLength(1);
  });

  it("lets Graham record the same himself, and then hers adds nothing and goes without a word", async () => {
    await elaineTapped();
    signIn(GRAHAM, "Graham");
    render(<Board />);
    await screen.findByText(/^Elaine recorded/u);
    api.listVenueObservations.mockResolvedValue([fact("doors-open", "2026-10-10T19:10:00.000Z")]);
    fireEvent.click(screen.getByRole("button", { name: "Doors open" }));
    act(() => { live.listener?.({ kind: "observation", venueId: VENUE, bookingId: BOOKING }); });
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    await waitFor(() => { expect(screen.queryByText(/^Elaine recorded/u)).toBeNull(); });
    expect(api.recordVenueObservation).toHaveBeenCalledTimes(1);
    expect((api.recordVenueObservation.mock.calls[0]?.[1] as RecordObservation).idempotencyKey).not.toBe(KEY);
  });

  it("keeps hers while the board says something else since", async () => {
    await elaineTapped();
    signIn(GRAHAM, "Graham");
    api.listVenueObservations.mockResolvedValue([fact("set", "2026-10-10T17:00:00.000Z"), fact("live", "2026-10-10T19:10:00.000Z")]);
    render(<Board />);
    await screen.findByText(/^Elaine recorded/u);
    await settle();
    expect(await listPendingEventDayOps()).toHaveLength(1);
  });

  it("asks before a tap with nobody's name goes, and sends it under Graham's when he says so", async () => {
    // As a page of before names were kept wrote it.
    await enqueueEventDayObservation(VENUE, DOORS_OPEN);
    signIn(GRAHAM, "Graham");
    render(<Board />);
    expect(await screen.findByText("Saved on this tablet, and nobody’s name is with it: “Doors open”, recorded at 19:52. Send it under your name if you know that it was so, or remove it.")).toBeTruthy();
    await everyChance();
    expect(api.recordVenueObservation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send it under my name: “Doors open”" }));
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    // The same fact, with its first key and time.
    expect(api.recordVenueObservation.mock.calls).toEqual([[VENUE, DOORS_OPEN]]);
    expect(await screen.findByText("Your name is with it. It is sent when the connection allows; if it is not accepted, this page says so.")).toBeTruthy();
  });

  it("removes a tap with nobody's name only after asking in its place", async () => {
    await enqueueEventDayObservation(VENUE, DOORS_OPEN);
    signIn(GRAHAM, "Graham");
    render(<Board />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove it: “Doors open”" }));
    expect(screen.getByText("Remove the “Doors open”, recorded at 19:52, from this tablet? It was never sent, and it cannot be brought back.")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Keep it");
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(await listPendingEventDayOps()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Remove it: “Doors open”" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove it" }));
    expect(await screen.findByText("Removed from this tablet.")).toBeTruthy();
    expect(await listPendingEventDayOps()).toEqual([]);
    expect(api.recordVenueObservation).not.toHaveBeenCalled();
  });

  it("says that a tap could not be removed when the device refuses", async () => {
    await enqueueEventDayObservation(VENUE, DOORS_OPEN);
    signIn(GRAHAM, "Graham");
    render(<Board />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove it: “Doors open”" }));
    failDeviceWrites(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove it" }));
    expect(await screen.findByText("It could not be removed from this tablet. Try again.")).toBeTruthy();
    failDeviceWrites(false);
    expect(await listPendingEventDayOps()).toHaveLength(1);
  });

  it("lets a colleague's tap more than a day old be removed, naming whose and what, and never by itself", async () => {
    await elaineTapped();
    signIn(GRAHAM, "Graham");
    render(<Board nowMs={THAT_EVENING + 26 * 3_600_000} />);
    const line = await screen.findByRole("group", { name: "“Doors open” by Elaine waits on this tablet" });
    expect(line.textContent).toContain("Elaine recorded “Doors open” yesterday at 19:52 on this tablet.");
    await everyChance();
    expect(await listPendingEventDayOps()).toHaveLength(1);
    fireEvent.click(within(line).getByRole("button", { name: /^Remove it/u }));
    expect(within(line).getByText("Remove Elaine’s “Doors open”, recorded yesterday at 19:52, from this tablet? It was never sent, and it cannot be brought back.")).toBeTruthy();
    fireEvent.click(within(line).getByRole("button", { name: "Remove it" }));
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    expect(api.recordVenueObservation).not.toHaveBeenCalled();
  });

  it("says a colleague, and never an address, for an account with no name", async () => {
    await enqueueEventDayObservation(VENUE, DOORS_OPEN, { authorUserId: ELAINE, venueId: VENUE });
    signIn(GRAHAM, "Graham");
    render(<Board />);
    expect(await screen.findByText("A colleague recorded “Doors open” at 19:52 on this tablet. It is sent when they sign in here. To have it on the board now, record it yourself.")).toBeTruthy();
  });

  it("sets a tap the server refuses aside, names it to its author alone, and lets it be discarded", async () => {
    await elaineTapped();
    api.recordVenueObservation.mockRejectedValue(new ApiError(404, "Booking not found", "NOT_FOUND"));
    signIn(ELAINE, "Elaine");
    render(<Board />);
    expect(await screen.findByText("“Doors open”, seen at 19:52, was not accepted by the server. It is not recorded, and stays on this device until it is discarded.")).toBeTruthy();
    expect(await listPendingEventDayOps()).toEqual([]);
    signIn(GRAHAM, "Graham");
    await settle();
    expect(screen.queryByText(/was not accepted/u)).toBeNull();
    signIn(ELAINE, "Elaine");
    fireEvent.click(await screen.findByRole("button", { name: /^Discard/u }));
    await waitFor(() => { expect(screen.queryByText(/was not accepted/u)).toBeNull(); });
    expect(await deviceStoreRows("omnitwin-day-board-refused/refused")).toEqual([]);
  });

  it("keeps a tap for its author when the refusal comes after somebody else has signed in", async () => {
    await elaineTapped();
    let refuse: (cause: unknown) => void = () => undefined;
    api.recordVenueObservation.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    signIn(ELAINE, "Elaine");
    render(<Board />);
    await waitFor(() => { expect(api.recordVenueObservation).toHaveBeenCalledTimes(1); });
    signIn(GRAHAM, "Graham");
    act(() => { refuse(new ApiError(404, "Booking not found", "NOT_FOUND")); });
    await settle();
    // It may have been about him: hers waits, and is not said to be refused.
    expect(await listPendingEventDayOps()).toEqual([expect.objectContaining({ authorUserId: ELAINE })]);
    expect(await deviceStoreRows("omnitwin-day-board-refused/refused")).toEqual([]);
    signIn(ELAINE, "Elaine");
    await waitFor(() => { expect(api.recordVenueObservation).toHaveBeenCalledTimes(2); });
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
  });

  it("leaves a refused tap queued when the device cannot set it aside", async () => {
    await elaineTapped();
    api.recordVenueObservation.mockRejectedValue(new ApiError(404, "Booking not found", "NOT_FOUND"));
    failStoreWrites("omnitwin-day-board-refused/refused", true);
    signIn(ELAINE, "Elaine");
    render(<Board />);
    await waitFor(() => { expect(api.recordVenueObservation).toHaveBeenCalled(); });
    await settle();
    expect(await listPendingEventDayOps()).toHaveLength(1);
  });
});
