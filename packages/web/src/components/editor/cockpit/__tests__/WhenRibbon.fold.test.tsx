import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useCockpitStore } from "../../../../stores/cockpit-store.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../../../stores/layout-timeline-preview-store.js";
import { apiDefaultPhases } from "./event-phase-fixtures.js";

// ---------------------------------------------------------------------------
// The When ribbon in the planner's own fold ("Booking time"), the ribbon
// itself and not a stand-in for it.
//
// The ribbon starts when its fold is first opened: until then it reads
// nothing. From then on it stays, open or folded, so folding neither loses
// what is in it nor sends anything: a time typed and not pressed is still
// typed and still not sent; one kept by Enter while a change is being saved
// goes, or is set aside, as it would with the fold open; and what the Diary
// refused is still said when the fold is opened again.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const MIN = 60_000;
// 2026-09-16 17:30Z is 18:30 in Glasgow (BST).
const EVENING = Date.parse("2026-09-16T17:30:00.000Z");
const atEvening = (minutes: number): string => new Date(EVENING + minutes * MIN).toISOString();

const { getCalendarMock, bookingWriteMock, liveMock, linked } = vi.hoisted(() => ({
  getCalendarMock: vi.fn(),
  bookingWriteMock: vi.fn(),
  liveMock: vi.fn(),
  linked: { phases: [] as readonly unknown[] },
}));

// The rest of the cockpit, as its own shell test stands it in: no hall, no router of its own.
vi.mock("../../../../App.js", () => ({ App: () => <div data-testid="mock-editor-3d" /> }));
vi.mock("../ReferenceRoomHeader.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../ReferenceRoomHeader.js")>(),
  ReferenceRoomHeader: () => <header />,
}));
vi.mock("../CockpitRightDock.js", () => ({ CockpitRightDock: () => <aside /> }));
vi.mock("../CockpitBottom.js", () => ({ CockpitBottom: () => <footer /> }));
vi.mock("../LensSheet.js", () => ({ LensSheet: () => <div /> }));

vi.mock("../../../../api/events.js", () => ({
  moveEventPhases: vi.fn(),
  getEventPhaseGraph: () => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }),
}));
vi.mock("../../../../api/diary.js", () => ({
  getCalendar: getCalendarMock,
  moveBooking: bookingWriteMock,
  updateBookingAsSeen: bookingWriteMock,
  transitionBooking: vi.fn(),
}));
vi.mock("../../../../api/pricing.js", () => ({
  estimatePrice: () => Promise.resolve({ lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" }),
}));
vi.mock("../../../../hooks/use-linked-event.js", () => ({
  useLinkedEvent: () => ({
    status: "loaded",
    eventName: "Chamber dinner",
    graph: {
      event: { id: EVENT, venueId: VENUE, name: "Chamber dinner", startsAt: atEvening(0), endsAt: atEvening(300), guestCount: 80 },
      phases: linked.phases,
    },
  }),
}));
vi.mock("../../../../pages/diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: (enabled: boolean, onChange: () => void) => {
    liveMock(enabled, onChange);
    return { connected: true, presence: [] };
  },
}));

const { PlannerCockpit } = await import("../PlannerCockpit.js");

/** The event's booking as the Diary holds it now: minutes after 18:30. */
let hours: readonly [number, number] = [0, 300];

function calendarFor(from: string, to: string): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from, to },
    rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries: [{
      entryType: "booking", id: BOOKING, spaceId: HALL, kind: "hold", status: "active", state: "hold",
      title: "Hall dinner", eventType: "dinner", startsAt: atEvening(hours[0]), endsAt: atEvening(hours[1]),
      rank: 1, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
      eventId: EVENT, seriesId: null,
    } as CalendarResponse["entries"][number]],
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

/** The Diary's refusal of a move because a colleague has put the booking at these hours since. */
function movedTo(startMinutes: number, endMinutes: number): ApiError {
  return new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.", "BOOKING_CHANGED_SINCE_SEEN", {
    fields: ["startsAt", "endsAt"],
    booking: {
      id: BOOKING, venueId: VENUE, spaceId: HALL, eventId: EVENT, kind: "hold", status: "active", state: "hold",
      title: "Hall dinner", eventType: "dinner", startsAt: atEvening(startMinutes), endsAt: atEvening(endMinutes),
      rank: 1, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
      seriesId: null, notes: null, createdBy: null, enquiryId: null, createdAt: atEvening(-1440), updatedAt: atEvening(-60),
    },
  });
}

