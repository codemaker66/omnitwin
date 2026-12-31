import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse, OpenUrgentIssue } from "@omnitwin/types";
import { DayBoardPage } from "../DayBoardPage.js";
import { URGENT_ISSUES_INTERVAL_MS } from "../lib/urgent-issues.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { wallInputToMs } from "../../diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// An urgent issue logged on an event's page used to ring the bell and stand on
// that page alone: the room's own card said nothing of it. It says it now, first
// under the room's name, in the words that were written and with the hour, and
// opens it; it is gone at the reading after somebody resolves or closes it.
// Where that is not known the board says nothing of it, and the wall never does.
// ---------------------------------------------------------------------------

const { getCalendarMock, urgentMock, live } = vi.hoisted(() => ({
  getCalendarMock: vi.fn<(venueId: string, from: string, to: string, signal?: AbortSignal) => Promise<CalendarResponse>>(),
  urgentMock: vi.fn<(eventIds: readonly string[], signal?: AbortSignal) => Promise<OpenUrgentIssue[]>>(),
  live: { changed: null as (() => void) | null },
}));

vi.mock("../../../api/diary.js", () => ({ getCalendar: getCalendarMock }));
vi.mock("../../../api/event-day-ops.js", () => ({ getOpenUrgentIssues: urgentMock }));
// No tight gangway waits for a decision.
vi.mock("../../../api/gangways-on-the-floor.js", () => ({ getGangwaysWaiting: () => Promise.resolve({ layouts: [], total: 0 }) }));
// Tomorrow has a line of its own (DayBoardTomorrow), and reads the Diary for it.
vi.mock("../lib/tomorrow.js", () => ({ useTomorrow: () => null, tomorrowWords: () => "" }));
vi.mock("../../diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: (_enabled: boolean, onUpdate: () => void) => {
    live.changed = onUpdate;
    return { connected: true, dropped: false, presence: [] };
  },
}));
vi.mock("../../../api/hallkeeper-summary.js", () => ({ getSheetSummary: () => new Promise(() => undefined) }));
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: () => Promise.resolve(null),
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

const DINNER = "00000000-0000-4000-8000-0000000000e1";
const LUNCH = "00000000-0000-4000-8000-0000000000e2";
/** A dinner in both rooms, and a lunch before it in the Saloon. */
const DAY: readonly Entry[] = [
  booking("b1", GRAND_HALL, "Guild dinner", "2026-11-14T17:00", "2026-11-14T23:30", { eventId: DINNER }),
  booking("b2", SALOON, "Guild dinner", "2026-11-14T18:00", "2026-11-14T23:30", { eventId: DINNER }),
  booking("b3", SALOON, "Trades lunch", "2026-11-14T12:00", "2026-11-14T15:00", { eventId: LUNCH }),
];

function issue(tail: string, eventId: string, words: string, loggedAt: string, spaceId: string | null = null): OpenUrgentIssue {
  return { id: `00000000-0000-4000-8000-0000000000${tail}`, eventId, words, loggedAt: at(loggedAt), spaceId };
}

const LIFT = issue("c1", DINNER, "Lift is stuck: Nobody inside. Engineer called.", "2026-11-14T18:40");

async function pass(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

async function boardAt(clock: string, path = "/hallkeeper/today"): Promise<void> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], now: Date.parse(at(clock)) });
  render(<MemoryRouter initialEntries={[path]}><DayBoardPage /></MemoryRouter>);
  await pass(50);
}

function card(room: string): HTMLElement {
  return screen.getByRole("region", { name: room });
}

/** What a room's card says of its urgent issues, or null. */
function said(room: string): string | null {
  return within(card(room)).queryByRole("link", { name: /^Urgent/u })?.textContent ?? null;
}

