import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { OPERATING_SETTINGS_DEFAULTS, type CalendarResponse } from "@omnitwin/types";
import { DayBoardRoute } from "../DayBoardRoute.js";
import { _resetTokenGetterForTests, setTokenGetter } from "../../../api/auth-bridge.js";
import { ApiError } from "../../../api/client.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { wallInputToMs } from "../../diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// How the Day Board opens. The page is a thousand lines in one piece, and a
// slow phone needs 35 to 150 milliseconds for each drawing of it. Its readers
// used to write down only after the first one that they were reading, and the
// device's own store then said that it held nothing. Each time the whole board
// was drawn again and looked the same. And two questions went to the API twice.
// Everything here is the real page, its route and its readers; only the API's
// edge and the live line are the test's.
// ---------------------------------------------------------------------------

const { asks, drawn } = vi.hoisted(() => ({
  drawn: { times: 0 },
  asks: {
    "the venue": vi.fn(), "its hours": vi.fn(), "the day": vi.fn(), "tomorrow": vi.fn(), "what changed": vi.fn(), "the suppliers": vi.fn(),
    "the building's checks": vi.fn(), "the rota": vi.fn(), "what was seen": vi.fn(), "the requests": vi.fn(), "what is urgent": vi.fn(),
  },
}));
// Called by the page itself, once each time it is drawn.
vi.mock("../lib/use-wake-lock.js", () => ({ useWakeLock: () => { drawn.times += 1; } }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: asks["the venue"] }));
vi.mock("../../../api/operating-settings.js", () => ({ getOperatingSettings: asks["its hours"], updateOperatingSettings: vi.fn() }));
// A day that has not begun is tomorrow's, asked for by its line on the eve; stepped to, it is asked for the same way.
vi.mock("../../../api/diary.js", () => ({
  getCalendar: (venueId: string, from: string, ...rest: unknown[]): unknown => asks[Date.parse(from) > Date.now() ? "tomorrow" : "the day"](venueId, from, ...rest),
}));
vi.mock("../../../api/event-day-ops.js", () => ({ getOpenUrgentIssues: asks["what is urgent"] }));
vi.mock("../../../api/plan-changes.js", () => ({ getAwaitingAcknowledgement: asks["what changed"] }));
vi.mock("../../../api/supplier-arrivals.js", () => ({
  listSupplierArrivals: asks["the suppliers"],
  listBookingSupplierArrivals: vi.fn(),
  recordSupplierArrivalStep: vi.fn(),
  createSupplierArrival: vi.fn(),
  updateSupplierArrival: vi.fn(),
  removeSupplierArrival: vi.fn(),
  undoSupplierArrivalStep: vi.fn(),
}));
vi.mock("../../../api/building-checks.js", () => ({
  getBuildingChecks: asks["the building's checks"],
  markBuildingCheck: vi.fn(),
  unmarkBuildingCheck: vi.fn(),
  replaceBuildingChecks: vi.fn(),
}));
// The night: nothing happened on any, and nobody writes on one.
vi.mock("../../../api/night-close.js", async () => (await import("../../../test/quiet-nights.js")).quietNights());
vi.mock("../../../api/rota.js", () => ({ getRotaFloorWeek: asks["the rota"] }));
vi.mock("../../../api/observations.js", () => ({ listVenueObservations: asks["what was seen"], recordVenueObservation: vi.fn() }));
vi.mock("../../../api/requests.js", () => ({
  listVenueRequests: asks["the requests"],
  listVenueHandlers: vi.fn(),
  makeVenueRequest: vi.fn(),
  moveVenueRequest: vi.fn(),
}));
vi.mock("../../../api/changeover.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/changeover.js")>(),
  getChangeover: () => new Promise(() => undefined),
}));
vi.mock("../../../api/hallkeeper-summary.js", () => ({ getSheetSummary: () => new Promise(() => undefined) }));
vi.mock("../../../lib/event-linked-layouts.js", () => ({ resolveEventLinkedLayouts: () => new Promise(() => undefined) }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
  acknowledgeEventPlanChange: vi.fn(),
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const checked = { status: "checked" } as const;
/** A Wednesday. On a Sunday, whose late hours run into Monday, the board reads two weeks of the rota. */
const TODAY = "2027-02-17";
/** That time of day on the venue's clock, which stands still. */
function atVenue(day: string, time: string): number {
  return wallInputToMs(`${day}T${time}`, "Europe/London") ?? Number.NaN;
}

/** One dinner in the Grand Hall, on whichever day is asked for. */
function dayOf(from: string, to: string): CalendarResponse {
  const evening = Date.parse(from) + 14 * 3_600_000;
  return {
    venueId: VENUE,
    range: { from, to },
    rooms: [{ id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries: [{
      entryType: "booking", id: "00000000-0000-4000-8000-0000000000b1", spaceId: GRAND_HALL, kind: "ink", status: "active", state: "ink",
      title: "Chamber dinner", eventType: "dinner",
      startsAt: new Date(evening).toISOString(), endsAt: new Date(evening + 3 * 3_600_000).toISOString(),
      rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
      eventId: `00000000-0000-4000-8000-0000000${String(Math.floor(evening / 86_400_000))}`, seriesId: null,
    } as CalendarResponse["entries"][number]],
    conflicts: { conflicts: [], checks: { inkDoubleBook: checked, holdOverlap: checked, turnaround: { ...checked, uncoveredPairCount: 0, detail: "All gaps covered." } } },
  };
}

/** The API answers every question. */
function answerEverything(): void {
  asks["the venue"].mockImplementation(() => Promise.resolve({ id: VENUE, name: "Trades Hall", slug: "trades-hall", timezone: "Europe/London" }));
  asks["its hours"].mockImplementation(() => Promise.resolve(OPERATING_SETTINGS_DEFAULTS));
  for (const day of ["the day", "tomorrow"] as const) asks[day].mockImplementation((_venueId: string, from: string, to: string) => Promise.resolve(dayOf(from, to)));
  for (const list of ["what changed", "the suppliers", "what was seen", "the requests", "what is urgent"] as const) asks[list].mockImplementation(() => Promise.resolve([]));
  asks["the building's checks"].mockImplementation((_venueId: string, day: string) => Promise.resolve({ day, opening: [], lockup: [] }));
  asks["the rota"].mockImplementation((venueId: string, start: string | null) => Promise.resolve({
    venueId, timeZone: "Europe/London", weekStart: start ?? "", from: new Date().toISOString(), to: new Date().toISOString(), access: "read",
    people: [], records: [], unavailability: [], rooms: [], accounts: [], shifts: [],
  }));
}

/** Lets what has been answered, and what the device's own store holds, reach the page. */
async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) await act(async () => { await new Promise((resolve) => { setImmediate(resolve); }); });
}

async function openTheBoard(): Promise<void> {
  render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardRoute /></MemoryRouter>);
  await settle();
}

/** How often each question has been asked. */
function askedSoFar(): Record<string, number> {
  return Object.fromEntries(Object.entries<Mock>(asks).map(([question, ask]) => [question, ask.mock.calls.length]));
}

beforeEach(() => {
  drawn.times = 0;
  // No question is answered unless a case says so.
  for (const ask of Object.values(asks)) ask.mockReset().mockImplementation(() => new Promise(() => undefined));
  vi.useFakeTimers({ toFake: ["Date"], now: atVenue(TODAY, "14:00") });
  // The live lines are never taken up.
  vi.stubGlobal("WebSocket", class { static readonly OPEN = 1; readonly readyState = 0; close(): void { /* never opened */ } send(): void { /* never opened */ } });
  setTokenGetter(() => Promise.resolve("t1"));
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000ff", email: "keeper@example.test", role: "hallkeeper", platformRole: "none", venueId: VENUE, name: "Elaine",
  });
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
  window.localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  _resetTokenGetterForTests();
});

