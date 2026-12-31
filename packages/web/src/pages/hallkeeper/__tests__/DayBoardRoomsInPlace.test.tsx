import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useState, type ReactElement } from "react";
import type { CalendarResponse, GangwaysWaiting, Night, VenueRequest } from "@omnitwin/types";
import { SLOT_REQUESTS_UNAVAILABLE, SlotRequestsContext, type SlotRequestsApi } from "../../../components/requests/requests-context.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { nightWith } from "../../../test/quiet-nights.js";
import { msToWallInput, wallInputToMs } from "../../diary/lib/board-time.js";
import { DayBoardPage } from "../DayBoardPage.js";
import { PRESS_OVER_MS, REQUESTS_WAIT_MS } from "../lib/use-rooms-in-place.js";

// ---------------------------------------------------------------------------
// The rooms keep their place under the hand (T-1117): the first drawing waits
// for the requests as well as for the day, a late answer comes into a place
// kept for it, and one that comes in live waits while something is pressed.
// The night's line (T-1087) stands above the rooms as well: they do not wait
// for it, and its place is kept from the start. The gangways that wait for the
// reader's decision are waited for as the requests are, and with them.
// Nothing is laid out here, so the heights are given below; the same is
// measured in a browser by e2e/day-board-rooms-in-place.spec.ts.
// ---------------------------------------------------------------------------

const { getCalendarMock, liveUpdate, venue } = vi.hoisted(() => ({
  getCalendarMock: vi.fn<(venueId: string, from: string, to: string, signal?: AbortSignal) => Promise<CalendarResponse>>(),
  liveUpdate: { current: null as (() => void) | null },
  /** When the venue's hours, a night and the gangways that wait are answered: at once, unless a case holds them back. */
  venue: {
    hours: (): Promise<null> => Promise.resolve(null), night: (_day: string): Promise<Night> => new Promise(() => undefined),
    gangways: (): Promise<GangwaysWaiting> => Promise.resolve({ layouts: [], total: 0 }),
  },
}));

vi.mock("../../../api/diary.js", () => ({ getCalendar: getCalendarMock }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: () => Promise.resolve({ id: "00000000-0000-4000-8000-000000000001", name: "Trades Hall" }) }));
vi.mock("../../../api/hallkeeper-summary.js", () => ({ getSheetSummary: () => new Promise(() => undefined) }));
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: () => venue.hours(),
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
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
  acknowledgeEventPlanChange: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../api/event-day-ops.js", () => ({ getOpenUrgentIssues: () => Promise.resolve([]) }));
vi.mock("../../../api/gangways-on-the-floor.js", () => ({ getGangwaysWaiting: () => venue.gangways() }));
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
vi.mock("../../../api/night-close.js", async () => (await import("../../../test/quiet-nights.js")).quietNights((_venueId, day) => venue.night(day)));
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
const DINNER = "00000000-0000-4000-8000-0000000000b1";
const DESK = "(min-width: 1180px)";
const PHONE = "(max-width: 760px)";

function fromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function calendar(): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: fromNow(-720), to: fromNow(720) },
    rooms: [{ id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries: [{
      entryType: "booking", id: DINNER, spaceId: GRAND_HALL, kind: "ink", status: "active", state: "ink", title: "Chamber dinner", eventType: "dinner",
      startsAt: fromNow(-30), endsAt: fromNow(90), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null,
      nextActionDueAt: null, eventId: null, seriesId: null,
    } as CalendarResponse["entries"][number]],
    conflicts: {
      conflicts: [],
      checks: {
        inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      },
    },
  };
}

/** Layouts with two gangways that nobody has decided. */
function gangwaysWaiting(layouts: number): GangwaysWaiting {
  return {
    layouts: Array.from({ length: layouts }, (_, index) => ({
      configurationId: `00000000-0000-4000-8000-0000000000e${String(index)}`, name: "Anderson wedding", eventId: null, startsAt: "2027-01-09T14:00:00.000Z",
      roomId: GRAND_HALL, roomName: "Grand Hall", gangways: 2,
    })),
    total: layouts,
  };
}

/** Open requests against the dinner, nobody's yet. */
function waiting(count: number): readonly VenueRequest[] {
  return Array.from({ length: count }, (_, index): VenueRequest => ({
    id: `00000000-0000-4000-8000-0000000000d${String(index)}`, venueId: VENUE, bookingId: DINNER, eventId: null,
    roomId: GRAND_HALL, roomName: "Grand Hall", kind: "chairs", quantity: 10 + index, urgency: "soon", detail: null,
    requestedByUserId: "00000000-0000-4000-8000-0000000000fe", requestedByName: "Ada Example", requestedByRole: "client",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null,
    state: "sent", outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null,
    acceptedAt: null, resolvedAt: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null,
    underwayAt: null, reopenedAt: null, createdAt: fromNow(-9), updatedAt: fromNow(-9),
  }));
}

