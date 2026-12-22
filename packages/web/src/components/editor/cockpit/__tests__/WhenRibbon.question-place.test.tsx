import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse, ClientEventSchedule, EventPhase, RoomDay } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { WhenRibbon } from "../WhenRibbon.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { apiDefaultPhases } from "./event-phase-fixtures.js";

// ---------------------------------------------------------------------------
// Where the When ribbon's bar stands once it is let go, above all when that
// asks a question.
//
// The bar's place is two numbers added up: its `left`, the hours shown, and the
// offset the hand or the spring gives it from there. A question shows the hours
// it asks about, so once it stands the offset must be nought; and the one must
// not change in a frame without the other, or the bar is seen to jump. The
// cases run the spring frame by frame and look at every place it is painted at.
//
// The strip is 960 px wide here (nothing is laid out, so the ribbon keeps its
// first width): 40 px an hour. Saturday 19 December 2026 is an ordinary day in
// winter, so the instants (Z) are the venue's own hours. The booking stands from
// 12:00 to 16:00, 480 px along; another, confirmed, from 07:00 to 10:00.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const CONFIG = "00000000-0000-4000-8000-0000000000d1";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const SELF = "00000000-0000-4000-8000-0000000000b1";
const OTHER = "00000000-0000-4000-8000-0000000000c1";
const NOON = "2026-12-19T12:00:00.000Z";
const FOUR = "2026-12-19T16:00:00.000Z";
const HOME = 480;

const { getCalendarMock, bookingWriteMock, moveMock, getPhaseGraphMock, getRoomDayMock, proposeWindowMock, linked, client, live } = vi.hoisted(() => ({
  getCalendarMock: vi.fn(),
  bookingWriteMock: vi.fn(),
  moveMock: vi.fn(),
  getPhaseGraphMock: vi.fn(),
  getRoomDayMock: vi.fn(),
  proposeWindowMock: vi.fn(),
  linked: { phases: [] as readonly EventPhase[] },
  client: { schedule: null as unknown },
  /** What the Diary's live channel calls when someone changes a booking. */
  live: { refetch: null as (() => void) | null },
}));

vi.mock("../../../../api/events.js", () => ({ moveEventPhases: moveMock, getEventPhaseGraph: getPhaseGraphMock }));
vi.mock("../../../../api/diary.js", () => ({
  getCalendar: getCalendarMock,
  moveBooking: bookingWriteMock,
  updateBookingAsSeen: bookingWriteMock,
  transitionBooking: vi.fn(),
}));
vi.mock("../../../../api/pricing.js", () => ({ estimatePrice: () => Promise.reject(new Error("No price book in these cases")) }));
vi.mock("../../../../api/when-window.js", () => ({ getRoomDay: getRoomDayMock, proposeWindow: proposeWindowMock }));
vi.mock("../../../../hooks/use-client-event-schedule.js", () => ({ useClientEventSchedule: () => client.schedule }));
vi.mock("../../../../hooks/use-linked-event.js", () => ({
  useLinkedEvent: () => ({
    status: "loaded",
    eventName: "Chamber dinner",
    graph: {
      event: { id: EVENT, venueId: VENUE, name: "Chamber dinner", startsAt: NOON, endsAt: FOUR, guestCount: 80 },
      phases: linked.phases,
    },
  }),
}));
vi.mock("../../../../pages/diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: (_enabled: boolean, onChange: () => void) => {
    live.refetch = onChange;
    return { connected: true, presence: [] };
  },
}));

function entry(id: string, title: string, startsAt: string, endsAt: string, kind: "hold" | "ink", eventId: string | null): CalendarResponse["entries"][number] {
  return {
    entryType: "booking", id, spaceId: ROOM, kind, status: "active", state: kind, title, eventType: "dinner",
    startsAt, endsAt, rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId, seriesId: null,
  } as CalendarResponse["entries"][number];
}

const render960 = async (): Promise<HTMLElement> => {
  render(<MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><WhenRibbon /></MemoryRouter>);
  return await screen.findByTestId("when-ribbon-ingot");
};

/** Venue staff open the plan of an event whose booking is confirmed: every move of it asks first. */
async function openAsStaff(kind: "hold" | "ink" = "ink", hours: readonly [string, string] = [NOON, FOUR]): Promise<HTMLElement> {
  diaryHolds(kind, hours);
  return await render960();
}

/** What the calendar answers from now on: the event's booking at these hours, and the breakfast. */
function diaryHolds(kind: "hold" | "ink", hours: readonly [string, string]): void {
  getCalendarMock.mockImplementation((_venue: string, from: string, to: string) => Promise.resolve({
    venueId: VENUE,
    range: { from, to },
    rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries: [
      entry(SELF, "Chamber dinner", hours[0], hours[1], kind, EVENT),
      entry(OTHER, "Breakfast", "2026-12-19T07:00:00.000Z", "2026-12-19T10:00:00.000Z", "ink", null),
    ],
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    } },
    turnaroundRules: [],
  }));
}

/** A client opens the plan of their own event: every time they give is a proposal, and asks first. */
async function openAsClient(): Promise<HTMLElement> {
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000cc", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "A Client" });
  const schedule: ClientEventSchedule = {
    event: { id: EVENT, venueId: VENUE, name: "Our dinner", eventType: "dinner", status: "in_planning", startsAt: NOON, endsAt: FOUR, guestCount: 80 },
    venue: { id: VENUE, name: "A venue", timezone: "Europe/London" },
    scheduleState: "working",
    phases: [],
    layouts: [{ id: CONFIG, name: "Dinner layout", space: { id: ROOM, name: "Grand Hall" } }],
    slots: [{ bookingId: SELF, kind: "hold", title: "Our dinner", space: { id: ROOM, name: "Grand Hall" }, startsAt: NOON, endsAt: FOUR }],
  };
  client.schedule = { status: "loaded", data: schedule, refresh: vi.fn() };
  getRoomDayMock.mockImplementation((_event: string, query: { day: string }): Promise<RoomDay> => Promise.resolve({
    eventId: EVENT, space: { id: ROOM, name: "Grand Hall" }, day: query.day, timezone: "Europe/London",
    range: { startsAt: NOON, endsAt: FOUR }, turnaroundMinutes: 90, spans: [],
  }));
  return await render960();
}

