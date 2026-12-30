import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  BookingSchema,
  TransitionBookingSchema,
  UpdateBookingSchema,
  bookingFieldsChangedSinceSeen,
  type CalendarResponse,
  type EventPhase,
} from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import type { EditBookingPatch } from "../../../../api/diary.js";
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
// shows the booking as it now stands. An Enter in the time field kept
// meanwhile belongs to the bar it was pressed on: it is not sent once the bar
// stands elsewhere.
//
// A refusal asks nothing, so it takes no key: it is said, the spoken line
// lets go of the hour that was sent, and the keys stay in the ribbon. (A
// question opened from the keys is never in the spoken line: it is given by
// the name of the question the keys go into.)
//
// The last cases move the bar by hand, frame by frame, where the Diary
// refuses the move: the bar is never drawn anywhere but at the hours asked
// about, the booking's own, or those a read has shown.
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

/** A move or an Undo refused because someone moved the booking since. */
const MOVED_SINCE = "This booking has been moved since you last saw it, so nothing was changed. Move it again from where it now stands if it still needs to change.";
/** Its first sentence alone: what is said of the bar while a time typed meanwhile is said to be set aside. */
const MOVED_SINCE_SAID = "This booking has been moved since you last saw it, so nothing was changed.";
/** A kept Enter set aside, because the booking stands somewhere other than where the person knows it to be: where the
 *  bar showed it at the press, and where their own moves of it not yet told at the press, or sent since, went from or
 *  to; once one of those is told as made, where it put the booking, in place of the press and the moves before it. */
const typedMoved = (where: string): string =>
  `The time you typed was not sent, because the booking has since moved to ${where}. Press Set to send it.`;
/** A kept Enter set aside, with the booking where the person last saw it drawn, was told it stood, or sent it: nothing
 *  new is said of where it stands. */
const TYPED_NOT_SENT = "The time you typed was not sent. Press Set to send it.";
/** A move or an Undo the Diary did not record, with the booking where the bar stood before it. */
const MOVE_FAILED = "The Diary could not record that change. The booking keeps its previous time.";
/** The Grand Hall's plan of an event booked in the Saloon, on the evening the cases use. */
const IN_THE_SALOON = "This event is booked in another room: Saloon, Wed 16 Sept — times live in the Diary.";

const alertText = (): string | null => screen.queryByRole("alert")?.textContent ?? null;
/** What is said of a time typed in the field: kept, or set aside. */
const typedSaid = (): string | null => screen.queryByTestId("when-ribbon-typed")?.textContent ?? null;
const bar = (): string => screen.getByTestId("when-ribbon-ingot").getAttribute("aria-label") ?? "";
/** The ribbon's polite spoken line: an hour held, a question with its choices. */
const spokenLine = (): string => document.querySelector(".when-ribbon__sr")?.textContent ?? "";
const focused = (): Element => document.activeElement ?? document.body;
/** The control that has the keys, and the name of the question it stands in (none: null). A question opened from the
 *  keys is given once, by that name as the keys go into it, and the spoken line is given nothing. */
const keysIn = (): { readonly on: string; readonly question: string | null } => ({
  on: focused().textContent ?? "",
  question: focused().closest("[role=alertdialog]")?.getAttribute("aria-label") ?? null,
});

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

const timeField = (): HTMLInputElement => screen.getByTestId<HTMLInputElement>("when-ribbon-entry");
const pressSet = (): void => { fireEvent.submit(timeField().closest("form") ?? timeField()); };
/** A time typed for the booking, and Enter. */
function typeTime(text: string): void {
  fireEvent.change(timeField(), { target: { value: text } });
  pressSet();
}
/** The bar moved a quarter of an hour later from the keys, and Enter. */
function moveAQuarterLater(): void {
  fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
  fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
}
/** "Confirm this time", and "Confirm it". */
function confirmShownTime(): void {
  fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
  fireEvent.click(screen.getByText("Confirm it"));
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
      expect(screen.queryByRole("note")?.textContent ?? "").toContain(IN_THE_SALOON);
    });
    // The note is what the ribbon has to say here: drawn as the note that stands alone, not as the faint hint.
    expect(screen.getByRole("note").classList.contains("when-ribbon__note--alone")).toBe(true);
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
    await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("booked in another room: Saloon"); });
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
      expect(alertText()).toBe(MOVED_SINCE);
    });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u);
    expect(alertText()).toBe(MOVED_SINCE);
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
      expect(screen.queryByRole("note")?.textContent ?? "").toContain(IN_THE_SALOON);
    });
    expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("a move an hour later over an evening someone has shortened since is refused although the start already is what it sets, and the bar goes to their shorter evening (T-1000)", async () => {
    entries = [hallAt(0, 300)];
    // A colleague has made it start at 19:30 since this planner read it: an hour shorter, with the same end. The Diary
    // of this case judges the move by its own rule.
    const theirs = bookingRow(HALL, 60, 300);
    const accepted: unknown[] = [];
    bookingWriteMock.mockImplementation((_id: string, { seen, ...patch }: EditBookingPatch) => {
      entries = [hallAt(60, 300)];
      const fields = bookingFieldsChangedSinceSeen(BookingSchema.parse(theirs), seen ?? {}, patch);
      if (fields.length > 0) return Promise.reject(changedSince(fields, theirs));
      accepted.push(patch);
      return Promise.resolve({});
    });
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    for (let quarter = 0; quarter < 4; quarter += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bookingWriteMock.mock.calls[0]?.[1]).toEqual({ startsAt: atEvening(60), endsAt: atEvening(360), seen: seenAt(0, 300) });
    await waitFor(() => { expect(alertText()).toBe(MOVED_SINCE); });
    await untilQuiet();
    expect(accepted).toEqual([]);
    expect(bar()).toMatch(/^Hall dinner, 19:30 – 23:30/u);
    expect(screen.queryByText("Undo")).toBeNull();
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
      expect(alertText()).toBe(MOVED_SINCE);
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
      expect(alertText()).toBe("This booking has been moved since you last saw it, so it was not confirmed. Confirm it where it now stands if that time is right.");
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

  it("an Undo refused because someone moved the booking since, while the read after the refusal is out: the bar stands where the person saw the booking, where their own move had put it, not back where Undo asked; the read then puts it where the colleague did", async () => {
    entries = [hallAt(0, 300)];
    const reread = deferred<CalendarResponse>();
    let refused = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (refused ? reread.promise : Promise.resolve(calendarFor(from, to))));
    bookingWriteMock.mockImplementationOnce(() => {
      entries = [hallAt(15, 315)];
      return Promise.resolve({});
    });
    bookingWriteMock.mockImplementationOnce(() => {
      // A colleague has moved it to 20:30 since this planner last read it: what the read after the refusal will show.
      entries = [hallAt(120, 420)];
      refused = true;
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 120, 420)));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 18:45 – 23:45/u);
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => { expect(alertText()).toBe(MOVED_SINCE); });
    // Nothing was put back, and no read has shown where the booking is: the bar is not drawn at the hours Undo asked for.
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    expect(bar()).toMatch(/^Hall dinner, 18:45 – 23:45/u);
    refused = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { reread.resolve(calendarFor(String(range[1]), String(range[2]))); await reread.promise; });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 20:30 – 01:30/u);
    expect(alertText()).toBe(MOVED_SINCE);
    expect(bookingWriteMock).toHaveBeenCalledTimes(2);
  });

  it("Undo of a confirmed booking's move says it saw the booking confirmed", async () => {
    entries = [hallAt(0, 300, "ink")];
    bookingWriteMock.mockImplementationOnce(() => {
      entries = [hallAt(15, 315, "ink")];
      return Promise.resolve({});
    });
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    fireEvent.click(await screen.findByText("Move it"));
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    await untilQuiet();
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(bookingWriteMock.mock.calls.map((call: unknown[]) => (call[1] as Record<string, unknown>)["seen"])).toEqual([
      seenAt(0, 300, "ink"),
      seenAt(15, 315, "ink"),
    ]);
  });
});

