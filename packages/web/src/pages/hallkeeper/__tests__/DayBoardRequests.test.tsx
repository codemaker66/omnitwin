import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { summariseRequest, type CalendarResponse, type VenueRequest } from "@omnitwin/types";
import type { ReactElement } from "react";
import { DayBoardPage } from "../DayBoardPage.js";
import type { SlotRequestsProps } from "../lib/slot-requests-contract.js";
import { boardRange, formatWallTime, msToWallInput, wallInputToMs } from "../../diary/lib/board-time.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { SLOT_REQUESTS_UNAVAILABLE, SlotRequestsContext, type SlotRequestsApi } from "../../../components/requests/requests-context.js";

// ---------------------------------------------------------------------------
// The requests on the Day Board (T-1041), for the hallkeeper at the desk:
// what people in the rooms have asked for is never said to be nothing when it
// could not be read, every request on the board opens, with or without a
// booking today, and the keyboard goes where it opened and comes back.
// Against a mocked calendar and the requests lane as the provider hands it
// over; the provider's own reading, and what became of a step kept offline,
// are proved in RequestsProvider.retry.test.tsx.
// ---------------------------------------------------------------------------

const { getCalendarMock, getVenueMock, liveUpdate } = vi.hoisted(() => ({
  getCalendarMock: vi.fn<(venueId: string, from: string, to: string, signal?: AbortSignal) => Promise<CalendarResponse>>(),
  getVenueMock: vi.fn(),
  liveUpdate: { current: null as (() => void) | null },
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
  useDiaryLive: (_enabled: boolean, onUpdate: () => void) => {
    liveUpdate.current = onUpdate;
    return { connected: true, presence: [] };
  },
}));
// The page wears the app shell: its sign-in and notification edges are quiet.
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
// The calls and notes on what is open are proven by themselves (dashboard/notes).
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
  acknowledgeEventPlanChange: () => Promise.reject(new Error("not in this test")),
}));
// Nothing changed, nobody is due, nothing to check and nobody on setup.
vi.mock("../../../api/event-day-ops.js", () => ({ getOpenUrgentIssues: () => Promise.resolve([]) }));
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
// The night: nothing happened on any, and nobody writes on one.
vi.mock("../../../api/night-close.js", async () => (await import("../../../test/quiet-nights.js")).quietNights());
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

/** The board inside a requests lane, and a way to draw it again in another. */
function renderWithRequests(lane: SlotRequestsApi, path = OFFICE): { readonly draw: (lane: SlotRequestsApi) => void } {
  const board = (requests: SlotRequestsApi): ReactElement => (
    <MemoryRouter initialEntries={[path]}>
      <SlotRequestsContext.Provider value={requests}>
        <DayBoardPage />
      </SlotRequestsContext.Provider>
    </MemoryRouter>
  );
  const { rerender } = render(board(lane));
  return { draw: (next) => { rerender(board(next)); } };
}

/** The list "Unclaimed requests". */
function rail(): HTMLElement {
  return screen.getByRole("complementary", { name: "Unclaimed requests" });
}

/** The line that names a request on the panel. */
function line(request: VenueRequest): HTMLElement {
  const words = summariseRequest(request);
  const found = [...rail().querySelectorAll<HTMLElement>(".dayboard-rail-item")].find((one) => one.textContent?.startsWith(words) === true);
  if (found === undefined) throw new Error(`No line for ${words}`);
  return found;
}

/** The ids of the requests the panel lists, in its order. */
function listed(): (string | undefined)[] {
  return [...rail().querySelectorAll<HTMLElement>("button[data-request]")].map((one) => one.dataset.request);
}

/** The request open on the panel, or null. */
function openedRequest(name: string): HTMLElement | null {
  return within(rail()).queryByRole("region", { name });
}

/** The line at the top: its words, a button where they open something. */
function nextWords(): HTMLElement {
  const words = document.querySelector<HTMLElement>(".dayboard-next .dayboard-next-line");
  if (words === null) throw new Error("No next action on the board");
  return words;
}

/** Asked for the dinner, longest ago: the one the next action names. */
const TABLES = (): VenueRequest => venueRequest({ id: "00000000-0000-4000-8000-0000000000d2", kind: "tables", quantity: 2, createdAt: ago(9) });
/** Asked for in the Grand Hall, for no booking. */
const LOOSE = (overrides: Partial<VenueRequest> = {}): VenueRequest => venueRequest({ bookingId: null, ...overrides });
const LOOSE_NAME = "Request: Chairs × 10 · Grand Hall";
/** A booking of another day. */
const TOMORROWS = "00000000-0000-4000-8000-0000000000ee";

/** A desk wide enough for the panel beside the rooms. */
function wideDesk(): { readonly mockRestore: () => void } {
  return vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
    matches: query === "(min-width: 1180px)", media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  }));
}

interface DayRead { readonly from: string; readonly to: string }

/** Today as the board asks for it: from the venue's midnight to the next. */
function todaysRead(): DayRead {
  const range = boardRange(Date.now(), "day", "Europe/London");
  return { from: new Date(range.fromMs).toISOString(), to: new Date(range.toMs).toISOString() };
}

/** Today's reads answer from `queue` in turn, then with the dinner; any other
 *  day is quiet. */