beforeEach(() => {
  window.localStorage.clear();
  getCalendarMock.mockReset();
  getCalendarMock.mockResolvedValue(day(DAY));
  urgentMock.mockReset();
  urgentMock.mockResolvedValue([]);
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

describe("an urgent issue still open, on its room's card", () => {
  it("is said first under the room's name, in the words written and with the hour, and opens the issue", async () => {
    urgentMock.mockResolvedValue([LIFT]);
    await boardAt("2026-11-14T19:00");
    expect(said("Grand Hall")).toBe("Urgent: Lift is stuck: Nobody inside. Engineer called, 18:40");
    const line = within(card("Grand Hall")).getByRole("link", { name: /^Urgent/u });
    expect(line.getAttribute("href")).toBe(`/ops/events/${DINNER}#issue-${LIFT.id}`);
    expect(line.previousElementSibling).toBe(within(card("Grand Hall")).getByRole("heading", { name: "Grand Hall" }));
    expect([...(urgentMock.mock.calls[0]?.[0] ?? [])].sort()).toEqual([DINNER, LUNCH]);
  });

  it("goes to the room of the part of the day it was logged on, or to every room of its event where it names none", async () => {
    urgentMock.mockResolvedValue([{ ...LIFT, spaceId: SALOON }]);
    await boardAt("2026-11-14T19:00");
    expect([said("Grand Hall"), said("Saloon")]).toEqual([null, "Urgent: Lift is stuck: Nobody inside. Engineer called, 18:40"]);
    urgentMock.mockResolvedValue([LIFT]);
    await pass(URGENT_ISSUES_INTERVAL_MS);
    expect([said("Grand Hall"), said("Saloon")]).toEqual([
      "Urgent: Lift is stuck: Nobody inside. Engineer called, 18:40",
      "Urgent: Lift is stuck: Nobody inside. Engineer called, 18:40",
    ]);
  });

  it("gives the newest of several and says how many more, and the day of one that is not of today", async () => {
    const older = issue("c2", DINNER, "No power at the bar: Fuse has gone twice", "2026-11-14T18:10", GRAND_HALL);
    const oldest = issue("c3", DINNER, "Fire door blocked: By the crates.", "2026-11-13T21:05", GRAND_HALL);
    urgentMock.mockResolvedValue([{ ...LIFT, spaceId: GRAND_HALL }, older, oldest]);
    await boardAt("2026-11-14T19:00");
    expect(said("Grand Hall")).toBe("Urgent: Lift is stuck: Nobody inside. Engineer called, 18:40 and 2 more");
    urgentMock.mockResolvedValue([oldest]);
    await pass(URGENT_ISSUES_INTERVAL_MS);
    expect(said("Grand Hall")).toMatch(/^Urgent: Fire door blocked: By the crates, .*13.*, 21:05$/u);
  });

  it("is gone at the reading after it is resolved or closed", async () => {
    urgentMock.mockResolvedValue([LIFT]);
    await boardAt("2026-11-14T19:00");
    expect(said("Grand Hall")).not.toBeNull();
    urgentMock.mockResolvedValue([]);
    await pass(URGENT_ISSUES_INTERVAL_MS);
    expect(said("Grand Hall")).toBeNull();
  });

  it("is asked for again with the day itself, when the Diary changes", async () => {
    await boardAt("2026-11-14T19:00");
    expect(said("Grand Hall")).toBeNull();
    urgentMock.mockResolvedValue([LIFT]);
    getCalendarMock.mockResolvedValue(day(DAY));
    act(() => { live.changed?.(); });
    await pass(50);
    await pass(50);
    expect(said("Grand Hall")).not.toBeNull();
  });

  it("says nothing where the read has never landed, and keeps what was last known when a later one fails", async () => {
    urgentMock.mockRejectedValue(new Error("No such address"));
    await boardAt("2026-11-14T19:00");
    expect(urgentMock).toHaveBeenCalled();
    expect(said("Grand Hall")).toBeNull();
    urgentMock.mockResolvedValue([LIFT]);
    await pass(URGENT_ISSUES_INTERVAL_MS);
    expect(said("Grand Hall")).not.toBeNull();
    urgentMock.mockRejectedValue(new Error("Offline"));
    await pass(URGENT_ISSUES_INTERVAL_MS);
    expect(said("Grand Hall")).toBe("Urgent: Lift is stuck: Nobody inside. Engineer called, 18:40");
  });

  it("does not ask on the wall, or for a day with no event", async () => {
    urgentMock.mockResolvedValue([LIFT]);
    await boardAt("2026-11-14T19:00", "/hallkeeper/today?register=wall");
    expect(screen.getAllByText("Guild dinner").length).toBeGreaterThan(0);
    expect(urgentMock).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("Lift is stuck");
    cleanup();
    getCalendarMock.mockResolvedValue(day([booking("b4", SALOON, "Viewing", "2026-11-14T12:00", "2026-11-14T13:00")]));
    await boardAt("2026-11-14T10:00");
    expect(urgentMock).not.toHaveBeenCalled();
  });

  it("leaves the screen when the board is turned into the wall's display", async () => {
    urgentMock.mockResolvedValue([LIFT]);
    await boardAt("2026-11-14T19:00");
    expect(said("Grand Hall")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Wall display" }));
    await pass(50);
    expect(screen.getAllByText("Guild dinner").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain("Lift is stuck");
  });

  it("leaves with its day: another day asks for its own events", async () => {
    urgentMock.mockResolvedValue([LIFT]);
    await boardAt("2026-11-14T19:00");
    expect(said("Grand Hall")).not.toBeNull();
    getCalendarMock.mockResolvedValue(day([booking("b5", GRAND_HALL, "Trades lunch", "2026-11-13T12:00", "2026-11-13T15:00", { eventId: LUNCH })]));
    urgentMock.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await pass(50);
    expect(document.body.textContent).not.toContain("Lift is stuck");
    expect(urgentMock.mock.lastCall?.[0]).toEqual([LUNCH]);
  });
});
