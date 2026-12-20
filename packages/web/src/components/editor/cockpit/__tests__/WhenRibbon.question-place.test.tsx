import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