function serveToday(queue: Promise<CalendarResponse>[]): void {
  const today = todaysRead();
  getCalendarMock.mockImplementation((_venueId, from) =>
    from === today.from ? queue.shift() ?? Promise.resolve(calendarFixture([liveBooking()])) : Promise.resolve(calendarFixture([])));
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

/** Presses a button as the keyboard does: it has the focus first. */
function press(button: HTMLElement): void {
  act(() => { button.focus(); });
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
}

/** Moves the keyboard to an element, as Tab does. */
function goTo(place: HTMLElement): void {
  act(() => { place.focus(); });
  expect(document.activeElement).toBe(place);
}

/** The dinner's opened slot. */
function dinnerSlot(): HTMLElement {
  return screen.getByRole("region", { name: "Grand Hall: Chamber dinner" });
}

/** The heading of the list of requests. */
function railHeading(): HTMLElement {
  return within(rail()).getByRole("heading", { name: "Unclaimed requests" });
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
    expect(screen.getByText(UNREAD).getAttribute("role")).toBe("status");
    cleanup();

    // The wall has no list of them, so it is the notice alone that says it.
    renderWithRequests(requestsLane([], { status: "error", asReadAtMs: null }), WALL);
    await screen.findByText("Chamber dinner");
    expect(screen.getByText(UNREAD)).toBeTruthy();
  });

  it("asks for them again on a press, shows it while it runs, and asks once however often it is pressed", async () => {
    let answered = (): void => undefined;
    const retry = vi.fn<SlotRequestsApi["retry"]>(() => new Promise<void>((resolve) => { answered = resolve; }));
    const { draw } = renderWithRequests(requestsLane([], { status: "error", asReadAtMs: null, retry }));
    await screen.findByText("Chamber dinner");
    const again = screen.getByRole("button", { name: "Try again to read the requests" });
    expect(again.closest(".dayboard-notice")?.textContent).toContain(UNREAD);
    expect(again.getAttribute("aria-busy")).toBe("false");
    expect(retry).not.toHaveBeenCalled();
    again.focus();
    fireEvent.click(again);
    fireEvent.click(again);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(again.getAttribute("aria-busy")).toBe("true");
    expect(again.querySelector("[data-activity-indicator]")).not.toBeNull();

    // They could not be read this time either: it is said still, and can be asked again.
    act(() => { answered(); });
    await waitFor(() => { expect(again.getAttribute("aria-busy")).toBe("false"); });
    expect(screen.getByText(`${UNREAD} Tried again at 14:00.`)).toBeTruthy();
    fireEvent.click(again);
    expect(retry).toHaveBeenCalledTimes(2);

    // They have been read: nobody waits, and the keyboard keeps a place on the day.
    draw(requestsLane([], { retry }));
    expect(screen.queryByText(/^The requests could not be read/u)).toBeNull();
    expect(within(rail()).getByText("Nobody is waiting.")).toBeTruthy();
    await waitFor(() => { expect(document.activeElement?.className).toMatch(/dayboard-(summary|title)/u); });
  });

  it("can be asked again when a press has had no answer for 25 seconds", async () => {
    const retry = vi.fn<SlotRequestsApi["retry"]>(() => new Promise<void>(() => undefined));
    renderWithRequests(requestsLane([], { status: "error", asReadAtMs: null, retry }));
    await screen.findByText("Chamber dinner");
    const again = screen.getByRole("button", { name: "Try again to read the requests" });
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.now() });
    fireEvent.click(again);
    await act(async () => { await vi.advanceTimersByTimeAsync(24_000); });
    expect(again.getAttribute("aria-busy")).toBe("true");
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(again.getAttribute("aria-busy")).toBe("false");
    fireEvent.click(again);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it("says from when an old list is", async () => {
    const asReadAtMs = Date.now() - 12 * 60_000;
    const at = formatWallTime(asReadAtMs, "Europe/London");
    const old = `The requests are as read at ${at}; they could not be read since. The board tries again every 30 seconds.`;
    renderWithRequests(requestsLane([venueRequest()], { status: "error", asReadAtMs }));
    await screen.findByText("Chamber dinner");
    expect(within(rail()).getByText("1 waiting")).toBeTruthy();
    // Beside the count, on the line that is there: what comes and goes by itself moves no request under it.
    expect(within(rail()).getByText(`as read at ${at}`).closest(".dayboard-rail-count")?.textContent).toContain("1 waiting");
    expect(screen.getByText(old)).toBeTruthy();
    cleanup();

    // Somebody had the dinner's one request at that time: whether anybody
    // waits now is not known, so the panel and the sentence say how it was.
    const inHand = venueRequest({ state: "accepted", ownerUserId: GRAHAM, ownerName: "Graham" });
    renderWithRequests(requestsLane([inHand], { status: "error", asReadAtMs }));
    await screen.findByText("Chamber dinner");
    expect(within(rail()).getByText("Nobody is left waiting")).toBeTruthy();
    expect(within(rail()).getByText(`as read at ${at}`).closest(".dayboard-rail-count")?.textContent).toContain("Nobody is left waiting");
    expect(screen.queryByText("Nobody is waiting.")).toBeNull();
    expect(document.querySelector(".dayboard-summary")?.textContent).toBe("Every request was in hand. One function is live.");
    // Its other wording keeps its room under it, for the eye and the ear alike not there.
    const held = (): readonly string[] => [...document.querySelectorAll(".dayboard-summary-held[aria-hidden='true']")].map((words) => words.textContent ?? "");
    expect(held()).toEqual(["Every request is in hand. One function is live."]);
    cleanup();

    // With the list current, both say how it is.
    renderWithRequests(requestsLane([inHand]));
    await screen.findByText("Chamber dinner");
    expect(within(rail()).getByText("Nobody is waiting.")).toBeTruthy();
    expect(within(rail()).queryByText(/^as read at/u)).toBeNull();
    expect(document.querySelector(".dayboard-summary")?.textContent).toBe("Every request is in hand. One function is live.");
    expect(held()).toEqual(["Every request was in hand. One function is live."]);
    expect(screen.queryByText(/^The requests /u)).toBeNull();
  });

  it("reads them again from the foot of the board, once for each press that finds no read on its way", async () => {
    const reads: ReturnType<typeof deferred<undefined>>[] = [];
    const retry = vi.fn<SlotRequestsApi["retry"]>(() => {
      const read = deferred<undefined>();
      reads.push(read);
      return read.promise;
    });
    renderWithRequests(requestsLane([venueRequest()], { status: "error", asReadAtMs: Date.now() - 12 * 60_000, retry }));
    await screen.findByText("Chamber dinner");
    const again = screen.getByRole("button", { name: "Try again to read the requests" });
    expect(again.closest(".dayboard-foot")).not.toBeNull();
    expect(again.getAttribute("aria-busy")).toBe("false");
    press(again);
    expect(again.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(again);
    expect(retry).toHaveBeenCalledTimes(1);
    // It failed too: the words stay, and the button is ready for the next press.
    await act(async () => { reads[0]?.resolve(undefined); await Promise.resolve(); });
    expect(again.getAttribute("aria-busy")).toBe("false");
    expect(document.activeElement).toBe(again);
    fireEvent.click(again);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it("are asked for by the one press for everything too, though the day is on its way already, and it shows until they answer", async () => {
    const asked = deferred<undefined>();
    const retry = vi.fn<SlotRequestsApi["retry"]>(() => asked.promise);
    renderWithRequests(requestsLane([venueRequest()], { status: "error", asReadAtMs: Date.now() - 12 * 60_000, retry }));
    await screen.findByText("Chamber dinner");
    getCalendarMock.mockRejectedValueOnce(new Error("Unavailable"));
    act(() => { liveUpdate.current?.(); });
    const again = await screen.findByRole("button", { name: "Try again" });

    // A colleague's change has the day read again when the press comes.
    let dayFails: () => void = () => undefined;
    getCalendarMock.mockReturnValueOnce(new Promise((_resolve, reject) => { dayFails = () => { reject(new Error("Unavailable")); }; }));
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(again.getAttribute("aria-busy")).toBe("true"); });
    const days = getCalendarMock.mock.calls.length;
    press(again);
    expect(getCalendarMock).toHaveBeenCalledTimes(days);
    expect(retry).toHaveBeenCalledTimes(1);

    dayFails();
    await waitFor(() => { expect(document.querySelector(".dayboard-status")?.textContent).toMatch(/^Updated/u); });
    expect(again.getAttribute("aria-busy")).toBe("true");
    await act(async () => { asked.resolve(undefined); await Promise.resolve(); });
    expect(again.getAttribute("aria-busy")).toBe("false");
  });

  it("tells the function that is open from when they are, and nothing while they are current", async () => {
    const asReadAtMs = Date.now() - 12 * 60_000;
    function Slot({ asReadAtMs: at = null, timeZone }: SlotRequestsProps): ReactElement {
      return <span data-testid="slot-requests">{at === null ? "current" : `as read ${formatWallTime(at, timeZone ?? "none")}`}</span>;
    }
    const board = (lane: SlotRequestsApi): ReactElement => (
      <MemoryRouter initialEntries={[OFFICE]}>
        <SlotRequestsContext.Provider value={lane}><DayBoardPage slotRequests={Slot} /></SlotRequestsContext.Provider>
      </MemoryRouter>
    );
    const { rerender } = render(board(requestsLane([venueRequest()])));
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,/u }));
    expect((await screen.findByTestId("slot-requests")).textContent).toBe("current");
    rerender(board(requestsLane([venueRequest()], { status: "error", asReadAtMs })));
    expect(screen.getByTestId("slot-requests").textContent).toBe(`as read ${formatWallTime(asReadAtMs, "Europe/London")}`);
  });

  it("says that it is loading them", async () => {
    renderWithRequests(requestsLane([], { status: "loading" }));
    // The rooms wait two seconds for them, and no longer.
    await screen.findByText("Chamber dinner", undefined, { timeout: 5_000 });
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

describe("every request on the board opens", () => {
  it("opens a request that belongs to no booking", async () => {
    const loose = LOOSE();
    const move = vi.fn<SlotRequestsApi["move"]>();
    renderWithRequests(requestsLane([TABLES(), loose], { move }));
    await screen.findByText("Chamber dinner");
    expect(line(loose)).toHaveProperty("disabled", false);
    expect(line(loose).dataset.request).toBe(loose.id);
    expect(line(loose).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(line(loose));

    const opened = openedRequest(LOOSE_NAME);
    if (opened === null) throw new Error("The request did not open");
    expect(within(opened).getByText("Grand Hall · no booking")).toBeTruthy();
    expect(line(loose).getAttribute("aria-expanded")).toBe("true");
    // After the count and its notes, before the list.
    expect(opened.compareDocumentPosition(line(loose)) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(within(rail()).getByText("2 waiting").compareDocumentPosition(opened) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    fireEvent.click(within(opened).getByRole("button", { name: "I’ll do it" }));
    expect(move).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledWith(loose, { to: "accepted" });
  });

  it("opens a request whose booking is not on today's board", async () => {
    const elsewhere = venueRequest({ bookingId: TOMORROWS });
    const nowhere = venueRequest({ id: "00000000-0000-4000-8000-0000000000d3", bookingId: null, roomName: null, kind: "cleaning", quantity: null, createdAt: ago(1) });
    renderWithRequests(requestsLane([TABLES(), elsewhere, nowhere]));
    await screen.findByText("Chamber dinner");
    fireEvent.click(line(elsewhere));
    const opened = openedRequest(LOOSE_NAME);
    expect(opened).not.toBeNull();
    expect(within(opened ?? document.body).getByText("Grand Hall · its booking is not on today’s board")).toBeTruthy();
    // One at a time; and a room that nobody named is not named.
    fireEvent.click(line(nowhere));
    expect(openedRequest(LOOSE_NAME)).toBeNull();
    expect(within(openedRequest("Request: Cleaning") ?? document.body).getByText("No booking")).toBeTruthy();
  });

  it("keeps a request open whose booking is moved off today", async () => {
    const dinner = venueRequest();
    renderWithRequests(requestsLane([TABLES(), dinner]));
    await screen.findByText("Chamber dinner");
    fireEvent.click(line(dinner));
    expect(screen.getByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeTruthy();
    expect(openedRequest(LOOSE_NAME)).toBeNull();

    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([])));
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(screen.queryByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeNull(); });
    expect(within(openedRequest(LOOSE_NAME) ?? document.body).getByText("Grand Hall · its booking is not on today’s board")).toBeTruthy();
  });

  it("opens the one named at the top from its words, and leaves Take it beside them", async () => {
    const loose = LOOSE({ createdAt: ago(20) });
    const { draw } = renderWithRequests(requestsLane([loose, TABLES()]));
    await screen.findByText("Chamber dinner");
    const words = nextWords();
    expect(words.tagName).toBe("BUTTON");
    expect(words.textContent).toBe("Chairs × 10 · Grand Hall · waiting 20\u00a0min");
    expect(words.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: "Take it" }).getAttribute("aria-describedby")).toBe(words.id);
    fireEvent.click(words);
    expect(openedRequest(LOOSE_NAME)).not.toBeNull();
    expect(nextWords().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Take it" })).toBeTruthy();
    // It is still not repeated in the list.
    expect(listed()).toEqual([TABLES().id]);
    fireEvent.click(nextWords());
    expect(openedRequest(LOOSE_NAME)).toBeNull();

    // While it is being taken the line says so, and its words open nothing.
    draw(requestsLane([loose, TABLES()], { busyIds: new Set([loose.id]) }));
    expect(screen.getByText("Taking it…")).toBeTruthy();
    expect(nextWords().tagName).toBe("SPAN");
    // One with a slot on the board stays as it was: Take it is the one action.
    draw(requestsLane([TABLES()]));
    expect(nextWords().tagName).toBe("SPAN");
  });

  it("closes on a second press, on Close and on Escape", async () => {
    const loose = LOOSE();
    renderWithRequests(requestsLane([TABLES(), loose]));
    await screen.findByText("Chamber dinner");
    const open = (): void => {
      fireEvent.click(line(loose));
      expect(openedRequest(LOOSE_NAME)).not.toBeNull();
    };
    open();
    fireEvent.click(line(loose));
    expect(openedRequest(LOOSE_NAME)).toBeNull();
    open();
    fireEvent.click(within(rail()).getByRole("button", { name: "Close, back to the requests" }));
    expect(openedRequest(LOOSE_NAME)).toBeNull();
    open();
    fireEvent.keyDown(line(loose), { key: "Escape" });
    expect(openedRequest(LOOSE_NAME)).toBeNull();
    // A slot opened from its own room takes its place.
    open();
    fireEvent.click(screen.getByRole("button", { name: /^Chamber dinner,/u }));
    expect(screen.getByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeTruthy();
    expect(openedRequest(LOOSE_NAME)).toBeNull();
  });

  it("stays open once it is taken, and goes when it is settled", async () => {
    const loose = LOOSE();
    const mine = { ...loose, state: "accepted" as const, ownerUserId: ELAINE, ownerName: "Elaine" };
    const yours = "Yours, with no booking on today’s board:";
    const { draw } = renderWithRequests(requestsLane([TABLES(), loose]));
    await screen.findByText("Chamber dinner");
    expect(within(rail()).queryByText(yours)).toBeNull();
    fireEvent.click(line(loose));

    draw(requestsLane([TABLES(), mine]));
    const opened = openedRequest(LOOSE_NAME);
    expect(within(opened ?? document.body).getByRole("button", { name: "Hand over" })).toBeTruthy();
    // It is nobody's to wait for now, and stays where its owner finds it.
    expect(within(rail()).getByText("1 waiting")).toBeTruthy();
    expect(within(rail()).getByText(yours)).toBeTruthy();
    expect(line(mine).textContent).toBe("Chairs × 10 · Grand Hall");
    expect(line(mine).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(within(rail()).getByRole("button", { name: "Close, back to the requests" }));
    expect(openedRequest(LOOSE_NAME)).toBeNull();
    fireEvent.click(line(mine));
    expect(within(openedRequest(LOOSE_NAME) ?? document.body).getByRole("button", { name: "Done" })).toBeTruthy();

    draw(requestsLane([TABLES()]));
    expect(openedRequest(LOOSE_NAME)).toBeNull();
    expect(within(rail()).queryByText(yours)).toBeNull();
    // Reopened later, it waits like any other and does not open by itself.
    draw(requestsLane([TABLES(), loose]));
    expect(line(loose).getAttribute("aria-expanded")).toBe("false");
    expect(openedRequest(LOOSE_NAME)).toBeNull();
  });

  it("lets go of a settled request's booking too, so that it does not open by itself when it comes onto today", async () => {
    const tomorrows = venueRequest({ bookingId: TOMORROWS });
    const { draw } = renderWithRequests(requestsLane([TABLES(), tomorrows]));
    await screen.findByText("Chamber dinner");
    fireEvent.click(line(tomorrows));
    expect(openedRequest(LOOSE_NAME)).not.toBeNull();
    draw(requestsLane([TABLES()]));
    expect(openedRequest(LOOSE_NAME)).toBeNull();

    const ceilidh = { ...liveBooking(), id: TOMORROWS, spaceId: SALOON, title: "Ceilidh" } as CalendarResponse["entries"][number];
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([liveBooking(), ceilidh])));
    act(() => { liveUpdate.current?.(); });
    await screen.findByRole("button", { name: /^Ceilidh,/u });
    expect(screen.queryByRole("region", { name: "Saloon: Ceilidh" })).toBeNull();
    expect(railHeading()).toBeTruthy();
  });

  it("lists as the reader's own only what they have with no booking today", async () => {
    const taken = { state: "accepted" as const, ownerUserId: ELAINE, ownerName: "Elaine" };
    const id = (n: number): string => `00000000-0000-4000-8000-0000000000e${String(n)}`;
    renderWithRequests(requestsLane([
      venueRequest({ id: id(1), ...taken }),
      venueRequest({ id: id(2), ...taken, bookingId: TOMORROWS }),
      LOOSE({ id: id(3), ...taken, ownerUserId: GRAHAM, ownerName: "Graham" }),
      // Handed on and not taken yet: nobody's, so it waits with the others.
      LOOSE({ id: id(4), ...taken, state: "handed-over", handoverToUserId: GRAHAM, handoverToName: "Graham" }),
    ]));
    await screen.findByText("Chamber dinner");
    expect(listed()).toEqual([id(2)]);
    expect(nextWords().textContent).toContain("handed to Graham");
    // Another day's board has no word of them: they are today's work.
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => { expect(screen.queryByRole("complementary", { name: "Unclaimed requests" })).not.toBeNull(); });
    expect(listed()).toEqual([id(4)]);
  });

  describe("what could not be sent", () => {
    const refused = { id: "step-1", bookingId: null, requestId: LOOSE().id, message: "Your “I’ll do it” on Chairs × 10 was not sent. Graham has this." };
    // The dinner's own, whose request has left the board with its card.
    const dinners = {
      id: "step-2", bookingId: DINNER, requestId: venueRequest().id, onlyCopy: true as const,
      message: "Chairs × 10 is no longer on the board, so what you had written was not sent. What you wrote: “They are on”",
    };
    // Another day's booking has no slot here to say it.
    const tomorrows = { id: "step-3", bookingId: TOMORROWS, requestId: LOOSE().id, message: "Your “Seen” on Glasses × 40 was not sent." };
    const openTheDinner = (): void => {
      fireEvent.click(screen.getByRole("button", { name: /^Chamber dinner,/u }));
      expect(dinnerSlot()).toBeTruthy();
    };

    it("is told in the list, a booking's own for as long as its slot is not open", async () => {
      const dismissNotice = vi.fn<SlotRequestsApi["dismissNotice"]>();
      renderWithRequests(requestsLane([TABLES()], { notices: [refused, dinners, tomorrows], dismissNotice }));
      await screen.findByText("Chamber dinner");
      for (const { message } of [refused, dinners, tomorrows]) expect(within(rail()).getByText(message)).toBeTruthy();
      // The open slot says its own.
      openTheDinner();
      expect(within(rail()).queryByText(dinners.message)).toBeNull();
      expect(within(rail()).getByText(tomorrows.message)).toBeTruthy();
      fireEvent.click(within(dinnerSlot()).getByRole("button", { name: "Close, back to the rooms" }));
      expect(within(rail()).getByText(dinners.message)).toBeTruthy();

      const notice = within(rail()).getByText(refused.message).closest<HTMLElement>("[role=status]");
      fireEvent.click(within(notice ?? document.body).getByRole("button", { name: "OK" }));
      expect(dismissNotice).toHaveBeenCalledTimes(1);
      expect(dismissNotice).toHaveBeenCalledWith("step-1");
    });

    it("is told above the rooms on a wide desk while an open slot stands in the list's place", async () => {
      const wide = wideDesk();
      try {
        const dismissNotice = vi.fn<SlotRequestsApi["dismissNotice"]>();
        renderWithRequests(requestsLane([TABLES()], { notices: [dinners, tomorrows], dismissNotice }));
        await screen.findByText("Chamber dinner");
        expect(within(rail()).getByText(tomorrows.message)).toBeTruthy();
        openTheDinner();
        expect(screen.queryByRole("complementary", { name: "Unclaimed requests" })).toBeNull();
        expect(screen.queryByText(dinners.message)).toBeNull();
        const notice = screen.getByText(tomorrows.message).closest<HTMLElement>(".dayboard-notice");
        expect(notice?.getAttribute("role")).toBe("status");
        press(within(notice ?? document.body).getByRole("button", { name: "OK" }));
        expect(dismissNotice).toHaveBeenCalledWith("step-3");
        // The keyboard is somewhere that stays once the notice has gone.
        expect(document.activeElement).not.toBe(document.body);
        expect(notice?.contains(document.activeElement)).toBe(false);
      } finally {
        wide.mockRestore();
      }
    });

    it("is told once on the card of a request that is open in the list, and in the list again when it closes", async () => {
      renderWithRequests(requestsLane([TABLES(), LOOSE()], { notices: [refused] }));
      await screen.findByText("Chamber dinner");
      expect(within(rail()).getByText(refused.message)).toBeTruthy();
      fireEvent.click(line(LOOSE()));
      expect(screen.getAllByText(refused.message)).toHaveLength(1);
      expect(within(openedRequest(LOOSE_NAME) ?? document.createElement("div")).getByText(refused.message)).toBeTruthy();
      fireEvent.click(within(rail()).getByRole("button", { name: "Close, back to the requests" }));
      expect(within(rail()).getByText(refused.message)).toBeTruthy();
    });

    it("is not told on the wall, where anybody may read it", async () => {
      renderWithRequests(requestsLane([TABLES()], { notices: [refused, dinners, tomorrows] }), WALL);
      await screen.findByText("Chamber dinner");
      for (const { message } of [refused, dinners, tomorrows]) expect(screen.queryByText(message)).toBeNull();
    });
  });

  describe("what a client wrote that nobody has opened", () => {
    const WROTE = (overrides: Partial<VenueRequest> = {}): VenueRequest => venueRequest({
      state: "resolved", outcome: "done", ownerUserId: "00000000-0000-4000-8000-0000000000aa", ownerName: "Callum", createdAt: ago(200), resolvedAt: ago(60),
      clientWrote: { messageId: "00000000-0000-4000-8000-0000000000e1", by: "Morag", words: "Two are broken.", count: 1, at: ago(5) },
      ...overrides,
    });
    const WORDS = "Chairs × 10 · Grand Hall · Morag wrote after this was finished, 5\u00a0min ago: “Two are broken.”";

    it("stands at the top with its request, is not there to be taken, and opens where it is answered", async () => {
      renderWithRequests(requestsLane([WROTE()]));
      await screen.findByText("Chamber dinner");
      expect(document.querySelector(".dayboard-next-label")?.textContent).toBe("A client wrote");
      expect(nextWords().textContent).toBe(WORDS);
      expect(screen.queryByRole("button", { name: "Take it" })).toBeNull();
      expect(within(rail()).getByText("1 waiting")).toBeTruthy();
      expect(within(rail()).getByText("It is the one named at the top.")).toBeTruthy();
      fireEvent.click(nextWords());
      expect(dinnerSlot()).toBeTruthy();
    });

    it("is listed in its turn beside the requests nobody has", async () => {
      renderWithRequests(requestsLane([WROTE(), TABLES()]));
      await screen.findByText("Chamber dinner");
      expect(within(rail()).getByText("2 waiting")).toBeTruthy();
      expect(line(WROTE()).textContent).toBe(WORDS);
    });

    it("quotes nobody on the wall, where anybody may read it", async () => {
      renderWithRequests(requestsLane([WROTE()]), WALL);
      await screen.findByText("Chamber dinner");
      expect(nextWords().textContent).toBe("Chairs × 10 · Grand Hall · a client wrote after this was finished, 5\u00a0min ago");
      expect(document.body.textContent).not.toMatch(/Morag|Two are broken/u);
    });
  });

  it("the line at the top stays in view until the card of the request it names is open, and again once that has closed", async () => {
    renderWithRequests(requestsLane([TABLES(), LOOSE()]));
    await screen.findByText("Chamber dinner");
    const strip = (): string | null => document.querySelector(".dayboard-next")?.getAttribute("data-opened") ?? null;
    expect(strip()).toBeNull();
    // Another request's card leaves it where it is: it says something else.
    fireEvent.click(line(LOOSE()));
    expect(openedRequest(LOOSE_NAME)).not.toBeNull();
    expect(strip()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Chamber dinner,/u }));
    expect(dinnerSlot()).toBeTruthy();
    expect(strip()).toBe("true");
    fireEvent.click(within(dinnerSlot()).getByRole("button", { name: /^Close/u }));
    expect(strip()).toBeNull();
    cleanup();
    // One with no booking opens in the list, and is as much in view there.
    renderWithRequests(requestsLane([LOOSE()]));
    await screen.findByText("Chamber dinner");
    fireEvent.click(nextWords());
    expect(openedRequest(LOOSE_NAME)).not.toBeNull();
    expect(strip()).toBe("true");
  });

  it("opens nothing on the wall", async () => {
    renderWithRequests(requestsLane([LOOSE()]), WALL);
    await screen.findByText("Chamber dinner");
    expect(nextWords().tagName).toBe("SPAN");
    fireEvent.click(nextWords());
    expect(screen.queryByRole("region", { name: LOOSE_NAME })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Unclaimed requests" })).toBeNull();
  });

  it("a request on a booking of today opens the booking", async () => {
    renderWithRequests(requestsLane([TABLES(), venueRequest()]));
    await screen.findByText("Chamber dinner");
    const button = within(rail()).getByRole("button", { name: /^Chairs × 10/u });
    expect(button.getAttribute("aria-expanded")).toBeNull();
    fireEvent.click(button);
    expect(screen.getByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeTruthy();
    expect(openedRequest(LOOSE_NAME)).toBeNull();
  });

  it("comes into view: once on a narrow screen, and from the panel's top on a wide desk", async () => {
    const intoView = vi.fn();
    const toTop = vi.fn();
    const kept = { view: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView"), to: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo") };
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: function (this: HTMLElement, how: unknown) { intoView(this.className, how); } });
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: function (this: HTMLElement, how: unknown) { toTop(this.className, how); } });
    try {
      const lane = requestsLane([TABLES(), LOOSE()]);
      const { draw } = renderWithRequests(lane);
      await screen.findByText("Chamber dinner");
      fireEvent.click(line(LOOSE()));
      expect(intoView.mock.calls).toEqual([["dayboard-rail-open", { block: "nearest" }]]);
      draw({ ...lane });
      expect(intoView).toHaveBeenCalledTimes(1);
      cleanup();

      const wide = wideDesk();
      try {
        renderWithRequests(lane);
        await screen.findByText("Chamber dinner");
        fireEvent.click(line(LOOSE()));
        expect(toTop.mock.calls).toEqual([["dayboard-panel-body", { top: 0 }]]);
        expect(intoView).toHaveBeenCalledTimes(1);
      } finally {
        wide.mockRestore();
      }
    } finally {
      for (const [name, before] of [["scrollIntoView", kept.view], ["scrollTo", kept.to]] as const) {
        if (before === undefined) Reflect.deleteProperty(HTMLElement.prototype, name);
        else Object.defineProperty(HTMLElement.prototype, name, before);
      }
    }
  });
});

