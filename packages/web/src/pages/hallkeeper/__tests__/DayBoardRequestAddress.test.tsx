import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { FIRST_WAITING_REQUEST, dayBoardRequestPath, type CalendarResponse, type VenueRequest } from "@omnitwin/types";
import { useState, type ReactElement } from "react";
import { ApiError } from "../../../api/client.js";
import { SlotRequests } from "../../../components/requests/SlotRequests.js";
import { SLOT_REQUESTS_UNAVAILABLE, SlotRequestsContext, type SlotRequestsApi } from "../../../components/requests/requests-context.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { boardRange, msToWallInput, shiftRange, wallInputToMs } from "../../diary/lib/board-time.js";
import { DayBoardPage } from "../DayBoardPage.js";
import { NOBODY_WAITS, REQUEST_NOT_ON_RECORD, REQUEST_NOT_READ, REQUEST_NOT_YOURS, useRequestInAddress, type RequestInAddress } from "../lib/use-request-in-address.js";
import { REQUESTS_WAIT_MS } from "../lib/use-rooms-in-place.js";

// ---------------------------------------------------------------------------
// The Day Board opened on one request (T-1117): from the first screen's line,
// from the bell or from an alert on a phone. Its day opens, its booking's
// slot, and the keyboard goes to its card; one that is finished opens its
// booking and the board says what became of it. Against a mocked calendar and
// a mocked read of the one request.
// ---------------------------------------------------------------------------

const { getCalendarMock, getVenueMock, liveUpdate, readRequestMock } = vi.hoisted(() => ({
  getCalendarMock: vi.fn<(venueId: string, from: string, to: string, signal?: AbortSignal) => Promise<CalendarResponse>>(),
  getVenueMock: vi.fn(),
  liveUpdate: { current: null as (() => void) | null },
  readRequestMock: vi.fn<(requestId: string, signal?: AbortSignal) => Promise<VenueRequest>>(),
}));