describe("after a refusal because someone changed the booking since, the ribbon says only what is so, and waits for a read", () => {
  it("while the calendar cannot be read, the sentence does not say the bar shows where the booking stands, the bar and \"Confirm this time\" are held, and the read stays owed until one lands", async () => {
    entries = [hallAt(0, 300)];
    let reachable = true;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (reachable
      ? Promise.resolve(calendarFor(from, to))
      : Promise.reject(new ApiError(0, "Network error", "NETWORK_ERROR"))));
    bookingWriteMock.mockImplementationOnce(() => {
      entries = [hallAt(60, 360)];
      reachable = false;
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360)));
    });
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    const reads = getCalendarMock.mock.calls.length;
    moveAQuarterLater();
    await waitFor(() => { expect(alertText()).toBe(MOVED_SINCE); });
    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThan(reads); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    // The read after the refusal failed: the bar is still at the refused place, and takes nothing.
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    expect(screen.getByTestId("when-ribbon-confirm-hold")).toHaveProperty("disabled", true);
    moveAQuarterLater();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    expect(alertText()).toBe(MOVED_SINCE);
    // A read lands: the bar goes where the booking stands, and moves from there.
    reachable = true;
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30/u); });
    await untilQuiet();
    expect(screen.getByTestId("when-ribbon-confirm-hold")).toHaveProperty("disabled", false);
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect((bookingWriteMock.mock.calls[1]?.[1] as Record<string, unknown>)["seen"]).toEqual(seenAt(60, 360));
  });

  it("a confirmation refused because someone moved the booking and confirmed it says it is confirmed, and asks for no confirmation there", async () => {
    entries = [hallAt(0, 300)];
    transitionBookingMock.mockImplementation(() => {
      entries = [hallAt(60, 360, "ink")];
      return Promise.reject(changedSince(["state", "startsAt", "endsAt"], bookingRow(HALL, 60, 360, "ink")));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    confirmShownTime();
    const said = "This booking has been moved and confirmed since you last saw it, so there is nothing more to confirm. Check the time it now stands at.";
    await waitFor(() => { expect(alertText()).toBe(said); });
    await untilQuiet();
    expect(alertText()).toBe(said);
    expect(bar()).toMatch(/^Hall dinner, 19:30/u);
    expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull();
  });

  it("\"Confirm it where it now stands\" goes once someone confirms the booking there", async () => {
    entries = [hallAt(0, 300)];
    transitionBookingMock.mockImplementation(() => {
      entries = [hallAt(60, 360)];
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360)));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    confirmShownTime();
    await waitFor(() => { expect(alertText() ?? "").toContain("Confirm it where it now stands"); });
    await untilQuiet();
    expect(alertText() ?? "").toContain("Confirm it where it now stands");
    entries = [hallAt(60, 360, "ink")];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull(); });
    await untilQuiet();
    expect(alertText()).toBeNull();
  });

  // The event's two provisional options in the Grand Hall: the same title and hours, a day apart.
  const OTHER_OPTION = "00000000-0000-4000-8000-0000000000b3";
  const otherOption = (): CalendarResponse["entries"][number] => entry(OTHER_OPTION, HALL, "Hall dinner", 1440, 1740);
  /** What is said beside the event's other booking, naming the day and the hours the ribbon shows. */
  const otherShown = (): string =>
    `The ribbon now shows another booking of this event in this room: ${document.querySelector(".when-ribbon__day")?.textContent ?? ""}, 18:30 – 23:30. Check it is the one you mean before you change it.`;

  it("a confirmation refused because someone released the booking says the bar now shows another booking of the event, with its day, and still says so beside the next question", async () => {
    entries = [hallAt(0, 300), otherOption()];
    transitionBookingMock.mockImplementation(() => {
      entries = [otherOption()];
      return Promise.reject(changedSince(["state"], { ...bookingRow(HALL, 0, 300), status: "released", state: "released" }));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    const firstDay = document.querySelector(".when-ribbon__day")?.textContent;
    confirmShownTime();
    await waitFor(() => { expect(alertText() ?? "").toContain("another booking of this event"); });
    await untilQuiet();
    expect(document.querySelector(".when-ribbon__day")?.textContent).not.toBe(firstDay);
    const said = `The booking you asked to confirm has left the Diary since you last saw it, so it was not confirmed. ${otherShown()}`;
    expect(alertText()).toBe(said);
    // The next question is word for word the first one's: the sentence stands beside it.
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    expect(screen.getByTestId("when-ribbon-confirm-time").textContent).toContain("Confirm 18:30 – 23:30 for Hall dinner?");
    expect(alertText()).toBe(said);
    expect(transitionBookingMock).toHaveBeenCalledTimes(1);
  });

  it("a confirmation with no answer whose booking is then released says the bar now shows another booking, and nothing of what became of the confirmation", async () => {
    entries = [hallAt(0, 300), otherOption()];
    transitionBookingMock.mockImplementation(() => {
      entries = [otherOption()];
      return Promise.reject(new ApiError(0, "Network error", "NETWORK_ERROR"));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    confirmShownTime();
    await waitFor(() => { expect(alertText() ?? "").toContain("another booking of this event"); });
    await untilQuiet();
    expect(alertText()).toBe(otherShown());
  });

  it("a move refused because someone moved the booking to another room says the bar now shows another booking of the event in this one", async () => {
    entries = [hallAt(0, 300), otherOption()];
    bookingWriteMock.mockImplementation(() => {
      entries = [hallAt(0, 300, "hold", SALOON), otherOption()];
      return Promise.reject(changedSince(["spaceId"], bookingRow(SALOON, 0, 300)));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(alertText() ?? "").toContain("another booking of this event"); });
    await untilQuiet();
    expect(alertText()).toBe(`The booking you asked to move has been moved to another room since you last saw it, so nothing was changed. ${otherShown()}`);
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("the sentence about a refused move goes once that booking is released and the bar shows another of the event's", async () => {
    entries = [hallAt(0, 300), otherOption()];
    bookingWriteMock.mockImplementation(() => {
      entries = [hallAt(60, 360), otherOption()];
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360)));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(alertText()).toBe(MOVED_SINCE); });
    await untilQuiet();
    expect(alertText()).toBe(MOVED_SINCE);
    entries = [otherOption()];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    await untilQuiet();
    expect(alertText()).toBeNull();
  });
});

describe("an Enter kept in the time field belongs to the bar it was pressed on", () => {
  it("kept while a move is out that is refused because someone moved the booking, it is not sent over their move: the ribbon says so, the time stays typed, and Set sends it from where the booking now stands", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360))); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    // A colleague has moved the booking to 19:30.
    entries = [hallAt(60, 360)];
    act(() => { refuse(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u); });
    await untilQuiet();
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u);
    // What happened to the bar, then the one thing to do, on a line of its own.
    expect(alertText()).toBe(MOVED_SINCE_SAID);
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    expect(timeField().value).toBe("20:00-23:00");
    pressSet();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(bookingWriteMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(90), endsAt: atEvening(270), seen: seenAt(60, 360) });
  });

  it("pressed after a refusal, with the bar still at the refused place, it is not sent once the read shows where the booking stands", async () => {
    entries = [hallAt(0, 300)];
    const reread = deferred<CalendarResponse>();
    let refused = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (refused ? reread.promise : Promise.resolve(calendarFor(from, to))));
    bookingWriteMock.mockImplementationOnce(() => {
      refused = true;
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360)));
    });
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(alertText()).toBe(MOVED_SINCE); });
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    typeTime("18:45-23:45");
    entries = [hallAt(60, 360)];
    refused = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { reread.resolve(calendarFor(String(range[1]), String(range[2]))); await reread.promise; });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30/u); });
    await untilQuiet();
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    expect(alertText()).toBe(MOVED_SINCE_SAID);
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    expect(timeField().value).toBe("18:45-23:45");
  });

  it.each([["moves it an hour later", 60, 360, "19:30 – 00:30"], ["pulls only its end an hour later", 0, 360, "18:30 – 00:30"]] as const)("kept while a marker is saved and a colleague %s, it is not sent over that change once it is read, and the ribbon says so", async (_how, startsAt, endsAt, hours) => {
    entries = [hallAt(0, 300)];
    const saved = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementation(() => saved.promise);
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    typeTime("20:00-23:00");
    entries = [hallAt(startsAt, endsAt)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toContain(hours); });
    await act(async () => { saved.resolve({ phases: linked.phases }); await saved.promise; });
    await untilQuiet();
    expect(bookingWriteMock).not.toHaveBeenCalled();
    expect(bar()).toContain(hours);
    expect(typedSaid()).toBe(typedMoved(hours));
    expect(timeField().value).toBe("20:00-23:00");
  });

  it("set aside a second time, it says so once", async () => {
    entries = [hallAt(0, 300)];
    const saved = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementation(() => saved.promise);
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    /** A colleague moves the booking, and the calendar is read. */
    const colleagueMoves = async (startsAt: number, hours: string): Promise<void> => {
      entries = [hallAt(startsAt, startsAt + 300)];
      act(() => { live.refetch?.(); });
      await waitFor(() => { expect(bar()).toContain(hours); });
    };
    await colleagueMoves(60, "19:30 – 00:30");
    await act(async () => { saved.resolve({ phases: linked.phases }); await saved.promise; });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    // Their next move has its phases read slowly: Set is pressed meanwhile, and they move it once more.
    const phasesRead = deferred<{ event: { id: string; venueId: string }; phases: readonly EventPhase[] }>();
    getPhaseGraphMock.mockImplementationOnce(() => phasesRead.promise);
    await colleagueMoves(75, "19:45 – 00:45");
    // Set waits only while that read is out; pressed a moment before it, it goes to the server with the place shown.
    await waitFor(() => { expect(screen.getByText("Refreshing event times…")).toBeTruthy(); });
    pressSet();
    await colleagueMoves(105, "20:15 – 01:15");
    await act(async () => { phasesRead.resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }); await phasesRead.promise; });
    await untilQuiet();
    expect(bookingWriteMock).not.toHaveBeenCalled();
    expect(typedSaid()).toBe(typedMoved("20:15 – 01:15"));
    expect(screen.getAllByTestId("when-ribbon-typed")).toHaveLength(1);
  });

  it.each([["landed", 15], ["did not land", 0]] as const)("kept while the bar's own move is out that gets no answer, it waits for the read that tells the move: the move %s", async (how, standsAt) => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    let drop: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      drop = () => { unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bar()).toMatch(/^Hall dinner, 18:45/u);
    typeTime("20:00-23:00");
    await act(async () => { drop(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    // Where the booking stands is not known yet: nothing is sent, and the time typed is said only to wait.
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    expect(alertText()).toBeNull();
    expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    entries = [hallAt(standsAt, standsAt + 300)];
    unanswered = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { told.resolve(calendarFor(String(range[1]), String(range[2]))); await told.promise; });
    if (how === "landed") {
      // The booking stands where the bar showed it when Enter was pressed: the typed time goes, saying so.
      await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
      expect(bookingWriteMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(90), endsAt: atEvening(270), seen: seenAt(15, 315) });
      return;
    }
    // The booking stands where it stood before the move, which the person saw: nobody has moved it, and the line
    // says only that the time was not sent.
    await waitFor(() => { expect(typedSaid()).toBe(TYPED_NOT_SENT); });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 18:30 – 23:30/u);
    expect(alertText()).toBe(MOVE_FAILED);
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    expect(timeField().value).toBe("20:00-23:00");
  });

  it("kept while Set Doors is out, its Doors and Live in one request that the Diary refuses because someone moved the booking: neither the markers nor the typed time goes over their move, and both are said", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    moveMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(new ApiError(409, "Booking moved", "EVENT_BOOKING_MOVED", { phases: linked.phases })); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const liveMarker = await screen.findByTestId("when-ribbon-grip-live");
    await untilQuiet();
    fireEvent.keyDown(liveMarker, { key: "ArrowLeft" });
    fireEvent.keyDown(liveMarker, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: /^Set Doors at / }), { detail: 0 });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    // A colleague has moved the booking to 19:30.
    entries = [hallAt(60, 360)];
    act(() => { refuse(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u); });
    await untilQuiet();
    expect(bookingWriteMock).not.toHaveBeenCalled();
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(alertText()).toBe("The phases could not be saved.");
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    expect(timeField().value).toBe("20:00-23:00");
    pressSet();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bookingWriteMock.mock.calls[0]?.[1]).toEqual({ startsAt: atEvening(90), endsAt: atEvening(270), seen: seenAt(60, 360) });
  });

  it("kept while an Undo is out that is refused because someone moved the booking, it is not sent over their move either", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => {
      entries = [hallAt(15, 315)];
      return Promise.resolve({});
    });
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 120, 420))); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    await untilQuiet();
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    typeTime("20:00-23:00");
    // A colleague has moved the booking to 20:30.
    entries = [hallAt(120, 420)];
    act(() => { refuse(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 20:30 – 01:30/u); });
    await untilQuiet();
    expect(bookingWriteMock).toHaveBeenCalledTimes(2);
    expect(alertText()).toBe(MOVED_SINCE_SAID);
    expect(typedSaid()).toBe(typedMoved("20:30 – 01:30"));
    pressSet();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(3); });
    expect((bookingWriteMock.mock.calls[2]?.[1] as Record<string, unknown>)["seen"]).toEqual(seenAt(120, 420));
  });

  it("kept while a confirmation is out that is refused because someone moved the booking, it is not sent over their move either", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    transitionBookingMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360))); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    confirmShownTime();
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    entries = [hallAt(60, 360)];
    act(() => { refuse(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u); });
    await untilQuiet();
    expect(bookingWriteMock).not.toHaveBeenCalled();
    expect(alertText()).toBe("This booking has been moved since you last saw it, so it was not confirmed.");
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    expect(timeField().value).toBe("20:00-23:00");
  });

  it("kept while a move is out that is refused because the booking has gone to another room, it is over: the keys go from the field to the note, and when the booking is back, at the very place the Enter was pressed on, nothing is sent until Set is pressed", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["spaceId"], bookingRow(SALOON, 0, 300))); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    // Pressed with the bar at 18:45, where the move out would put it.
    expect(bar()).toMatch(/^Hall dinner, 18:45/u);
    act(() => { timeField().focus(); });
    fireEvent.keyDown(timeField(), { key: "Enter", code: "Enter" });
    typeTime("20:00-23:00");
    entries = [hallAt(0, 300, "hold", SALOON)];
    act(() => { refuse(); });
    await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("booked in another room: Saloon"); });
    await untilQuiet();
    // Beside the note: what happened, and that the time typed was not sent.
    expect(screen.getByTestId("when-ribbon-say").querySelector(".when-ribbon__notice--error")?.textContent).toBe("This booking has been moved to another room since you last saw it, so nothing was changed.");
    expect(typedSaid()).toBe("The time you typed was not sent.");
    expect(focused()).toBe(screen.getByRole("note"));
    entries = [hallAt(15, 315)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:45/u); });
    await untilQuiet();
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    expect(timeField().value).toBe("20:00-23:00");
    // Back at the very place it was pressed on, and still not sent: Set sends it.
    expect(typedSaid()).toBe("The time you typed was not sent. Press Set to send it.");
    pressSet();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect((bookingWriteMock.mock.calls[1]?.[1] as Record<string, unknown>)["seen"]).toEqual(seenAt(15, 315));
  });
});

