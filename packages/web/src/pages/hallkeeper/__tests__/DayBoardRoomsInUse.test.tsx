import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarPhaseEntry, CalendarResponse } from "@omnitwin/types";
import { DayBoardPage } from "../DayBoardPage.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { msToWallInput, wallInputToMs } from "../../diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// Which rooms the Day Board shows (T-1041). A room somebody is setting up for
// an event booked elsewhere is in use, not free: it has a card, and the day's
// sentence, the free rooms, the panel's picture and the wall all say the same.
// And narrowing the rooms is for the screen alone: a room it hides stays in the
// page, hidden, with every function's hours, for the stylesheet to print.
// ---------------------------------------------------------------------------

const { getCalendarMock } = vi.hoisted(() => ({
  getCalendarMock: vi.fn<(venueId: string, from: string, to: string, signal?: AbortSignal) => Promise<CalendarResponse>>(),
}));

vi.mock("../../../api/diary.js", () => ({ getCalendar: getCalendarMock }));
vi.mock("../../diary/hooks/useDiaryLive.js", () => ({ useDiaryLive: () => ({ connected: true, dropped: false, presence: [] }) }));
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
const RECEPTION = "00000000-0000-4000-8000-0000000000a3";
const GALLERY = "00000000-0000-4000-8000-0000000000a4";
const CONFERENCE = "00000000-0000-4000-8000-0000000000e1";
const MIN = 60_000;

type Entry = CalendarResponse["entries"][number];