describe("the keyboard's place on a narrower screen", () => {
  it("goes into the booking under its room, and back to the line above the rooms", async () => {
    const dinner = venueRequest();
    renderWithRequests(requestsLane([TABLES(), dinner]));
    await screen.findByText("Chamber dinner");
    press(line(dinner));
    expect(document.activeElement).toBe(dinnerSlot());
    // The list stays above the rooms: a second press on the line goes there again.
    press(line(dinner));
    expect(document.activeElement).toBe(dinnerSlot());
    press(within(dinnerSlot()).getByRole("button", { name: "Close, back to the rooms" }));
    expect(document.activeElement).toBe(line(dinner));
  });

  it("brings the line back into sight when the person closes the booking, and moves nothing when it closes by itself", async () => {
    const kept = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    const intoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: function (this: HTMLElement, how: unknown) { intoView(this, how); } });
    try {
      const dinner = venueRequest();
      const { draw } = renderWithRequests(requestsLane([TABLES(), dinner]));
      await screen.findByText("Chamber dinner");
      press(line(dinner));
      intoView.mockClear();
      press(within(dinnerSlot()).getByRole("button", { name: "Close, back to the rooms" }));
      expect(document.activeElement).toBe(line(dinner));
      expect(intoView.mock.calls).toEqual([[line(dinner), { block: "nearest" }]]);

      press(line(dinner));
      intoView.mockClear();
      fireEvent.keyDown(dinnerSlot(), { key: "Escape" });
      expect(intoView.mock.calls).toEqual([[line(dinner), { block: "nearest" }]]);

      // A colleague finishes the one that is open in the list: the keyboard has
      // its place, and the page stays where the person is reading.
      const loose = LOOSE();
      draw(requestsLane([TABLES(), loose]));
      press(line(loose));
      expect(document.activeElement).toBe(openedRequest(LOOSE_NAME));
      intoView.mockClear();
      draw(requestsLane([TABLES()]));
      expect(document.activeElement).toBe(railHeading());
      expect(intoView).not.toHaveBeenCalled();
    } finally {
      if (kept === undefined) Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      else Object.defineProperty(HTMLElement.prototype, "scrollIntoView", kept);
    }
  });
});

