import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse, GangwaysWaiting, GangwaysWaitingLayout } from "@omnitwin/types";
import { DayBoardPage } from "../DayBoardPage.js";
import { GANGWAYS_WAITING_INTERVAL_MS } from "../lib/gangways-waiting.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { wallInputToMs } from "../../diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// A layout is often sent once the office has gone home, and its tight gangways
// wait for somebody who may decide on them. The Day Board says so in one line,
// the soonest event first, whichever day is on screen, and on the slot of the
// event itself; it says nothing where nothing waits or nobody can tell.
// ---------------------------------------------------------------------------

const { getCalendarMock, waitingMock, live } = vi.hoisted(() => ({
  getCalendarMock: vi.fn<(venueId: string, from: string, to: string, signal?: AbortSignal) => Promise<CalendarResponse>>(),
  waitingMock: vi.fn<(signal?: AbortSignal) => Promise<GangwaysWaiting>>(),
  live: { changed: null as (() => void) | null },
}));

vi.mock("../../../api/diary.js", () => ({ getCalendar: getCalendarMock }));
vi.mock("../../../api/event-day-ops.js", () => ({ getOpenUrgentIssues: () => Promise.resolve([]) }));
vi.mock("../../../api/gangways-on-the-floor.js", () => ({ getGangwaysWaiting: waitingMock }));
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
const DINNER = "00000000-0000-4000-8000-0000000000e1";
const WEDDING = "00000000-0000-4000-8000-0000000000e2";

const ZONE = "Europe/London";
type Entry = CalendarResponse["entries"][number];

function at(clock: string): string {
  const instant = wallInputToMs(clock, ZONE);
  if (instant === null) throw new Error(`No ${clock}`);
  return new Date(instant).toISOString();
}

function booking(id: string, spaceId: string): Entry {
  return {
    entryType: "booking", id: `00000000-0000-4000-8000-0000000000${id}`, spaceId, kind: "ink", status: "active", state: "ink", title: "Guild dinner", eventType: "dinner",
    startsAt: at("2026-11-14T17:00"), endsAt: at("2026-11-14T23:30"), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
    eventId: DINNER, seriesId: null,
  } as Entry;
}

/** The dinner has two rooms, and only one of them has a gangway to decide. */
function day(): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: at("2026-11-14T00:00"), to: at("2026-11-15T00:00") },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries: [booking("b1", GRAND_HALL), booking("b2", SALOON)],
    conflicts: {
      conflicts: [],
      checks: {
        inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      },
    },
  };
}

function layout(tail: string, name: string, eventId: string | null, clock: string | null, gangways: number, overrides: Partial<GangwaysWaitingLayout> = {}): GangwaysWaitingLayout {
  return {
    configurationId: `00000000-0000-4000-8000-0000000000${tail}`, name, eventId, startsAt: clock === null ? null : at(clock), roomId: GRAND_HALL, roomName: "Grand Hall", gangways,
    ...overrides,
  };
}
const TONIGHT = layout("c1", "Guild dinner", DINNER, "2026-11-14T17:00", 1);
const NEXT_WEEK = layout("c2", "Anderson wedding", WEDDING, "2026-11-21T14:00", 2);
const NO_DAY = layout("c3", "Spring supper", null, null, 3, { roomId: SALOON, roomName: "Saloon" });
const wait = (...layouts: readonly GangwaysWaitingLayout[]): GangwaysWaiting => ({ layouts: [...layouts], total: layouts.length });

async function pass(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

async function boardAt(clock: string, path = "/hallkeeper/today"): Promise<void> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], now: Date.parse(at(clock)) });
  render(<MemoryRouter initialEntries={[path]}><DayBoardPage /></MemoryRouter>);
  await pass(50);
}

const NOON = "2026-11-14T12:00";
const line = (): HTMLElement | null => screen.queryByRole("region", { name: "Tight gangways to decide" });
const links = (within_: HTMLElement | null): readonly (readonly [string | null, string | null])[] =>
  within_ === null ? [] : within(within_).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")] as const);
const heard = (): string => line()?.querySelector("[role='status']")?.textContent ?? "";

/** Opens the slot of a booking, whose panel says what is known of it. */
async function open(id: string): Promise<HTMLElement> {
  const slot = document.querySelector<HTMLElement>(`.dayboard-slab[data-booking="00000000-0000-4000-8000-0000000000${id}"] button, button.dayboard-slab[data-booking="00000000-0000-4000-8000-0000000000${id}"]`);
  if (slot === null) throw new Error(`No slot ${id}`);
  fireEvent.click(slot);
  await pass(50);
  const panel = document.querySelector<HTMLElement>(".dayboard-detail");
  if (panel === null) throw new Error("The slot did not open");
  return panel;
}

function signIn(role: string, platformRole: "none" | "admin" = "none"): void {
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000ff", email: "keeper@example.test", role, platformRole, venueId: VENUE, name: "Elaine" });
}

beforeEach(() => {
  window.localStorage.clear();
  getCalendarMock.mockReset();
  getCalendarMock.mockImplementation(() => Promise.resolve(day()));
  waitingMock.mockReset();
  waitingMock.mockResolvedValue(wait());
  live.changed = null;
  signIn("hallkeeper");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.getState().logout();
  vi.useRealTimers();
});

