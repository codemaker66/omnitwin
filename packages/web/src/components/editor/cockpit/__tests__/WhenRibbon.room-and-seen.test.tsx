import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TransitionBookingSchema, UpdateBookingSchema, type CalendarResponse, type EventPhase } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { WhenRibbon } from "../WhenRibbon.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { registerEscapeLayer, registerKeyBindings } from "../../../../lib/planner-keys.js";
import { apiDefaultPhases } from "./event-phase-fixtures.js";

// ---------------------------------------------------------------------------
// The When ribbon changes only the booking of the plan's own room, and every
// write it makes to that booking says what the person saw.
//
// A plan is opened on one room. An event can hold bookings in several rooms,
// and the calendar lists them by start: the bar shows the event's booking in
// the plan's room and no other, so a move made on the Grand Hall's plan never
// lands on the Saloon's booking.
//
// A move, an Undo and a confirmation each send where the bar showed the
// booking (its hours and room), the event and its standing. The Diary judges
// the write against that under the booking's lock and refuses it, changing
// nothing, when someone has changed one of them since
// (BOOKING_CHANGED_SINCE_SEEN). The ribbon then says what changed and what the
// person can do, sends nothing more, and reads the Diary again, so the bar
// shows the booking as it now stands.
//
// A refusal asks nothing, so it takes no key: it is said, the question it
// answers is no longer in the spoken line, and the keys stay in the ribbon.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const HALL_BOOKING = "00000000-0000-4000-8000-0000000000b1";
const SALOON_BOOKING = "00000000-0000-4000-8000-0000000000b2";
const MIN = 60_000;
// 2026-09-16 17:30Z is 18:30 in Glasgow (BST).
const EVENING = Date.parse("2026-09-16T17:30:00.000Z");
const atEvening = (minutes: number): string => new Date(EVENING + minutes * MIN).toISOString();

const {
  getCalendarMock,
  bookingWriteMock,
  transitionBookingMock,
  estimatePriceMock,
  moveMock,
  getPhaseGraphMock,
  linked,
  live,
} = vi.hoisted(() => ({
  getCalendarMock: vi.fn(),
  /** The booking's own write (a move or an Undo), whichever name the ribbon calls it by. */
  bookingWriteMock: vi.fn(),
  transitionBookingMock: vi.fn(),
  estimatePriceMock: vi.fn(),
  moveMock: vi.fn(),
  getPhaseGraphMock: vi.fn(),
  linked: { phases: [] as readonly EventPhase[] },
  /** What the Diary's live channel calls when someone changes a booking. */
  live: { refetch: null as (() => void) | null },
}));

vi.mock("../../../../api/events.js", () => ({
  moveEventPhases: moveMock,
  getEventPhaseGraph: getPhaseGraphMock,
}));

vi.mock("../../../../api/diary.js", () => ({
  getCalendar: getCalendarMock,
  moveBooking: bookingWriteMock,
  updateBookingAsSeen: bookingWriteMock,
  transitionBooking: transitionBookingMock,
}));

vi.mock("../../../../api/pricing.js", () => ({
  estimatePrice: estimatePriceMock,
}));

vi.mock("../../../../hooks/use-linked-event.js", () => ({
  useLinkedEvent: () => ({
    status: "loaded",
    eventName: "Chamber dinner",
    graph: {
      event: {
        id: EVENT,
        venueId: VENUE,
        name: "Chamber dinner",
        startsAt: atEvening(0),
        endsAt: atEvening(300),
        guestCount: 80,
      },
      phases: linked.phases,
    },
  }),
}));

vi.mock("../../../../pages/diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: (_enabled: boolean, onChange: () => void) => {
    live.refetch = onChange;
    return { connected: true, presence: [] };
  },
}));

type Kind = "hold" | "ink";

/** A booking of the event as GET /calendar lists it: minutes after 18:30. */
function entry(id: string, room: string, title: string, startMinutes: number, endMinutes: number, kind: Kind = "hold"): CalendarResponse["entries"][number] {
  return {
    entryType: "booking",
    id,
    spaceId: room,
    kind,
    status: "active",
    state: kind,
    title,
    eventType: "dinner",
    startsAt: atEvening(startMinutes),
    endsAt: atEvening(endMinutes),
    rank: kind === "hold" ? 1 : null,
    jointFlag: false,
    decisionAt: null,
    ownerUserId: null,
    nextAction: null,
    nextActionDueAt: null,
    eventId: EVENT,
    seriesId: null,
  } as CalendarResponse["entries"][number];
}