const bar = (): HTMLElement => screen.getByTestId("when-ribbon-ingot");
const question = (): HTMLElement | null => screen.queryByTestId("when-ribbon-confirm");
const button = (name: string): HTMLElement => screen.getByRole("button", { name });
/** The offset the bar is given from its hours, in pixels. */
const offsetPx = (): number => {
  const { transform } = bar().style;
  if (transform === "") return 0;
  const px = Number(/^translateX\((.+)px\)$/u.exec(transform)?.[1]);
  if (!Number.isFinite(px)) throw new Error(`not an offset along the strip: ${transform}`);
  return px;
};
/** Where the bar's left edge is seen: its hours' place and the offset from there. */
const standsAt = (): number => Number.parseFloat(bar().style.left) + offsetPx();
const width = (): number => Number.parseFloat(bar().style.width);

/** Every place the bar's left edge has been painted at since the last `painted.length = 0`. */
const painted: number[] = [];

/** One frame of the browser's. Its own scripts run and it is painted as they leave it; what React then has to draw is
 *  drawn after that, and painted too: a place changed in the first and made good only in the second is a jump. */
function frame(): void {
  act(() => {
    vi.advanceTimersToNextFrame();
    painted.push(standsAt());
  });
  painted.push(standsAt());
}

/** Frames until the ribbon asks for no more: the spring is at rest. */
function untilAtRest(): void {
  for (let count = 0; vi.getTimerCount() > 0; count += 1) {
    if (count > 1_200) throw new Error("the bar was still moving after twenty seconds");
    frame();
  }
}

/** Takes an end of the bar, its middle or a marker, and pulls it `travelPx` along without letting go. */
function pull(element: HTMLElement, travelPx: number): void {
  fireEvent.pointerDown(element, { pointerId: 1, clientX: 400 });
  fireEvent.pointerMove(element, { pointerId: 1, clientX: 400 + travelPx });
}
/** Lets go: from here every place the bar is painted at is kept. */
function letGo(element: HTMLElement, travelPx: number): void {
  painted.length = 0;
  painted.push(standsAt());
  fireEvent.pointerUp(element, { pointerId: 1, clientX: 400 + travelPx });
  painted.push(standsAt());
}
/** An answer, or anything else that may move the bar: from the place it stands at now, every place it is painted at. */
function from(act_: () => void): void {
  painted.length = 0;
  painted.push(standsAt());
  act_();
  painted.push(standsAt());
}
function pullAndLetGo(travelPx: number): void {
  pull(bar(), travelPx);
  letGo(bar(), travelPx);
  untilAtRest();
}
function typeTime(text: string): void {
  const field = screen.getByTestId("when-ribbon-entry");
  fireEvent.change(field, { target: { value: text } });
  const form = field.closest("form");
  if (form === null) throw new Error("the time field stands in no form");
  fireEvent.submit(form);
}

/** The bar was painted nowhere outside this stretch, and never went further in one frame than a spring does. */
function expectNoJump(low: number, high: number): void {
  expect(painted.length).toBeGreaterThan(1);
  expect(Math.min(...painted)).toBeGreaterThanOrEqual(low);
  expect(Math.max(...painted)).toBeLessThanOrEqual(high);
  const steps = painted.slice(1).map((place, index) => Math.abs(place - (painted[index] ?? Number.NaN)));
  expect(Math.max(...steps)).toBeLessThan(10);
}

function withLessMotion(): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query.includes("prefers-reduced-motion"), media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  painted.length = 0;
  linked.phases = apiDefaultPhases(EVENT);
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000ff", email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Test User" });
  useEditorStore.setState({ spaceId: ROOM, configId: CONFIG, venueId: VENUE });
  // No write is answered unless a case says so: what is looked at is where the bar stands.
  for (const write of [bookingWriteMock, moveMock, proposeWindowMock]) write.mockImplementation(() => new Promise(() => undefined));
  getPhaseGraphMock.mockImplementation(() => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const mock of [getCalendarMock, bookingWriteMock, moveMock, getPhaseGraphMock, getRoomDayMock, proposeWindowMock]) mock.mockReset();
  useEditorStore.setState({ spaceId: null, configId: null, venueId: null });
  useAuthStore.getState().logout();
});