describe("an Enter kept on a bar whose end the person was pulling belongs to that bar", () => {
  it("kept while the person's own pull of the booking's end is out, which the Diary refuses: the bar is back at the same start with its old end, so the time is not sent from there, and the line says only that it was not sent", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(new ApiError(422, "Refused", "HOLD_HYGIENE_INCOMPLETE")); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    // Alt with an arrow pulls the end only: the start stays where it is.
    fireEvent.keyDown(ingot, { key: "ArrowRight", altKey: true });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bookingWriteMock.mock.calls[0]?.[1]).toEqual({ startsAt: atEvening(0), endsAt: atEvening(315), seen: seenAt(0, 300) });
    expect(bar()).toMatch(/^Hall dinner, 18:30 – 23:45/u);
    typeTime("20:00-23:00");
    act(() => { refuse(); });
    await waitFor(() => { expect(typedSaid()).toBe(TYPED_NOT_SENT); });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 18:30 – 23:30/u);
    expect(alertText()).toBe(MOVE_FAILED);
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });
});

describe("a refusal over a change made since keeps the ribbon's rules for the keys and for what is said", () => {
  it("a confirmed booking's move answered \"Move it\" from the keys and refused: the keys go back to the bar from the question that had them, the spoken line holds nothing, the room has its keys and its Escape, and the next move asks from where the booking now stands", async () => {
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
      // Opened from the keys, the question takes them and is given by its name alone: the spoken line is given nothing.
      expect(keysIn()).toEqual({ on: "Move it", question: "Move the confirmed booking to 18:45 – 23:45?" });
      expect(spokenLine()).toBe("");
      fireEvent.click(screen.getByRole("button", { name: "Move it" }), { detail: 0 });
      await waitFor(() => { expect(alertText()).toContain("This booking has been moved since you last saw it, so nothing was changed."); });
      await untilQuiet();
      // The refusal is said by its own line and has nothing to press: the keys are on the bar, in no question.
      expect(focused()).toBe(screen.getByTestId("when-ribbon-ingot"));
      expect(keysIn().question).toBeNull();
      expect(spokenLine()).toBe("");
      // No question stands: the room's key runs, and Escape is the room's and leaves the sentence.
      fireEvent.keyDown(focused(), { key: "m", code: "KeyM" });
      fireEvent.keyDown(focused(), { key: "Escape", code: "Escape" });
      expect(room.ran).toEqual({ m: 1, arrow: 0, escape: 1 });
      expect(alertText()).toContain("This booking has been moved since you last saw it");
      // Moved again from where it now stands, it asks by the same rules, and Escape answers no.
      fireEvent.keyDown(focused(), { key: "ArrowRight", code: "ArrowRight" });
      fireEvent.keyDown(focused(), { key: "Enter", code: "Enter" });
      expect(keysIn()).toEqual({ on: "Move it", question: "Move the confirmed booking to 19:45 – 00:45?" });
      expect(spokenLine()).toBe("");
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

  it("a confirmation answered \"Confirm it\" from the keys and refused, the booking where it stood: asked again, the same question takes the keys again on \"Not yet\", named with its words, and Escape answers not yet", async () => {
    entries = [hallAt(0, 300)];
    // A refusal told again from the Diary's record of the command carries its code alone.
    transitionBookingMock.mockImplementation(() => Promise.reject(new ApiError(409, "This booking was changed elsewhere.", "BOOKING_CHANGED_SINCE_SEEN")));
    const question = "Confirm 18:30 – 23:30 for Hall dinner? The Diary will show it as confirmed, and so will the client's own plan.";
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
    expect(keysIn()).toEqual({ on: "Not yet", question });
    expect(spokenLine()).toBe("");
    expect(focused()).toBe(screen.getByRole("button", { name: "Not yet" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm it" }), { detail: 0 });
    await waitFor(() => {
      expect(alertText()).toBe("This booking has been changed since you last saw it, so it was not confirmed. Check how it now stands before you confirm it.");
    });
    await untilQuiet();
    expect(focused()).toBe(screen.getByTestId("when-ribbon-ingot"));
    // The spoken line was given nothing of the question, and holds nothing after the refusal.
    expect(keysIn().question).toBeNull();
    expect(spokenLine()).toBe("");
    await waitFor(() => { expect(screen.getByTestId("when-ribbon-confirm-hold")).toHaveProperty("disabled", false); });
    ask();
    expect(keysIn()).toEqual({ on: "Not yet", question });
    expect(spokenLine()).toBe("");
    expect(focused()).toBe(screen.getByRole("button", { name: "Not yet" }));
    fireEvent.keyDown(focused(), { key: "Escape", code: "Escape" });
    expect(screen.queryByTestId("when-ribbon-confirm-time")).toBeNull();
    expect(focused()).toBe(screen.getByTestId("when-ribbon-ingot"));
    expect(transitionBookingMock).toHaveBeenCalledTimes(1);
  });

  it("a provisional booking moved from the keys, which asks nothing, and refused: the hour it was sent to is no longer in the spoken line, and the keys stay on the bar", async () => {
    entries = [hallAt(0, 300)];
    bookingWriteMock.mockImplementation(() => {
      entries = [hallAt(60, 360)];
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360)));
    });
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    act(() => { ingot.focus(); });
    fireEvent.keyDown(ingot, { key: "ArrowRight", code: "ArrowRight" });
    // No question opens for a provisional booking: the hour held is still in the spoken line as Enter sends it.
    expect(spokenLine()).toBe("Proposed 18:45 – 23:45. Enter commits, Escape cancels.");
    fireEvent.keyDown(ingot, { key: "Enter", code: "Enter" });
    await waitFor(() => { expect(alertText()).toContain("This booking has been moved since you last saw it, so nothing was changed."); });
    expect(spokenLine()).toBe("");
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u);
    expect(spokenLine()).toBe("");
    expect(focused()).toBe(screen.getByTestId("when-ribbon-ingot"));
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("a time kept for a confirmed booking while its own move is out, which is refused because someone moved the booking: set aside, it asks nothing, in the spoken line or by a question, and nothing more is sent", async () => {
    entries = [hallAt(0, 300, "ink")];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360, "ink"))); };
    }));
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    act(() => { ingot.focus(); });
    fireEvent.keyDown(ingot, { key: "ArrowRight", code: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter", code: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Move it" }), { detail: 0 });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    // Typed and entered while the move is out: kept. Sent, a time for a confirmed booking would ask first.
    act(() => { timeField().focus(); });
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    // A colleague has moved the booking to 19:30.
    entries = [hallAt(60, 360, "ink")];
    act(() => { refuse(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u); });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    expect(alertText()).toBe(MOVED_SINCE_SAID);
    // Nothing is asked of a time that was not sent: no question stands, and the spoken line holds none.
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(spokenLine()).toBe("");
    expect(focused()).toBe(timeField());
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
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
      await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain(IN_THE_SALOON); });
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

  it("a confirmation refused because the booking has gone to another room and been confirmed there: that sentence, too, stays by the note that takes the bar's place, and goes when the booking is back", async () => {
    entries = [hallAt(0, 300)];
    transitionBookingMock.mockImplementation(() => {
      entries = [hallAt(0, 300, "ink", SALOON)];
      return Promise.reject(changedSince(["state", "spaceId"], bookingRow(SALOON, 0, 300, "ink")));
    });
    const gone = "This booking has been moved to another room and confirmed since you last saw it, so there is nothing more to confirm. The Diary shows where it stands.";
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    confirmShownTime();
    await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("booked in another room: Saloon"); });
    await untilQuiet();
    expect(screen.getByTestId("when-ribbon-say").textContent).toBe(gone);
    entries = [hallAt(0, 300, "ink")];
    act(() => { live.refetch?.(); });
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    expect(screen.queryByText(gone)).toBeNull();
    expect(transitionBookingMock).toHaveBeenCalledTimes(1);
  });

  it("a press of the pointer on the note leaves the arrows the room's, and Tab reaches its link with the arrows kept", async () => {
    entries = [saloonAt(0, 300)];
    const room = roomKeys();
    try {
      renderRibbon();
      await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("booked in another room: Saloon"); });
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

// The event's second provisional option in the Grand Hall: the same title and hours, the next day.
const SECOND_OPTION = "00000000-0000-4000-8000-0000000000b3";
const secondOption = (): CalendarResponse["entries"][number] => entry(SECOND_OPTION, HALL, "Hall dinner", 1440, 1740);
/** The Diary's answer to a write on a booking that has left it: said before what was seen is judged. */
const notActive = (): ApiError => new ApiError(409, "This booking has exited the diary (released) — exited bookings are records, not editable plans.", "BOOKING_NOT_ACTIVE");
/** All the words the ribbon shows. */
const ribbonWords = (): string => screen.getByTestId("when-ribbon").textContent ?? "";

describe("a booking taken out of the Diary, or put on another event, is told so, and the bar waits for a read", () => {
  it.each(["a move", "an Undo"] as const)("%s of a booking released since is told so, sends nothing more while the read after it is out, and once the read shows the event's other option, says the bar now shows another booking, with its day and hours", async (what) => {
    entries = [hallAt(0, 300), secondOption()];
    const reread = deferred<CalendarResponse>();
    let released = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (released ? reread.promise : Promise.resolve(calendarFor(from, to))));
    if (what === "an Undo") {
      bookingWriteMock.mockImplementationOnce(() => {
        entries = [hallAt(15, 315), secondOption()];
        return Promise.resolve({});
      });
    }
    bookingWriteMock.mockImplementationOnce(() => {
      // A colleague released it: what the read after the refusal will show.
      entries = [secondOption()];
      released = true;
      return Promise.reject(notActive());
    });
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    if (what === "an Undo") {
      await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
      await untilQuiet();
      fireEvent.click(screen.getByText("Undo"));
    }
    const writes = what === "a move" ? 1 : 2;
    await waitFor(() => { expect(alertText()).toBe("This booking has left the Diary since you last saw it, so nothing was changed."); });
    // The bar is held while the read is out: the same keys again write nothing.
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    moveAQuarterLater();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(bookingWriteMock).toHaveBeenCalledTimes(writes);
    released = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { reread.resolve(calendarFor(String(range[1]), String(range[2]))); await reread.promise; });
    await waitFor(() => { expect(document.querySelector(".when-ribbon__day")?.textContent).toBe("Thu 17 Sept"); });
    await untilQuiet();
    expect(alertText()).toBe("The booking you asked to move has left the Diary since you last saw it, so nothing was changed. The ribbon now shows another booking of this event in this room: Thu 17 Sept, 18:30 – 23:30. Check it is the one you mean before you change it.");
    expect(screen.queryByText("Undo")).toBeNull();
    expect(bookingWriteMock).toHaveBeenCalledTimes(writes);
  });

  it.each([
    ["released", { status: "released", state: "released" }, ["state"], "This booking has left the Diary since you last saw it, so it was not confirmed."],
    ["put on another event", { eventId: "00000000-0000-4000-8000-0000000000e2" }, ["eventId"], "This booking has been moved to another event since you last saw it, so it was not confirmed."],
  ] as const)("a confirmation refused because the booking was %s, with nothing of the event left, keeps its sentence beside the note, which says the plan has no booking now", async (_how, became, fields, said) => {
    entries = [hallAt(0, 300)];
    transitionBookingMock.mockImplementation(() => {
      entries = [];
      return Promise.reject(changedSince(fields, { ...bookingRow(HALL, 0, 300), ...became }));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    confirmShownTime();
    await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("This plan has no booking in the Diary now — times live in the Diary."); });
    await untilQuiet();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(screen.getByTestId("when-ribbon-say").textContent).toBe(said);
    expect(ribbonWords()).not.toContain("isn't in the Diary yet");
  });
});