const hallAt = (startMinutes: number, endMinutes: number, kind: Kind = "hold", room = HALL): CalendarResponse["entries"][number] =>
  entry(HALL_BOOKING, room, "Hall dinner", startMinutes, endMinutes, kind);
const saloonAt = (startMinutes: number, endMinutes: number): CalendarResponse["entries"][number] =>
  entry(SALOON_BOOKING, SALOON, "Saloon reception", startMinutes, endMinutes);

/** The calendar as the Diary holds it now; every read answers for the range it was asked. */
let entries: CalendarResponse["entries"] = [];

function calendarFor(from: string, to: string): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from, to },
    rooms: [
      { id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries,
    conflicts: {
      conflicts: [],
      checks: {
        inkDoubleBook: { status: "checked" },
        holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      },
    },
    turnaroundRules: [{ spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true }],
  };
}

/** The booking as the API answers it in a refusal: the fields the ribbon reads, and the rest as stored. */
function bookingRow(room: string, startMinutes: number, endMinutes: number, kind: Kind = "hold"): Record<string, unknown> {
  return {
    id: HALL_BOOKING, venueId: VENUE, spaceId: room, eventId: EVENT, kind, status: "active", state: kind,
    title: "Hall dinner", eventType: "dinner", startsAt: atEvening(startMinutes), endsAt: atEvening(endMinutes),
    rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null,
    nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId: null,
    createdAt: atEvening(-1440), updatedAt: atEvening(-60),
  };
}

/** The Diary's refusal of a write made on a booking someone has changed since. */
function changedSince(fields: readonly string[], booking: Record<string, unknown>): ApiError {
  return new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.",
    "BOOKING_CHANGED_SINCE_SEEN", { fields, booking });
}

/** What the person saw of the Grand Hall's booking, as the ribbon sends it. */
function seenAt(startMinutes: number, endMinutes: number, state: Kind = "hold"): Record<string, unknown> {
  return { state, spaceId: HALL, eventId: EVENT, startsAt: atEvening(startMinutes), endsAt: atEvening(endMinutes) };
}

function renderRibbon(): void {
  render(
    <MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}>
      <WhenRibbon />
    </MemoryRouter>,
  );
}

const alertText = (): string | null => screen.queryByRole("alert")?.textContent ?? null;
const bar = (): string => screen.getByTestId("when-ribbon-ingot").getAttribute("aria-label") ?? "";
/** The ribbon's polite spoken line: an hour held, a question with its choices. */
const spokenLine = (): string => document.querySelector(".when-ribbon__sr")?.textContent ?? "";
const focused = (): Element => document.activeElement ?? document.body;

/** The room's own keys, as the planner answers them: M, an arrow (it nudges the
 *  selected furniture), and Escape, which steps back whatever the room has open. */
function roomKeys(): { readonly ran: { m: number; arrow: number; escape: number }; readonly unbind: () => void } {
  const ran = { m: 0, arrow: 0, escape: 0 };
  const unbindKeys = registerKeyBindings([
    { keys: [{ code: "KeyM" }], run: () => { ran.m += 1; } },
    { keys: [{ code: "ArrowRight" }], run: () => { ran.arrow += 1; } },
  ]);
  const unbindLayer = registerEscapeLayer({ kind: "selection", isOpen: () => true, escape: () => { ran.escape += 1; } });
  return { ran, unbind: () => { unbindKeys(); unbindLayer(); } };
}

/** Until the ribbon has finished writing and reading. */
async function untilQuiet(): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByText("Saving event times…")).toBeNull();
    expect(screen.queryByText("Refreshing event times…")).toBeNull();
  });
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settleWith) => { resolve = settleWith; });
  return { promise, resolve };
}