const fold = (): HTMLDetailsElement => {
  const found = screen.getByText("Booking time").closest("details");
  if (found === null) throw new Error("the booking time sits in a fold");
  return found;
};
/** Opens or folds the ribbon's fold, as a press of its name does. */
function press(open: boolean): void {
  fireEvent.click(screen.getByText("Booking time"));
  expect(fold().open).toBe(open);
}
const timeField = (): HTMLInputElement => screen.getByTestId<HTMLInputElement>("when-ribbon-entry");
const pressSet = (): void => { fireEvent.submit(timeField().closest("form") ?? timeField()); };
const typedSaid = (): string | null => screen.queryByTestId("when-ribbon-typed")?.textContent ?? null;
const bar = (): string => screen.getByTestId("when-ribbon-ingot").getAttribute("aria-label") ?? "";
const sentHours = (): readonly unknown[] => bookingWriteMock.mock.calls.map((call: unknown[]) => {
  const body = call[1] as Record<string, unknown>;
  return [body["startsAt"], body["endsAt"]];
});
/** Until the ribbon has finished writing and reading. */
async function untilQuiet(): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByText("Saving event times…")).toBeNull();
    expect(screen.queryByText("Refreshing event times…")).toBeNull();
  });
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
}
/** The planner with the fold open and the ribbon's bar on it. */
async function openRibbon(): Promise<void> {
  render(<MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><PlannerCockpit hasLinkedEvent /></MemoryRouter>);
  press(true);
  await screen.findByTestId("when-ribbon-ingot");
  await untilQuiet();
}
/** The bar moved a quarter of an hour later from the keys: the change that is then being saved. */
function moveAQuarterLater(): void {
  fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
  fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
}
/** A write of the booking the case answers when it chooses. */
function heldWrite(): { readonly land: () => void; readonly refuse: (error: ApiError) => void } {
  let land: () => void = () => undefined;
  let refuse: (error: ApiError) => void = () => undefined;
  bookingWriteMock.mockImplementationOnce(() => new Promise((resolve, reject) => {
    land = () => { resolve({}); };
    refuse = reject;
  }));
  return { land: () => { land(); }, refuse: (error) => { refuse(error); } };
}

beforeEach(() => {
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000ff", email: "staff@venue.example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Test User" });
  useEditorStore.setState({ venueId: VENUE, spaceId: HALL });
  linked.phases = apiDefaultPhases(EVENT);
  hours = [0, 300];
  getCalendarMock.mockReset();
  getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => Promise.resolve(calendarFor(from, to)));
  bookingWriteMock.mockReset();
  bookingWriteMock.mockResolvedValue({});
  liveMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useLayoutTimelinePreviewStore.getState().clear();
  useCockpitStore.getState().reset();
  useEditorStore.setState({ venueId: null, spaceId: null });
  useAuthStore.getState().logout();
});

describe("the When ribbon in the planner's fold", () => {
  it("reads nothing of the Diary, and listens for nothing, until the fold is first opened", async () => {
    render(<MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><PlannerCockpit hasLinkedEvent /></MemoryRouter>);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(getCalendarMock).not.toHaveBeenCalled();
    expect(liveMock).not.toHaveBeenCalled();

    press(true);
    expect(await screen.findByTestId("when-ribbon-ingot")).toBeTruthy();
    expect(getCalendarMock).toHaveBeenCalled();
    expect(liveMock).toHaveBeenCalled();
  });

  it("keeps a time typed and not pressed through folding, and sends it only when Set is pressed", async () => {
    await openRibbon();
    const field = timeField();
    field.focus();
    fireEvent.change(field, { target: { value: "20:00-23:00" } });
    press(false);
    fireEvent.blur(field);
    await untilQuiet();
    expect(bookingWriteMock).not.toHaveBeenCalled();

    press(true);
    expect(timeField()).toBe(field);
    expect(timeField().value).toBe("20:00-23:00");
    await untilQuiet();
    expect(bookingWriteMock).not.toHaveBeenCalled();
    pressSet();
    await waitFor(() => { expect(sentHours()).toEqual([[atEvening(90), atEvening(270)]]); });
  });

  it("keeps a time pressed while a change is being saved: it waits folded, says so on opening, and goes once, when the Diary has answered", async () => {
    await openRibbon();
    const write = heldWrite();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    fireEvent.change(timeField(), { target: { value: "20:00-23:00" } });
    pressSet();
    const waits = "The time you typed is not sent yet: it waits for the Diary to answer.";
    expect(typedSaid()).toBe(waits);

    press(false);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    press(true);
    expect(typedSaid()).toBe(waits);
    expect(timeField().value).toBe("20:00-23:00");

    press(false);
    hours = [15, 315];
    await act(async () => { write.land(); await Promise.resolve(); });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    hours = [90, 270];
    await untilQuiet();
    press(true);
    expect(sentHours()).toEqual([[atEvening(15), atEvening(315)], [atEvening(90), atEvening(270)]]);
    expect(typedSaid()).toBeNull();
  });

  it("keeps what the Diary refused while it was folded, and the time set aside with it, and sends neither again by itself", async () => {
    await openRibbon();
    const write = heldWrite();
    moveAQuarterLater();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    fireEvent.change(timeField(), { target: { value: "20:00-23:00" } });
    pressSet();
    press(false);

    // A colleague has moved the booking an hour later.
    hours = [60, 360];
    await act(async () => { write.refuse(movedTo(60, 360)); await Promise.resolve(); });
    await waitFor(() => { expect(bar()).toMatch(/^Hall dinner, 19:30 – 00:30/u); });
    await untilQuiet();
    for (const open of [true, false, true]) press(open);
    await untilQuiet();
    expect(screen.queryByRole("alert")?.textContent).toBe("This booking has been moved since you last saw it, so nothing was changed.");
    expect(typedSaid()).toBe("The time you typed was not sent, because the booking has since moved to 19:30 – 00:30. Press Set to send it.");
    expect(timeField().value).toBe("20:00-23:00");
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);

    pressSet();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(sentHours()[1]).toEqual([atEvening(90), atEvening(270)]);
  });
});