describe("the sentence that names the event's other booking speaks of that booking where it stands", () => {
  it.each(["refused because it was released", "given no answer, and then released"] as const)("after a confirmation %s, the sentence goes once a colleague moves the other booking: the day and hours it names are no longer so", async (how) => {
    entries = [hallAt(0, 300), secondOption()];
    transitionBookingMock.mockImplementation(() => {
      entries = [secondOption()];
      return Promise.reject(how === "refused because it was released"
        ? changedSince(["state"], { ...bookingRow(HALL, 0, 300), status: "released", state: "released" })
        : new ApiError(0, "Network error", "NETWORK_ERROR"));
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    confirmShownTime();
    await waitFor(() => { expect(alertText() ?? "").toContain("another booking of this event in this room: Thu 17 Sept, 18:30 – 23:30."); });
    await untilQuiet();
    entries = [entry(SECOND_OPTION, HALL, "Hall dinner", 1500, 1800)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u); });
    await untilQuiet();
    expect(alertText()).toBeNull();
  });
});

describe("a time typed in the field says what became of it, only while there is something to send", () => {
  it("kept while a marker is saved, its booking released and the bar now on the event's other option: it is not sent, and the ribbon names that other booking rather than inviting Set", async () => {
    entries = [hallAt(0, 300), secondOption()];
    const saved = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementation(() => saved.promise);
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    entries = [secondOption()];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(document.querySelector(".when-ribbon__day")?.textContent).toBe("Thu 17 Sept"); });
    await act(async () => { saved.resolve({ phases: linked.phases }); await saved.promise; });
    await untilQuiet();
    expect(bookingWriteMock).not.toHaveBeenCalled();
    expect(typedSaid()).toBe("The time you typed was not sent, because the ribbon now shows another booking of this event in this room: Thu 17 Sept, 18:30 – 23:30. Check it is the one you mean before you press Set.");
    expect(ribbonWords()).not.toContain("Press Set to send it");
    expect(timeField().value).toBe("20:00-23:00");
  });

  it("kept while the person's own move is out, which is refused because the booking was released, and the bar then on the event's other option: one sentence says what happened, the other names that booking, and nothing invites Set", async () => {
    entries = [hallAt(0, 300), secondOption()];
    const reread = deferred<CalendarResponse>();
    let released = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (released ? reread.promise : Promise.resolve(calendarFor(from, to))));
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { entries = [secondOption()]; released = true; reject(notActive()); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    act(() => { refuse(); });
    await waitFor(() => { expect(alertText() ?? "").toContain("has left the Diary"); });
    // While the read after the refusal is out, the time still waits.
    expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    released = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { reread.resolve(calendarFor(String(range[1]), String(range[2]))); await reread.promise; });
    await waitFor(() => { expect(document.querySelector(".when-ribbon__day")?.textContent).toBe("Thu 17 Sept"); });
    await untilQuiet();
    expect(alertText()).toBe("The booking you asked to move has left the Diary since you last saw it, so nothing was changed.");
    expect(typedSaid()).toBe("The time you typed was not sent, because the ribbon now shows another booking of this event in this room: Thu 17 Sept, 18:30 – 23:30. Check it is the one you mean before you press Set.");
    expect(ribbonWords()).not.toContain("Press Set to send it");
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("set aside, then Set opens the question for a booking confirmed since and \"Leave it\" is pressed: nothing is left to send, and nothing says to press Set; nor once the field is cleared", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["state", "startsAt", "endsAt"], bookingRow(HALL, 60, 360, "ink"))); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    entries = [hallAt(60, 360, "ink")];
    act(() => { refuse(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u); });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    pressSet();
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("Move the confirmed booking to 20:00 – 23:00?");
    fireEvent.click(screen.getByRole("button", { name: "Leave it" }));
    expect(timeField().value).toBe("");
    expect(typedSaid()).toBeNull();
    expect(ribbonWords()).not.toContain("Press Set");
    // Typed again, then changed and cleared by hand: nothing is said of a time no longer in the field.
    fireEvent.change(timeField(), { target: { value: "21:00-23:00" } });
    fireEvent.change(timeField(), { target: { value: "" } });
    expect(typedSaid()).toBeNull();
    expect(ribbonWords()).not.toContain("Press Set");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it.each([["cleared", ""], ["changed to another time", "21:00-23:00"]] as const)("set aside, then the field %s by hand: the line about the time set aside goes, and nothing says to press Set", async (_how, value) => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360))); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    entries = [hallAt(60, 360)];
    act(() => { refuse(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u); });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    fireEvent.change(timeField(), { target: { value } });
    expect(typedSaid()).toBeNull();
    expect(ribbonWords()).not.toContain("Press Set");
    // The refusal says again what can be done, now that no typed time is said to be set aside.
    expect(alertText()).toBe(MOVED_SINCE);
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("set aside, then Set is pressed on a time the ribbon cannot read: only the hint for it is said, not that it was not sent", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360))); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    typeTime("soonish");
    entries = [hallAt(60, 360)];
    act(() => { refuse(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u); });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    pressSet();
    expect(timeField().value).toBe("soonish");
    expect(typedSaid()).toBeNull();
    expect(document.querySelector(".when-ribbon__notice--hint")?.textContent ?? "").not.toBe("");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("kept while a marker is saved and the booking goes to another room: beside the note it says the time was not sent; when the booking is back at the very place, no sentence of the moment before comes back with it", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    moveMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(new ApiError(409, "Booking moved", "EVENT_BOOKING_MOVED", { phases: linked.phases })); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    entries = [hallAt(0, 300, "hold", SALOON)];
    act(() => { refuse(); });
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("booked in another room: Saloon"); });
    await untilQuiet();
    expect(typedSaid()).toBe("The time you typed was not sent.");
    entries = [hallAt(0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    await untilQuiet();
    // What was said before the bar went is not said again of a bar that has come back.
    expect(alertText()).toBeNull();
    expect(ribbonWords()).not.toContain("The phases could not be saved.");
    expect(typedSaid()).toBe("The time you typed was not sent. Press Set to send it.");
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("kept, and the booking put on the next day at the same hours: the sentence names the day it now stands on", async () => {
    entries = [hallAt(0, 300)];
    const saved = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementation(() => saved.promise);
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    entries = [hallAt(1440, 1740)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(document.querySelector(".when-ribbon__day")?.textContent).toBe("Thu 17 Sept"); });
    await act(async () => { saved.resolve({ phases: linked.phases }); await saved.promise; });
    await untilQuiet();
    expect(bookingWriteMock).not.toHaveBeenCalled();
    expect(typedSaid()).toBe(typedMoved("Thu 17 Sept, 18:30 – 23:30"));
  });

  it("an Enter pressed again while the bar's own move is untold waits as the first did, the ribbon says the time is kept, and it goes once the read shows the booking where the bar stood at that press", async () => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    let drop: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      drop = () => { unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    await act(async () => { drop(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    // Nothing has said what became of the move: a second Enter, with the bar back where it stood, waits as the first did.
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    pressSet();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    // The move did not land: the booking stands where the bar stood at that press, and the time goes from there.
    unanswered = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { told.resolve(calendarFor(String(range[1]), String(range[2]))); await told.promise; });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(bookingWriteMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(90), endsAt: atEvening(270), seen: seenAt(0, 300) });
  });

  it("set aside after the person's own later move has landed, it never takes that move's place, nor calls that move a change since: \"Moved to …\" and its Undo stay, and the line says only that the time was not sent", async () => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    let drop: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      drop = () => { unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    await act(async () => { drop(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    // The person moves the bar again, half an hour on from where it stands, and that move is answered.
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(document.querySelector(".when-ribbon__notice--moved")?.textContent).toContain("Moved to 19:00 – 00:00.");
    expect(screen.getByText("Undo")).toBeTruthy();
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(bookingWriteMock).toHaveBeenCalledTimes(2);
  });
});

describe("a time set aside says the booking has moved only when it stands where the person never knew it to be", () => {
  it.each([
    ["the slot is taken", 409, "INK_SLOT_TAKEN", "That slot was just confirmed by someone else — the ribbon has been refreshed."],
    ["the Diary refuses it otherwise", 422, "HOLD_HYGIENE_INCOMPLETE", MOVE_FAILED],
  ] as const)("kept while the bar's own move is out, and %s: the booking is back where it stood before that move, so the line says only that the time was not sent", async (_how, status, code, refusal) => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(new ApiError(status, "Refused", code)); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    // Pressed with the bar at 18:45, where the move out would put it.
    expect(bar()).toMatch(/^Hall dinner, 18:45/u);
    typeTime("20:00-23:00");
    act(() => { refuse(); });
    await waitFor(() => { expect(typedSaid()).toBe(TYPED_NOT_SENT); });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 18:30 – 23:30/u);
    expect(alertText()).toBe(refusal);
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(ribbonWords()).not.toContain("has since moved");
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    pressSet();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(bookingWriteMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(90), endsAt: atEvening(270), seen: seenAt(0, 300) });
  });

  it("kept while the bar's own Undo is out, which gets no answer and did not land: the booking stands where the person's own move put it, so the line says only that the time was not sent", async () => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    bookingWriteMock.mockImplementationOnce(() => {
      entries = [hallAt(15, 315)];
      return Promise.resolve({});
    });
    let drop: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      drop = () => { unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    await untilQuiet();
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    // Pressed with the bar at 18:30, where the Undo out would put it.
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    typeTime("20:00-23:00");
    await act(async () => { drop(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    unanswered = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { told.resolve(calendarFor(String(range[1]), String(range[2]))); await told.promise; });
    await waitFor(() => { expect(typedSaid()).toBe(TYPED_NOT_SENT); });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 18:45 – 23:45/u);
    expect(alertText()).toBe(MOVE_FAILED);
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).toHaveBeenCalledTimes(2);
  });

  it("pressed while the bar's own move is untold, the bar back where it stood, and that move turns out to have landed: the booking stands where the person moved it, so the line says only that the time was not sent", async () => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    let drop: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      drop = () => { unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    await act(async () => { drop(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    // Nothing has said what became of the move; the bar stands where it stood before it.
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    // The move landed: the read shows the booking where the person moved it.
    entries = [hallAt(15, 315)];
    unanswered = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { told.resolve(calendarFor(String(range[1]), String(range[2]))); await told.promise; });
    await waitFor(() => { expect(typedSaid()).toBe(TYPED_NOT_SENT); });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 18:45 – 23:45/u);
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(ribbonWords()).not.toContain("has since moved");
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("kept while the bar's own move is out, which is refused because a colleague confirmed the booking where it stood: the line says only that the time was not sent, and Set asks first", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["state"], bookingRow(HALL, 0, 300, "ink"))); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bar()).toMatch(/^Hall dinner, 18:45/u);
    typeTime("20:00-23:00");
    entries = [hallAt(0, 300, "ink")];
    act(() => { refuse(); });
    await waitFor(() => { expect(typedSaid()).toBe(TYPED_NOT_SENT); });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 18:30 – 23:30/u);
    expect(alertText()).toBe("This booking has been confirmed since you last saw it, so nothing was changed.");
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    pressSet();
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("Move the confirmed booking to 20:00 – 23:00?");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("kept while the bar's own move is out, after a read under it has shown a colleague's move the bar does not draw: that read is not taken as seen, and once the move is refused the line says the booking has since moved there", async () => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360))); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    // A colleague moves the booking to 19:30 and renames it. The read lands while the move is out: the bar takes its
    // name, so the read is under it, and keeps the hours the person put it at.
    entries = [entry(HALL_BOOKING, HALL, "Hall supper", 60, 360)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall supper, 18:45 – 23:45/u); });
    typeTime("20:00-23:00");
    act(() => { refuse(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall supper, 19:30 – 00:30/u); });
    await untilQuiet();
    expect(alertText()).toBe(MOVED_SINCE_SAID);
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it.each(["once, while that move is out", "again, while the bar is held after its refusal"] as const)("Enter pressed %s: the person's second move, made from where the bar fell back while their first had no answer, is refused because that first move had landed, and the line says only that the time was not sent", async (when) => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    let drop: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      // The first move lands, and its answer is lost.
      drop = () => { entries = [hallAt(15, 315)]; unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    let refuse: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 15, 315))); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    await act(async () => { drop(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    // Nothing has told the first move: the bar stands where it stood before it, and the person moves it on from there.
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(bookingWriteMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(30), endsAt: atEvening(330), seen: seenAt(0, 300) });
    expect(bar()).toMatch(/^Hall dinner, 19:00/u);
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
    // The Diary refuses the second move: the first had put the booking at 18:45, where the person had moved it.
    const hung = getCalendarMock.mock.calls.at(-1) as unknown[];
    if (when === "once, while that move is out") {
      unanswered = false;
      act(() => { refuse(); });
    } else {
      // The read after the refusal is slow: Set is pressed again with the bar held where it stood before the first move.
      act(() => { refuse(); });
      await waitFor(() => { expect(alertText()).toBe(MOVED_SINCE); });
      expect(bar()).toMatch(/^Hall dinner, 18:30/u);
      pressSet();
      expect(typedSaid()).toBe("The time you typed is not sent yet: it waits for the Diary to answer.");
      unanswered = false;
    }
    await act(async () => { told.resolve(calendarFor(String(hung[1]), String(hung[2]))); await told.promise; });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:45 – 23:45/u); });
    await untilQuiet();
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(ribbonWords()).not.toContain("has since moved");
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).toHaveBeenCalledTimes(2);
  });

  it("set aside after a colleague's move, then the person moves the booking themselves and that move lands: \"Moved to …\" and its Undo stand, and the line says only that the time was not sent", async () => {
    entries = [hallAt(0, 300)];
    const saved = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementation(() => saved.promise);
    bookingWriteMock.mockImplementation(() => { entries = [hallAt(75, 375)]; return Promise.resolve({}); });
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    entries = [hallAt(60, 360)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    await act(async () => { saved.resolve({ phases: linked.phases }); await saved.promise; });
    await untilQuiet();
    // The colleague's move, which the person had not seen: said so.
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 19:45 – 00:45/u);
    expect(document.querySelector(".when-ribbon__notice--moved")?.textContent).toContain("Moved to 19:45 – 00:45.");
    expect(screen.getByText("Undo")).toBeTruthy();
    // The person's own move: the time was not sent, and that is all.
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock.mock.calls[0]?.[1]).toEqual({ startsAt: atEvening(75), endsAt: atEvening(375), seen: seenAt(60, 360) });
  });
});