describe("the gangways that wait, on the Day Board", () => {
  it("are one line that names the event, its day and its room, and opens the page where they are decided", async () => {
    waitingMock.mockResolvedValue(wait(NEXT_WEEK));
    await boardAt(NOON);
    expect(links(line())).toEqual([[
      "2 gangways wait for your decision: Anderson wedding, Saturday 21 November, Grand Hall", `/hallkeeper/gangways/${NEXT_WEEK.configurationId}`,
    ]]);
    expect(within(line() ?? document.body).queryByRole("button")).toBeNull();
    // Above the rooms, below the day's own words.
    const rooms = document.querySelector(".dayboard-rooms");
    expect(rooms).not.toBeNull();
    expect((line()?.compareDocumentPosition(rooms ?? document.body) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it("are the soonest event's first, and the others open under it", async () => {
    waitingMock.mockResolvedValue(wait(TONIGHT, NEXT_WEEK, NO_DAY));
    await boardAt(NOON);
    expect(links(line()).map(([words]) => words)).toEqual(["1 gangway waits for your decision: Guild dinner, Saturday 14 November, Grand Hall"]);
    const more = within(line() ?? document.body).getByRole("button", { name: "and 2 more" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(links(line()).map(([words]) => words)).toEqual([
      "1 gangway waits for your decision: Guild dinner, Saturday 14 November, Grand Hall",
      "2 gangways wait for your decision: Anderson wedding, Saturday 21 November, Grand Hall",
      "3 gangways wait for your decision: Spring supper, no day recorded, Saloon",
    ]);
    const fewer = within(line() ?? document.body).getByRole("button", { name: "Show only the first" });
    expect(fewer.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(fewer);
    expect(links(line())).toHaveLength(1);
  });

  it("count the ones past the list too, and say that they come after it", async () => {
    waitingMock.mockResolvedValue({ layouts: [TONIGHT, NEXT_WEEK], total: 23 });
    await boardAt(NOON);
    fireEvent.click(within(line() ?? document.body).getByRole("button", { name: "and 22 more" }));
    expect(line()?.textContent).toContain("21 more layouts wait after these.");
  });

  it("say nothing where nothing waits, where it was never told, and where the reader may not decide", async () => {
    await boardAt(NOON);
    expect(waitingMock).toHaveBeenCalled();
    expect(line()).toBeNull();
    cleanup();
    waitingMock.mockRejectedValue(new Error("offline"));
    await boardAt(NOON);
    expect(line()).toBeNull();
    expect(document.body.textContent).not.toMatch(/gangway/iu);
    cleanup();
    waitingMock.mockClear();
    waitingMock.mockResolvedValue(wait(TONIGHT));
    for (const [role, platformRole] of [["sales", "none"], ["planner", "none"], ["client", "admin"]] as const) {
      signIn(role, platformRole);
      await boardAt(NOON);
      expect(line()).toBeNull();
      cleanup();
    }
    expect(waitingMock).not.toHaveBeenCalled();
  });

  it.each(["staff", "manager", "admin"])("are said to whoever reviews the layouts as well (%s)", async (role) => {
    signIn(role);
    waitingMock.mockResolvedValue(wait(TONIGHT));
    await boardAt(NOON);
    expect(line()).not.toBeNull();
  });

  it("are not asked for by the wall, which nobody presses", async () => {
    waitingMock.mockResolvedValue(wait(TONIGHT));
    await boardAt(NOON, "/hallkeeper/today?register=wall");
    expect(screen.getAllByText("Guild dinner").length).toBeGreaterThan(0);
    expect(waitingMock).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/gangway/iu);
  });

  it("are heard as they come, and again when another is the first, but not with every reading", async () => {
    await boardAt(NOON);
    waitingMock.mockResolvedValue(wait(TONIGHT, NEXT_WEEK));
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(heard()).toBe("1 gangway waits for your decision: Guild dinner, Saturday 14 November, Grand Hall, and 1 more.");
    waitingMock.mockResolvedValue(wait(NEXT_WEEK));
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(heard()).toBe("2 gangways wait for your decision: Anderson wedding, Saturday 21 November, Grand Hall.");
    // One of the two has been decided: the line says it, and nobody is interrupted for it.
    waitingMock.mockResolvedValue(wait({ ...NEXT_WEEK, gangways: 1 }));
    await pass(GANGWAYS_WAITING_INTERVAL_MS);
    expect(links(line())[0]?.[0]).toContain("1 gangway waits");
    expect(heard()).toContain("2 gangways wait");
  });

  it("are asked for again with the day, and hand the keyboard on when their line goes from under it", async () => {
    waitingMock.mockResolvedValue(wait(TONIGHT));
    await boardAt(NOON);
    within(line() ?? document.body).getByRole("link").focus();
    waitingMock.mockResolvedValue(wait());
    act(() => { live.changed?.(); });
    await pass(50);
    await pass(50);
    expect(line()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.closest(".dayboard")).not.toBeNull();
  });
});

describe("the slot of the event itself", () => {
  it("says them too, in its setup, for the room that they are in and no other", async () => {
    waitingMock.mockResolvedValue(wait(TONIGHT, NEXT_WEEK));
    await boardAt(NOON);
    const hall = await open("b1");
    const link = within(hall).getByRole("link", { name: "1 gangway waits for your decision" });
    expect(link.getAttribute("href")).toBe(`/hallkeeper/gangways/${TONIGHT.configurationId}`);
    // Next week's event is in this room too, and is not this slot's.
    expect(within(hall).getAllByRole("link", { name: /gangway/iu })).toEqual([link]);
    const saloon = await open("b2");
    expect(saloon.textContent).not.toMatch(/gangway/iu);
  });
});