describe("the bar pulled by hand, while the question about it stands", () => {
  it("stands where the asked hours are, once as far along as it was pulled, and was never seen anywhere but on its way there", async () => {
    await openAsStaff();
    expect(standsAt()).toBe(HOME);
    // 83 px along is two hours and a little: the bar is let go there and settles on the two hours.
    pull(bar(), 83);
    expect(standsAt()).toBe(HOME + 83);
    letGo(bar(), 83);
    untilAtRest();
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:00 – 18:00?");
    expect(standsAt()).toBe(HOME + 80);
    expect(offsetPx()).toBe(0);
    expect(width()).toBe(160);
    expectNoJump(HOME + 79, HOME + 83);
  });

  it("\"Leave it\" takes it home from there in one movement, and the same pull again stands at the same place", async () => {
    await openAsStaff();
    for (let turn = 0; turn < 2; turn += 1) {
      pullAndLetGo(80);
      expect(standsAt()).toBe(HOME + 80);
      from(() => { fireEvent.click(button("Leave it")); });
      expect(question()).toBeNull();
      // It has not moved yet in the commit that closes the question: the spring takes it home from here.
      expect(painted).toEqual([HOME + 80, HOME + 80]);
      untilAtRest();
      expect(standsAt()).toBe(HOME);
      expect(offsetPx()).toBe(0);
      // The drawer's own small swing past its place is under a tenth of the way.
      expectNoJump(HOME - 8, HOME + 80);
    }
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("Escape takes it home from there as \"Leave it\" does", async () => {
    await openAsStaff();
    pullAndLetGo(80);
    act(() => { button("Leave it").focus(); });
    from(() => { fireEvent.keyDown(button("Leave it"), { key: "Escape", code: "Escape" }); });
    expect(question()).toBeNull();
    expect(painted).toEqual([HOME + 80, HOME + 80]);
    untilAtRest();
    expect(standsAt()).toBe(HOME);
    expectNoJump(HOME - 8, HOME + 80);
  });

  it("\"Move it\" leaves it there: it does not move in any frame", async () => {
    await openAsStaff();
    pullAndLetGo(80);
    from(() => { fireEvent.click(button("Move it")); });
    expect(question()).toBeNull();
    untilAtRest();
    for (let count = 0; count < 5; count += 1) frame();
    expect([...new Set(painted)]).toEqual([HOME + 80]);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bookingWriteMock.mock.calls[0]?.[1]).toMatchObject({ startsAt: "2026-12-19T14:00:00.000Z", endsAt: "2026-12-19T18:00:00.000Z" });
  });

  it("stopped by another booking, it stands against that booking, and \"Leave it\" takes it home", async () => {
    await openAsStaff();
    // Pulled back 150 px, past the breakfast that ends at 10:00: it gives a little, and bounces back against it.
    pull(bar(), -150);
    expect(standsAt()).toBeLessThan(400);
    letGo(bar(), -150);
    untilAtRest();
    expect(question()?.textContent).toContain("Move the confirmed booking to 10:00 – 14:00?");
    const wall = screen.getByTestId("when-ribbon-ghost");
    expect(standsAt()).toBe(Number.parseFloat(wall.style.left) + Number.parseFloat(wall.style.width));
    expect(standsAt()).toBe(400);
    expectNoJump(376, 409);
    from(() => { fireEvent.click(button("Leave it")); });
    expect(painted).toEqual([400, 400]);
    untilAtRest();
    expect(standsAt()).toBe(HOME);
    expectNoJump(400, HOME + 8);
  });

  it("with less motion asked for it stands there at once, and is home at once", async () => {
    withLessMotion();
    await openAsStaff();
    for (let turn = 0; turn < 2; turn += 1) {
      pull(bar(), 83);
      letGo(bar(), 83);
      expect(question()?.textContent).toContain("14:00 – 18:00");
      expect(painted).toEqual([HOME + 83, HOME + 80]);
      from(() => { fireEvent.click(button("Leave it")); });
      expect(painted).toEqual([HOME + 80, HOME]);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("a client's pull, which always asks, is drawn the same", async () => {
    await openAsClient();
    pullAndLetGo(-120);
    expect(question()?.textContent).toContain("Propose 09:00 – 13:00 to the office?");
    expect(standsAt()).toBe(HOME - 120);
    from(() => { fireEvent.click(button("Leave it")); });
    expect(painted).toEqual([HOME - 120, HOME - 120]);
    untilAtRest();
    expect(standsAt()).toBe(HOME);
    expectNoJump(HOME - 120, HOME + 12);
  });

  it("a colleague's move of the booking ends the question, and the bar stands at the booking's new hours at once", async () => {
    await openAsStaff();
    pullAndLetGo(80);
    diaryHolds("ink", ["2026-12-19T12:30:00.000Z", "2026-12-19T16:30:00.000Z"]);
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar().getAttribute("aria-label")).toContain("12:30 – 16:30"); });
    expect(question()).toBeNull();
    expect([standsAt(), offsetPx()]).toEqual([HOME + 20, 0]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a window made narrower meanwhile draws it at the asked hours on the new scale", async () => {
    const sized: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { sized.push(callback); }
      observe(): void { /* the case says when the strip changes */ }
      unobserve(): void { /* nothing is let go singly */ }
      disconnect(): void { /* nothing to let go */ }
    });
    await openAsStaff();
    pullAndLetGo(80);
    Object.defineProperty(screen.getByTestId("when-ribbon-strip"), "clientWidth", { configurable: true, value: 480 });
    act(() => { for (const tell of sized) tell(); });
    // 20 px an hour now: 14:00 is 280 px along.
    expect(standsAt()).toBe(280);
    expect(width()).toBe(80);
  });
});

describe("the bar let go where nothing is asked", () => {
  it("a provisional booking goes from the hand to its new hours in one movement, and is sent there", async () => {
    await openAsStaff("hold");
    pull(bar(), 83);
    letGo(bar(), 83);
    untilAtRest();
    for (let count = 0; count < 5; count += 1) frame();
    expect(question()).toBeNull();
    expect([standsAt(), offsetPx()]).toEqual([HOME + 80, 0]);
    expectNoJump(HOME + 79, HOME + 83);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(bookingWriteMock.mock.calls[0]?.[1]).toMatchObject({ startsAt: "2026-12-19T14:00:00.000Z", endsAt: "2026-12-19T18:00:00.000Z" });
  });

  it("pushed against a booking it already touches, it bounces back from the hand, and nothing is asked or sent", async () => {
    await openAsStaff("ink", ["2026-12-19T10:00:00.000Z", "2026-12-19T14:00:00.000Z"]);
    expect(standsAt()).toBe(400);
    pull(bar(), -60);
    // It gives 22.5 px under a push of 60: 60 / (1 + 60 / 36).
    expect(standsAt()).toBeCloseTo(377.5, 6);
    letGo(bar(), -60);
    untilAtRest();
    expect([standsAt(), offsetPx()]).toEqual([400, 0]);
    expectNoJump(377, 408);
    expect(question()).toBeNull();
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("a pull the browser takes away goes home from the hand in one movement", async () => {
    await openAsStaff("hold");
    pull(bar(), 83);
    from(() => { fireEvent.pointerCancel(bar(), { pointerId: 1 }); });
    expect(painted).toEqual([HOME + 83, HOME + 83]);
    untilAtRest();
    expect([standsAt(), offsetPx()]).toEqual([HOME, 0]);
    expectNoJump(HOME - 9, HOME + 83);
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });
});

describe("a time typed while a pulled bar's question stands, or while the bar still settles", () => {
  it("takes the question's place, and the bar stands at the typed hours at once", async () => {
    await openAsStaff();
    pullAndLetGo(80);
    typeTime("6pm-10pm");
    expect(question()?.textContent).toContain("18:00 – 22:00");
    expect(standsAt()).toBe(720);
    untilAtRest();
    expect(standsAt()).toBe(720);
    // Typed, not pulled: put back at once, as the keys' own moves are.
    from(() => { fireEvent.click(button("Leave it")); });
    untilAtRest();
    expect([...new Set(painted)]).toEqual([720, HOME]);
  });

  it("that cannot be read closes the question, and the bar goes home from where it stood in one movement", async () => {
    await openAsStaff();
    pullAndLetGo(80);
    from(() => { typeTime("sometime after lunch"); });
    expect(question()).toBeNull();
    expect(painted).toEqual([HOME + 80, HOME + 80]);
    untilAtRest();
    expect(standsAt()).toBe(HOME);
    expectNoJump(HOME - 8, HOME + 80);
  });

  it("sets aside a bar let go and not yet at rest: the typed question stands, with the bar at its hours, and nothing takes its place", async () => {
    await openAsStaff();
    pull(bar(), 83);
    letGo(bar(), 83);
    for (let count = 0; count < 3; count += 1) frame();
    expect(question()).toBeNull();
    typeTime("6pm-10pm");
    expect(standsAt()).toBe(720);
    for (let count = 0; count < 200; count += 1) frame();
    expect(question()?.textContent).toContain("18:00 – 22:00");
    expect(standsAt()).toBe(720);
  });

  it("and once that bar is set aside nothing waits for it: phases that could not be read are read again after five seconds", async () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    await openAsStaff();
    pull(bar(), 83);
    letGo(bar(), 83);
    typeTime("6pm-10pm");
    fireEvent.click(button("Leave it"));
    // A save of Doors gets no answer, and neither does the read that would tell what became of it.
    moveMock.mockImplementation(() => Promise.reject(new ApiError(0, "Network error", "NETWORK_ERROR")));
    getPhaseGraphMock.mockImplementation(() => Promise.reject(new ApiError(0, "Network error", "NETWORK_ERROR")));
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "Enter" });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_500); });
    expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(1);
  });
});

