import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse, VenueRequest } from "@omnitwin/types";
import type { ReactElement } from "react";
import { DayBoardPage } from "../DayBoardPage.js";
import { formatWallTime, msToWallInput, wallInputToMs } from "../../diary/lib/board-time.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { SLOT_REQUESTS_UNAVAILABLE, SlotRequestsContext, type SlotRequestsApi } from "../../../components/requests/requests-context.js";

// ---------------------------------------------------------------------------
// The requests on the Day Board (T-1041), for the hallkeeper at the desk:
// what people in the rooms have asked for is never said to be nothing when it
// could not be read. Against a mocked calendar and the requests lane as the
// provider hands it over; the provider's own reading is proved in
// RequestsProvider.retry.test.tsx.
// ---------------------------------------------------------------------------

const { getCalendarMock, getVenueMock } = vi.hoisted(() => ({
  getCalendarMock: vi.fn<(venueId: string, from: string, to: string, signal?: AbortSignal) => Promise<CalendarResponse>>(),
  getVenueMock: vi.fn(),
}));

vi.mock("../../../api/diary.js", () => ({ getCalendar: getCalendarMock }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: getVenueMock }));
vi.mock("../../../api/hallkeeper-summary.js", () => ({ getSheetSummary: () => new Promise(() => undefined) }));
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: () => Promise.resolve(null),
  updateOperatingSettings: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../lib/event-linked-layouts.js", () => ({
  resolveEventLinkedLayouts: () => Promise.resolve({ eventName: "Chamber dinner", roomName: "Grand Hall", layouts: [], unavailableCount: 0 }),
}));
vi.mock("../../diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: () => ({ connected: true, presence: [] }),
}));
// The page wears the app shell: its sign-in and notification edges are quiet.
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
  acknowledgeEventPlanChange: () => Promise.reject(new Error("not in this test")),
}));
// Nothing changed, nobody is due, nothing to check and nobody on setup.
vi.mock("../../../api/plan-changes.js", () => ({ getAwaitingAcknowledgement: () => Promise.resolve([]) }));
vi.mock("../../../api/supplier-arrivals.js", () => ({
  listSupplierArrivals: () => Promise.resolve([]),
  listBookingSupplierArrivals: () => Promise.resolve({ booking: null, arrivals: [] }),
  recordSupplierArrivalStep: () => Promise.reject(new Error("not in this test")),
  createSupplierArrival: () => Promise.reject(new Error("not in this test")),
  updateSupplierArrival: () => Promise.reject(new Error("not in this test")),
  removeSupplierArrival: () => Promise.reject(new Error("not in this test")),
  undoSupplierArrivalStep: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../api/building-checks.js", () => ({
  getBuildingChecks: (_venueId: string, day: string) => Promise.resolve({ day, opening: [], lockup: [] }),
  markBuildingCheck: () => Promise.reject(new Error("not in this test")),
  unmarkBuildingCheck: () => Promise.reject(new Error("not in this test")),
  replaceBuildingChecks: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../api/rota.js", () => ({
  getRotaFloorWeek: (venueId: string, start: string | null) => Promise.resolve({
    venueId, timeZone: "Europe/London", weekStart: start ?? "", from: new Date().toISOString(), to: new Date().toISOString(), access: "read",
    people: [], records: [], unavailability: [], rooms: [], accounts: [], shifts: [],
  }),
}));
vi.mock("../../../api/observations.js", () => ({
  listVenueObservations: () => Promise.resolve([]),
  recordVenueObservation: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../lib/requests-live.js", () => ({
  subscribeRequestsLive: () => () => undefined,
  listensForFloorRequests: () => true,
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const DINNER = "00000000-0000-4000-8000-0000000000b1";
const ELAINE = "00000000-0000-4000-8000-0000000000ff";
const GRAHAM = "00000000-0000-4000-8000-0000000000aa";

function calendarFixture(entries: CalendarResponse["entries"]): CalendarResponse {
  return {
    venueId: VENUE,
    range: {
      from: new Date(Date.now() - 12 * 3_600_000).toISOString(),
      to: new Date(Date.now() + 12 * 3_600_000).toISOString(),
    },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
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
  };
}

function liveBooking(): CalendarResponse["entries"][number] {
  return {
    entryType: "booking",
    id: DINNER,
    spaceId: GRAND_HALL,
    kind: "ink",
    status: "active",
    state: "ink",
    title: "Chamber dinner",
    eventType: "dinner",
    startsAt: new Date(Date.now() - 30 * 60_000).toISOString(),
    endsAt: new Date(Date.now() + 90 * 60_000).toISOString(),
    rank: null,
    jointFlag: false,
    decisionAt: null,
    ownerUserId: null,
    nextAction: null,
    nextActionDueAt: null,
    eventId: null,
    seriesId: null,
  } as CalendarResponse["entries"][number];
}

/** An instant `minutes` ago. */
function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

/** An open request against the dinner, nobody's yet. */
function venueRequest(overrides: Partial<VenueRequest> = {}): VenueRequest {
  return {
    id: "00000000-0000-4000-8000-0000000000d1",
    venueId: VENUE,
    bookingId: DINNER,
    eventId: null,
    roomId: GRAND_HALL,
    roomName: "Grand Hall",
    kind: "chairs",
    quantity: 10,
    urgency: "soon",
    detail: null,
    requestedByUserId: "00000000-0000-4000-8000-0000000000fe",
    requestedByName: "Morag",
    requestedByRole: "hallkeeper",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"],
    ownerUserId: null,
    ownerName: null,
    state: "sent",
    outcome: null,
    outcomeNote: null,
    escalationDueAt: null,
    escalatedAt: null,
    acknowledgedAt: null,
    acceptedAt: null,
    resolvedAt: null,
    threadId: null,
    handoverToUserId: null,
    handoverToName: null,
    handedOverAt: null,
    underwayAt: null,
    reopenedAt: null,
    createdAt: ago(3),
    updatedAt: ago(3),
    ...overrides,
  };
}

/** The requests lane as the provider gives it, ready, with `requests`. */
function requestsLane(requests: readonly VenueRequest[], overrides: Partial<SlotRequestsApi> = {}): SlotRequestsApi {
  return { ...SLOT_REQUESTS_UNAVAILABLE, status: "ready", requests, ...overrides };
}

const OFFICE = "/hallkeeper/today";
const WALL = "/hallkeeper/today?register=wall";

/** The board inside a requests lane. */
function renderWithRequests(lane: SlotRequestsApi, path = OFFICE): void {
  const board: ReactElement = (
    <MemoryRouter initialEntries={[path]}>
      <SlotRequestsContext.Provider value={lane}>
        <DayBoardPage />
      </SlotRequestsContext.Provider>
    </MemoryRouter>
  );
  render(board);
}

/** The list "Unclaimed requests". */
function rail(): HTMLElement {
  return screen.getByRole("complementary", { name: "Unclaimed requests" });
}

const UNREAD = "The requests could not be read, so any that wait are not shown. The board tries again every 30 seconds.";

beforeEach(() => {
  // 14:00 on the venue's clock, so no case crosses midnight onto another day.
  const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
  vi.useFakeTimers({ toFake: ["Date"], now: wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now() });
  getVenueMock.mockReset();
  getVenueMock.mockResolvedValue({ id: VENUE, name: "Trades Hall" });
  getCalendarMock.mockReset();
  getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([liveBooking()])));
  useAuthStore.getState().setUser({
    id: ELAINE, email: "keeper@example.test", role: "hallkeeper", platformRole: "none", venueId: VENUE, name: "Elaine",
  });
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
  vi.useRealTimers();
});

describe("the requests that could not be read", () => {
  it("never says that nobody is waiting when the requests could not be read", async () => {
    renderWithRequests(requestsLane([], { status: "error", asReadAtMs: null }));
    await screen.findByText("Chamber dinner");
    expect(screen.queryByText("Nobody is waiting.")).toBeNull();
    expect(within(rail()).getByText("Could not be read.")).toBeTruthy();
    const notice = screen.getByText(UNREAD).closest(".dayboard-notice");
    expect(notice?.getAttribute("role")).toBe("status");
    expect(notice?.querySelector("button")).toBeNull();
    cleanup();

    // The wall has no list of them, so it is the notice alone that says it.
    renderWithRequests(requestsLane([], { status: "error", asReadAtMs: null }), WALL);
    await screen.findByText("Chamber dinner");
    expect(screen.getByText(UNREAD)).toBeTruthy();
  });

  it("says from when an old list is", async () => {
    const asReadAtMs = Date.now() - 12 * 60_000;
    const at = formatWallTime(asReadAtMs, "Europe/London");
    const old = `The requests are as read at ${at}; they could not be read since. The board tries again every 30 seconds.`;
    renderWithRequests(requestsLane([venueRequest()], { status: "error", asReadAtMs }));
    await screen.findByText("Chamber dinner");
    expect(within(rail()).getByText("1 waiting")).toBeTruthy();
    expect(within(rail()).getByText(`As read at ${at}.`)).toBeTruthy();
    expect(screen.getByText(old)).toBeTruthy();
    cleanup();

    // Somebody had the dinner's one request at that time: whether anybody
    // waits now is not known, so neither the panel nor the sentence says.
    const inHand = venueRequest({ state: "accepted", ownerUserId: GRAHAM, ownerName: "Graham" });
    renderWithRequests(requestsLane([inHand], { status: "error", asReadAtMs }));
    await screen.findByText("Chamber dinner");
    expect(within(rail()).getByText(`Nobody was waiting at ${at}.`)).toBeTruthy();
    expect(screen.queryByText("Nobody is waiting.")).toBeNull();
    expect(document.querySelector(".dayboard-summary")?.textContent).toBe("One function is live.");
    cleanup();

    // With the list current, both are said.
    renderWithRequests(requestsLane([inHand]));
    await screen.findByText("Chamber dinner");
    expect(within(rail()).getByText("Nobody is waiting.")).toBeTruthy();
    expect(document.querySelector(".dayboard-summary")?.textContent).toBe("Every request is in hand. One function is live.");
    expect(screen.queryByText(/^The requests /u)).toBeNull();
  });

  it("says that it is loading them", async () => {
    renderWithRequests(requestsLane([], { status: "loading" }));
    await screen.findByText("Chamber dinner");
    expect(within(rail()).getByText("Loading requests…").closest("[role=status]")).not.toBeNull();
    expect(screen.queryByText("Nobody is waiting.")).toBeNull();
    expect(screen.queryByText(/^The requests /u)).toBeNull();
  });

  it("claims nothing to somebody who receives no requests", async () => {
    // No provider around the board, as for an account outside the floor's team.
    render(<MemoryRouter initialEntries={[OFFICE]}><DayBoardPage /></MemoryRouter>);
    await screen.findByText("Chamber dinner");
    expect(within(rail()).getByText("Requests are for the venue’s floor team.")).toBeTruthy();
    expect(rail().querySelector(".dayboard-rail-count")).toBeNull();
    expect(screen.queryByText("Nobody is waiting.")).toBeNull();
    expect(screen.queryByText("Loading requests…")).toBeNull();
    expect(screen.queryByText(/^The requests /u)).toBeNull();
  });

  it("Refresh reads the requests too", async () => {
    getCalendarMock.mockRejectedValue(new Error("Offline"));
    const retry = vi.fn<SlotRequestsApi["retry"]>(() => Promise.resolve());
    renderWithRequests(requestsLane([], { retry }));
    const alert = await screen.findByRole("alert");
    expect(retry).not.toHaveBeenCalled();
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