vi.mock("../../../api/requests.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/requests.js")>(),
  readVenueRequest: readRequestMock,
}));
vi.mock("../../../api/conversations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/conversations.js")>(),
  listThreads: () => new Promise(() => undefined),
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
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({ NotesOn: () => null }));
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
vi.mock("../../../api/night-close.js", async () => (await import("../../../test/quiet-nights.js")).quietNights());
vi.mock("../../../api/observations.js", () => ({
  listVenueObservations: () => Promise.resolve([]),
  recordVenueObservation: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../lib/requests-live.js", () => ({
  subscribeRequestsLive: () => () => undefined,
  listensForFloorRequests: () => true,
  conversationCursor: () => 0,
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const DINNER = "00000000-0000-4000-8000-0000000000b1";
const WEDDING = "00000000-0000-4000-8000-0000000000b2";
const ELAINE = "00000000-0000-4000-8000-0000000000ff";

/** Today, or the day after, as the board asks for it. */
function dayRead(day: "today" | "tomorrow"): string {
  const today = boardRange(Date.now(), "day", "Europe/London");
  return new Date((day === "today" ? today : shiftRange(today, 1)).fromMs).toISOString();
}

function booking(id: string, title: string, startsInMinutes: number): CalendarResponse["entries"][number] {
  return {
    entryType: "booking", id, spaceId: GRAND_HALL, kind: "ink", status: "active", state: "ink", title, eventType: "dinner",
    startsAt: fromNow(startsInMinutes), endsAt: fromNow(startsInMinutes + 120),
    rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
  } as CalendarResponse["entries"][number];
}

function calendar(entries: CalendarResponse["entries"]): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: fromNow(-720), to: fromNow(720) },
    rooms: [{ id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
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

function fromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

/** An open request against the dinner, nobody's yet. */
function venueRequest(overrides: Partial<VenueRequest> = {}): VenueRequest {
  return {
    id: "00000000-0000-4000-8000-0000000000d1", venueId: VENUE, bookingId: DINNER, eventId: null,
    roomId: GRAND_HALL, roomName: "Grand Hall", kind: "chairs", quantity: 10, urgency: "soon", detail: null,
    requestedByUserId: "00000000-0000-4000-8000-0000000000fe", requestedByName: "Ada Example", requestedByRole: "client",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null,
    state: "sent", outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null,
    acceptedAt: null, resolvedAt: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null,
    underwayAt: null, reopenedAt: null, createdAt: fromNow(-3), updatedAt: fromNow(-3),
    ...overrides,
  };
}

const FOR_THE_DINNER = (): VenueRequest => venueRequest({ bookingStartsAt: fromNow(-30) });
const TOMORROW_MINUTES = 26 * 60;
/** Asked for on tomorrow's booking. */
const FOR_TOMORROW = (): VenueRequest => venueRequest({
  id: "00000000-0000-4000-8000-0000000000d2", bookingId: WEDDING, kind: "tables", quantity: 2, createdAt: fromNow(-9),
  bookingStartsAt: fromNow(TOMORROW_MINUTES),
});

function lane(requests: readonly VenueRequest[], overrides: Partial<SlotRequestsApi> = {}): SlotRequestsApi {
  return {
    ...SLOT_REQUESTS_UNAVAILABLE, status: "ready", nowMs: Date.now(), requests,
    requestsFor: (bookingId) => requests.filter((request) => request.bookingId === bookingId),
    ...overrides,
  };
}

/** The address as it stands, and a way to follow a link of the bell's. */
function Address(): ReactElement {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="address">{pathname}{search}</output>
      <button type="button" onClick={() => { void navigate(dayBoardRequestPath(FOR_THE_DINNER().id)); }}>A notice in the bell</button>
    </>
  );
}

const lanes: { current: ((next: SlotRequestsApi) => void) | null } = { current: null };

function Board({ first }: { readonly first: SlotRequestsApi }): ReactElement {
  const [requests, setRequests] = useState(first);
  lanes.current = setRequests;
  return (
    <SlotRequestsContext.Provider value={requests}>
      <DayBoardPage slotRequests={SlotRequests} />
    </SlotRequestsContext.Provider>
  );
}

function openAt(path: string, first: SlotRequestsApi): void {
  render(<MemoryRouter initialEntries={[path]}><Address /><Board first={first} /></MemoryRouter>);
}

function address(): string {
  return screen.getByTestId("address").textContent ?? "";
}

/** The address names the request no more. The router says so a moment later. */
async function letGo(): Promise<void> {
  await waitFor(() => { expect(address()).toBe("/hallkeeper/today"); });
}

function cardOf(request: VenueRequest): HTMLElement {
  const card = document.querySelector<HTMLElement>(`[data-request-card="${request.id}"]`);
  if (card === null) throw new Error("The request's card is not on the page");
  return card;
}

/** The keyboard is on the request's own card. */
async function keyboardOn(request: VenueRequest): Promise<void> {
  await waitFor(() => { expect(cardOf(request).contains(document.activeElement)).toBe(true); });
}

/** The keyboard is on the notice that says these words. */
async function saidWithKeyboard(words: string | RegExp): Promise<HTMLElement> {
  const notice = (await screen.findByText(words)).closest<HTMLElement>(".dayboard-notice");
  if (notice === null) throw new Error("The words are not in a notice");
  await waitFor(() => { expect(document.activeElement).toBe(notice); });
  expect(notice.getAttribute("role")).toBe("status");
  return notice;
}

beforeEach(() => {
  // 14:00 on the venue's clock, so no case crosses midnight onto another day.
  const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
  vi.useFakeTimers({ toFake: ["Date"], now: wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now() });
  getVenueMock.mockReset();
  getVenueMock.mockResolvedValue({ id: VENUE, name: "Trades Hall" });
  getCalendarMock.mockReset();
  getCalendarMock.mockImplementation((_venueId, from) => Promise.resolve(calendar(
    from === dayRead("today") ? [booking(DINNER, "Chamber dinner", -30)]
      : from === dayRead("tomorrow") ? [booking(WEDDING, "Example wedding", TOMORROW_MINUTES)]
        : [],
  )));
  readRequestMock.mockReset();
  useAuthStore.getState().setUser({
    id: ELAINE, email: "keeper@example.test", role: "hallkeeper", platformRole: "none", venueId: VENUE, name: "Elaine",
  });
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
  vi.useRealTimers();
});

describe("the Day Board opened on a request", () => {
  it("opens the request's slot with the keyboard on its answer, and lets go of the address", async () => {
    const request = FOR_THE_DINNER();
    readRequestMock.mockResolvedValue(request);
    openAt(dayBoardRequestPath(request.id), lane([request]));
    await keyboardOn(request);
    expect(screen.getByRole("region", { name: "Grand Hall: Chamber dinner" }).contains(cardOf(request))).toBe(true);
    // On its answer: the words can be written at once.
    expect(document.activeElement).toBe(within(cardOf(request)).getByLabelText("Reply to the client"));
    expect(readRequestMock).toHaveBeenCalledTimes(1);
    expect(readRequestMock.mock.calls[0]?.[0]).toBe(request.id);
    await letGo();
  });

  it("puts away the night that was open: one thing is open at a time", async () => {
    const request = FOR_THE_DINNER();
    readRequestMock.mockResolvedValue(request);
    openAt("/hallkeeper/today", lane([request]));
    fireEvent.click(await screen.findByRole("button", { name: /^Close the night/u }));
    expect(await screen.findByRole("region", { name: "Close the night" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "A notice in the bell" }));
    await keyboardOn(request);
    expect(screen.getByRole("region", { name: "Grand Hall: Chamber dinner" }).contains(cardOf(request))).toBe(true);
    expect(screen.queryByRole("region", { name: "Close the night" })).toBeNull();
  });

  it("brings its card to the top of a phone, where what is still being read grows down towards the buttons, and to the middle of anything wider", async () => {
    const brought = vi.fn();
    const kept = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: function (this: HTMLElement, how: unknown) { if (this.dataset.requestCard !== undefined) brought(this.dataset.requestCard, how); } });
    let phone = true;
    const screens = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: phone && query === "(max-width: 760px)", media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    }));
    try {
      const request = FOR_THE_DINNER();
      readRequestMock.mockResolvedValue(request);
      openAt(dayBoardRequestPath(request.id), lane([request]));
      await keyboardOn(request);
      expect(brought.mock.calls).toEqual([[request.id, { block: "start" }]]);
      cleanup();
      phone = false;
      openAt(dayBoardRequestPath(request.id), lane([request]));
      await keyboardOn(request);
      expect(brought.mock.calls.slice(1)).toEqual([[request.id, { block: "center" }]]);
    } finally {
      screens.mockRestore();
      if (kept === undefined) Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      else Object.defineProperty(HTMLElement.prototype, "scrollIntoView", kept);
    }
  });

  it("opens the day of a request that is for another day", async () => {
    const request = FOR_TOMORROW();
    readRequestMock.mockResolvedValue(request);
    openAt(dayBoardRequestPath(request.id), lane([FOR_THE_DINNER(), request]));
    await keyboardOn(request);
    expect(screen.getByRole("region", { name: "Grand Hall: Example wedding" }).contains(cardOf(request))).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("Day").value).toBe(msToWallInput(Date.now() + TOMORROW_MINUTES * 60_000, "Europe/London").slice(0, 10));
    expect(screen.queryByText("Chamber dinner")).toBeNull();
    expect(readRequestMock).toHaveBeenCalledTimes(1);
  });

  it("reads the request once, though its day is read before the address has let go of it", async () => {
    const request = FOR_TOMORROW();
    // A second read is held: it would say nothing, and is only counted.
    readRequestMock.mockResolvedValueOnce(request).mockImplementation(() => new Promise(() => undefined));
    // The address let go of nothing yet, as the router may leave it for a moment.
    const forget = vi.fn();
    const open = vi.fn();
    const board = document.createElement("div");
    board.innerHTML = `<p data-request-card="${request.id}"></p>`;
    const boardRef = { current: board };
    const asked = (boardRead: boolean): RequestInAddress => ({
      asked: request.id, forget, venueId: VENUE, first: undefined, boardRead, requests: [request], readAgain: () => Promise.resolve(), open, boardRef,
    });
    const { rerender } = renderHook((props: RequestInAddress) => useRequestInAddress(props), { initialProps: asked(true) });
    await waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
    expect(forget).toHaveBeenCalledTimes(1);
    // The day it opened is on its way, and is read.
    rerender(asked(false));
    rerender(asked(true));
    expect(readRequestMock.mock.calls.map((call) => call[0])).toEqual([request.id]);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("opens the one that waits first, as the board orders them", async () => {
    const urgent = venueRequest({ id: "00000000-0000-4000-8000-0000000000d3", kind: "cleaning", quantity: null, urgency: "now", createdAt: fromNow(-1), bookingStartsAt: fromNow(-30) });
    readRequestMock.mockResolvedValue(urgent);
    openAt(dayBoardRequestPath(FIRST_WAITING_REQUEST), lane([FOR_TOMORROW(), FOR_THE_DINNER(), urgent]));
    await keyboardOn(urgent);
    expect(readRequestMock.mock.calls.map((call) => call[0])).toEqual([urgent.id]);
    await letGo();
  });

  it("waits for the requests before it says that nobody is waiting", async () => {
    openAt(dayBoardRequestPath(FIRST_WAITING_REQUEST), lane([], { status: "loading" }));
    await screen.findByText("Loading requests…");
    expect(screen.queryByText(NOBODY_WAITS)).toBeNull();
    // Nor once the rooms are drawn without them, two seconds on.
    await screen.findByRole("button", { name: /^Chamber dinner,/u }, { timeout: REQUESTS_WAIT_MS + 3_000 });
    expect(screen.queryByText(NOBODY_WAITS)).toBeNull();
    act(() => { lanes.current?.(lane([])); });
    await saidWithKeyboard(NOBODY_WAITS);
    expect(readRequestMock).not.toHaveBeenCalled();
    await letGo();
  });

  it("opens the slot of a request that was finished meanwhile, and says so", async () => {
    const finished = {
      ...FOR_THE_DINNER(), state: "resolved" as const, outcome: "done" as const, outcomeNote: "They are along the east wall.",
      ownerUserId: "00000000-0000-4000-8000-0000000000aa", ownerName: "Sam Example", resolvedAt: fromNow(-1),
    };
    readRequestMock.mockResolvedValue(finished);
    openAt(dayBoardRequestPath(finished.id), lane([]));
    const notice = await saidWithKeyboard("Chairs × 10 · Grand Hall is already finished: Done. Sam Example had it. The words sent with it: “They are along the east wall.”");
    expect(screen.getByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeTruthy();
    expect(within(notice).queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(within(notice).getByRole("button", { name: "OK" }));
    expect(screen.queryByText(/already finished/u)).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it("opens the card of a finished request whose client has written under it since, and says nothing over it", async () => {
    const request = venueRequest({
      bookingStartsAt: fromNow(-30), state: "resolved", outcome: "done", ownerUserId: "00000000-0000-4000-8000-0000000000aa", ownerName: "Sam Example", resolvedAt: fromNow(-9),
      clientWrote: { messageId: "00000000-0000-4000-8000-0000000000e1", by: "Ada Example", words: "Two are broken.", count: 1, at: fromNow(-1) },
    });
    readRequestMock.mockResolvedValue(request);
    // Written since the list was read: the board reads it again before it opens.
    const retry = vi.fn(() => { lanes.current?.(lane([request])); return Promise.resolve(); });
    openAt(dayBoardRequestPath(request.id), lane([], { retry }));
    await keyboardOn(request);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("region", { name: "Grand Hall: Chamber dinner" }).contains(cardOf(request))).toBe(true);
    expect(within(cardOf(request)).getByText("Ada Example wrote after this was finished. Nobody here has opened it yet.")).toBeTruthy();
    expect(screen.queryByText(/already finished/u)).toBeNull();
    await letGo();
  });

  it("opens the card of one with no booking too, in the list", async () => {
    const request = venueRequest({
      bookingId: null, bookingStartsAt: null, state: "resolved", outcome: "done", resolvedAt: fromNow(-9),
      clientWrote: { messageId: "00000000-0000-4000-8000-0000000000e1", by: "Ada Example", words: "Two are broken.", count: 1, at: fromNow(-1) },
    });
    readRequestMock.mockResolvedValue(request);
    openAt(dayBoardRequestPath(FIRST_WAITING_REQUEST), lane([request]));
    await keyboardOn(request);
    expect(screen.getByRole("complementary", { name: "Unclaimed requests" }).contains(cardOf(request))).toBe(true);
  });

  it("says when the request is not on record, or not this account's", async () => {
    readRequestMock.mockRejectedValue(new ApiError(404, "Request not found", "REQUEST_NOT_FOUND"));
    openAt(dayBoardRequestPath(FOR_THE_DINNER().id), lane([]));
    await saidWithKeyboard(REQUEST_NOT_ON_RECORD);
    await letGo();
    cleanup();

    // Another venue's, read by somebody whose account reaches more than one.
    readRequestMock.mockResolvedValue({ ...FOR_THE_DINNER(), venueId: "00000000-0000-4000-8000-000000000002" });
    openAt(dayBoardRequestPath(FOR_THE_DINNER().id), lane([]));
    await saidWithKeyboard(REQUEST_NOT_YOURS);
    expect(screen.queryByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeNull();
  });

  it("says when no answer came, asks again on a press, and not because the day was turned", async () => {
    const request = FOR_THE_DINNER();
    readRequestMock.mockRejectedValueOnce(new ApiError(0, "No connection", "NETWORK_ERROR"));
    openAt(dayBoardRequestPath(request.id), lane([request]));
    const notice = await saidWithKeyboard(REQUEST_NOT_READ);
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await screen.findByText("Example wedding");
    expect(readRequestMock).toHaveBeenCalledTimes(1);

    readRequestMock.mockResolvedValue(request);
    fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
    await keyboardOn(request);
    expect(readRequestMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(REQUEST_NOT_READ)).toBeNull();
  });

  it("reads the list again for a request made since it was read", async () => {
    const request = FOR_THE_DINNER();
    readRequestMock.mockResolvedValue(request);
    const retry = vi.fn<SlotRequestsApi["retry"]>(() => { lanes.current?.(lane([request])); return Promise.resolve(); });
    openAt(dayBoardRequestPath(request.id), lane([], { retry }));
    await keyboardOn(request);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("opens a request whose booking has left its day in today's list", async () => {
    const request = venueRequest({ bookingId: "00000000-0000-4000-8000-0000000000b9", bookingStartsAt: fromNow(TOMORROW_MINUTES) });
    readRequestMock.mockResolvedValue(request);
    openAt(dayBoardRequestPath(request.id), lane([request]));
    await keyboardOn(request);
    expect(screen.getByRole("complementary", { name: "Unclaimed requests" }).contains(cardOf(request))).toBe(true);
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    // Asked for once: turning to its day and back does not open it afresh.
    await letGo();
    expect(readRequestMock).toHaveBeenCalledTimes(1);
    expect(cardOf(request).contains(document.activeElement)).toBe(true);
  });

  it("leaves the keyboard with somebody who has turned to something else", async () => {
    const request = FOR_THE_DINNER();
    let answer: (request: VenueRequest) => void = () => undefined;
    readRequestMock.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    openAt(dayBoardRequestPath(request.id), lane([request]));
    await screen.findByText("Opening the request…");
    const day = screen.getByLabelText("Day");
    act(() => { day.focus(); });
    await act(async () => { answer(request); await Promise.resolve(); });
    await waitFor(() => { expect(cardOf(request)).toBeTruthy(); });
    expect(document.activeElement).toBe(day);
  });

  it("a key pressed while the request's day is still being read leaves the keyboard where it is", async () => {
    const request = FOR_TOMORROW();
    readRequestMock.mockResolvedValue(request);
    let come: () => void = () => undefined;
    getCalendarMock.mockImplementation((_venueId, from) => (from === dayRead("tomorrow")
      ? new Promise((resolve) => { come = () => { resolve(calendar([booking(WEDDING, "Example wedding", TOMORROW_MINUTES)])); }; })
      : Promise.resolve(calendar([booking(DINNER, "Chamber dinner", -30)]))));
    openAt(dayBoardRequestPath(request.id), lane([request]));
    await waitFor(() => { expect(getCalendarMock.mock.calls.some((call) => call[1] === dayRead("tomorrow"))).toBe(true); });
    await letGo();
    const before = document.activeElement;
    fireEvent.keyDown(document.body, { key: "Tab" });
    await act(async () => { come(); await Promise.resolve(); });
    await waitFor(() => { expect(cardOf(request)).toBeTruthy(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 200); }); });
    expect(document.activeElement).toBe(before);
  });

  it("the first that waits is one the reader can take, not one handed to a colleague", async () => {
    const handed = venueRequest({
      id: "00000000-0000-4000-8000-0000000000d3", kind: "cleaning", quantity: null, urgency: "now", createdAt: fromNow(-9), bookingStartsAt: fromNow(-30),
      state: "handed-over", ownerUserId: "00000000-0000-4000-8000-0000000000fc", ownerName: "Rory", handoverToUserId: "00000000-0000-4000-8000-0000000000fb", handoverToName: "Graham", handedOverAt: fromNow(-5),
    });
    const mine = FOR_THE_DINNER();
    readRequestMock.mockImplementation((id: string) => Promise.resolve(id === mine.id ? mine : handed));
    openAt(dayBoardRequestPath(FIRST_WAITING_REQUEST), lane([handed, mine]));
    await waitFor(() => { expect(readRequestMock).toHaveBeenCalled(); });
    expect(readRequestMock.mock.calls[0]?.[0]).toBe(mine.id);
  });

  it("opens the request of a notice that is pressed on the board itself", async () => {
    const request = FOR_THE_DINNER();
    readRequestMock.mockResolvedValue(request);
    openAt("/hallkeeper/today", lane([request]));
    await screen.findByText("Chamber dinner");
    expect(readRequestMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "A notice in the bell" }));
    await keyboardOn(request);
    await letGo();
  });

  it("opens nothing on the wall, and nothing for an address that names no request", async () => {
    const request = FOR_THE_DINNER();
    openAt(`/hallkeeper/today?register=wall&request=${request.id}`, lane([request]));
    await screen.findByText("Chamber dinner");
    cleanup();
    openAt("/hallkeeper/today?request=everything", lane([request]));
    await screen.findByText("Chamber dinner");
    expect(readRequestMock).not.toHaveBeenCalled();
    expect(document.querySelector("[data-request-card]")).toBeNull();
  });

  it("keeps what became of a request off a page turned into the wall", async () => {
    const finished = {
      ...FOR_THE_DINNER(), state: "resolved" as const, outcome: "done" as const, outcomeNote: "They are along the east wall.",
      ownerUserId: "00000000-0000-4000-8000-0000000000aa", ownerName: "Sam Example", resolvedAt: fromNow(-1),
    };
    readRequestMock.mockResolvedValue(finished);
    openAt(dayBoardRequestPath(finished.id), lane([]));
    const words = "Chairs × 10 · Grand Hall is already finished: Done. Sam Example had it. The words sent with it: “They are along the east wall.”";
    await saidWithKeyboard(words);

    // Nobody presses OK first: it is the same page, under the wall's address.
    fireEvent.click(screen.getByRole("button", { name: "Wall display" }));
    expect(await screen.findByRole("button", { name: "Office view" })).toBeTruthy();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    expect(document.body.textContent).not.toContain("already finished");
    expect(document.body.textContent).not.toContain("They are along the east wall.");
  });
});