describe("the bar taken again by the hand while it settles, or goes home", () => {
  // Pulled 83 px (two hours and a little) and let go, it settles onto the two hours: two frames on, it stands 82.85 px
  // along. A person who presses it then, to set it a little further, must find it where it stands, under the hand.
  /** Pulls the bar 83 px, lets it go, and leaves it two frames into its settle. Returns where it stands then. */
  function letGoAndCatch(): number {
    pull(bar(), 83);
    letGo(bar(), 83);
    frame();
    frame();
    const stood = standsAt();
    expect(stood).toBeGreaterThan(HOME + 81);
    expect(stood).toBeLessThan(HOME + 83);
    return stood;
  }
  /** A press, a move and a release by a second pointer, each followed by where the bar is drawn. */
  function press(element: HTMLElement, clientX: number): void {
    fireEvent.pointerDown(element, { pointerId: 2, clientX });
    painted.push(standsAt());
  }
  /** The hand goes there in steps of 4 px, as a mouse reports it. */
  function moveTo(element: HTMLElement, fromX: number, toX: number): void {
    const way = toX - fromX;
    for (let at = 4; at < Math.abs(way); at += 4) {
      fireEvent.pointerMove(element, { pointerId: 2, clientX: fromX + Math.sign(way) * at });
      painted.push(standsAt());
    }
    fireEvent.pointerMove(element, { pointerId: 2, clientX: toX });
    painted.push(standsAt());
  }
  function release(element: HTMLElement, clientX: number): void {
    fireEvent.pointerUp(element, { pointerId: 2, clientX });
    painted.push(standsAt());
  }
  /** The time of day `px` along the strip, which begins at midnight: 40 px an hour. */
  const clock = (px: number): string => {
    const minutes = Math.round((px / 40) * 60);
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  };
  const sent = (): unknown[] => bookingWriteMock.mock.calls.map((call: unknown[]) => call[1]);
  const spoken = (): string => document.querySelector(".when-ribbon__sr")?.textContent ?? "";

  it("by its middle, a provisional booking: taken where it stands, it follows the hand from there, and is sent where it was let go the second time", async () => {
    await openAsStaff("hold");
    const stood = letGoAndCatch();
    press(bar(), 483);
    // At the press it does not move: before this was mended it went back 83 px, and then trailed the hand by as much.
    expect(painted.slice(-2)).toEqual([stood, stood]);
    moveTo(bar(), 483, 503);
    expect(standsAt()).toBeCloseTo(stood + 20, 6);
    release(bar(), 503);
    untilAtRest();
    for (let count = 0; count < 5; count += 1) frame();
    expect(question()).toBeNull();
    expect([standsAt(), offsetPx()]).toEqual([HOME + 100, 0]);
    expectNoJump(HOME + 79, HOME + 103);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject([{ startsAt: "2026-12-19T14:30:00.000Z", endsAt: "2026-12-19T18:30:00.000Z" }]);
  });

  it("by its middle, a confirmed booking: asks about the hours it was let go at the second time, standing there, and sends them on \"Move it\"", async () => {
    await openAsStaff("ink");
    const stood = letGoAndCatch();
    press(bar(), 483);
    expect(painted.slice(-2)).toEqual([stood, stood]);
    moveTo(bar(), 483, 503);
    release(bar(), 503);
    untilAtRest();
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:30 – 18:30?");
    expect([standsAt(), offsetPx()]).toEqual([HOME + 100, 0]);
    expectNoJump(HOME + 79, HOME + 103);
    expect(bookingWriteMock).not.toHaveBeenCalled();
    fireEvent.click(button("Move it"));
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject([{ startsAt: "2026-12-19T14:30:00.000Z", endsAt: "2026-12-19T18:30:00.000Z" }]);
  });

  it("by its middle, a press that goes no further than a tap lets it land where it was going", async () => {
    await openAsStaff("hold");
    const stood = letGoAndCatch();
    press(bar(), 483);
    moveTo(bar(), 483, 486);
    release(bar(), 486);
    untilAtRest();
    expect([standsAt(), offsetPx()]).toEqual([HOME + 80, 0]);
    expectNoJump(HOME + 79, stood + 3);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject([{ startsAt: "2026-12-19T14:00:00.000Z", endsAt: "2026-12-19T18:00:00.000Z" }]);
  });

  it("by its middle, a press the browser takes away leaves it to land where it was going", async () => {
    await openAsStaff("hold");
    const stood = letGoAndCatch();
    press(bar(), 483);
    moveTo(bar(), 483, 523);
    fireEvent.pointerCancel(bar(), { pointerId: 2 });
    painted.push(standsAt());
    untilAtRest();
    expect([standsAt(), offsetPx()]).toEqual([HOME + 80, 0]);
    // From 40 px past it, the drawer swings a tenth of the way past its place.
    expectNoJump(HOME + 75, stood + 41);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject([{ startsAt: "2026-12-19T14:00:00.000Z", endsAt: "2026-12-19T18:00:00.000Z" }]);
  });

  it("by its end, a provisional booking: taken at the hours it was landing on, its end is pulled from there, and both are sent", async () => {
    await openAsStaff("hold");
    const stood = letGoAndCatch();
    const end = screen.getByTestId("when-ribbon-handle-end");
    press(end, 640);
    // Its offset goes and its hours are the landing's: it moves under 3 px, to where it was landing.
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME + 80, 0, 160]);
    expect(Math.abs(stood - (HOME + 80))).toBeLessThan(3);
    moveTo(end, 640, 680);
    expect([standsAt(), width()]).toEqual([HOME + 80, 200]);
    release(end, 680);
    untilAtRest();
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME + 80, 0, 200]);
    expectNoJump(HOME + 79, HOME + 83);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject([{ startsAt: "2026-12-19T14:00:00.000Z", endsAt: "2026-12-19T19:00:00.000Z" }]);
  });

  it("by its end, a press that goes no further than a tap lets it land where it was going", async () => {
    await openAsStaff("hold");
    letGoAndCatch();
    const end = screen.getByTestId("when-ribbon-handle-end");
    press(end, 640);
    moveTo(end, 640, 642);
    release(end, 642);
    untilAtRest();
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME + 80, 0, 160]);
    expectNoJump(HOME + 79, HOME + 83);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject([{ startsAt: "2026-12-19T14:00:00.000Z", endsAt: "2026-12-19T18:00:00.000Z" }]);
  });

  it("by its end as it goes home after \"Leave it\": it is home at once, where it was going, and its end is pulled from its own hours", async () => {
    // The end moves the bar's edges, not its offset: going home, the offset goes, as it always has (a guard).
    await openAsStaff("ink");
    pullAndLetGo(80);
    fireEvent.click(button("Leave it"));
    for (let count = 0; count < 3; count += 1) frame();
    const end = screen.getByTestId("when-ribbon-handle-end");
    press(end, 700);
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME, 0, 160]);
    moveTo(end, 700, 740);
    release(end, 740);
    expect(question()?.textContent).toContain("Move the confirmed booking to 12:00 – 17:00?");
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME, 0, 200]);
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("by its end, a confirmed booking: asks about the moved and lengthened hours; \"Leave it\" takes its left edge home in one movement, and its length back at once", async () => {
    await openAsStaff("ink");
    letGoAndCatch();
    const end = screen.getByTestId("when-ribbon-handle-end");
    press(end, 640);
    moveTo(end, 640, 680);
    release(end, 680);
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:00 – 19:00?");
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME + 80, 0, 200]);
    expectNoJump(HOME + 79, HOME + 83);
    from(() => { fireEvent.click(button("Leave it")); });
    expect(painted).toEqual([HOME + 80, HOME + 80]);
    // The offset carries the left edge only: the bar is its booking's length again in the commit that closes the question.
    expect(width()).toBe(160);
    untilAtRest();
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME, 0, 160]);
    expectNoJump(HOME - 8, HOME + 80);
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("while its question stands, a press of the bar takes nothing: the question, the bar's place and what is sent stay as they were", async () => {
    // Older than this change, and right before it: a guard.
    await openAsStaff("ink");
    pullAndLetGo(80);
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:00 – 18:00?");
    from(() => {
      fireEvent.pointerDown(bar(), { pointerId: 2, clientX: 480 });
      fireEvent.pointerMove(bar(), { pointerId: 2, clientX: 520 });
      fireEvent.pointerUp(bar(), { pointerId: 2, clientX: 520 });
    });
    untilAtRest();
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:00 – 18:00?");
    expect([...new Set(painted)]).toEqual([HOME + 80]);
    expect(offsetPx()).toBe(0);
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("a key pressed while it settles waits: the booking is sent where the hand let it go, and the key holds no hour from where it was", async () => {
    await openAsStaff("hold");
    letGoAndCatch();
    act(() => { bar().focus(); });
    const arrow = createEvent.keyDown(bar(), { key: "ArrowLeft" });
    fireEvent(bar(), arrow);
    // The key is kept from the planner, which would nudge the selected furniture with it.
    expect(arrow.defaultPrevented).toBe(true);
    painted.push(standsAt());
    untilAtRest();
    for (let count = 0; count < 5; count += 1) frame();
    expect([standsAt(), offsetPx()]).toEqual([HOME + 80, 0]);
    expectNoJump(HOME + 79, HOME + 83);
    expect(bar().getAttribute("aria-label")).toContain("14:00 – 18:00");
    expect(spoken()).not.toContain("11:45");
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject([{ startsAt: "2026-12-19T14:00:00.000Z", endsAt: "2026-12-19T18:00:00.000Z" }]);
  });

  it("a colleague's change landing while it is taken again ends the pull: the bar stands at the booking's new hours, and nothing is sent", async () => {
    await openAsStaff("hold");
    const stood = letGoAndCatch();
    press(bar(), 483);
    expect(painted.slice(-2)).toEqual([stood, stood]);
    moveTo(bar(), 483, 503);
    diaryHolds("hold", ["2026-12-19T12:30:00.000Z", "2026-12-19T16:30:00.000Z"]);
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar().getAttribute("aria-label")).toContain("12:30 – 16:30"); });
    expect([standsAt(), offsetPx()]).toEqual([HOME + 20, 0]);
    // The rest of the gesture is the hand's alone: it moves and sends nothing.
    fireEvent.pointerMove(bar(), { pointerId: 2, clientX: 543 });
    fireEvent.pointerUp(bar(), { pointerId: 2, clientX: 543 });
    untilAtRest();
    expect([standsAt(), offsetPx()]).toEqual([HOME + 20, 0]);
    expect(question()).toBeNull();
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  /** Holds the bar two hours on from the keys: eight quarter hours. It is drawn at 14:00 – 18:00, with no offset. */
  function holdTwoHoursFromTheKeys(): void {
    act(() => { bar().focus(); });
    for (let step = 0; step < 8; step += 1) fireEvent.keyDown(bar(), { key: "ArrowRight" });
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME + 80, 0, 160]);
    expect(spoken()).toContain("Proposed 14:00 – 18:00.");
    painted.length = 0;
    painted.push(standsAt());
  }

  it("held two hours from the keys and taken by its middle, a provisional booking: taken where it is drawn, it follows the hand, and is sent where it is let go", async () => {
    await openAsStaff("hold");
    holdTwoHoursFromTheKeys();
    press(bar(), 600);
    // Before this was mended it went back the two hours at the press, and then trailed the hand by as much.
    expect(painted.slice(-2)).toEqual([HOME + 80, HOME + 80]);
    // Taking it by hand ends the hold, with its spoken line.
    expect(spoken()).toBe("");
    moveTo(bar(), 600, 620);
    expect(standsAt()).toBe(HOME + 100);
    release(bar(), 620);
    untilAtRest();
    for (let count = 0; count < 5; count += 1) frame();
    expect([standsAt(), offsetPx()]).toEqual([HOME + 100, 0]);
    expectNoJump(HOME + 80, HOME + 100);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject([{ startsAt: "2026-12-19T14:30:00.000Z", endsAt: "2026-12-19T18:30:00.000Z" }]);
  });

  it("held two hours from the keys and taken by its middle, a confirmed booking: asks about the hours it is let go at, standing there, and \"Leave it\" takes it home in one movement", async () => {
    await openAsStaff("ink");
    holdTwoHoursFromTheKeys();
    press(bar(), 600);
    expect(painted.slice(-2)).toEqual([HOME + 80, HOME + 80]);
    moveTo(bar(), 600, 620);
    release(bar(), 620);
    untilAtRest();
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:30 – 18:30?");
    expect([standsAt(), offsetPx()]).toEqual([HOME + 100, 0]);
    expectNoJump(HOME + 80, HOME + 100);
    from(() => { fireEvent.click(button("Leave it")); });
    untilAtRest();
    expect([standsAt(), offsetPx()]).toEqual([HOME, 0]);
    expectNoJump(HOME - 10, HOME + 100);
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("held from the keys, a tap of its middle ends the hold and sends nothing: the bar goes home from where it is drawn in one movement, and an Enter after it moves nothing", async () => {
    await openAsStaff("hold");
    holdTwoHoursFromTheKeys();
    press(bar(), 600);
    moveTo(bar(), 600, 602);
    release(bar(), 602);
    untilAtRest();
    expect([standsAt(), offsetPx()]).toEqual([HOME, 0]);
    expectNoJump(HOME - 9, HOME + 82);
    fireEvent.keyDown(bar(), { key: "Enter" });
    untilAtRest();
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("held from the keys, a press of its middle the browser takes away sends nothing: the bar goes home from where it is drawn in one movement", async () => {
    await openAsStaff("hold");
    holdTwoHoursFromTheKeys();
    press(bar(), 600);
    moveTo(bar(), 600, 640);
    expect(standsAt()).toBe(HOME + 120);
    fireEvent.pointerCancel(bar(), { pointerId: 2 });
    painted.push(standsAt());
    untilAtRest();
    expect([standsAt(), offsetPx()]).toEqual([HOME, 0]);
    expectNoJump(HOME - 13, HOME + 120);
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("held two hours from the keys and taken by its end, a provisional booking: taken at the held hours, its end is pulled from there, and both are sent", async () => {
    await openAsStaff("hold");
    holdTwoHoursFromTheKeys();
    const end = screen.getByTestId("when-ribbon-handle-end");
    press(end, 720);
    // Before this was mended the bar went back to the booking's own hours at the press, and the end trailed the hand.
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME + 80, 0, 160]);
    moveTo(end, 720, 760);
    expect([standsAt(), width()]).toEqual([HOME + 80, 200]);
    release(end, 760);
    untilAtRest();
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME + 80, 0, 200]);
    expect([...new Set(painted)]).toEqual([HOME + 80]);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject([{ startsAt: "2026-12-19T14:00:00.000Z", endsAt: "2026-12-19T19:00:00.000Z" }]);
  });

  it("held two hours from the keys and taken by its end, a confirmed booking: asks about the moved and lengthened hours; \"Leave it\" takes its left edge home in one movement, and its length back at once", async () => {
    await openAsStaff("ink");
    holdTwoHoursFromTheKeys();
    const end = screen.getByTestId("when-ribbon-handle-end");
    press(end, 720);
    moveTo(end, 720, 760);
    release(end, 760);
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:00 – 19:00?");
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME + 80, 0, 200]);
    from(() => { fireEvent.click(button("Leave it")); });
    expect(painted).toEqual([HOME + 80, HOME + 80]);
    expect(width()).toBe(160);
    untilAtRest();
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME, 0, 160]);
    expectNoJump(HOME - 8, HOME + 80);
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a tap", (end: HTMLElement): void => { moveTo(end, 720, 722); release(end, 722); }],
    ["a press the browser takes away", (end: HTMLElement): void => { moveTo(end, 720, 760); fireEvent.pointerCancel(end, { pointerId: 2 }); painted.push(standsAt()); }],
  ])("held from the keys, %s of its end ends the hold and sends nothing: the bar slides home from the held hours in one movement", async (_what, after) => {
    await openAsStaff("hold");
    holdTwoHoursFromTheKeys();
    const end = screen.getByTestId("when-ribbon-handle-end");
    press(end, 720);
    expect([standsAt(), width()]).toEqual([HOME + 80, 160]);
    after(end);
    untilAtRest();
    expect([standsAt(), offsetPx(), width()]).toEqual([HOME, 0, 160]);
    expectNoJump(HOME - 8, HOME + 80);
    fireEvent.keyDown(bar(), { key: "Enter" });
    untilAtRest();
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("pressed in the moment its question is asked and not yet drawn, it takes nothing: the question stands, the bar at the asked hours, and the hand moves nothing", async () => {
    await openAsStaff("ink");
    pull(bar(), 83);
    letGo(bar(), 83);
    // The spring's last frame asks; the press comes in that same moment, before the question is drawn.
    const spring = { lastFrame: false };
    for (let count = 0; !spring.lastFrame; count += 1) {
      if (count > 1_200) throw new Error("the bar was still moving after twenty seconds");
      act(() => {
        vi.advanceTimersToNextFrame();
        if (vi.getTimerCount() === 0) {
          spring.lastFrame = true;
          fireEvent.pointerDown(bar(), { pointerId: 2, clientX: 563 });
        }
      });
    }
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:00 – 18:00?");
    expect([standsAt(), offsetPx()]).toEqual([HOME + 80, 0]);
    painted.length = 0;
    moveTo(bar(), 563, 603);
    release(bar(), 603);
    untilAtRest();
    // Before this was mended the bar followed the hand from the question's hours plus the whole pull: 200 px along, not 80.
    expect([...new Set(painted)]).toEqual([HOME + 80]);
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:00 – 18:00?");
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("taken by its middle in a bounce off another booking, it follows the hand from where it stands, and asks about the hours against that booking (a guard)", async () => {
    await openAsStaff("ink");
    // Pulled back 150 px, past the breakfast that ends at 10:00, and let go: it springs back against it.
    pull(bar(), -150);
    letGo(bar(), -150);
    frame();
    frame();
    const stood = standsAt();
    expect(stood).toBeLessThan(399);
    expect(stood).toBeGreaterThan(376);
    press(bar(), 330);
    expect(painted.slice(-2)).toEqual([stood, stood]);
    moveTo(bar(), 330, 350);
    release(bar(), 350);
    untilAtRest();
    expect(question()?.textContent).toContain("Move the confirmed booking to 10:00 – 14:00?");
    expect([standsAt(), offsetPx()]).toEqual([400, 0]);
    // Within a tap's travel it follows the hand from where the bounce had it, inside the breakfast's give; past it, the
    // give is worked out again from the hand, so at that one move it steps towards the breakfast's edge: 10.7 px here.
    // Every other step is a spring's or the hand's.
    const steps = painted.slice(1).map((place, index) => place - (painted[index] ?? Number.NaN));
    // Never further back than where the hand let it go (376.2 px: 480 less 80, less the 23.8 px it gave).
    expect(Math.min(...painted)).toBeGreaterThanOrEqual(376);
    expect(Math.max(...painted)).toBeLessThanOrEqual(409);
    expect(Math.max(...steps.map((step) => Math.abs(step)))).toBeLessThan(11);
    expect(steps.filter((step) => Math.abs(step) >= 8)).toHaveLength(1);
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("by its end as it settles onto a drop over a confirmed booking, a tap lands it with the warning that drop carried (a guard)", async () => {
    diaryHolds("hold", [NOON, FOUR]);
    bookingWriteMock.mockImplementation((_id: string, span: { readonly startsAt: string; readonly endsAt: string }) => {
      diaryHolds("hold", [span.startsAt, span.endsAt]);
      return Promise.resolve({});
    });
    await render960();
    // Pulled 147 px back and let go: it settles onto 08:15, over the breakfast, which a provisional time may lie under.
    pull(bar(), -147);
    letGo(bar(), -147);
    frame();
    frame();
    const end = screen.getByTestId("when-ribbon-handle-end");
    press(end, 490);
    release(end, 490);
    untilAtRest();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject([{ startsAt: "2026-12-19T08:15:00.000Z", endsAt: "2026-12-19T12:15:00.000Z" }]);
    await waitFor(() => { expect(screen.getByText(/^Moved to 08:15 – 12:15\./u).textContent).toContain("Lands under \"Breakfast\""); });
  });

  it("after \"Leave it\", taken as it goes home: a tap lets it go on home, and a pull takes it from where it stands", async () => {
    await openAsStaff("ink");
    pullAndLetGo(80);
    fireEvent.click(button("Leave it"));
    painted.length = 0;
    for (let count = 0; count < 3; count += 1) frame();
    const going = standsAt();
    expect(going).toBeLessThan(HOME + 78);
    expect(going).toBeGreaterThan(HOME + 60);
    press(bar(), 560);
    expect(painted.slice(-2)).toEqual([going, going]);
    moveTo(bar(), 560, 563);
    release(bar(), 563);
    untilAtRest();
    expect([standsAt(), offsetPx()]).toEqual([HOME, 0]);
    expect(question()).toBeNull();
    expectNoJump(HOME - 8, HOME + 80);
    // Again, and this time pulled 40 px on from where it stands as it goes.
    pullAndLetGo(80);
    fireEvent.click(button("Leave it"));
    painted.length = 0;
    for (let count = 0; count < 3; count += 1) frame();
    const again = standsAt();
    press(bar(), 560);
    expect(painted.slice(-2)).toEqual([again, again]);
    moveTo(bar(), 560, 600);
    expect(standsAt()).toBeCloseTo(again + 40, 6);
    release(bar(), 600);
    untilAtRest();
    const landed = Math.round((again - HOME + 40) / 10) * 10;
    expect(question()?.textContent).toContain(`Move the confirmed booking to ${clock(HOME + landed)} – ${clock(HOME + landed + 160)}?`);
    expect([standsAt(), offsetPx()]).toEqual([HOME + landed, 0]);
    expectNoJump(Math.min(again, HOME + landed) - 1, again + 41);
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });
});

describe("a time typed with Enter in the moment a drop's question is asked, before it is drawn", () => {
  // The spring's last frame asks the drop's question, and React draws it a moment later, at default priority. An Enter in
  // the time field is a discrete event, drawn first: it can come in between. These cases send it there, inside the act
  // that runs the spring's last frame, so React draws the Enter's own changes before the frame's.
  /** Puts `text` in the time field while the bar let go settles, and sends it with Enter in the moment the spring's last
   *  frame asks about the drop, before the question is drawn. */
  function enterAsTheQuestionIsAsked(text: string): void {
    const field = screen.getByTestId("when-ribbon-entry");
    fireEvent.change(field, { target: { value: text } });
    const form = field.closest("form");
    if (form === null) throw new Error("the time field stands in no form");
    const spring = { lastFrame: false };
    for (let count = 0; !spring.lastFrame; count += 1) {
      if (count > 1_200) throw new Error("the bar was still moving after twenty seconds");
      act(() => {
        vi.advanceTimersToNextFrame();
        if (vi.getTimerCount() === 0) {
          spring.lastFrame = true;
          fireEvent.submit(form);
        }
      });
    }
  }
  /** Pulls the bar 83 px and lets it go, and sends `text` as its question is asked. */
  function typedAsTheQuestionIsAsked(text: string): void {
    pull(bar(), 83);
    letGo(bar(), 83);
    enterAsTheQuestionIsAsked(text);
  }
  const say = (): string => screen.queryByTestId("when-ribbon-say")?.textContent ?? "";

  /** A time typed that asks nothing, and what it is told (nothing, for the booking's own hours). */
  const asksNothing: [what: string, text: string, told: string | null][] = [
    ["that cannot be read", "sometime after lunch", "Try something like"],
    ["refused at the breakfast", "8am-11am", "That time is already booked in this room."],
    ["at the booking's own hours", "12pm-4pm", null],
  ];
  it.each(asksNothing)("%s leaves the drop's question to be drawn, with the bar under it, and the hand takes the bar again once it is answered", async (_what, text, told) => {
    await openAsStaff("ink");
    typedAsTheQuestionIsAsked(text);
    // Before this was mended the Enter closed the question before it was ever drawn: the bar stood 80 px off its hours
    // with nothing asked, and every press after it was refused.
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:00 – 18:00?");
    expect([standsAt(), offsetPx()]).toEqual([HOME + 80, 0]);
    expect(bookingWriteMock).not.toHaveBeenCalled();
    from(() => { fireEvent.click(button("Leave it")); });
    // What the typed time was told stands behind the question, and is read once it is answered.
    if (told !== null) expect(say()).toContain(told);
    untilAtRest();
    expect([standsAt(), offsetPx(), question()]).toEqual([HOME, 0, null]);
    expectNoJump(HOME - 8, HOME + 80);
    // Taken again by the hand, pulled an hour and let go: it asks about that hour.
    pullAndLetGo(40);
    expect(question()?.textContent).toContain("Move the confirmed booking to 13:00 – 17:00?");
    expect([standsAt(), offsetPx()]).toEqual([HOME + 40, 0]);
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("that asks takes the drop's place: its own question stands, with the bar at its hours, and the drop's is never asked (a control)", async () => {
    await openAsStaff("ink");
    typedAsTheQuestionIsAsked("6pm-10pm");
    expect(question()?.textContent).toContain("Move the confirmed booking to 18:00 – 22:00?");
    expect([standsAt(), offsetPx()]).toEqual([720, 0]);
    untilAtRest();
    expect(question()?.textContent).toContain("Move the confirmed booking to 18:00 – 22:00?");
    expect(standsAt()).toBe(720);
    fireEvent.click(button("Leave it"));
    untilAtRest();
    expect([standsAt(), offsetPx(), question()]).toEqual([HOME, 0, null]);
    pullAndLetGo(40);
    expect(question()?.textContent).toContain("Move the confirmed booking to 13:00 – 17:00?");
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("that cannot be read, over a question a time typed while the hand held the bar had opened: the drop's question is drawn in that one's place, with the bar under it", async () => {
    await openAsStaff("ink");
    pull(bar(), 83);
    // A time typed while the hand holds the bar asks about itself at once, and the hand still has the bar.
    typeTime("6pm-10pm");
    expect(question()?.textContent).toContain("Move the confirmed booking to 18:00 – 22:00?");
    letGo(bar(), 83);
    enterAsTheQuestionIsAsked("sometime after lunch");
    // The question the Enter could close is the one drawn, and by then the drop's has been asked in its place: closing
    // it would close the drop's too, which was never drawn, and leave the bar 80 px off its hours with nothing asked.
    expect(question()?.textContent).toContain("Move the confirmed booking to 14:00 – 18:00?");
    expect([standsAt(), offsetPx()]).toEqual([HOME + 80, 0]);
    expect(bookingWriteMock).not.toHaveBeenCalled();
    fireEvent.click(button("Leave it"));
    untilAtRest();
    expect([standsAt(), offsetPx(), question()]).toEqual([HOME, 0, null]);
    pullAndLetGo(40);
    expect(question()?.textContent).toContain("Move the confirmed booking to 13:00 – 17:00?");
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });
});

describe("what is drawn by its hours alone stands right, and stays so", () => {
  it.each([
    ["start", -40, "11:00 – 16:00", HOME - 40, 200],
    ["end", 80, "12:00 – 18:00", HOME, 240],
  ])("the bar's %s pulled, its question open: both edges at the asked hours, and back at once", async (end, travelPx, hours, left, wide) => {
    await openAsStaff();
    const handle = screen.getByTestId(`when-ribbon-handle-${end}`);
    pull(handle, travelPx);
    letGo(handle, travelPx);
    expect(question()?.textContent).toContain(hours);
    expect([standsAt(), width(), offsetPx()]).toEqual([left, wide, 0]);
    from(() => { fireEvent.click(button("Leave it")); });
    expect([standsAt(), width(), offsetPx()]).toEqual([HOME, 160, 0]);
    untilAtRest();
    expect([...new Set(painted)]).toEqual([...new Set([left, HOME])]);
  });

  it.each([
    ["doors", -20, "Doors 12:30", 20],
    ["clear-down", -40, "Clear-down 14:00", 80],
  ])("the %s marker pulled stands at its own time, and the bar does not move under it", async (marker, travelPx, said, left) => {
    await openAsStaff();
    const grip = screen.getByTestId(`when-ribbon-grip-${marker}`);
    pull(grip, travelPx);
    expect(screen.getByTestId("when-ribbon-legend").textContent).toContain(said);
    expect(Number.parseFloat(grip.style.left)).toBe(left);
    letGo(grip, travelPx);
    expect([standsAt(), width(), offsetPx()]).toEqual([HOME, 160, 0]);
  });
});
