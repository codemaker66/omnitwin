import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse } from "@omnitwin/types";
import { DayBoardPage } from "../DayBoardPage.js";
import { _resetTokenGetterForTests, setTokenGetter } from "../../../api/auth-bridge.js";
import { ApiError } from "../../../api/client.js";
import { __resetClockForTests } from "../../../lib/clock-offset.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { msToWallInput, wallInputToMs } from "../../diary/lib/board-time.js";
import { noteBoundaryHour } from "../lib/boundary-hours.js";
import { nextBackoffMs } from "../../diary/lib/live-protocol.js";

// ---------------------------------------------------------------------------
// When the Day Board says Live (T-1041). The server sends a screen the Diary's
// changes only from the moment its line is up, so whatever was committed while
// the line was down is read again on every hello. The board says Live once that
// read is in, never on the strength of an older one, and says nothing of being
// live when the read failed or the day was never read. The line is the real
// useDiaryLive over a socket the test holds; every other edge is stubbed.
// ---------------------------------------------------------------------------

const { getCalendarMock } = vi.hoisted(() => ({
  getCalendarMock: vi.fn<(venueId: string, from: string, to: string, signal?: AbortSignal) => Promise<CalendarResponse>>(),
}));

vi.mock("../../../api/diary.js", () => ({ getCalendar: getCalendarMock }));
// The reading of the day after is proven by itself (DayBoardTomorrow): here only the day's own reads are counted, at whatever hour the suite runs.
vi.mock("../lib/tomorrow.js", () => ({ useTomorrow: () => null, tomorrowWords: () => "" }));
vi.mock("../../../api/hallkeeper-summary.js", () => ({ getSheetSummary: () => new Promise(() => undefined) }));
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: () => Promise.resolve(null),
  updateOperatingSettings: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../lib/event-linked-layouts.js", () => ({ resolveEventLinkedLayouts: () => new Promise(() => undefined) }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: () => Promise.resolve({ id: "venue-1", name: "Trades Hall" }) }));
// The calls and notes on what is open are proven by themselves (dashboard/notes).
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
  acknowledgeEventPlanChange: () => Promise.resolve({}),
}));
vi.mock("../../../api/event-day-ops.js", () => ({ getOpenUrgentIssues: () => Promise.resolve([]) }));
vi.mock("../../../api/plan-changes.js", () => ({ getAwaitingAcknowledgement: () => Promise.resolve([]) }));
vi.mock("../../../api/changeover.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/changeover.js")>(),
  getChangeover: () => new Promise(() => undefined),
}));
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
  getRotaFloorWeek: (_venueId: string, start: string | null) => Promise.resolve({
    venueId: VENUE, timeZone: "Europe/London", weekStart: start ?? "", from: new Date().toISOString(), to: new Date().toISOString(), access: "read",
    people: [], records: [], unavailability: [], rooms: [], accounts: [], shifts: [],
  }),
}));
vi.mock("../../../api/observations.js", () => ({
  listVenueObservations: () => Promise.resolve([]),
  recordVenueObservation: () => Promise.reject(new Error("not in this test")),
}));
// The floor's own line: stubbed, so the only socket opened is the calendar's.
vi.mock("../../../lib/requests-live.js", () => ({
  subscribeRequestsLive: () => () => undefined,
  listensForFloorRequests: () => true,
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";

/** The browser's socket, held by the test (as in useDiaryLive's own suite). */
class FakeSocket {
  static instances: FakeSocket[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  readyState = FakeSocket.CONNECTING;
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((frame: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) { FakeSocket.instances.push(this); }
  send(data: string): void { this.sent.push(data); }
  /** As a browser does: close() is answered by onclose on a later tick. */
  close(): void { this.readyState = FakeSocket.CLOSED; queueMicrotask(() => { this.onclose?.(); }); }
  /** The server accepted the connection. */
  open(): void { this.readyState = FakeSocket.OPEN; this.onopen?.(); }
  /** The line dropped. */
  drop(): void { this.readyState = FakeSocket.CLOSED; this.onclose?.(); }
  /** A frame from the server. */
  receive(frame: object): void { this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(frame) })); }
}

function calendarFixture(title: string): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: new Date(Date.now() - 12 * 3_600_000).toISOString(), to: new Date(Date.now() + 12 * 3_600_000).toISOString() },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries: [{
      entryType: "booking", id: "00000000-0000-4000-8000-0000000000b1", spaceId: GRAND_HALL, kind: "ink", status: "active", state: "ink",
      title, eventType: "dinner",
      startsAt: new Date(Date.now() - 30 * 60_000).toISOString(), endsAt: new Date(Date.now() + 90 * 60_000).toISOString(),
      rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
    } as CalendarResponse["entries"][number]],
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

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: Error) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const promise = new Promise<T>((settle, fail) => { resolve = settle; reject = fail; });
  return { promise, resolve, reject };
}

/** Lets what has been answered reach the page. */
async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); });
}

function renderBoard(): HTMLElement {
  return render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>).container;
}

/** What the status line says, or "" while it says nothing. */
function status(container: HTMLElement): string {
  return container.querySelector(".dayboard-status")?.textContent ?? "";
}

function dotSaysLive(container: HTMLElement): boolean {
  const dot = container.querySelector(".dayboard-live-dot");
  if (dot === null) throw new Error("no dot on the status line");
  return dot.classList.contains("is-connected");
}