beforeEach(() => {
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000ff",
    email: "staff@venue.example.test",
    role: "staff",
    platformRole: "none",
    venueId: VENUE,
    name: "Test User",
  });
  // The plan open in the planner is the Grand Hall's.
  useEditorStore.setState({ venueId: VENUE, spaceId: HALL });
  linked.phases = apiDefaultPhases(EVENT);
  entries = [];
  getCalendarMock.mockReset();
  getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => Promise.resolve(calendarFor(from, to)));
  bookingWriteMock.mockReset();
  transitionBookingMock.mockReset();
  moveMock.mockReset();
  getPhaseGraphMock.mockReset();
  getPhaseGraphMock.mockImplementation(() => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }));
  estimatePriceMock.mockResolvedValue({ lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useEditorStore.setState({ venueId: null, spaceId: null });
  useAuthStore.getState().logout();
});

describe("the When ribbon shows and changes only the booking of the plan's own room", () => {
  it("a Grand Hall plan of an event that also books the Saloon shows the Grand Hall's booking, though the Saloon's starts first, and a move changes that booking alone", async () => {
    // The calendar lists by start: the Saloon's booking comes first.
    entries = [saloonAt(0, 300), hallAt(15, 315)];
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    expect(bar()).toMatch(/^Hall dinner, 18:45 – 23:45/u);
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bookingWriteMock.mock.calls.map((call: unknown[]) => call[0])).toEqual([HALL_BOOKING]);
    expect((bookingWriteMock.mock.calls[0]?.[1] as Record<string, unknown>)["startsAt"]).toBe(atEvening(30));
  });

  it("a Grand Hall plan of an event booked only in the Saloon offers no bar, no confirmation and no write, and says the event is booked in another room", async () => {
    entries = [saloonAt(0, 300)];
    renderRibbon();
    await waitFor(() => {
      expect(screen.queryByRole("note")?.textContent ?? "").toContain("This event is booked in the Diary, but not in this room — times live in the Diary.");
    });
    expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
    expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull();
    expect(screen.getByText("Open the Diary")).toBeTruthy();
    expect(bookingWriteMock).not.toHaveBeenCalled();
    expect(transitionBookingMock).not.toHaveBeenCalled();
  });

  it("when the plan's room changes, the bar shows that room's booking at once, never the other room's held, and nothing is searched wider", async () => {
    entries = [hallAt(0, 300), saloonAt(60, 360)];
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    act(() => { useEditorStore.setState({ spaceId: SALOON }); });
    expect(bar()).toMatch(/^Saloon reception, 19:30/u);
    await untilQuiet();
    expect(bar()).toMatch(/^Saloon reception, 19:30/u);
    const days = getCalendarMock.mock.calls.map((call: unknown[]) => Math.round((Date.parse(String(call[2])) - Date.parse(String(call[1]))) / (24 * 60 * MIN)));
    expect(days.every((span) => span === 14)).toBe(true);
  });

  it("a booking that leaves the plan's room and comes back to the very place it stood has its phases read again: they may have changed while it was away", async () => {
    // The guests' arrival and the clear-down timed in the Grand Hall: minutes after 18:30.
    const timed = (clearDown: readonly [number, number]): EventPhase[] => apiDefaultPhases(EVENT).map((phase) => {
      if (phase.templateKey === "arrival") return { ...phase, spaceId: HALL, startsAt: atEvening(45), durationMinutes: 45 };
      if (phase.templateKey === "breakdown") return { ...phase, spaceId: HALL, startsAt: atEvening(clearDown[0]), durationMinutes: clearDown[1] };
      return phase;
    });
    let stored = timed([255, 45]);
    linked.phases = stored;
    getPhaseGraphMock.mockImplementation(() => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: stored }));
    entries = [hallAt(0, 300)];
    renderRibbon();
    await screen.findByTestId("when-ribbon-grip-doors");
    const legend = (): string => screen.getByTestId("when-ribbon-legend").textContent ?? "";
    expect(legend()).toContain("Clear-down 22:45");
    // A colleague moves the booking to the Saloon: the Grand Hall's plan no longer holds it.
    entries = [hallAt(0, 300, "hold", SALOON)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("not in this room"); });
    await untilQuiet();
    // While it was away its clear-down was changed; it comes back to the very place it stood.
    stored = timed([225, 75]);
    const reads = getPhaseGraphMock.mock.calls.length;
    entries = [hallAt(0, 300)];
    act(() => { live.refetch?.(); });
    await screen.findByTestId("when-ribbon-grip-doors");
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(reads); });
    await untilQuiet();
    expect(legend()).toContain("Clear-down 22:15");
  });

  it("an event with no booking in any room still says it is not in the Diary yet", async () => {
    renderRibbon();
    await waitFor(() => {
      expect(screen.queryByRole("note")?.textContent ?? "").toContain("This plan isn't in the Diary yet — times live in the Diary.");
    });
    expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
  });
});