const HALL_AND_SALOON: CalendarResponse["rooms"] = [
  { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
  { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
];

const RECEPTION_ROOM = { id: RECEPTION, name: "Reception Room", slug: "reception-room", sortOrder: 2 };
const NORTH_GALLERY = { id: GALLERY, name: "North Gallery", slug: "north-gallery", sortOrder: 3 };

function calendarFixture(entries: readonly Entry[], rooms = HALL_AND_SALOON): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: new Date(Date.now() - 12 * 60 * MIN).toISOString(), to: new Date(Date.now() + 12 * 60 * MIN).toISOString() },
    rooms,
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

/** An instant today on the venue's clock. */
function at(clock: string): string {
  const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
  const instant = wallInputToMs(`${today}T${clock}`, "Europe/London");
  if (instant === null) throw new Error(`no ${clock} today`);
  return new Date(instant).toISOString();
}

function booking(id: string, spaceId: string, title: string, from: string, to: string): Entry {
  return {
    entryType: "booking", id: `00000000-0000-4000-8000-0000000000${id}`, spaceId, kind: "ink", status: "active", state: "ink", title, eventType: "dinner",
    startsAt: at(from), endsAt: at(to), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
    eventId: null, seriesId: null,
  } as Entry;
}

/** The conference is tomorrow; this is its set-up, in a room it has no booking in today. */
function conferenceSetup(from = "18:00", to = "21:00", overrides: Partial<CalendarPhaseEntry> = {}): CalendarPhaseEntry {
  return {
    entryType: "phase", id: "00000000-0000-4000-8000-0000000000f1", spaceId: SALOON, eventId: CONFERENCE, eventName: "Trades conference", name: "Setup",
    startsAt: at(from), endsAt: at(to), sortOrder: 0, eventBooking: "ink", ...overrides,
  };
}

function renderBoard(path = "/hallkeeper/today"): HTMLElement {
  return render(<MemoryRouter initialEntries={[path]}><DayBoardPage /></MemoryRouter>).container;
}

function words(container: HTMLElement, selector: string): string | null {
  return container.querySelector(selector)?.textContent ?? null;
}

beforeEach(() => {
  // 14:00 today on the venue's clock, so nothing placed round now crosses midnight.
  const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
  vi.useFakeTimers({ toFake: ["Date"], now: wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now() });
  getCalendarMock.mockReset();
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

describe("a room somebody is setting up", () => {
  it("shows a room being set up for tomorrow as in use, not free", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([booking("b1", GRAND_HALL, "Guild lunch", "13:00", "15:00"), conferenceSetup()]));
    const container = renderBoard();
    await screen.findByText("Guild lunch");
    expect(words(container, ".dayboard-free")).toBeNull();
    const saloon = screen.getByRole("region", { name: "Saloon" });
    const line = within(saloon).getByText("Trades conference · Setup · 18:00 – 21:00");
    // No booking stands behind it, so there is nothing to open.
    expect(line.closest("button")).toBeNull();
    expect(screen.queryByText("Nothing scheduled.")).toBeNull();
    expect(screen.getByText("Two rooms in use")).toBeTruthy();
    // The counts are of bookings, and the set-up is not one.
    expect(words(container, ".dayboard-counts")).toBe("1 live");
  });

  it("says so on a day with nothing booked", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([conferenceSetup()]));
    const container = renderBoard();
    await waitFor(() => { expect(words(container, ".dayboard-summary")).toBe("Nothing is booked today. One room in use."); });
    expect(words(container, ".dayboard-free")).toBe("Also free today: Grand Hall.");
    expect(within(screen.getByRole("region", { name: "Saloon" })).getByText("Trades conference · Setup · 18:00 – 21:00")).toBeTruthy();
    // Nothing is booked, so there is no count and no list to narrow by.
    expect(container.querySelector(".dayboard-counts, .dayboard-rooms-head")).toBeNull();
  });

  it("tells the wall that the room is in use and not for whom", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([booking("b1", GRAND_HALL, "Guild lunch", "13:00", "15:00"), conferenceSetup()]));
    renderBoard("/hallkeeper/today?register=wall");
    await screen.findByText("Guild lunch");
    const saloon = screen.getByRole("region", { name: "Saloon" });
    expect(within(saloon).getByText("In use 18:00 – 21:00")).toBeTruthy();
    expect(saloon.textContent).not.toMatch(/Trades conference|Setup/u);
  });

  it("leaves a room free when its phase belongs to an enquiry", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([booking("b1", GRAND_HALL, "Guild lunch", "13:00", "15:00"), conferenceSetup("18:00", "21:00", { eventBooking: null })]));
    const container = renderBoard();
    await screen.findByText("Guild lunch");
    expect(screen.queryByRole("region", { name: "Saloon" })).toBeNull();
    expect(words(container, ".dayboard-free")).toBe("Also free today: Saloon.");
    expect(screen.getByText("One room in use")).toBeTruthy();
  });

  it("is an extra line on a room that has another event's booking, and changes none of its counts", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([booking("b1", SALOON, "Guild lunch", "13:00", "15:00"), conferenceSetup()]));
    const container = renderBoard();
    await screen.findByText("Guild lunch");
    const saloon = screen.getByRole("region", { name: "Saloon" });
    expect(within(saloon).getByRole("button", { name: /^Guild lunch,/u })).toBeTruthy();
    expect(within(saloon).getByText("Trades conference · Setup · 18:00 – 21:00")).toBeTruthy();
    expect(words(container, ".dayboard-counts")).toBe("1 live");
    expect(screen.getByText("One room in use")).toBeTruthy();
  });

  it("has nothing more booked once its phases are over, and never says so while one is not", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([conferenceSetup("09:00", "11:00")]));
    const over = renderBoard();
    await waitFor(() => { expect(words(over, ".dayboard-summary")).toBe("Nothing is booked today, and no room is needed any more."); });
    expect(within(screen.getByRole("region", { name: "Saloon" })).getByText("Nothing more booked.")).toBeTruthy();
    cleanup();

    // The breakfast is over in the same room, and its evening set-up is to come.
    getCalendarMock.mockResolvedValue(calendarFixture([booking("b1", SALOON, "Breakfast", "08:00", "10:00"), conferenceSetup()]));
    const wanted = renderBoard();
    await waitFor(() => { expect(words(wanted, ".dayboard-summary")).toBe("Every booking is over for today; one room is still needed."); });
    const saloon = screen.getByRole("region", { name: "Saloon" });
    expect(within(saloon).queryByText("Nothing more booked.")).toBeNull();
    expect(within(saloon).getByText("Trades conference · Setup · 18:00 – 21:00")).toBeTruthy();
  });

  it("is still wanted while one of its phases is to come, though another is over", async () => {
    const strike = conferenceSetup("08:00", "10:00", { id: "00000000-0000-4000-8000-0000000000f2", eventName: "Wedding", name: "Breakdown" });
    getCalendarMock.mockResolvedValue(calendarFixture([strike, conferenceSetup()]));
    const container = renderBoard();
    await waitFor(() => { expect(words(container, ".dayboard-summary")).toBe("Nothing is booked today. One room in use."); });
    const saloon = screen.getByRole("region", { name: "Saloon" });
    expect([...saloon.querySelectorAll("[data-use]")].map((line) => line.textContent)).toEqual([
      "Wedding · Breakdown · 08:00 – 10:00", "Trades conference · Setup · 18:00 – 21:00",
    ]);
    expect(within(saloon).queryByText("Nothing more booked.")).toBeNull();
  });

  it("is pictured with when it is wanted, never as free, and hangs no free rooms on the wall", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query === "(min-width: 1180px)", media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    }));
    getCalendarMock.mockResolvedValue(calendarFixture([conferenceSetup("18:00", "21:00", { spaceId: GRAND_HALL })]));
    const desk = renderBoard();
    await waitFor(() => { expect(words(desk, ".dayboard-panel-picture figcaption")).toBe("Grand HallIn use from 18:00"); });
    // The Saloon is the one free room at the foot of the sheet.
    expect([...desk.querySelectorAll(".dayboard-rest-room")].map((room) => room.textContent)).toEqual(["Saloon"]);
    cleanup();

    const wall = renderBoard("/hallkeeper/today?register=wall");
    expect(within(await screen.findByRole("region", { name: "Grand Hall" })).getByText("In use 18:00 – 21:00")).toBeTruthy();
    expect(wall.querySelector(".dayboard-rest")).toBeNull();
    expect(words(wall, ".dayboard-free")).toBe("Also free today: Saloon.");
  });
});