describe("once a move of the person's own is told as made, a colleague's move of the booking after it is said, wherever it goes", () => {
  const KEPT = "The time you typed is not sent yet: it waits for the Diary to answer.";
  const phasesAnswer = (): { event: { id: string; venueId: string }; phases: readonly EventPhase[] } => ({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases });

  it("kept while the bar's own move is out, which lands, and a colleague puts the booking back where it stood before that move, read before the move's own read of the phases is over: the line says the booking has since moved there", async () => {
    entries = [hallAt(0, 300)];
    let answer: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((resolve) => {
      // The move lands at 18:45, and a colleague puts the booking back at 18:30 before the next read.
      answer = () => { entries = [hallAt(0, 300)]; resolve({}); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bar()).toMatch(/^Hall dinner, 18:45/u);
    typeTime("20:00-23:00");
    // The move's own read of the phases is slow: the calendar read that shows the colleague's put-back lands first.
    const phasesRead = deferred<{ event: { id: string; venueId: string }; phases: readonly EventPhase[] }>();
    getPhaseGraphMock.mockImplementationOnce(() => phasesRead.promise);
    await act(async () => { answer(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    expect(typedSaid()).toBe(KEPT);
    await act(async () => { phasesRead.resolve(phasesAnswer()); await phasesRead.promise; });
    await untilQuiet();
    // The Diary answered that the move was made: back at 18:30, the booking has been moved since, and that is said.
    expect(typedSaid()).toBe(typedMoved("18:30 – 23:30"));
    expect(alertText()).toBeNull();
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("kept while the bar's own Undo is out, which lands, and a colleague puts the booking back where the move had put it, read before the Undo's own read of the phases is over: the line says the booking has since moved there", async () => {
    entries = [hallAt(0, 300)];
    bookingWriteMock.mockImplementationOnce(() => { entries = [hallAt(15, 315)]; return Promise.resolve({}); });
    let answer: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((resolve) => {
      // The Undo lands at 18:30, and a colleague puts the booking at 18:45 again before the next read.
      answer = () => { entries = [hallAt(15, 315)]; resolve({}); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    await untilQuiet();
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    typeTime("20:00-23:00");
    const phasesRead = deferred<{ event: { id: string; venueId: string }; phases: readonly EventPhase[] }>();
    getPhaseGraphMock.mockImplementationOnce(() => phasesRead.promise);
    await act(async () => { answer(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:45/u); });
    expect(typedSaid()).toBe(KEPT);
    await act(async () => { phasesRead.resolve(phasesAnswer()); await phasesRead.promise; });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("18:45 – 23:45"));
    expect(alertText()).toBeNull();
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).toHaveBeenCalledTimes(2);
  });

  it("pressed while the bar's own move is untold, the bar back where it stood, and that move turns out to have landed: a colleague's move back to where the bar stood at the press is said", async () => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    let drop: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      drop = () => { unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    await act(async () => { drop(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe(KEPT);
    // The read shows the move landed: it is told as made, at 18:45.
    entries = [hallAt(15, 315)];
    unanswered = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { told.resolve(calendarFor(String(range[1]), String(range[2]))); await told.promise; });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:45 – 23:45/u); });
    await untilQuiet();
    expect(document.querySelector(".when-ribbon__notice--moved")?.textContent).toContain("Moved to 18:45 – 23:45.");
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    // A colleague then puts the booking back at 18:30, where the bar stood at the press.
    entries = [hallAt(0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("18:30 – 23:30"));
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("pressed while the person's second move is untold, made from where the bar fell back while their first had no answer: once a read shows that second move landed, a colleague's move to where the first would have put it is said", async () => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    let dropFirst: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      // The first move does not land, and gets no answer.
      dropFirst = () => { unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    let dropSecond: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      // The second move lands at 19:00, and its answer is lost.
      dropSecond = () => { entries = [hallAt(30, 330)]; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    await act(async () => { dropFirst(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    await act(async () => { dropSecond(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    // Nothing has told either move: the bar stands where it stood before both, and Enter is pressed there.
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe(KEPT);
    // The read shows the second move landed: it is told as made, at 19:00.
    unanswered = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { told.resolve(calendarFor(String(range[1]), String(range[2]))); await told.promise; });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:00 – 00:00/u); });
    await untilQuiet();
    expect(document.querySelector(".when-ribbon__notice--moved")?.textContent).toContain("Moved to 19:00 – 00:00.");
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    // A colleague moves the booking to 18:45, where the person's first move would have put it.
    entries = [hallAt(15, 315)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:45/u); });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("18:45 – 23:45"));
    expect(bookingWriteMock).toHaveBeenCalledTimes(2);
  });

  it("kept while the bar's own move is out, which gets no answer, then the person's later move lands: a colleague's move back to where the booking stood before the first move is said", async () => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    let drop: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      drop = () => { unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    // The later move lands at 19:00, and is answered.
    bookingWriteMock.mockImplementationOnce(() => { entries = [hallAt(30, 330)]; return Promise.resolve({}); });
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    await act(async () => { drop(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    unanswered = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { told.resolve(calendarFor(String(range[1]), String(range[2]))); await told.promise; });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 19:00 – 00:00/u);
    expect(document.querySelector(".when-ribbon__notice--moved")?.textContent).toContain("Moved to 19:00 – 00:00.");
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    // A colleague puts the booking back at 18:30, where it stood before the person's first move.
    entries = [hallAt(0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("18:30 – 23:30"));
    expect(bookingWriteMock).toHaveBeenCalledTimes(2);
  });

  it("set aside after a colleague's move, then the person moves the booking themselves and that move lands: a colleague's move back to where the bar stood at the press is said", async () => {
    entries = [hallAt(0, 300)];
    const saved = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementation(() => saved.promise);
    bookingWriteMock.mockImplementation(() => { entries = [hallAt(75, 375)]; return Promise.resolve({}); });
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    entries = [hallAt(60, 360)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    await act(async () => { saved.resolve({ phases: linked.phases }); await saved.promise; });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("19:30 – 00:30"));
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    await untilQuiet();
    expect(document.querySelector(".when-ribbon__notice--moved")?.textContent).toContain("Moved to 19:45 – 00:45.");
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    // A colleague puts the booking back at 18:30, where the bar stood when Enter was pressed.
    entries = [hallAt(0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    await untilQuiet();
    expect(typedSaid()).toBe(typedMoved("18:30 – 23:30"));
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });
});

describe("a kept time is never sent once its booking has been found where the person did not know it to be, though it is back where the bar stood at the press", () => {
  const KEPT = "The time you typed is not sent yet: it waits for the Diary to answer.";
  type PhasesAnswer = { event: { id: string; venueId: string }; phases: readonly EventPhase[] };
  const phasesAnswer = (): PhasesAnswer => ({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases });
  /** Every booking write sent, in order: the booking, then the hours asked with what it says the person saw. */
  const sent = (): readonly (readonly unknown[])[] => bookingWriteMock.mock.calls.map((call: readonly unknown[]) => [call[0], call[1]]);
  /** A write of the Grand Hall's booking to hours (minutes after 18:30), saying the person saw it at others. */
  const write = (start: number, end: number, seenStart: number, seenEnd: number): readonly unknown[] =>
    [HALL_BOOKING, { startsAt: atEvening(start), endsAt: atEvening(end), seen: seenAt(seenStart, seenEnd) }];
  /** The person's own move, a quarter of an hour on from 18:30. */
  const ownMove = (): readonly unknown[] => write(15, 315, 0, 300);
  /** The time typed, "20:00-23:00", sent from where the bar stood. */
  const typedFrom = (seenStart: number, seenEnd: number): readonly unknown[] => write(90, 270, seenStart, seenEnd);
  const movedSaid = (): string => document.querySelector(".when-ribbon__notice--moved")?.textContent ?? "";

  it("pressed while the bar's own move is untold, the bar back where it stood; a read tells the move as made, and a colleague puts the booking back there while that change's read of the phases is out: nothing is sent over the put-back, and the line says the booking has since moved there", async () => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    let drop: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      // The move lands at 18:45, and its answer is lost.
      drop = () => { entries = [hallAt(15, 315)]; unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    await act(async () => { drop(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe(KEPT);
    // The read tells the move as made, at 18:45: that change takes the lock to read the phases, slowly.
    const phasesRead = deferred<PhasesAnswer>();
    getPhaseGraphMock.mockImplementationOnce(() => phasesRead.promise);
    unanswered = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { told.resolve(calendarFor(String(range[1]), String(range[2]))); await told.promise; });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:45 – 23:45/u); });
    expect(movedSaid()).toContain("Moved to 18:45 – 23:45.");
    // While it is out, a colleague puts the booking back at 18:30, where the bar stood at the press.
    entries = [hallAt(0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    expect(typedSaid()).toBe(KEPT);
    await act(async () => { phasesRead.resolve(phasesAnswer()); await phasesRead.promise; });
    await untilQuiet();
    expect(sent()).toEqual([ownMove()]);
    expect(typedSaid()).toBe(typedMoved("18:30 – 23:30"));
    expect(timeField().value).toBe("20:00-23:00");
  });

  it("the same with the bar's own Undo: pressed while it is untold, the bar back where the move put it; a read tells the Undo as made, and a colleague puts the booking back where the move put it while the phases are read: nothing is sent, and the line says the booking has since moved there", async () => {
    entries = [hallAt(0, 300)];
    const told = deferred<CalendarResponse>();
    let unanswered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (unanswered ? told.promise : Promise.resolve(calendarFor(from, to))));
    // The move lands and is answered.
    bookingWriteMock.mockImplementationOnce(() => { entries = [hallAt(15, 315)]; return Promise.resolve({}); });
    let drop: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      // The Undo lands at 18:30, and its answer is lost.
      drop = () => { entries = [hallAt(0, 300)]; unanswered = true; reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    await untilQuiet();
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    await act(async () => { drop(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(screen.queryByText("Saving event times…")).toBeNull(); });
    expect(bar()).toMatch(/^Hall dinner, 18:45/u);
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe(KEPT);
    const phasesRead = deferred<PhasesAnswer>();
    getPhaseGraphMock.mockImplementationOnce(() => phasesRead.promise);
    unanswered = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { told.resolve(calendarFor(String(range[1]), String(range[2]))); await told.promise; });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30 – 23:30/u); });
    // While the phases are read, a colleague puts the booking back at 18:45, where the bar stood at the press.
    entries = [hallAt(15, 315)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:45/u); });
    expect(typedSaid()).toBe(KEPT);
    await act(async () => { phasesRead.resolve(phasesAnswer()); await phasesRead.promise; });
    await untilQuiet();
    expect(sent()).toEqual([ownMove(), write(0, 300, 15, 315)]);
    expect(typedSaid()).toBe(typedMoved("18:45 – 23:45"));
    expect(timeField().value).toBe("20:00-23:00");
  });

  it("pressed while the bar is held after the person's own move was refused because a colleague had moved the booking: the read shows their move, and they put it back where the bar stood at the press while the phases are read: nothing is sent over the put-back", async () => {
    entries = [hallAt(0, 300)];
    const reread = deferred<CalendarResponse>();
    let refused = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (refused ? reread.promise : Promise.resolve(calendarFor(from, to))));
    bookingWriteMock.mockImplementationOnce(() => {
      refused = true;
      return Promise.reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, 60, 360)));
    });
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(alertText()).toBe(MOVED_SINCE); });
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe(KEPT);
    const phasesRead = deferred<PhasesAnswer>();
    getPhaseGraphMock.mockImplementationOnce(() => phasesRead.promise);
    entries = [hallAt(60, 360)];
    refused = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { reread.resolve(calendarFor(String(range[1]), String(range[2]))); await reread.promise; });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30/u); });
    entries = [hallAt(0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    expect(typedSaid()).toBe(KEPT);
    await act(async () => { phasesRead.resolve(phasesAnswer()); await phasesRead.promise; });
    await untilQuiet();
    expect(sent()).toEqual([ownMove()]);
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(timeField().value).toBe("20:00-23:00");
  });

  it("kept while a marker is saved, two reads in a row show a colleague moving the booking and putting it back where the bar stood at the press, before the save is answered: nothing is sent", async () => {
    entries = [hallAt(0, 300)];
    const saved = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementation(() => saved.promise);
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe(KEPT);
    entries = [hallAt(60, 360)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30/u); });
    entries = [hallAt(0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    await act(async () => { saved.resolve({ phases: linked.phases }); await saved.promise; });
    await untilQuiet();
    expect(sent()).toEqual([]);
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(timeField().value).toBe("20:00-23:00");
  });

  it("kept while a marker is saved, two reads in a row show the booking where the bar stood at the press: it goes, from there", async () => {
    entries = [hallAt(0, 300)];
    const saved = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementation(() => saved.promise);
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    // A colleague renames the booking twice: each read lands (the bar takes the name), and its hours stay.
    entries = [entry(HALL_BOOKING, HALL, "Hall supper", 0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall supper, 18:30/u); });
    entries = [entry(HALL_BOOKING, HALL, "Hall banquet", 0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall banquet, 18:30/u); });
    await act(async () => { saved.resolve({ phases: linked.phases }); await saved.promise; });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toEqual([typedFrom(0, 300)]);
  });

  it("kept while a marker is saved, the booking goes to another room and comes back to the very place before the save is answered: nothing is sent", async () => {
    entries = [hallAt(0, 300)];
    const saved = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementation(() => saved.promise);
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    entries = [hallAt(0, 300, "hold", SALOON)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("booked in another room: Saloon"); });
    entries = [hallAt(0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    await act(async () => { saved.resolve({ phases: linked.phases }); await saved.promise; });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall dinner, 18:30/u);
    expect(sent()).toEqual([]);
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
    expect(timeField().value).toBe("20:00-23:00");
  });

  it.each(["while that move is out", "once a read under the bar has shown a colleague's move"] as const)("pressed %s: a read under the bar's own move shows the colleague's move the bar does not draw, and the next their put-back where the move put it, before the move is answered: nothing is sent", async (when) => {
    entries = [hallAt(0, 300)];
    let answer: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((resolve) => { answer = () => { resolve({}); }; }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    if (when === "while that move is out") typeTime("20:00-23:00");
    // The move has landed. A colleague moves the booking to 19:30 and renames it: the read lands under the bar, which
    // takes its name and keeps the hours the person put it at.
    entries = [entry(HALL_BOOKING, HALL, "Hall supper", 60, 360)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall supper, 18:45 – 23:45/u); });
    if (when !== "while that move is out") typeTime("20:00-23:00");
    expect(typedSaid()).toBe(KEPT);
    // They put it back at 18:45, where the move put it, and rename it again.
    entries = [entry(HALL_BOOKING, HALL, "Hall banquet", 15, 315)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall banquet, 18:45 – 23:45/u); });
    await act(async () => { answer(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await untilQuiet();
    expect(bar()).toMatch(/^Hall banquet, 18:45 – 23:45/u);
    expect(sent()).toEqual([ownMove()]);
    expect(typedSaid()).toBe(TYPED_NOT_SENT);
  });

  it("kept while the bar's own move is out, with reads under it that show the booking where it stood and then where the move put it: it goes, from where the move put it", async () => {
    entries = [hallAt(0, 300)];
    let answer: () => void = () => undefined;
    bookingWriteMock.mockImplementationOnce(() => new Promise((resolve) => { answer = () => { resolve({}); }; }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    typeTime("20:00-23:00");
    entries = [entry(HALL_BOOKING, HALL, "Hall supper", 0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall supper, 18:45 – 23:45/u); });
    entries = [entry(HALL_BOOKING, HALL, "Hall banquet", 15, 315)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall banquet, 18:45 – 23:45/u); });
    await act(async () => { answer(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(sent()).toEqual([ownMove(), typedFrom(15, 315)]);
  });

  it("pressed while the person's own answered move waits for its reads, the calendar under the bar still the read from before that move: it goes, from where the move put it", async () => {
    entries = [hallAt(0, 300)];
    const after = deferred<CalendarResponse>();
    let slow = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (slow ? after.promise : Promise.resolve(calendarFor(from, to))));
    bookingWriteMock.mockImplementationOnce(() => { entries = [hallAt(15, 315)]; slow = true; return Promise.resolve({}); });
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    const phasesRead = deferred<PhasesAnswer>();
    getPhaseGraphMock.mockImplementationOnce(() => phasesRead.promise);
    moveAQuarterLater();
    await waitFor(() => { expect(movedSaid()).toContain("Moved to 18:45 – 23:45."); });
    expect(bar()).toMatch(/^Hall dinner, 18:45/u);
    typeTime("20:00-23:00");
    expect(typedSaid()).toBe(KEPT);
    slow = false;
    const range = getCalendarMock.mock.calls.at(-1) as unknown[];
    await act(async () => { after.resolve(calendarFor(String(range[1]), String(range[2]))); await after.promise; });
    await act(async () => { phasesRead.resolve(phasesAnswer()); await phasesRead.promise; });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(sent()).toEqual([ownMove(), typedFrom(15, 315)]);
  });
});

describe("no sentence comes back with the bar", () => {
  it.each([
    ["the booking has moved", (): ApiError => new ApiError(409, "Booking moved", "EVENT_BOOKING_MOVED", { phases: linked.phases })],
    ["it is refused otherwise", (): ApiError => new ApiError(422, "Not valid", "EVENT_PHASES_INVALID")],
  ] as const)("a marker save answered after the read that took the booking to another room, refused because %s: nothing is said beside the note, nor when the booking is back", async (_how, failure) => {
    entries = [hallAt(0, 300)];
    let refuse: () => void = () => undefined;
    moveMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(failure()); };
    }));
    bookingWriteMock.mockResolvedValue({});
    renderRibbon();
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await untilQuiet();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    // A colleague moves the booking to the Saloon, and that read lands while the save is still out.
    entries = [hallAt(0, 300, "hold", SALOON)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("booked in another room: Saloon"); });
    // Then the save is refused.
    await act(async () => { refuse(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await untilQuiet();
    expect(screen.queryByTestId("when-ribbon-say")).toBeNull();
    expect(ribbonWords()).not.toContain("The phases could not be saved.");
    // The booking is back: what was answered while it was away is not said of it now.
    entries = [hallAt(0, 300)];
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 18:30/u); });
    await untilQuiet();
    expect(alertText()).toBeNull();
    expect(ribbonWords()).not.toContain("The phases could not be saved.");
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });
});