/** The calendar's line comes up: accepted, signed in and greeted. */
async function lineUp(index: number): Promise<FakeSocket> {
  const socket = FakeSocket.instances[index];
  if (socket === undefined) throw new Error(`no socket ${String(index)}`);
  act(() => { socket.open(); });
  await settle();
  act(() => { socket.receive({ type: "hello", venueId: VENUE, presence: [], serverNowMs: Date.now() }); });
  await settle();
  return socket;
}

beforeEach(() => {
  // 14:00 on the venue's clock, and the clock stands still but for the
  // reconnect and the silence the last cases wait for.
  const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now() });
  FakeSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  setTokenGetter(() => Promise.resolve("t1"));
  getCalendarMock.mockReset();
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000ff",
    email: "keeper@example.test",
    role: "hallkeeper",
    platformRole: "none",
    venueId: VENUE,
    name: "Elaine",
  });
  // The hour this venue's day ends at is known, so that each board here reads one day: the cases count its reads.
  noteBoundaryHour(VENUE, 0);
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  _resetTokenGetterForTests();
  __resetClockForTests();
});

describe("when the Day Board says Live", () => {
  it("does not say Live until the read that follows the hello is in", async () => {
    const caughtUp = deferred<CalendarResponse>();
    getCalendarMock.mockResolvedValueOnce(calendarFixture("Chamber dinner")).mockReturnValueOnce(caughtUp.promise);
    const container = renderBoard();
    await settle();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();

    await lineUp(0);
    expect(getCalendarMock).toHaveBeenCalledTimes(2);
    // The office's change is still on its way: the board holds the older day,
    // and the working sign stands where the dot does.
    expect(status(container)).toContain("Refreshing the day’s bookings…");
    expect(status(container)).not.toContain("Live");
    expect(container.querySelector(".dayboard-live-dot")).toBeNull();
    expect(container.querySelector(".dayboard-status [data-activity-indicator]")).not.toBeNull();

    caughtUp.resolve(calendarFixture("Chamber supper"));
    await settle();
    expect(screen.getByText("Chamber supper")).toBeTruthy();
    expect(status(container)).toBe("Live · updated 14:00");
    expect(dotSaysLive(container)).toBe(true);
  });

  it("does not say Live when that read failed", async () => {
    getCalendarMock.mockResolvedValueOnce(calendarFixture("Chamber dinner")).mockRejectedValueOnce(new ApiError(503, "Unavailable", "UNAVAILABLE"));
    const container = renderBoard();
    await settle();
    await lineUp(0);

    expect(getCalendarMock).toHaveBeenCalledTimes(2);
    // The line is up and the day is not: from when it is, and nothing more.
    expect(status(container)).toBe("Updated 14:00");
    expect(dotSaysLive(container)).toBe(false);
    // What went wrong and what to press stand once, in the notice.
    const notice = screen.getByText(/^Couldn’t refresh at 14:00\./u).closest(".dayboard-notice");
    expect(notice?.querySelector("button")?.textContent).toBe("Try again");
    expect(container.querySelector(".dayboard-status button")).toBeNull();
  });

  it("says nothing of being live when the day was never read", async () => {
    getCalendarMock.mockRejectedValue(new ApiError(503, "Unavailable", "UNAVAILABLE"));
    const container = renderBoard();
    await settle();
    await lineUp(0);

    expect(getCalendarMock).toHaveBeenCalledTimes(2);
    expect(status(container)).toBe("");
    expect(container.querySelector(".dayboard-status")?.querySelector("span:not(.dayboard-live-dot)")).toBeNull();
    expect(dotSaysLive(container)).toBe(false);
    // The page says it once, with its own button.
    expect(screen.getByRole("alert").textContent).toContain("Unavailable");
  });

  it("is Live again after a drop once the day is read again", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture("Chamber dinner"));
    const container = renderBoard();
    await settle();
    const first = await lineUp(0);
    expect(status(container)).toBe("Live · updated 14:00");

    act(() => { first.drop(); });
    await settle();
    expect(status(container)).toContain("reconnecting…");
    expect(dotSaysLive(container)).toBe(false);

    await act(async () => { await vi.advanceTimersByTimeAsync(nextBackoffMs(0) + 1); });
    getCalendarMock.mockResolvedValue(calendarFixture("Chamber supper"));
    await lineUp(1);
    expect(screen.getByText("Chamber supper")).toBeTruthy();
    expect(status(container)).toBe("Live · updated 14:00");
    expect(dotSaysLive(container)).toBe(true);
  });

  it("stops saying Live within a minute of the line going dead without a word, and is Live again on the next one", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture("Chamber dinner"));
    const container = renderBoard();
    await settle();
    const first = await lineUp(0);
    expect(status(container)).toBe("Live · updated 14:00");

    // The hall's router dies: no close comes, and none is answered.
    first.close = () => undefined;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(first.readyState).toBe(FakeSocket.OPEN);
    expect(status(container)).toBe("Updated 14:00 · reconnecting…Refresh");
    expect(dotSaysLive(container)).toBe(false);
    expect(container.querySelector(".dayboard")?.getAttribute("data-frozen")).toBe("true");

    getCalendarMock.mockResolvedValue(calendarFixture("Chamber supper"));
    await act(async () => { await vi.advanceTimersByTimeAsync(nextBackoffMs(0) + 1); });
    await lineUp(1);
    expect(screen.getByText("Chamber supper")).toBeTruthy();
    expect(status(container)).toBe("Live · updated 14:01");
    expect(dotSaysLive(container)).toBe(true);
  });
});