describe("a Day Board that opens", () => {
  it("is drawn once, and not again until something is answered", async () => {
    await openTheBoard();
    expect(asks["the day"]).toHaveBeenCalledTimes(1);
    expect(drawn.times).toBe(1);
  });

  it("asks each of its questions once", async () => {
    answerEverything();
    await openTheBoard();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    // The page's header asks for the venue too, for its name.
    expect(askedSoFar()).toEqual({ ...Object.fromEntries(Object.keys(asks).map((question) => [question, 1])), "the venue": 2 });
  });

  it("asks once for each of the two weeks of the rota that a Sunday touches", async () => {
    vi.setSystemTime(atVenue("2027-02-21", "14:00"));
    answerEverything();
    await openTheBoard();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    expect(asks["the rota"].mock.calls.map((call: readonly unknown[]) => call[1])).toEqual(["2027-02-15", "2027-02-22"]);
  });

  it("asks who is coming and what changed again when the same day is read again", async () => {
    answerEverything();
    await openTheBoard();
    fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0] ?? document.body);
    await settle();
    expect(askedSoFar()).toMatchObject({ "the day": 2, "the suppliers": 2, "what changed": 2, "the rota": 2, "what was seen": 2 });
  });

  // Until noon last night's lock-up may still be ticked, and is read beside today's checks.
  it.each([["14:00", 1], ["09:00", 2]] as const)("asks for the building's checks again with the day, where they could not be read either (%s)", async (time, days) => {
    vi.setSystemTime(atVenue(TODAY, time));
    answerEverything();
    const refused = (): Promise<never> => Promise.reject(new ApiError(502, "No clear answer came back (error 502).", "HTTP_502"));
    asks["the day"].mockImplementationOnce(refused);
    for (let day = 0; day < days; day += 1) asks["the building's checks"].mockImplementationOnce(refused);
    await openTheBoard();
    expect(askedSoFar()).toMatchObject({ "the day": 1, "the building's checks": days });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    expect(askedSoFar()).toMatchObject({ "the day": 2, "the building's checks": 2 * days });
  });

  it("asks who is coming again with the day, once it comes, where neither could be read at first", async () => {
    answerEverything();
    for (const question of ["the day", "the suppliers"] as const) {
      asks[question].mockImplementationOnce(() => Promise.reject(new ApiError(502, "No clear answer came back (error 502).", "HTTP_502")));
    }
    await openTheBoard();
    expect(askedSoFar()).toMatchObject({ "the day": 1, "the suppliers": 1 });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    expect(askedSoFar()).toMatchObject({ "the day": 2, "the suppliers": 2 });
    expect(screen.queryByText(/could not be read/u)).toBeNull();
  });

  it("leaves who is coming to its own next read, where that alone could not be read once the day stood", async () => {
    answerEverything();
    let refuse: (reason: ApiError) => void = () => undefined;
    asks["the suppliers"].mockImplementationOnce(() => new Promise((_answer, reject) => { refuse = reject; }));
    await openTheBoard();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    refuse(new ApiError(502, "No clear answer came back (error 502).", "HTTP_502"));
    await settle();
    expect(askedSoFar()).toMatchObject({ "the day": 1, "the suppliers": 1 });
  });

  it("asks once about a day that is stepped to", async () => {
    answerEverything();
    await openTheBoard();
    const before = askedSoFar();
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await settle();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    expect(asks["the suppliers"]).toHaveBeenCalledTimes((before["the suppliers"] ?? 0) + 1);
    expect(asks["what changed"]).toHaveBeenCalledTimes((before["what changed"] ?? 0) + 1);
  });
});