describe("the bar moved by hand, where the Diary refuses the move over a change made since", () => {
  // The strip is 960 px wide here (nothing is laid out, so the ribbon keeps its first width): 40 px an hour from
  // midnight, so the booking, from 18:30, stands 740 px along. The spring is run frame by frame, and every place the
  // bar's left edge is painted at is kept.
  const HOME = 740;
  const ingot = (): HTMLElement => screen.getByTestId("when-ribbon-ingot");
  /** The offset the bar is given from its hours, in pixels. */
  const offsetPx = (): number => {
    const { transform } = ingot().style;
    if (transform === "") return 0;
    const px = Number(/^translateX\((.+)px\)$/u.exec(transform)?.[1]);
    if (!Number.isFinite(px)) throw new Error(`not an offset along the strip: ${transform}`);
    return px;
  };
  /** Where the bar's left edge is seen: its hours' place and the offset from there. */
  const standsAt = (): number => Number.parseFloat(ingot().style.left) + offsetPx();
  const painted: number[] = [];
  /** One frame of the browser's: what it paints as its own scripts leave it, and then what React draws after. */
  function frame(): void {
    act(() => {
      vi.advanceTimersToNextFrame();
      painted.push(standsAt());
    });
    painted.push(standsAt());
  }
  /** Frames until the ribbon asks for no more: the spring is at rest. */
  function untilAtRest(): void {
    for (let count = 0; vi.getTimerCount() > 0; count += 1) {
      if (count > 1_200) throw new Error("the bar was still moving after twenty seconds");
      frame();
    }
  }
  /** Takes the bar by its middle, pulls it `travelPx` along and lets go. */
  function pullAndLetGo(travelPx: number, pointerId = 1): void {
    fireEvent.pointerDown(ingot(), { pointerId, clientX: 400 });
    fireEvent.pointerMove(ingot(), { pointerId, clientX: 400 + travelPx });
    painted.push(standsAt());
    fireEvent.pointerUp(ingot(), { pointerId, clientX: 400 + travelPx });
    painted.push(standsAt());
  }
  /** Every different place the bar was painted at, in the order they came. */
  const places = (): number[] => painted.filter((place, index) => index === 0 || place !== painted[index - 1]);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    painted.length = 0;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("a confirmed booking pulled an hour on and answered \"Move it\", refused because a colleague moved it: the move says the person saw it where it stood before the pull; the bar stands at the asked hours while the move is out, at the booking's own from the refusal, held, and at the colleague's once the read lands; then the hand takes it from there", async () => {
    entries = [hallAt(0, 300, "ink")];
    let refuse: () => void = () => undefined;
    let open: () => void = () => undefined;
    const shut = new Promise<void>((resolve) => { open = resolve; });
    bookingWriteMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      refuse = () => {
        // A colleague has moved the booking two hours earlier; the read after the refusal waits.
        entries = [hallAt(-120, 180, "ink")];
        getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => shut.then(() => calendarFor(from, to)));
        reject(changedSince(["startsAt", "endsAt"], bookingRow(HALL, -120, 180, "ink")));
      };
    }));
    bookingWriteMock.mockImplementation(() => new Promise(() => undefined));
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    expect([standsAt(), offsetPx()]).toEqual([HOME, 0]);
    // 43 px along is an hour and a little: let go there, the bar settles on the hour and asks.
    pullAndLetGo(43);
    untilAtRest();
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("Move the confirmed booking to 19:30 – 00:30?");
    expect([standsAt(), offsetPx()]).toEqual([HOME + 40, 0]);
    painted.length = 0;
    painted.push(standsAt());
    fireEvent.click(screen.getByRole("button", { name: "Move it" }));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    // What the person saw is the booking where it stood before the pull, not where the bar was carried to.
    expect(bookingWriteMock.mock.calls[0]?.[1]).toEqual({ startsAt: atEvening(60), endsAt: atEvening(360), seen: seenAt(0, 300, "ink") });
    for (let count = 0; count < 5; count += 1) frame();
    expect(places()).toEqual([HOME + 40]);
    // Refused: the bar is back at the booking's own hours in that commit, and is held until a read lands.
    await act(async () => { refuse(); await Promise.resolve(); });
    await waitFor(() => { expect(alertText()).toBe(MOVED_SINCE); });
    painted.push(standsAt());
    untilAtRest();
    expect([standsAt(), offsetPx()]).toEqual([HOME, 0]);
    expect(places()).toEqual([HOME + 40, HOME]);
    expect(screen.queryByText("Refreshing event times…")).not.toBeNull();
    // Held, it takes nothing from the hand.
    pullAndLetGo(43, 2);
    untilAtRest();
    expect(places()).toEqual([HOME + 40, HOME]);
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    // The read lands: the bar stands where the colleague put the booking, and went nowhere else on the way.
    await act(async () => { open(); await shut; });
    await untilQuiet();
    painted.push(standsAt());
    untilAtRest();
    expect(bar()).toMatch(/^Hall dinner, 16:30 – 21:30/u);
    expect([standsAt(), offsetPx()]).toEqual([HOME - 80, 0]);
    expect(places()).toEqual([HOME + 40, HOME, HOME - 80]);
    expect(alertText()).toBe(MOVED_SINCE);
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    // Taken again, it is pulled from where the booking now stands, and the next move says it was seen there.
    pullAndLetGo(43, 3);
    untilAtRest();
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("Move the confirmed booking to 17:30 – 22:30?");
    expect([standsAt(), offsetPx()]).toEqual([HOME - 40, 0]);
    fireEvent.click(screen.getByRole("button", { name: "Move it" }));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(bookingWriteMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(-60), endsAt: atEvening(240), seen: seenAt(-120, 180, "ink") });
  });

  it("a provisional booking let go an hour on, which a colleague confirms while the bar still settles: the move goes as the hand left it, unasked, saying the person saw a provisional booking, so the Diary refuses it; the ribbon says it was confirmed, and the bar goes back to the booking's hours", async () => {
    entries = [hallAt(0, 300)];
    bookingWriteMock.mockImplementation(() => Promise.reject(changedSince(["state"], bookingRow(HALL, 0, 300, "ink"))));
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    pullAndLetGo(43);
    frame();
    frame();
    expect(standsAt()).toBeGreaterThan(HOME + 40);
    expect(bookingWriteMock).not.toHaveBeenCalled();
    // The colleague's confirmation is read while the bar is on its way to the hour.
    entries = [hallAt(0, 300, "ink")];
    await act(async () => { live.refetch?.(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    untilAtRest();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bookingWriteMock.mock.calls[0]?.[1]).toEqual({ startsAt: atEvening(60), endsAt: atEvening(360), seen: seenAt(0, 300, "hold") });
    await waitFor(() => {
      expect(alertText()).toBe("This booking has been confirmed since you last saw it, so nothing was changed. Move it again if it still needs to change: you will be asked first.");
    });
    await untilQuiet();
    untilAtRest();
    expect(bar()).toMatch(/^Hall dinner, 18:30 – 23:30/u);
    expect([standsAt(), offsetPx()]).toEqual([HOME, 0]);
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("a provisional booking taken again as it settles and let go half an hour further on: one move is sent, from where the hand let it go the second time, and it says the person saw the booking where it stood before either pull (a guard)", async () => {
    entries = [hallAt(0, 300)];
    bookingWriteMock.mockImplementation(() => new Promise(() => undefined));
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    pullAndLetGo(43);
    frame();
    frame();
    // Two frames into its settle onto the hour, the hand takes it where it stands and carries it 20 px on.
    const stood = standsAt();
    expect(stood).toBeGreaterThan(HOME + 41);
    expect(stood).toBeLessThan(HOME + 43);
    fireEvent.pointerDown(ingot(), { pointerId: 2, clientX: 443 });
    expect(standsAt()).toBe(stood);
    for (const clientX of [447, 451, 455, 459, 463]) fireEvent.pointerMove(ingot(), { pointerId: 2, clientX });
    expect(standsAt()).toBeCloseTo(stood + 20, 6);
    fireEvent.pointerUp(ingot(), { pointerId: 2, clientX: 463 });
    untilAtRest();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bookingWriteMock.mock.calls[0]?.[1]).toEqual({ startsAt: atEvening(90), endsAt: atEvening(390), seen: seenAt(0, 300) });
    expect([standsAt(), offsetPx()]).toEqual([HOME + 60, 0]);
  });
});