describe("every write the When ribbon makes to the booking says what the person saw", () => {
  it("a move sends the hours and room the bar showed, the event and its standing, in a request the API's own rule accepts", async () => {
    entries = [hallAt(0, 300)];
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bookingWriteMock).toHaveBeenCalledWith(HALL_BOOKING, {
      startsAt: atEvening(15),
      endsAt: atEvening(315),
      seen: seenAt(0, 300),
    }, { restTimeoutMs: 10_000 });
    expect(UpdateBookingSchema.safeParse(bookingWriteMock.mock.calls[0]?.[1]).success).toBe(true);
  });

  it("a move refused because someone moved the booking since replaces nothing of theirs: it says so, sends nothing more, offers no Undo, and the bar goes where they put it", async () => {
    entries = [hallAt(0, 300)];
    bookingWriteMock.mockImplementation(() => {
      // A colleague moved it an hour later in the Diary before this move reached it.
      entries = [hallAt(60, 360)];
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360)));
    });
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => {
      expect(alertText()).toBe("This booking has been moved since you last saw it, so nothing was changed. The ribbon now shows where it stands: move it again from there if it still needs to change.");
    });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u);
    expect(alertText()).toBe("This booking has been moved since you last saw it, so nothing was changed. The ribbon now shows where it stands: move it again from there if it still needs to change.");
    expect(screen.queryByText("Undo")).toBeNull();
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("a move refused because someone confirmed the booking since says so, and the next move asks first", async () => {
    entries = [hallAt(0, 300)];
    bookingWriteMock.mockImplementation(() => {
      entries = [hallAt(0, 300, "ink")];
      return Promise.reject(changedSince(["state"], bookingRow(HALL, 0, 300, "ink")));
    });
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => {
      expect(alertText()).toBe("This booking has been confirmed since you last saw it, so nothing was changed. Move it again if it still needs to change: you will be asked first.");
    });
    await untilQuiet();
    expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    expect((await screen.findByTestId("when-ribbon-confirm")).textContent).toContain("Move the confirmed booking to");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("a move refused because someone moved the booking to another room says so, and the Grand Hall's plan no longer offers it", async () => {
    entries = [hallAt(0, 300)];
    const reread = deferred<CalendarResponse>();
    let refused = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (refused ? reread.promise : Promise.resolve(calendarFor(from, to))));
    bookingWriteMock.mockImplementation(() => {
      refused = true;
      return Promise.reject(changedSince(["spaceId"], bookingRow(SALOON, 0, 300)));
    });
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => {
      expect(alertText()).toBe("This booking has been moved to another room since you last saw it, so nothing was changed. The Diary shows where it stands.");
    });
    // The read after the refusal shows the booking in the Saloon.
    entries = [hallAt(0, 300, "hold", SALOON)];
    refused = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { reread.resolve(calendarFor(String(range[1]), String(range[2]))); await reread.promise; });
    await waitFor(() => {
      expect(screen.queryByRole("note")?.textContent ?? "").toContain("This event is booked in the Diary, but not in this room");
    });
    expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("Undo sends where the move put the booking as what was seen, and refused because someone moved it since, puts nothing back over their move", async () => {
    entries = [hallAt(0, 300)];
    let writes = 0;
    bookingWriteMock.mockImplementation(() => {
      writes += 1;
      if (writes === 1) {
        entries = [hallAt(15, 315)];
        return Promise.resolve({});
      }
      // A colleague has moved it to 20:30 since this planner last read it.
      entries = [hallAt(120, 420)];
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 120, 420)));
    });
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    await untilQuiet();
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(bookingWriteMock.mock.calls[1]?.slice(0, 2)).toEqual([HALL_BOOKING, {
      startsAt: atEvening(0),
      endsAt: atEvening(300),
      seen: seenAt(15, 315),
    }]);
    expect(UpdateBookingSchema.safeParse(bookingWriteMock.mock.calls[1]?.[1]).success).toBe(true);
    await waitFor(() => {
      expect(alertText()).toBe("This booking has been moved since you last saw it, so nothing was changed. The ribbon now shows where it stands: move it again from there if it still needs to change.");
    });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 20:30 – 01:30/u);
    expect(screen.queryByText("Undo")).toBeNull();
    expect(bookingWriteMock).toHaveBeenCalledTimes(2);
  });

  it("a confirmation sends the standing, room, event and hours it was asked on, and refused because the booking was moved since, says so and offers it again where it now stands", async () => {
    entries = [hallAt(0, 300)];
    transitionBookingMock.mockImplementation(() => {
      entries = [hallAt(60, 360)];
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360)));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledTimes(1); });
    expect(transitionBookingMock).toHaveBeenCalledWith(HALL_BOOKING, "ink", undefined, undefined, undefined, seenAt(0, 300));
    const seenSent: unknown = transitionBookingMock.mock.calls[0]?.[5];
    expect(TransitionBookingSchema.safeParse({ toState: "ink", seen: seenSent }).success).toBe(true);
    await waitFor(() => {
      expect(alertText()).toBe("This booking has been moved since you last saw it, so it was not confirmed. The ribbon now shows where it stands: confirm it there if that time is right.");
    });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u);
    expect(screen.getByTestId("when-ribbon-confirm-hold")).toBeTruthy();
    expect(transitionBookingMock).toHaveBeenCalledTimes(1);
  });

  it("a move made after this planner's own confirmation was answered, before the calendar has told it, says it saw the booking confirmed", async () => {
    entries = [hallAt(0, 300)];
    transitionBookingMock.mockResolvedValue({
      booking: { id: HALL_BOOKING, spaceId: HALL, kind: "ink", state: "ink", startsAt: atEvening(0), endsAt: atEvening(300) },
      promotedToFirst: [],
    });
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    // Every read after the confirmation is slow: the calendar has not told it yet.
    getCalendarMock.mockImplementation(() => new Promise<CalendarResponse>(() => undefined));
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(document.querySelector(".when-ribbon__notice")?.textContent).toBe("Confirmed 18:30 – 23:30."); });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    fireEvent.click(await screen.findByText("Move it"));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect((bookingWriteMock.mock.calls[0]?.[1] as Record<string, unknown>)["seen"]).toEqual(seenAt(0, 300, "ink"));
  });

  it("a move made while this planner's own confirmation is untold names the hours, room and event it saw, and nothing of a standing it cannot know", async () => {
    entries = [hallAt(0, 300)];
    transitionBookingMock.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    // The reads that would tell the confirmation are slow.
    getCalendarMock.mockImplementation(() => new Promise<CalendarResponse>(() => undefined));
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    fireEvent.click(await screen.findByText("Move it"));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    const sent = bookingWriteMock.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(sent["seen"]).toEqual({ spaceId: HALL, eventId: EVENT, startsAt: atEvening(0), endsAt: atEvening(300) });
    expect(UpdateBookingSchema.safeParse(sent).success).toBe(true);
  });

  it("a confirmation refused because someone confirmed the booking since says there is nothing more to confirm", async () => {
    entries = [hallAt(0, 300)];
    transitionBookingMock.mockImplementation(() => {
      entries = [hallAt(0, 300, "ink")];
      return Promise.reject(changedSince(["state"], bookingRow(HALL, 0, 300, "ink")));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    const notice = (): string | null => document.querySelector(".when-ribbon__notice")?.textContent ?? null;
    await waitFor(() => {
      expect(notice()).toBe("This booking has been confirmed since you last saw it, so there is nothing more to confirm.");
    });
    await untilQuiet();
    expect(notice()).toBe("This booking has been confirmed since you last saw it, so there is nothing more to confirm.");
    expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull();
    expect(alertText()).toBeNull();
    expect(transitionBookingMock).toHaveBeenCalledTimes(1);
  });
});