describe("the keyboard's place when what became of an answer is put away", () => {
  const said = { id: "step-1", bookingId: DINNER, requestId: LOOSE().id, message: "Your “Done” on Chairs × 10 was not sent. Graham has this now." };

  it("is the list's heading on a narrow screen too, with another booking open or none", async () => {
    for (const open of [false, true]) {
      const { draw } = renderWithRequests(requestsLane([TABLES()], { notices: [{ ...said, bookingId: open ? TOMORROWS : DINNER }] }));
      fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,/u }));
      if (!open) fireEvent.click(within(dinnerSlot()).getByRole("button", { name: "Close, back to the rooms" }));
      press(within(rail()).getByRole("button", { name: "OK" }));
      draw(requestsLane([TABLES()], { notices: [] }));
      expect(document.activeElement).toBe(railHeading());
      cleanup();
    }
  });
});

describe("the keyboard's place on a wide desk", () => {
  let wide: { readonly mockRestore: () => void };
  beforeEach(() => { wide = wideDesk(); });
  afterEach(() => { wide.mockRestore(); });

  /** Six requests for the dinner: the one the next action names, four listed,
   *  and the sixth behind "Show 1 more". */
  const six = (): VenueRequest[] => [6, 5, 4, 3, 2, 1].map((minutes) => venueRequest({
    id: `00000000-0000-4000-8000-0000000000e${String(minutes)}`, quantity: minutes, createdAt: ago(minutes),
  }));

  /** The board on the next day with today still to be read again, its read
   *  held until `land`. */
  async function fromTheNextDay(lane: SlotRequestsApi): Promise<{ readonly land: () => Promise<void>; readonly draw: (lane: SlotRequestsApi) => void }> {
    const again = deferred<CalendarResponse>();
    serveToday([Promise.resolve(calendarFixture([liveBooking()])), again.promise]);
    const { draw } = renderWithRequests(lane);
    await screen.findByText("Chamber dinner");
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await screen.findByText("Nothing scheduled on this day.");
    // The Diary changes meanwhile, so today as it was read is not shown again.
    await act(async () => { liveUpdate.current?.(); await Promise.resolve(); });
    return {
      draw,
      land: async () => { await act(async () => { again.resolve(calendarFixture([liveBooking()])); await again.promise; }); },
    };
  }

  it("goes into the booking the request opened, and back to its line on Close", async () => {
    const requests = six();
    const sixth = requests[5] ?? venueRequest();
    renderWithRequests(requestsLane(requests));
    await screen.findByText("Chamber dinner");
    fireEvent.click(within(rail()).getByRole("button", { name: "Show 1 more" }));

    press(line(sixth));
    expect(document.activeElement).toBe(dinnerSlot());
    press(within(dinnerSlot()).getByRole("button", { name: "Close, back to the requests" }));
    // The list stands as it was left, or its line would not be there to go to.
    expect(within(rail()).getByRole("button", { name: "Show fewer" })).toBeTruthy();
    expect(document.activeElement).toBe(line(sixth));

    press(line(sixth));
    expect(document.activeElement).toBe(dinnerSlot());
    fireEvent.keyDown(dinnerSlot(), { key: "Escape" });
    expect(document.activeElement).toBe(line(sixth));
  });

  it("goes into the open request and back", async () => {
    const loose = LOOSE();
    const { draw } = renderWithRequests(requestsLane([TABLES(), loose]));
    await screen.findByText("Chamber dinner");
    press(line(loose));
    expect(document.activeElement).toBe(openedRequest(LOOSE_NAME));
    press(within(rail()).getByRole("button", { name: "Close, back to the requests" }));
    expect(document.activeElement).toBe(line(loose));
    press(line(loose));
    fireEvent.keyDown(openedRequest(LOOSE_NAME) ?? document.body, { key: "Escape" });
    expect(document.activeElement).toBe(line(loose));

    // Taken from its card, its line is under the reader's own.
    press(line(loose));
    const mine = { ...loose, state: "accepted" as const, ownerUserId: ELAINE, ownerName: "Elaine" };
    draw(requestsLane([TABLES(), mine]));
    press(within(rail()).getByRole("button", { name: "Close, back to the requests" }));
    expect(document.activeElement).toBe(line(mine));

    // Settled while the keyboard is on its card, it has no line to go back to.
    press(line(mine));
    goTo(within(rail()).getByRole("button", { name: "Done" }));
    draw(requestsLane([TABLES()]));
    expect(document.activeElement).toBe(railHeading());
  });

  it("goes into the one the next action's words opened, and to the heading when it closes", async () => {
    const loose = LOOSE({ createdAt: ago(20) });
    renderWithRequests(requestsLane([loose, TABLES()]));
    await screen.findByText("Chamber dinner");
    press(nextWords());
    expect(document.activeElement).toBe(openedRequest(LOOSE_NAME));
    press(within(rail()).getByRole("button", { name: "Close, back to the requests" }));
    expect(document.activeElement).toBe(railHeading());
  });

  it("waits on the day's sentence while today is read", async () => {
    const dinner = venueRequest();
    const { land } = await fromTheNextDay(requestsLane([TABLES(), dinner]));
    // Whether its booking is on today is not known from here: nothing says that it unfolds.
    expect(line(dinner).getAttribute("aria-expanded")).toBeNull();
    press(line(dinner));
    expect(screen.getByText("Loading the day’s bookings…")).toBeTruthy();
    // No sentence stands while the day is read, so the board's title holds it.
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "The Day Board" }));
    await land();
    expect(document.activeElement).toBe(dinnerSlot());
  });

  it("waits no longer once the reader has turned to another day", async () => {
    const dinner = venueRequest();
    await fromTheNextDay(requestsLane([TABLES(), dinner]));
    press(line(dinner));
    const title = screen.getByRole("heading", { level: 1, name: "The Day Board" });
    expect(document.activeElement).toBe(title);
    fireEvent.keyDown(title, { key: "ArrowRight" });
    await screen.findByText("Nothing scheduled on this day.");
    fireEvent.keyDown(title, { key: "t" });
    expect(await screen.findByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeTruthy();
    expect(document.activeElement).toBe(title);
  });

  it("goes to the heading when the request was settled while today was read, and waits no longer", async () => {
    const loose = LOOSE();
    const { land, draw } = await fromTheNextDay(requestsLane([TABLES(), loose]));
    press(line(loose));
    draw(requestsLane([TABLES()]));
    await land();
    expect(document.activeElement).toBe(railHeading());
    // Reopened later, it is a line in the list and takes nobody's place.
    draw(requestsLane([TABLES(), loose]));
    expect(document.activeElement).toBe(railHeading());
  });

  it("goes to the heading when a colleague takes the request whose line holds the keyboard", async () => {
    const dinner = venueRequest();
    const { draw } = renderWithRequests(requestsLane([TABLES(), dinner]));
    await screen.findByText("Chamber dinner");
    goTo(line(dinner));
    draw(requestsLane([TABLES(), { ...dinner, state: "accepted", ownerUserId: GRAHAM, ownerName: "Graham" }]));
    expect(listed()).toEqual([]);
    expect(document.activeElement).toBe(railHeading());
  });

  it("goes to the heading when what became of a step is put away", async () => {
    const notices = [{ id: "step-1", bookingId: null, requestId: LOOSE().id, message: "Your “I’ll do it” on Chairs × 10 was not sent. Graham has this." }];
    const { draw } = renderWithRequests(requestsLane([TABLES()], { notices }));
    await screen.findByText("Chamber dinner");
    press(within(rail()).getByRole("button", { name: "OK" }));
    draw(requestsLane([TABLES()], { notices: [] }));
    expect(document.activeElement).toBe(railHeading());
  });

  it("stays in the request that is open when its booking is moved off today", async () => {
    const dinner = venueRequest();
    renderWithRequests(requestsLane([TABLES(), dinner]));
    await screen.findByText("Chamber dinner");
    press(line(dinner));
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([])));
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(openedRequest(LOOSE_NAME)).not.toBeNull(); });
    expect(document.activeElement).toBe(openedRequest(LOOSE_NAME));
  });

  it("goes back to the booking on its room's card when no line opened it, or to the fold that holds it", async () => {
    const ceilidh = {
      ...liveBooking(), id: TOMORROWS, title: "Ceilidh",
      startsAt: new Date(Date.now() + 3 * 3_600_000).toISOString(), endsAt: new Date(Date.now() + 5 * 3_600_000).toISOString(),
    } as CalendarResponse["entries"][number];
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([liveBooking(), ceilidh])));
    renderWithRequests(requestsLane([]));
    const slab = await screen.findByRole("button", { name: /^Chamber dinner,/u });
    press(slab);
    press(screen.getByRole("button", { name: "Close, back to the requests" }));
    expect(document.activeElement).toBe(slab);

    const fold = screen.getByRole("button", { name: /^All of today/u });
    fireEvent.click(fold);
    press(screen.getByRole("button", { name: /^Ceilidh,/u }));
    fireEvent.click(fold);
    goTo(within(screen.getByRole("region", { name: "Grand Hall: Ceilidh" })).getByRole("button", { name: "Close, back to the requests" }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(document.activeElement).toBe(fold);
  });

  it("goes to the heading when the screen was narrowed to leave out the card of what closes", async () => {
    // Later today in the hall, with a fold on its card: not live.
    const later = (id: string, title: string, hours: number): CalendarResponse["entries"][number] => ({
      ...liveBooking(), id, title,
      startsAt: new Date(Date.now() + hours * 3_600_000).toISOString(), endsAt: new Date(Date.now() + (hours + 1) * 3_600_000).toISOString(),
    } as CalendarResponse["entries"][number]);
    const reception = { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b9", spaceId: SALOON, title: "Reception" } as CalendarResponse["entries"][number];
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([later(DINNER, "Chamber dinner", 2), later(TOMORROWS, "Ceilidh", 5), reception])));
    renderWithRequests(requestsLane([]));
    press(await screen.findByRole("button", { name: /^Chamber dinner,/u }));
    fireEvent.click(within(screen.getByRole("group", { name: "The day in numbers" })).getByRole("button", { name: "1 live" }));
    // Its card stays while it is open; closed, the card is there for paper alone.
    expect(screen.getByRole("region", { name: "Grand Hall" })).toBeTruthy();
    press(within(dinnerSlot()).getByRole("button", { name: "Close, back to the requests" }));
    expect(screen.queryByRole("region", { name: "Grand Hall" })).toBeNull();
    expect(document.querySelector(".dayboard-room-item[hidden] .dayboard-today-toggle")).not.toBeNull();
    expect(document.activeElement).toBe(railHeading());
  });

  it("comes back though the browser says that it left while what held it is taken away", async () => {
    // Chrome says so in the middle of the render that removes it; the page these
    // cases run in says nothing, so it is said for it here.
    const takeAway = Reflect.get(Node.prototype, "removeChild") as (this: Node, child: Node) => Node;
    const said = vi.spyOn(Node.prototype, "removeChild").mockImplementation(function <T extends Node>(this: Node, child: T): T {
      const active = document.activeElement;
      if (active !== null && active !== document.body && child.contains(active)) active.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      return takeAway.call(this, child) as T;
    });
    try {
      const dinner = venueRequest();
      const { draw } = renderWithRequests(requestsLane([TABLES(), dinner]));
      await screen.findByText("Chamber dinner");
      press(line(dinner));
      press(within(dinnerSlot()).getByRole("button", { name: "Close, back to the requests" }));
      expect(document.activeElement).toBe(line(dinner));
      draw(requestsLane([TABLES()]));
      expect(document.activeElement).toBe(railHeading());
    } finally {
      said.mockRestore();
    }
  });

  it("leaves its place inside a booking that stays open to what is in there", async () => {
    const dinner = venueRequest();
    const lane = requestsLane([TABLES(), dinner]);
    const { draw } = renderWithRequests(lane);
    await screen.findByText("Chamber dinner");
    press(line(dinner));
    // Something in the slot goes with the keyboard on it, and the slot stays.
    const inside = document.createElement("button");
    dinnerSlot().append(inside);
    goTo(inside);
    inside.remove();
    expect(document.activeElement).toBe(document.body);
    draw({ ...lane });
    expect(document.activeElement).toBe(document.body);
  });

  it("follows a press once, and not again when somebody has clicked away", async () => {
    const dinner = venueRequest();
    const lane = requestsLane([TABLES(), dinner]);
    const { draw } = renderWithRequests(lane);
    await screen.findByText("Chamber dinner");
    press(line(dinner));
    await act(async () => { dinnerSlot().blur(); await Promise.resolve(); });
    draw({ ...lane });
    expect(document.activeElement).toBe(document.body);
  });

  it("keeps its place while another window has the keyboard", async () => {
    const dinner = venueRequest();
    renderWithRequests(requestsLane([TABLES(), dinner]));
    await screen.findByText("Chamber dinner");
    press(line(dinner));
    // The browser says that focus left, and the slot is still where it was on the page.
    await act(async () => { dinnerSlot().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); await Promise.resolve(); });
    expect(document.activeElement).toBe(dinnerSlot());
    fireEvent.keyDown(dinnerSlot(), { key: "Escape" });
    expect(document.activeElement).toBe(line(dinner));
  });

  it("gives nothing back to somebody who had left what closes", async () => {
    const dinner = venueRequest();
    renderWithRequests(requestsLane([TABLES(), dinner]));
    await screen.findByText("Chamber dinner");
    press(line(dinner));
    // A click on an empty part of the page: the keyboard is nowhere, by choice.
    await act(async () => { dinnerSlot().blur(); await Promise.resolve(); });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves the keyboard on the slab that opened a booking", async () => {
    renderWithRequests(requestsLane([TABLES()]));
    const slab = await screen.findByRole("button", { name: /^Chamber dinner,/u });
    press(slab);
    expect(dinnerSlot()).toBeTruthy();
    expect(document.activeElement).toBe(slab);
    // Closed from outside it, the keyboard is left where the person has it.
    const previous = screen.getByRole("button", { name: "Previous day" });
    goTo(previous);
    fireEvent.keyDown(previous, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeNull();
    expect(document.activeElement).toBe(previous);
  });

  it("does not take it from somebody who has moved on", async () => {
    const dinner = venueRequest();
    const { land } = await fromTheNextDay(requestsLane([TABLES(), dinner]));
    press(line(dinner));
    const previous = screen.getByRole("button", { name: "Previous day" });
    goTo(previous);
    await land();
    expect(dinnerSlot()).toBeTruthy();
    expect(document.activeElement).toBe(previous);
  });
});