describe("what the page keeps for paper while the screen is narrowed", () => {
  const dinner = booking("b1", GRAND_HALL, "Chamber dinner", "13:30", "15:30");
  const saloonsDay = [
    booking("b2", SALOON, "Afternoon talk", "16:00", "17:00"),
    booking("b3", SALOON, "Drinks", "18:00", "19:00"),
    booking("b4", SALOON, "Supper", "19:30", "22:30"),
  ];

  /** The room's place in the list, whether or not it is on the screen. */
  function item(container: HTMLElement, room: string): HTMLElement {
    const found = container.querySelector(`.dayboard-room[aria-label='${room}']`)?.closest<HTMLElement>(".dayboard-room-item") ?? null;
    if (found === null) throw new Error(`${room} is not in the page`);
    return found;
  }

  function press(count: string): void {
    fireEvent.click(within(screen.getByRole("group", { name: "The day in numbers" })).getByRole("button", { name: count }));
  }

  it("keeps every room and every function's hours in the page for paper", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([dinner, ...saloonsDay], [...HALL_AND_SALOON, RECEPTION_ROOM]));
    const container = renderBoard();
    await screen.findByText("Chamber dinner");
    expect(container.querySelector(".dayboard-showing-paper, [data-narrowed], .dayboard-room-item[hidden]")).toBeNull();
    press("1 live");

    const saloon = item(container, "Saloon");
    expect(saloon.hidden).toBe(true);
    // The first is what the room will do next, with its hours; the two under
    // All of today carry theirs for paper alone.
    expect([...saloon.querySelectorAll(".dayboard-slab")].map((slab) => [
      slab.querySelector(".dayboard-slab-title")?.textContent, slab.querySelector(".dayboard-slab-time > span, .dayboard-slab-paper")?.textContent,
    ])).toEqual([["Afternoon talk", "16:00 – 17:00"], ["Drinks", "18:00 – 19:00"], ["Supper", "19:30 – 22:30"]]);
    // A hidden card is not on the screen, nor there for a screen reader.
    expect(screen.queryByRole("region", { name: "Saloon" })).toBeNull();
    expect(screen.getByRole("region", { name: "Grand Hall" })).toBeTruthy();
    const free = container.querySelector<HTMLElement>(".dayboard-free");
    expect([free?.hidden, free?.textContent]).toEqual([true, "Also free today: Reception Room."]);
    // The screen says what it was narrowed to, the paper what is on it.
    expect(words(container, ".dayboard-showing[data-narrowed]")).toBe("Live now in Grand Hall");
    expect(words(container, ".dayboard-showing-paper")).toBe("Two rooms in use");

    // Let go, the screen has it all again.
    press("1 live");
    expect(screen.getByRole("region", { name: "Saloon" })).toBeTruthy();
    expect(container.querySelector<HTMLElement>(".dayboard-free")?.hidden).toBe(false);
    expect(container.querySelector(".dayboard-showing-paper, [data-narrowed], .dayboard-room-item[hidden]")).toBeNull();
  });

  it("lays the rooms out by how many the screen shows, and brings a room back folded", async () => {
    // Seven rooms in use, one of them live.
    const more = [3, 4, 5, 6, 7].map((n) => ({ id: `00000000-0000-4000-8000-0000000000c${String(n)}`, name: `Room ${String(n)}`, slug: `room-${String(n)}`, sortOrder: n }));
    const talks = more.map((room, index) => booking(`d${String(index)}`, room.id, `Talk ${String(index)}`, "16:00", "17:00"));
    getCalendarMock.mockResolvedValue(calendarFixture([dinner, ...saloonsDay, ...talks], [...HALL_AND_SALOON, ...more]));
    const container = renderBoard();
    await screen.findByText("Chamber dinner");
    const list = (): string | undefined => container.querySelector<HTMLElement>(".dayboard-rooms")?.dataset.count;
    const fold = (): HTMLElement => within(item(container, "Saloon")).getByRole("button", { name: /^All of today/u, hidden: true });
    expect(list()).toBe("many");
    fireEvent.click(fold());
    expect(fold().getAttribute("aria-expanded")).toBe("true");
    press("1 live");
    expect(list()).toBe("few");
    press("1 live");
    expect([list(), fold().getAttribute("aria-expanded")]).toEqual(["many", "false"]);
  });

  it("does the same when a room is chosen from the list", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([dinner, ...saloonsDay], [...HALL_AND_SALOON, RECEPTION_ROOM, NORTH_GALLERY]));
    const container = renderBoard();
    await screen.findByText("Chamber dinner");
    fireEvent.change(screen.getByRole("combobox", { name: "Room" }), { target: { value: RECEPTION } });

    expect(within(screen.getByRole("region", { name: "Reception Room" })).getByText("Nothing scheduled.")).toBeTruthy();
    expect([item(container, "Grand Hall").hidden, item(container, "Saloon").hidden, item(container, "Reception Room").hidden]).toEqual([true, true, false]);
    // In the venue's order, and the chosen room is named by its card alone.
    expect([...container.querySelectorAll(".dayboard-room")].map((room) => room.getAttribute("aria-label"))).toEqual(["Grand Hall", "Saloon", "Reception Room"]);
    const free = container.querySelector<HTMLElement>(".dayboard-free");
    expect([free?.hidden, free?.textContent]).toEqual([true, "Also free today: North Gallery."]);
    expect(words(container, ".dayboard-showing-paper")).toBe("Two rooms in use");
  });

  it("keeps the rooms for paper when the count they were narrowed to comes to nothing", async () => {
    const tomorrow = (entry: Entry): Entry => ({
      ...entry, startsAt: new Date(Date.parse(entry.startsAt) + 1440 * MIN).toISOString(), endsAt: new Date(Date.parse(entry.endsAt) + 1440 * MIN).toISOString(),
    });
    getCalendarMock.mockImplementation((_venueId, from) => Promise.resolve(calendarFixture(Date.parse(from) > Date.now() ? [tomorrow(dinner)] : [dinner])));
    const container = renderBoard();
    await screen.findByText("Chamber dinner");
    press("1 live");
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await screen.findByText("Nothing is live");

    const list = container.querySelector<HTMLElement>(".dayboard-rooms");
    expect([list?.hidden, item(container, "Grand Hall").hidden]).toEqual([true, true]);
    expect(words(container, ".dayboard-showing-paper")).toBe("One room in use");
  });
});