describe("a refusal over a change made since keeps the ribbon's rules for the keys and for what is said", () => {
  it("a confirmed booking's move answered \"Move it\" from the keys and refused: the keys go back to the bar, the question is no longer spoken, the room has its keys and its Escape, and the next move asks from where the booking now stands", async () => {
    entries = [hallAt(0, 300, "ink")];
    bookingWriteMock.mockImplementation(() => {
      entries = [hallAt(60, 360, "ink")];
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360, "ink")));
    });
    const room = roomKeys();
    try {
      renderRibbon();
      const ingot = await screen.findByTestId("when-ribbon-ingot");
      await untilQuiet();
      act(() => { ingot.focus(); });
      fireEvent.keyDown(ingot, { key: "ArrowRight", code: "ArrowRight" });
      fireEvent.keyDown(ingot, { key: "Enter", code: "Enter" });
      expect(spokenLine()).toBe("Move the confirmed booking to 18:45 – 23:45? Move it, or Leave it.");
      fireEvent.click(screen.getByRole("button", { name: "Move it" }), { detail: 0 });
      await waitFor(() => { expect(alertText()).toContain("This booking has been moved since you last saw it, so nothing was changed."); });
      await untilQuiet();
      // The refusal is said by its own line and has nothing to press: the keys are on the bar, and the question is unsaid.
      expect(focused()).toBe(screen.getByTestId("when-ribbon-ingot"));
      expect(spokenLine()).toBe("");
      // No question stands: the room's key runs, and Escape is the room's and leaves the sentence.
      fireEvent.keyDown(focused(), { key: "m", code: "KeyM" });
      fireEvent.keyDown(focused(), { key: "Escape", code: "Escape" });
      expect(room.ran).toEqual({ m: 1, arrow: 0, escape: 1 });
      expect(alertText()).toContain("This booking has been moved since you last saw it");
      // Moved again from where it now stands, it asks by the same rules, and Escape answers no.
      fireEvent.keyDown(focused(), { key: "ArrowRight", code: "ArrowRight" });
      fireEvent.keyDown(focused(), { key: "Enter", code: "Enter" });
      expect(spokenLine()).toBe("Move the confirmed booking to 19:45 – 00:45? Move it, or Leave it.");
      expect(focused()).toBe(screen.getByRole("button", { name: "Move it" }));
      fireEvent.keyDown(focused(), { key: "Escape", code: "Escape" });
      expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
      expect(focused()).toBe(screen.getByTestId("when-ribbon-ingot"));
      expect(room.ran.escape).toBe(1);
      expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    } finally {
      room.unbind();
    }
  });

  it("a confirmation answered \"Confirm it\" from the keys and refused, the booking where it stood: asked again, the same question is said again with its choices, on \"Not yet\", and Escape answers not yet", async () => {
    entries = [hallAt(0, 300)];
    // A refusal told again from the Diary's record of the command carries its code alone.
    transitionBookingMock.mockImplementation(() => Promise.reject(new ApiError(409, "This booking was changed elsewhere.", "BOOKING_CHANGED_SINCE_SEEN")));
    const question = "Confirm 18:30 – 23:30 for Hall dinner? The Diary will show it as confirmed, and so will the client. Confirm it, or Not yet.";
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    const ask = (): void => {
      const confirmTime = screen.getByTestId("when-ribbon-confirm-hold");
      act(() => { confirmTime.focus(); });
      fireEvent.keyDown(confirmTime, { key: "Enter", code: "Enter" });
      fireEvent.click(confirmTime, { detail: 0 });
    };
    ask();
    expect(spokenLine()).toBe(question);
    expect(focused()).toBe(screen.getByRole("button", { name: "Not yet" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }), { detail: 0 });
    await waitFor(() => {
      expect(alertText()).toBe("This booking has been changed since you last saw it, so it was not confirmed. The ribbon now shows it as it stands.");
    });
    await untilQuiet();
    expect(focused()).toBe(screen.getByTestId("when-ribbon-ingot"));
    // Unsaid at the refusal: the same words put there again are a change, so a screen reader says them again.
    expect(spokenLine()).toBe("");
    await waitFor(() => { expect(screen.getByTestId("when-ribbon-confirm-hold")).toHaveProperty("disabled", false); });
    ask();
    expect(spokenLine()).toBe(question);
    expect(focused()).toBe(screen.getByRole("button", { name: "Not yet" }));
    fireEvent.keyDown(focused(), { key: "Escape", code: "Escape" });
    expect(screen.queryByTestId("when-ribbon-confirm-time")).toBeNull();
    expect(focused()).toBe(screen.getByTestId("when-ribbon-ingot"));
    expect(transitionBookingMock).toHaveBeenCalledTimes(1);
  });

  it.each(["the keys", "the pointer"] as const)("a move refused because the booking has gone to another room, the person on %s: the sentence stays by the note that takes the bar's place, the arrows never reach the furniture from the ribbon, and both go when the booking is back", async (how) => {
    entries = [hallAt(0, 300)];
    bookingWriteMock.mockImplementation(() => {
      entries = [hallAt(0, 300, "hold", SALOON)];
      return Promise.reject(changedSince(["spaceId"], bookingRow(SALOON, 0, 300)));
    });
    const gone = "This booking has been moved to another room since you last saw it, so nothing was changed. The Diary shows where it stands.";
    const room = roomKeys();
    try {
      renderRibbon();
      const ingot = await screen.findByTestId("when-ribbon-ingot");
      await untilQuiet();
      act(() => { ingot.focus(); });
      fireEvent.keyDown(ingot, { key: "ArrowRight", code: "ArrowRight" });
      fireEvent.keyDown(ingot, { key: "Enter", code: "Enter" });
      if (how === "the pointer") {
        // A press in the room while the move is out takes the keyboard back to the page.
        fireEvent.pointerDown(document.body);
        await act(async () => { ingot.blur(); await Promise.resolve(); });
      }
      await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("This event is booked in the Diary, but not in this room"); });
      await untilQuiet();
      expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
      // Why the bar has gone, and that nothing was changed, still stands beside the note.
      expect(screen.getByTestId("when-ribbon-say").textContent).toBe(gone);
      expect(focused()).toBe(how === "the keys" ? screen.getByRole("note") : document.body);
      fireEvent.keyDown(focused(), { key: "ArrowRight", code: "ArrowRight" });
      expect(room.ran.arrow).toBe(how === "the keys" ? 0 : 1);
      // No question stands: Escape is the room's.
      fireEvent.keyDown(focused(), { key: "Escape", code: "Escape" });
      expect(room.ran.escape).toBe(1);
      if (how === "the keys") {
        // Someone's change to another booking has the calendar read again, and the note gives way to the working line
        // meanwhile: it comes back with the keys.
        const reads = getCalendarMock.mock.calls.length;
        act(() => { live.refetch?.(); });
        expect(screen.queryByRole("note")).toBeNull();
        await waitFor(() => { expect(screen.queryByRole("note")).not.toBeNull(); });
        expect(getCalendarMock.mock.calls.length).toBeGreaterThan(reads);
        expect(focused()).toBe(screen.getByRole("note"));
        expect(screen.getByTestId("when-ribbon-say").textContent).toBe(gone);
        // Left for its link, it is no stop any more; the link's arrows stay the ribbon's, and it too gives the keys to the bar.
        act(() => { screen.getByRole("link", { name: "Open the Diary" }).focus(); });
        expect(screen.getByRole("note").hasAttribute("tabindex")).toBe(false);
      } else {
        // The last input before the booking comes back is the one the case is about.
        fireEvent.pointerDown(document.body);
      }
      entries = [hallAt(0, 300)];
      act(() => { live.refetch?.(); });
      await screen.findByTestId("when-ribbon-ingot");
      await untilQuiet();
      expect(screen.queryByText(gone)).toBeNull();
      expect(focused()).toBe(how === "the keys" ? screen.getByTestId("when-ribbon-ingot") : document.body);
      expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    } finally {
      room.unbind();
    }
  });

  it("a press of the pointer on the note leaves the arrows the room's, and Tab reaches its link with the arrows kept", async () => {
    entries = [saloonAt(0, 300)];
    const room = roomKeys();
    try {
      renderRibbon();
      await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("not in this room"); });
      // The note is no stop for the pointer or for Tab: only the keys a bar leaves behind are put on it.
      expect(screen.getByRole("note").hasAttribute("tabindex")).toBe(false);
      const link = screen.getByRole("link", { name: "Open the Diary" });
      act(() => { link.focus(); });
      fireEvent.keyDown(link, { key: "ArrowRight", code: "ArrowRight" });
      expect(room.ran.arrow).toBe(0);
      fireEvent.pointerDown(link);
      fireEvent.keyDown(link, { key: "ArrowRight", code: "ArrowRight" });
      expect(room.ran.arrow).toBe(1);
    } finally {
      room.unbind();
    }
  });
});
