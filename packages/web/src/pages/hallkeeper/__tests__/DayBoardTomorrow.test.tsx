import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse } from "@omnitwin/types";
import { DayBoardPage } from "../DayBoardPage.js";
import { TOMORROW_RETRY_MS } from "../lib/tomorrow.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { NEIGHBOUR_CALM_MS } from "../../diary/hooks/useCalendar.js";
import { wallInputToMs } from "../../diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// Tomorrow, in one line under today's rooms: from midday of the board's day,
// and at any hour of a day with nothing booked. It says how many events the
// next day has and when the first begins, or that there is nothing, and opens
// that day. While tomorrow is not known, or could not be read, it says nothing.
// ---------------------------------------------------------------------------

const { getCalendarMock, hours, live } = vi.hoisted(() => ({
  getCalendarMock: vi.fn<(venueId: string, from: string, to: string, signal?: AbortSignal) => Promise<CalendarResponse>>(),
  hours: vi.fn<() => Promise<unknown>>(),
  live: { changed: null as (() => void) | null },
}));

vi.mock("../../../api/diary.js", () => ({ getCalendar: getCalendarMock }));
vi.mock("../../diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: (_enabled: boolean, onUpdate: () => void) => {
    live.changed = onUpdate;
    return { connected: true, dropped: false, presence: [] };
  },
}));
vi.mock("../../../api/hallkeeper-summary.js", () => ({ getSheetSummary: () => new Promise(() => undefined) }));
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: () => hours(),
  updateOperatingSettings: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../lib/event-linked-layouts.js", () => ({ resolveEventLinkedLayouts: () => new Promise(() => undefined) }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: () => Promise.resolve({ id: "venue-1", name: "Trades Hall Glasgow", slug: "trades-hall-glasgow" }) }));
// The calls and notes on what is open are proven by themselves (dashboard/notes).
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
  acknowledgeEventPlanChange: () => Promise.resolve({}),
}));
vi.mock("../../../api/event-day-ops.js", () => ({ getOpenUrgentIssues: () => Promise.resolve([]) }));
// No tight gangway waits for a decision.
vi.mock("../../../api/gangways-on-the-floor.js", () => ({ getGangwaysWaiting: () => Promise.resolve({ layouts: [], total: 0 }) }));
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
vi.mock("../../../lib/requests-live.js", () => ({
  subscribeRequestsLive: () => () => undefined,
  listensForFloorRequests: () => true,
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";

const ZONE = "Europe/London";
type Entry = CalendarResponse["entries"][number];

function at(clock: string): string {
  const instant = wallInputToMs(clock, ZONE);
  if (instant === null) throw new Error(`No ${clock}`);
  return new Date(instant).toISOString();
}

function day(entries: readonly Entry[]): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: at("2026-11-14T00:00"), to: at("2026-11-15T00:00") },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries: [...entries],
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

function booking(id: string, spaceId: string, title: string, from: string, to: string, overrides: Record<string, unknown> = {}): Entry {
  return {
    entryType: "booking", id: `00000000-0000-4000-8000-0000000000${id}`, spaceId, kind: "ink", status: "active", state: "ink", title, eventType: "dinner",
    startsAt: at(from), endsAt: at(to), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
    eventId: null, seriesId: null, ...overrides,
  } as Entry;
}

const LUNCH = booking("b1", GRAND_HALL, "Guild lunch", "2026-11-14T12:00", "2026-11-14T15:00");
const TOMORROW: readonly Entry[] = [
  booking("b2", SALOON, "Autumn conference", "2026-11-15T08:00", "2026-11-15T17:00"),
  booking("b3", GRAND_HALL, "Anniversary dinner", "2026-11-15T18:00", "2026-11-15T23:00"),
];

/** The Diary: Saturday 14 and Sunday 15 November 2026, each answered as given. */
function diary(today: () => Promise<CalendarResponse>, tomorrow: () => Promise<CalendarResponse>): void {
  getCalendarMock.mockImplementation((_venueId, from) => (from === at("2026-11-15T00:00") ? tomorrow() : today()));
}

function readsFrom(clock: string): number {
  return getCalendarMock.mock.calls.filter(([, from]) => from === at(clock)).length;
}

async function pass(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** The board at `clock` on the venue's clock, once its reads have landed. */
async function boardAt(clock: string, path = "/hallkeeper/today"): Promise<HTMLElement> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], now: Date.parse(at(clock)) });
  const { container } = render(<MemoryRouter initialEntries={[path]}><DayBoardPage /></MemoryRouter>);
  await pass(50);
  return container;
}

function line(): string | null {
  return document.querySelector(".dayboard-tomorrow")?.textContent ?? null;
}

beforeEach(() => {
  window.localStorage.clear();
  getCalendarMock.mockReset();
  hours.mockReset();
  hours.mockResolvedValue(null);
  live.changed = null;
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000ff",
    email: "keeper@example.test",
    role: "hallkeeper",
    platformRole: "none",
    venueId: VENUE,
    name: "Elaine",
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.getState().logout();
  vi.useRealTimers();
});