function lane(requests: readonly VenueRequest[], overrides: Partial<SlotRequestsApi> = {}): SlotRequestsApi {
  return { ...SLOT_REQUESTS_UNAVAILABLE, status: "ready", nowMs: Date.now(), requests, ...overrides };
}
const UNREAD = (): SlotRequestsApi => lane([], { status: "loading" });

const provider: { hand: ((next: SlotRequestsApi) => void) | null } = { hand: null };
function Board({ first }: { readonly first: SlotRequestsApi }): ReactElement {
  const [requests, setRequests] = useState(first);
  provider.hand = setRequests;
  return <SlotRequestsContext.Provider value={requests}><DayBoardPage /></SlotRequestsContext.Provider>;
}

/** Lets what has been answered reach the page. */
async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); });
}
async function pass(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
/** The provider hands the board the requests as they stand now. */
function answer(next: SlotRequestsApi): void {
  act(() => { provider.hand?.(next); });
}
async function openBoard(first: SlotRequestsApi, path = "/hallkeeper/today"): Promise<void> {
  render(<MemoryRouter initialEntries={[path]}><Board first={first} /></MemoryRouter>);
  await settle();
}

function screenIs(query: string | null): void {
  vi.spyOn(window, "matchMedia").mockImplementation((asked: string) => ({
    matches: asked === query, media: asked, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  }));
}

/** What is left of the kept place on an element, or what the stylesheet gives it. */
function kept(element: HTMLElement, fromSheet: number): number {
  const said = element.style.getPropertyValue("--db-kept");
  return said === "" ? fromSheet : Number.parseFloat(said);
}
/** The height of what is left of the night's place, or of what the stylesheet gives it while the line or its words are awaited. */
function nightPlace(place: HTMLElement): number {
  const phone = document.querySelector<HTMLElement>(".dayboard")?.dataset.layout === "phone";
  return kept(place, place.dataset.for === "nightWords" ? (phone ? 21 : 0) : phone ? 70 : 49);
}
/** The night's line: on a phone, what it says has a row of its own. */
function nightLine(line: HTMLElement): number {
  const phone = document.querySelector<HTMLElement>(".dayboard")?.dataset.layout === "phone";
  return 49 + (phone && line.querySelector(".night-line-words")?.textContent !== "" ? 21 : 0);
}
/** The place that the stylesheet keeps for the gangways that wait, and what a line about one layout takes of it. */
const gangwaysPlace = (): number => (document.querySelector<HTMLElement>(".dayboard")?.dataset.layout === "phone" ? 70 : 60);
const gangwaysLine = (): number => gangwaysPlace() - 1;
/** How far down the rooms are pushed by what stands above them. */
function above(): number {
  const every = (selector: string): readonly HTMLElement[] => [...document.querySelectorAll<HTMLElement>(`.dayboard-sheet ${selector}`)];
  const sentence = document.querySelector(".dayboard-summary")?.textContent ?? "";
  return 300
    + 34 * Math.ceil(sentence.length / 40)
    + every(".dayboard-next").length * 72
    + every(".dayboard-gangways").length * gangwaysLine()
    + every(".dayboard-gangways-place").reduce((sum, place) => sum + kept(place, gangwaysPlace()), 0)
    + every(".dayboard-rail").reduce((sum, rail) => sum + 90 + rail.querySelectorAll("li").length * 48 + (rail.dataset.kept === "true" ? kept(rail, 130) : 0), 0)
    + every(".dayboard-requests-place").reduce((sum, place) => sum + kept(place, 110), 0)
    + every(".night-line-item").reduce((sum, line) => sum + nightLine(line), 0)
    + every(".night-lines-place").reduce((sum, place) => sum + nightPlace(place), 0)
    + every("> .vv-activity-status").length * 46
    + every("> .dayboard-notice").length * 84;
}

const slot = (): HTMLElement | null => document.querySelector<HTMLElement>(`.dayboard-slab[data-booking="${DINNER}"]`);
const strip = (): string | null => document.querySelector(".dayboard-next .dayboard-next-line")?.textContent ?? null;
const reading = (): readonly (string | null)[] => [...document.querySelectorAll(".vv-activity-status__label")].map((one) => one.textContent);
const moved = vi.fn<(options: ScrollToOptions) => void>();

beforeEach(() => {
  // 14:00 on the venue's clock, so no case crosses midnight onto another day.
  const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now() });
  screenIs(null);
  moved.mockReset();
  vi.spyOn(window, "scrollBy").mockImplementation(((options: ScrollToOptions) => { moved(options); }) as typeof window.scrollBy);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function rect(this: Element) {
    if (this instanceof HTMLElement && this.classList.contains("night-lines-place")) return new DOMRect(0, 0, 0, nightPlace(this));
    return new DOMRect(0, this.classList.contains("dayboard-rooms") ? above() : 0, 0, 0);
  });
  getCalendarMock.mockReset();
  getCalendarMock.mockImplementation(() => Promise.resolve(calendar()));
  venue.hours = () => Promise.resolve(null);
  venue.night = (day) => Promise.resolve(nightWith(day));
  venue.gangways = () => Promise.resolve({ layouts: [], total: 0 });
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000ff", email: "keeper@example.test", role: "hallkeeper", platformRole: "none", venueId: VENUE, name: "Elaine",
  });
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the first drawing of the rooms", () => {
  it("waits for the requests as well as for the day, and says which of the two it is waiting for", async () => {
    const day: { land: (value: CalendarResponse) => void } = { land: () => undefined };
    getCalendarMock.mockImplementation(() => new Promise((resolve) => { day.land = resolve; }));
    await openBoard(UNREAD());
    expect(reading()).toEqual(["Loading the day’s bookings…"]);
    act(() => { day.land(calendar()); });
    await settle();
    expect(slot()).toBeNull();
    expect(reading()).toEqual(["Loading requests…"]);

    await pass(REQUESTS_WAIT_MS - 1);
    expect(slot()).toBeNull();
    answer(lane(waiting(1)));
    expect(slot()).not.toBeNull();
    expect(strip()).toContain("Chairs × 10");
    expect(reading()).toEqual([]);
    expect(document.querySelector("[data-kept], .dayboard-requests-place")).toBeNull();
  });

  it("waits for nothing where the requests are answered first, cannot be read, or are none of the reader's", async () => {
    await openBoard(lane([]));
    expect(slot()).not.toBeNull();
    cleanup();
    await openBoard(lane([], { status: "error" }));
    expect(slot()).not.toBeNull();
    cleanup();
    await openBoard(SLOT_REQUESTS_UNAVAILABLE);
    expect(slot()).not.toBeNull();
    cleanup();
    // Nothing is pressed on the wall.
    await openBoard(UNREAD(), "/hallkeeper/today?register=wall");
    expect(document.querySelector(".dayboard-rooms")).not.toBeNull();
  });

  it.each([["beside the panel", DESK], ["in one column", null], ["on a phone", PHONE]])("ends its wait after two seconds, and a late answer moves nothing: %s", async (_where, query) => {
    screenIs(query);
    for (const late of [1, 0]) {
      await openBoard(UNREAD());
      await pass(REQUESTS_WAIT_MS);
      expect(slot()).not.toBeNull();
      expect(document.querySelectorAll(".dayboard-sheet [data-kept], .dayboard-requests-place")).toHaveLength(1);
      expect(reading()).toContain("Loading requests…");
      const stood = above();

      await pass(4_000);
      answer(lane(waiting(late)));
      expect(strip()?.includes("Chairs × 10") ?? false).toBe(late === 1);
      expect(reading()).toEqual([]);
      expect(above()).toBe(stood);
      expect(moved).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("moves the page by what a long list needs more than was kept", async () => {
    await openBoard(UNREAD());
    await pass(REQUESTS_WAIT_MS);
    const stood = above();
    answer(lane(waiting(4)));
    expect(within(screen.getByRole("complementary", { name: "Unclaimed requests" })).getAllByRole("listitem")).toHaveLength(3);
    expect(above()).toBeGreaterThan(stood);
    expect(moved.mock.calls).toEqual([[{ top: above() - stood, behavior: "instant" }]]);
  });

  it("gives up what is left of the place with the day it was kept on, or once nobody is looking", async () => {
    const leftOver = (): Element | null => document.querySelector(".dayboard-sheet [data-kept]");
    await openBoard(UNREAD());
    await pass(REQUESTS_WAIT_MS);
    answer(lane([]));
    expect(leftOver()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await settle();
    expect(slot()).not.toBeNull();
    expect(leftOver()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await settle();
    expect(leftOver()).not.toBeNull();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(leftOver()).toBeNull();
  });
});

describe("the night's line above the rooms", () => {
  const line = (): HTMLElement | null => document.querySelector<HTMLElement>(".night-line");
  const words = (): string | null | undefined => line()?.querySelector(".night-line-words")?.textContent;
  const place = (): Element | null => document.querySelector(".night-lines-place");
  /** Holds back the venue's hours, which say which night it is, and then the night itself. */
  function held(): { readonly hours: () => Promise<void>; readonly night: () => Promise<void> } {
    let hours: (value: null) => void = () => undefined;
    let night: () => void = () => undefined;
    venue.hours = () => new Promise((resolve) => { hours = resolve; });
    venue.night = (day) => new Promise((resolve) => { night = () => { resolve(nightWith(day)); }; });
    return { hours: async () => { hours(null); await settle(); }, night: async () => { night(); await settle(); } };
  }

  it.each([["beside the panel", DESK], ["in one column", null], ["on a phone", PHONE]])("comes into a place kept for it, and so does what it says, while the rooms wait for neither: %s", async (_where, query) => {
    screenIs(query);
    const { hours, night } = held();
    await openBoard(lane([]));
    expect(slot()).not.toBeNull();
    expect(line()).toBeNull();
    const stood = above();
    await hours();
    expect(words()).toBe("");
    expect(above()).toBe(stood);
    await night();
    expect(words()).toBe("no room booked");
    expect(above()).toBe(stood);
    expect(moved).not.toHaveBeenCalled();
  });

  it.each([
    ["the requests first", ["requests", "hours", "night"]], ["the requests between the two", ["hours", "requests", "night"]], ["the requests last", ["hours", "night", "requests"]],
  ] as const)("moves nothing where the requests are late as well: %s", async (_order, order) => {
    for (const query of [DESK, null, PHONE]) {
      screenIs(query);
      const { hours, night } = held();
      await openBoard(UNREAD());
      await pass(REQUESTS_WAIT_MS);
      expect(slot()).not.toBeNull();
      const stood = above();
      for (const next of order) {
        if (next === "requests") answer(lane(waiting(1)));
        else await (next === "hours" ? hours : night)();
        expect(above(), `${String(query)}: ${next}`).toBe(stood);
      }
      expect(strip()).toContain("Chairs × 10");
      expect(words()).toBe("no room booked");
      expect(moved).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("has no place kept where none will come: on another day, on the wall, and for whoever is not on the floor", async () => {
    held();
    await openBoard(lane([]));
    expect(place()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await settle();
    expect(slot()).not.toBeNull();
    expect(place()).toBeNull();
    cleanup();
    await openBoard(lane([]), "/hallkeeper/today?register=wall");
    expect(place()).toBeNull();
    cleanup();
    act(() => { useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000fd", email: "sales@example.test", role: "sales", platformRole: "none", venueId: VENUE, name: "Iona" }); });
    await openBoard(lane([]));
    expect(slot()).not.toBeNull();
    expect(place()).toBeNull();
  });
});

describe("the gangways that wait for a decision, above the rooms", () => {
  const line = (): string | null => document.querySelector(".dayboard-gangways-line")?.textContent ?? null;
  const place = (): Element | null => document.querySelector(".dayboard-gangways-place");
  /** Holds back what is said of them. */
  function held(): (layouts: number) => Promise<void> {
    let land: (value: GangwaysWaiting) => void = () => undefined;
    venue.gangways = () => new Promise((resolve) => { land = resolve; });
    return async (layouts) => {
      act(() => { land(gangwaysWaiting(layouts)); });
      await settle();
    };
  }

  it("are waited for with the requests, so that the rooms are drawn once, below both", async () => {
    const come = held();
    await openBoard(lane(waiting(1)));
    expect(slot()).toBeNull();
    await pass(REQUESTS_WAIT_MS - 1);
    expect(slot()).toBeNull();
    await come(1);
    expect(slot()).not.toBeNull();
    expect(line()).toContain("2 gangways wait for your decision: Anderson wedding");
    expect(place()).toBeNull();
  });

  it("are waited for no longer than two seconds, and an answer that nobody could give ends the wait", async () => {
    let fail: () => void = () => undefined;
    venue.gangways = () => new Promise((_resolve, reject) => { fail = () => { reject(new Error("offline")); }; });
    await openBoard(lane([]));
    expect(slot()).toBeNull();
    act(() => { fail(); });
    await settle();
    expect(slot()).not.toBeNull();
    expect(place()).toBeNull();
    expect(line()).toBeNull();
  });

  it.each([["beside the panel", DESK], ["in one column", null], ["on a phone", PHONE]])("come later into a place kept for them, and move no room: %s", async (_where, query) => {
    screenIs(query);
    for (const layouts of [1, 0]) {
      const come = held();
      await openBoard(lane([]));
      await pass(REQUESTS_WAIT_MS);
      expect(slot()).not.toBeNull();
      expect(document.querySelectorAll(".dayboard-gangways-place")).toHaveLength(1);
      const stood = above();
      await pass(4_000);
      await come(layouts);
      expect(line() !== null).toBe(layouts === 1);
      expect(above()).toBe(stood);
      expect(moved).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it.each([["the requests first", ["requests", "gangways"]], ["the gangways first", ["gangways", "requests"]]] as const)("move nothing where the requests are late as well: %s", async (_order, order) => {
    for (const query of [DESK, null, PHONE]) {
      screenIs(query);
      const come = held();
      await openBoard(UNREAD());
      await pass(REQUESTS_WAIT_MS);
      const stood = above();
      for (const next of order) {
        if (next === "requests") answer(lane(waiting(1)));
        else await come(1);
        expect(above(), `${String(query)}: ${next}`).toBe(stood);
      }
      expect(strip()).toContain("Chairs × 10");
      expect(line()).toContain("Anderson wedding");
      expect(moved).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("have no place kept on the wall, nor for whoever may not decide on them", async () => {
    held();
    await openBoard(lane([]), "/hallkeeper/today?register=wall");
    expect(document.querySelector(".dayboard-rooms")).not.toBeNull();
    expect(place()).toBeNull();
    cleanup();
    act(() => { useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000fd", email: "sales@example.test", role: "sales", platformRole: "none", venueId: VENUE, name: "Iona" }); });
    await openBoard(lane([]));
    expect(slot()).not.toBeNull();
    expect(place()).toBeNull();
  });
});

describe("the rooms while the board is open", () => {
  it("stay where they are while the day is read again: the line that says how fresh it is says so", async () => {
    await openBoard(lane([]));
    const stood = above();
    const land: { day: (value: CalendarResponse) => void } = { day: () => undefined };
    getCalendarMock.mockImplementation(() => new Promise((resolve) => { land.day = resolve; }));
    act(() => { liveUpdate.current?.(); });
    await settle();
    const words = screen.getByText("Refreshing the day’s bookings…");
    expect(words.closest(".dayboard-status")).not.toBeNull();
    // For a screen reader each is said once, by a line of its own.
    expect(words.closest("[role='status']")?.parentElement?.closest("[role='status']")).toBeNull();
    expect(above()).toBe(stood);
    act(() => { land.day(calendar()); });
    await settle();
    expect(reading()).toEqual([]);
  });

  it("let a layout that is sent meanwhile stand above them, but not under a press", async () => {
    await openBoard(lane([]));
    const pressed = slot();
    if (pressed === null) throw new Error("The dinner has no slot");
    venue.gangways = () => Promise.resolve(gangwaysWaiting(1));
    fireEvent.pointerDown(pressed, { button: 0 });
    const stood = above();
    act(() => { window.dispatchEvent(new Event("online")); });
    await settle();
    expect(above()).toBe(stood);
    fireEvent.pointerUp(pressed, { button: 0 });
    await pass(PRESS_OVER_MS - 1);
    expect(above()).toBe(stood);
    await pass(1);
    expect(document.querySelector(".dayboard-gangways-line")?.textContent).toContain("Anderson wedding");
  });

  it("let a request that comes in stand above them at once, but not under a press", async () => {
    await openBoard(lane([]));
    answer(lane(waiting(1)));
    expect(strip()).toContain("Chairs × 10");
    answer(lane([]));

    const pressed = slot();
    if (pressed === null) throw new Error("The dinner has no slot");
    for (const end of ["pointerUp", "pointerCancel"] as const) {
      fireEvent.pointerDown(pressed, { button: 0 });
      const stood = above();
      answer(lane(waiting(1)));
      await pass(30_000);
      expect(above()).toBe(stood);
      // The click of a tap comes a moment after the finger is up.
      fireEvent[end](pressed, { button: 0 });
      await pass(PRESS_OVER_MS - 1);
      expect(above()).toBe(stood);
      await pass(1);
      expect(strip()).toContain("Chairs × 10");
      answer(lane([]));
    }
    // A press beside the board, or one that opens a menu, holds nothing back.
    fireEvent.pointerDown(document.body, { button: 0 });
    fireEvent.pointerDown(pressed, { button: 2 });
    answer(lane(waiting(1)));
    expect(strip()).toContain("Chairs × 10");
  });
});