describe("the line for tomorrow on the Day Board", () => {
  it("says on the eve how many events tomorrow has and when the first begins, under the day's rooms", async () => {
    diary(() => Promise.resolve(day([LUNCH])), () => Promise.resolve(day(TOMORROW)));
    const board = await boardAt("2026-11-14T14:00");
    expect(line()).toBe("Tomorrow: 2 events, the first at 08:00.");
    const rooms = board.querySelector(".dayboard-rooms");
    const said = board.querySelector(".dayboard-tomorrow");
    if (rooms === null || said === null) throw new Error("The rooms and the line are both on the board");
    expect(rooms.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens tomorrow, with the keyboard at the top of that day, and says no more of it there", async () => {
    diary(() => Promise.resolve(day([LUNCH])), () => Promise.resolve(day(TOMORROW)));
    await boardAt("2026-11-14T14:00");
    fireEvent.click(screen.getByRole("button", { name: "Tomorrow: 2 events, the first at 08:00." }));
    await pass(50);
    expect(screen.getByLabelText<HTMLInputElement>("Day").value).toBe("2026-11-15");
    expect(screen.getByText("Autumn conference")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "The Day Board" }));
    expect(line()).toBeNull();
  });

  it("keeps the morning to today, and begins at twelve", async () => {
    diary(() => Promise.resolve(day([LUNCH])), () => Promise.resolve(day(TOMORROW)));
    await boardAt("2026-11-14T11:58");
    expect(screen.getByText("Guild lunch")).toBeTruthy();
    expect(line()).toBeNull();
    expect(readsFrom("2026-11-15T00:00")).toBe(0);
    await pass(3 * 60_000);
    expect(line()).toBe("Tomorrow: 2 events, the first at 08:00.");
  });

  it("says it from the morning on a day with nothing booked", async () => {
    diary(() => Promise.resolve(day([])), () => Promise.resolve(day(TOMORROW)));
    await boardAt("2026-11-14T08:00");
    expect(line()).toBe("Tomorrow: 2 events, the first at 08:00.");
  });

  it("says that tomorrow has nothing only where the Diary was read and has nothing", async () => {
    diary(() => Promise.resolve(day([LUNCH])), () => Promise.resolve(day([])));
    await boardAt("2026-11-14T14:00");
    expect(line()).toBe("Tomorrow: nothing in the Diary.");
  });

  it("says nothing while tomorrow is not known, and nothing for a read that failed until one lands", async () => {
    let answer = (): Promise<CalendarResponse> => new Promise(() => undefined);
    diary(() => Promise.resolve(day([LUNCH])), () => answer());
    await boardAt("2026-11-14T14:00");
    expect(readsFrom("2026-11-15T00:00")).toBe(1);
    expect(line()).toBeNull();
    cleanup();
    answer = () => Promise.reject(new Error("Offline"));
    await boardAt("2026-11-14T14:00");
    expect(line()).toBeNull();
    answer = () => Promise.resolve(day(TOMORROW));
    await pass(TOMORROW_RETRY_MS);
    expect(line()).toBe("Tomorrow: 2 events, the first at 08:00.");
  });

  it("follows a change in the Diary, and takes back what it said when tomorrow can no longer be read", async () => {
    let answer = (): Promise<CalendarResponse> => Promise.resolve(day([]));
    diary(() => Promise.resolve(day([LUNCH])), () => answer());
    await boardAt("2026-11-14T14:00");
    expect(line()).toBe("Tomorrow: nothing in the Diary.");
    answer = () => Promise.resolve(day(TOMORROW));
    act(() => { live.changed?.(); });
    // The board's own day first, then tomorrow once the changes have calmed.
    await pass(50);
    expect(readsFrom("2026-11-15T00:00")).toBe(1);
    await pass(NEIGHBOUR_CALM_MS + 50);
    expect(line()).toBe("Tomorrow: 2 events, the first at 08:00.");
    answer = () => Promise.reject(new Error("Offline"));
    act(() => { live.changed?.(); });
    await pass(50);
    await pass(NEIGHBOUR_CALM_MS + 50);
    expect(line()).toBeNull();
  });

  it("goes by the board's own day: at one in the morning tomorrow is still the day that has begun", async () => {
    hours.mockResolvedValue({ dayBoundaryHour: 4 });
    // The Diary gives tonight's dinner for both days, since it goes on past midnight. It is tonight's alone.
    const late = booking("b1", GRAND_HALL, "Guild dinner", "2026-11-14T19:00", "2026-11-15T02:00");
    diary(() => Promise.resolve(day([late])), () => Promise.resolve(day([late, ...TOMORROW])));
    await boardAt("2026-11-15T01:00");
    expect(screen.getByText("Guild dinner")).toBeTruthy();
    expect(line()).toBe("Tomorrow: 2 events, the first at 08:00.");
  });

  it("says nothing on another day, or on the wall, where nothing opens", async () => {
    diary(() => Promise.resolve(day([LUNCH])), () => Promise.resolve(day(TOMORROW)));
    await boardAt("2026-11-14T14:00", "/hallkeeper/today?register=wall");
    expect(screen.getByText("Guild lunch")).toBeTruthy();
    expect(line()).toBeNull();
    expect(readsFrom("2026-11-15T00:00")).toBe(0);
    cleanup();
    await boardAt("2026-11-14T14:00");
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await pass(50);
    expect(line()).toBeNull();
  });
});
