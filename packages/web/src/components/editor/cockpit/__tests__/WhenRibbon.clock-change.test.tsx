import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse, ClientEventSchedule, EventPhase, EventPhaseMove, RoomDay } from "@omnitwin/types";
import { WhenRibbon } from "../WhenRibbon.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { apiDefaultPhases } from "./event-phase-fixtures.js";

// ---------------------------------------------------------------------------
// The When ribbon on the two days a year that are not 24 hours long.
//
// In Glasgow the last Sunday of October has 25 hours (01:00 to 02:00 comes
// twice) and the last Sunday of March has 23 (01:00 to 02:00 never comes). The
// strip is as long as the day really is, and one scale serves all of it: what
// is drawn, and what a drag, a nudge from the keys, a tap or a typed time
// works out. The venue's clock decides the day, never the computer's.
//
// The strip is 960 px wide here (nothing is laid out, so the ribbon keeps its
// first width): 38.4 px an hour on the long day, 41.739 on the short one, 40 on
// every other. Expected places are worked out from those, and times are written
// as instants (Z), so no expectation goes through the code under test.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const CONFIG = "00000000-0000-4000-8000-0000000000d1";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const SELF = "00000000-0000-4000-8000-0000000000b1";
const OTHER = "00000000-0000-4000-8000-0000000000c1";
/** One hour of the strip, in pixels. */
const LONG_DAY_HOUR = 960 / 25;
const SHORT_DAY_HOUR = 960 / 23;

const {
  getCalendarMock,
  bookingWriteMock,
  moveMock,
  getPhaseGraphMock,
  getRoomDayMock,
  proposeWindowMock,
  linked,
  client,
  live,
} = vi.hoisted(() => ({
  getCalendarMock: vi.fn(),
  /** The booking's own write, whichever name the ribbon calls it by. */
  bookingWriteMock: vi.fn(),
  moveMock: vi.fn(),
  getPhaseGraphMock: vi.fn(),
  getRoomDayMock: vi.fn(),
  proposeWindowMock: vi.fn(),
  linked: { phases: [] as readonly EventPhase[], startsAt: "" },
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
      event: { id: EVENT, venueId: VENUE, name: "Chamber dinner", startsAt: linked.startsAt, endsAt: linked.startsAt, guestCount: 80 },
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

type Kind = "hold" | "ink";

function entry(id: string, title: string, startsAt: string, endsAt: string, kind: Kind, eventId: string | null): CalendarResponse["entries"][number] {
  return {
    entryType: "booking", id, spaceId: ROOM, kind, status: "active", state: kind, title, eventType: "dinner",
    startsAt, endsAt, rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId, seriesId: null,
  } as CalendarResponse["entries"][number];
}

const full = (instant: string): string => new Date(instant).toISOString();

/** Venue staff open the plan of an event booked from `startsAt` to `endsAt` (instants). */
async function openAsStaff(startsAt: string, endsAt: string, options: {
  readonly kind?: Kind;
  readonly arrival?: { readonly startsAt: string; readonly minutes: number };
  readonly alsoBooked?: { readonly startsAt: string; readonly endsAt: string };
} = {}): Promise<HTMLElement> {
  const { kind = "hold", arrival, alsoBooked } = options;
  linked.startsAt = full(startsAt);
  linked.phases = apiDefaultPhases(EVENT).map((phase) => (arrival === undefined || phase.templateKey !== "arrival"
    ? phase
    : { ...phase, spaceId: ROOM, startsAt: full(arrival.startsAt), durationMinutes: arrival.minutes }));
  const entries = [entry(SELF, "Chamber dinner", full(startsAt), full(endsAt), kind, EVENT)];
  if (alsoBooked !== undefined) entries.push(entry(OTHER, "Breakfast", full(alsoBooked.startsAt), full(alsoBooked.endsAt), "ink", null));
  diaryHolds(entries);
  render(<MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><WhenRibbon /></MemoryRouter>);
  return await screen.findByTestId("when-ribbon-ingot");
}

/** What the calendar answers from now on. */
function diaryHolds(entries: CalendarResponse["entries"]): void {
  getCalendarMock.mockImplementation((_venue: string, from: string, to: string) => Promise.resolve({
    venueId: VENUE,
    range: { from, to },
    rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries,
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    } },
    turnaroundRules: [{ spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true }],
  }));
}

/** A client opens the plan of their own event, held from `startsAt` to `endsAt`, at a venue in `timezone`. */
async function openAsClient(startsAt: string, endsAt: string, timezone: string): Promise<HTMLElement> {
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000cc", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "A Client" });
  const schedule: ClientEventSchedule = {
    event: { id: EVENT, venueId: VENUE, name: "Our dinner", eventType: "dinner", status: "in_planning", startsAt, endsAt, guestCount: 80 },
    venue: { id: VENUE, name: "A venue", timezone },
    scheduleState: "working",
    phases: [],
    layouts: [{ id: CONFIG, name: "Dinner layout", space: { id: ROOM, name: "Grand Hall" } }],
    slots: [{ bookingId: SELF, kind: "hold", title: "Our dinner", space: { id: ROOM, name: "Grand Hall" }, startsAt, endsAt }],
  };
  client.schedule = { status: "loaded", data: schedule, refresh: vi.fn() };
  getRoomDayMock.mockImplementation((_event: string, query: { day: string }): Promise<RoomDay> => Promise.resolve({
    eventId: EVENT, space: { id: ROOM, name: "Grand Hall" }, day: query.day, timezone,
    range: { startsAt, endsAt }, turnaroundMinutes: 90, spans: [],
  }));
  render(<MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><WhenRibbon /></MemoryRouter>);
  return await screen.findByTestId("when-ribbon-ingot");
}

const bar = (): HTMLElement => screen.getByTestId("when-ribbon-ingot");
const styleOf = (element: HTMLElement): { readonly left: string; readonly width: string } => ({ left: element.style.left, width: element.style.width });
const leftOf = (element: HTMLElement): number => Number.parseFloat(element.style.left);
const legend = (): string => screen.getByTestId("when-ribbon-legend").textContent ?? "";
const nowLine = (): HTMLElement | null => document.querySelector<HTMLElement>(".when-ribbon__now");
const hourLabels = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(".when-ribbon__tick")];
const EVERY_THIRD_HOUR = ["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00"];

/** The element stands where it should, to a thousandth of a pixel. */
function expectPlace(element: HTMLElement, left: number, width: number): void {
  expect(leftOf(element)).toBeCloseTo(left, 3);
  expect(Number.parseFloat(element.style.width)).toBeCloseTo(width, 3);
}

/** The labels say these hours and stand this many real hours after midnight. */
function expectLabels(hoursAfterMidnight: readonly number[], hourPx: number): void {
  expect(hourLabels().map((label) => label.textContent)).toEqual(EVERY_THIRD_HOUR);
  hourLabels().forEach((label, index) => { expect(leftOf(label)).toBeCloseTo((hoursAfterMidnight[index] ?? Number.NaN) * hourPx, 3); });
}

/** Press on an element and pull it `travelPx` along the strip, without letting go. */
function pull(element: HTMLElement, travelPx: number): void {
  fireEvent.pointerDown(element, { pointerId: 1, clientX: 400 });
  fireEvent.pointerMove(element, { pointerId: 1, clientX: 400 + travelPx });
}
const letGo = (element: HTMLElement, travelPx: number): void => { fireEvent.pointerUp(element, { pointerId: 1, clientX: 400 + travelPx }); };

/** The one change of the booking's hours the ribbon asked for. */
async function bookingAsked(): Promise<{ readonly startsAt: unknown; readonly endsAt: unknown }> {
  await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
  const call = bookingWriteMock.mock.calls[0] as [string, { startsAt: string; endsAt: string }];
  expect(call[0]).toBe(SELF);
  return { startsAt: call[1].startsAt, endsAt: call[1].endsAt };
}

/** The Doors time of the one save of the markers the ribbon asked for. */
async function doorsAsked(): Promise<string | undefined> {
  await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
  const arrival = linked.phases.find((phase) => phase.templateKey === "arrival");
  const move = (moveMock.mock.calls[0] as [string, EventPhaseMove])[1];
  return move.changes.find((change) => change.phaseId === arrival?.id)?.write.startsAt;
}

/** Where the bar is seen: its hours' place and the offset the hand or the spring gives it from there. */
function seenAt(): number {
  const { transform } = bar().style;
  return leftOf(bar()) + (transform === "" ? 0 : Number.parseFloat(transform.replace("translateX(", "")));
}

let lessMotion = true;
beforeEach(() => {
  lessMotion = true;
  // Reduced motion: a bar let go lands at once rather than over frames.
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: lessMotion && query.includes("prefers-reduced-motion"), media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  }));
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000ff", email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Test User" });
  useEditorStore.setState({ spaceId: ROOM, configId: CONFIG, venueId: VENUE });
  // No write is answered: what is looked at is what was asked, and the bar where it was put.
  for (const write of [bookingWriteMock, moveMock, proposeWindowMock]) write.mockImplementation(() => new Promise(() => undefined));
  getPhaseGraphMock.mockImplementation(() => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const mock of [getCalendarMock, bookingWriteMock, moveMock, getPhaseGraphMock, getRoomDayMock, proposeWindowMock]) mock.mockReset();
  useEditorStore.setState({ spaceId: null, configId: null, venueId: null });
  useAuthStore.getState().logout();
});

describe("the When ribbon on an ordinary day stays as it was, to the pixel", () => {
  it("in winter: the labels, the bar, its markers, the other booking, its turnaround and the line at now", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-19T14:30:00Z") });
    const ingot = await openAsStaff("2026-12-19T18:00:00Z", "2026-12-19T23:00:00Z", {
      kind: "ink", alsoBooked: { startsAt: "2026-12-19T09:00:00Z", endsAt: "2026-12-19T12:00:00Z" },
    });
    expect(hourLabels().map((label) => [label.textContent, label.style.left])).toEqual([
      ["00:00", "0px"], ["03:00", "120px"], ["06:00", "240px"], ["09:00", "360px"],
      ["12:00", "480px"], ["15:00", "600px"], ["18:00", "720px"], ["21:00", "840px"],
    ]);
    expect(styleOf(ingot)).toEqual({ left: "720px", width: "200px" });
    expect(["doors", "live", "clear-down"].map((grip) => screen.getByTestId(`when-ribbon-grip-${grip}`).style.left)).toEqual(["40px", "60px", "160px"]);
    expect(screen.getAllByTestId("when-ribbon-ghost").map(styleOf)).toEqual([{ left: "360px", width: "120px" }]);
    expect(screen.getAllByTestId("when-ribbon-buffer").map(styleOf)).toEqual([{ left: "300px", width: "60px" }, { left: "480px", width: "60px" }]);
    expect(nowLine()?.style.left).toBe("580px");
  });

  it("in summer time: the same labels at the same places", async () => {
    const ingot = await openAsStaff("2027-06-19T17:00:00Z", "2027-06-19T22:00:00Z");
    expect(hourLabels().map((label) => [label.textContent, label.style.left])).toEqual([
      ["00:00", "0px"], ["03:00", "120px"], ["06:00", "240px"], ["09:00", "360px"],
      ["12:00", "480px"], ["15:00", "600px"], ["18:00", "720px"], ["21:00", "840px"],
    ]);
    expect(styleOf(ingot)).toEqual({ left: "720px", width: "200px" });
  });

  it("40 px is still an hour under the hand", async () => {
    const ingot = await openAsStaff("2026-12-19T10:00:00Z", "2026-12-19T12:00:00Z");
    pull(ingot, 200);
    expect(ingot.style.transform).toBe("translateX(200px)");
    expect(styleOf(screen.getByTestId("when-ribbon-shadow"))).toEqual({ left: "600px", width: "80px" });
    letGo(ingot, 200);
    expect(await bookingAsked()).toEqual({ startsAt: "2026-12-19T15:00:00.000Z", endsAt: "2026-12-19T17:00:00.000Z" });
  });
});

describe("the When ribbon on the days the clocks change: what is drawn", () => {
  it.each([
    ["25 Oct 2026, 19:00 to midnight, ends exactly at the strip's edge", "2026-10-25T19:00:00Z", "2026-10-26T00:00:00Z", 768, 192],
    ["25 Oct 2026, 18:00 to 23:00, ends an hour short of the edge", "2026-10-25T18:00:00Z", "2026-10-25T23:00:00Z", 729.6, 192],
    ["31 Oct 2027, 18:30 to 23:30, has its end on the strip", "2027-10-31T18:30:00Z", "2027-10-31T23:30:00Z", 748.8, 192],
    ["28 Mar 2027, 19:00 to midnight, ends exactly at the strip's edge", "2027-03-28T18:00:00Z", "2027-03-28T23:00:00Z", 751.304, 208.696],
  ])("%s", async (_what, startsAt, endsAt, left, width) => {
    expectPlace(await openAsStaff(startsAt, endsAt), left, width);
  });

  it("the labels say every third hour of the venue's clock, the repeated hour making the first gap the longer", async () => {
    await openAsStaff("2026-10-25T19:00:00Z", "2026-10-26T00:00:00Z");
    expectLabels([0, 4, 7, 10, 13, 16, 19, 22], LONG_DAY_HOUR);
  });

  it("the labels say the same hours on the short day, the missing hour making the first gap the shorter", async () => {
    await openAsStaff("2027-03-28T18:00:00Z", "2027-03-28T23:00:00Z");
    expectLabels([0, 2, 5, 8, 11, 14, 17, 20], SHORT_DAY_HOUR);
  });

  it("the other booking, its turnaround and the markers stand on the same scale as the bar", async () => {
    // 09:00 to 12:00 is 10 to 13 real hours into the long day.
    await openAsStaff("2026-10-25T18:00:00Z", "2026-10-25T23:00:00Z", {
      kind: "ink", alsoBooked: { startsAt: "2026-10-25T09:00:00Z", endsAt: "2026-10-25T12:00:00Z" },
    });
    expectPlace(screen.getByTestId("when-ribbon-ghost"), 384, 115.2);
    const [before, after] = screen.getAllByTestId("when-ribbon-buffer");
    if (before === undefined || after === undefined) throw new Error("two stretches of turnaround");
    expectPlace(before, 326.4, 57.6);
    expectPlace(after, 499.2, 57.6);
    // Doors at 19:00, Live at 19:30, Clear-down at 22:00, measured from the bar's start.
    expect(leftOf(screen.getByTestId("when-ribbon-grip-doors"))).toBeCloseTo(38.4, 3);
    expect(leftOf(screen.getByTestId("when-ribbon-grip-live"))).toBeCloseTo(57.6, 3);
    expect(leftOf(screen.getByTestId("when-ribbon-grip-clear-down"))).toBeCloseTo(153.6, 3);
  });

  it.each([
    ["the long day", "2026-10-25T19:00:00Z", "2026-10-25T23:30:00Z", 940.8],
    ["the short day", "2027-03-28T18:00:00Z", "2027-03-28T22:30:00Z", 939.130],
  ])("the line at now, at 23:30 on %s, is half an hour from the edge", async (_day, startsAt, now, left) => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(now) });
    await openAsStaff(startsAt, now);
    const line = nowLine();
    if (line === null) throw new Error("no line at now");
    expect(leftOf(line)).toBeCloseTo(left, 3);
  });

  it("the venue's clock decides, not the computer's: the same day on a computer in New York", async () => {
    vi.stubEnv("TZ", "America/New_York");
    expect(new Date("2026-10-25T19:00:00Z").getHours()).toBe(15);
    expectPlace(await openAsStaff("2026-10-25T19:00:00Z", "2026-10-26T00:00:00Z"), 768, 192);
    expectLabels([0, 4, 7, 10, 13, 16, 19, 22], LONG_DAY_HOUR);
  });
});

describe("the When ribbon on the days the clocks change: what a drag, the keys, a tap and a typed time work out", () => {
  it.each([
    ["the long day", 5 * LONG_DAY_HOUR, "2026-10-25T10:00:00Z", "2026-10-25T12:00:00Z", "2026-10-25T15:00:00.000Z", "2026-10-25T17:00:00.000Z"],
    ["the short day", 5 * SHORT_DAY_HOUR, "2027-03-28T09:00:00Z", "2027-03-28T11:00:00Z", "2027-03-28T14:00:00.000Z", "2027-03-28T16:00:00.000Z"],
  ])("the bar pulled five hours along on %s goes five hours on, and lands where it was let go", async (_day, travelPx, startsAt, endsAt, sentStart, sentEnd) => {
    const ingot = await openAsStaff(startsAt, endsAt);
    const [left, width] = [leftOf(ingot), Number.parseFloat(ingot.style.width)];
    pull(ingot, travelPx);
    // The bar keeps under the pointer, and the place it would land is under the bar.
    expect(Number.parseFloat(ingot.style.transform.replace("translateX(", ""))).toBeCloseTo(travelPx, 3);
    expectPlace(screen.getByTestId("when-ribbon-shadow"), left + travelPx, width);
    letGo(ingot, travelPx);
    expect(await bookingAsked()).toEqual({ startsAt: sentStart, endsAt: sentEnd });
    expectPlace(bar(), left + travelPx, width);
    expect(bar().style.transform).toBe("");
  });

  it("the end of the bar pulled back four hours on 31 Oct 2027 goes four hours back", async () => {
    await openAsStaff("2027-10-31T18:30:00Z", "2027-10-31T23:30:00Z");
    const end = screen.getByTestId("when-ribbon-handle-end");
    pull(end, -4 * LONG_DAY_HOUR);
    letGo(end, -4 * LONG_DAY_HOUR);
    expect(await bookingAsked()).toEqual({ startsAt: "2027-10-31T18:30:00.000Z", endsAt: "2027-10-31T19:30:00.000Z" });
  });

  it.each([
    ["the long day", -3 * LONG_DAY_HOUR, "2026-10-25T18:00:00Z", "2026-10-25T23:00:00Z", "2026-10-25T15:00:00.000Z", 614.4, 307.2],
    ["the short day", -3 * SHORT_DAY_HOUR, "2027-03-28T17:00:00Z", "2027-03-28T22:00:00Z", "2027-03-28T14:00:00.000Z", 584.348, 333.913],
  ])("the start of the bar pulled back three hours on %s goes three hours back, with the bar's edge", async (_day, travelPx, startsAt, endsAt, sentStart, left, width) => {
    await openAsStaff(startsAt, endsAt);
    const start = screen.getByTestId("when-ribbon-handle-start");
    pull(start, travelPx);
    expectPlace(bar(), left, width);
    letGo(start, travelPx);
    expect(await bookingAsked()).toEqual({ startsAt: sentStart, endsAt: full(endsAt) });
    expectPlace(bar(), left, width);
  });

  it.each([
    ["the long day", LONG_DAY_HOUR, "2026-10-25T18:00:00Z", "2026-10-25T23:00:00Z", { startsAt: "2026-10-25T09:00:00Z", endsAt: "2026-10-25T12:00:00Z" }, "12:00 – 17:00", 499.2, 192],
    ["the short day", SHORT_DAY_HOUR, "2027-03-28T17:00:00Z", "2027-03-28T22:00:00Z", { startsAt: "2027-03-28T08:00:00Z", endsAt: "2027-03-28T11:00:00Z" }, "12:00 – 17:00", 459.130, 208.696],
  ])("a confirmed bar pulled eight hours back on %s stops at the booking that ends at noon, gives a little, and asks about standing against it", async (_day, hourPx, startsAt, endsAt, alsoBooked, asked, left, width) => {
    const ingot = await openAsStaff(startsAt, endsAt, { kind: "ink", alsoBooked });
    pull(ingot, -8 * hourPx);
    // Two hours past the six it can go: a push of two hours gives push / (1 + push / 36).
    const push = 2 * hourPx;
    expect(seenAt()).toBeCloseTo(left - push / (1 + push / 36), 3);
    expectPlace(screen.getByTestId("when-ribbon-shadow"), left, width);
    letGo(ingot, -8 * hourPx);
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain(`Move the confirmed booking to ${asked}?`);
    expectPlace(bar(), left, width);
    expect(seenAt()).toBeCloseTo(left, 3);
    const other = screen.getByTestId("when-ribbon-ghost");
    expect(leftOf(other) + Number.parseFloat(other.style.width)).toBeCloseTo(left, 3);
  });

  it("the spring lands the bar on that day's scale: let go five hours along on the long day, it is never seen away from there", async () => {
    lessMotion = false;
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const ingot = await openAsStaff("2026-10-25T10:00:00Z", "2026-10-25T12:00:00Z");
    const asked = leftOf(ingot) + 5 * LONG_DAY_HOUR;
    pull(ingot, 5 * LONG_DAY_HOUR + 3);
    letGo(ingot, 5 * LONG_DAY_HOUR + 3);
    const seen: number[] = [];
    for (let count = 0; vi.getTimerCount() > 0 && count < 600; count += 1) {
      act(() => { vi.advanceTimersToNextFrame(); seen.push(seenAt()); });
      seen.push(seenAt());
    }
    expect(seen.length).toBeGreaterThan(10);
    expect(Math.max(...seen)).toBeLessThanOrEqual(asked + 3.001);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(asked - 1);
    expectPlace(bar(), asked, 2 * LONG_DAY_HOUR);
    expect(await bookingAsked()).toEqual({ startsAt: "2026-10-25T15:00:00.000Z", endsAt: "2026-10-25T17:00:00.000Z" });
  });

  it("a question answered no on the long day: the bar sets off for home from where it stood", async () => {
    lessMotion = false;
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const ingot = await openAsStaff("2026-10-25T10:00:00Z", "2026-10-25T12:00:00Z", { kind: "ink" });
    const home = leftOf(ingot);
    const asked = home + 5 * LONG_DAY_HOUR;
    const turnUntilAtRest = (): void => { for (let count = 0; vi.getTimerCount() > 0 && count < 600; count += 1) act(() => { vi.advanceTimersToNextFrame(); }); };
    pull(ingot, 5 * LONG_DAY_HOUR);
    letGo(ingot, 5 * LONG_DAY_HOUR);
    turnUntilAtRest();
    expect(seenAt()).toBeCloseTo(asked, 3);
    fireEvent.click(screen.getByRole("button", { name: "Leave it" }));
    expect(leftOf(bar())).toBeCloseTo(home, 3);
    expect(seenAt()).toBeCloseTo(asked, 3);
    turnUntilAtRest();
    expect(seenAt()).toBeCloseTo(home, 3);
  });

  it("a colleague moves the booking from the Saturday to the long Sunday under a standing ribbon: the scale and the labels follow", async () => {
    await openAsStaff("2026-10-24T11:00:00Z", "2026-10-24T13:00:00Z");
    expectPlace(bar(), 480, 80);
    diaryHolds([entry(SELF, "Chamber dinner", "2026-10-25T19:00:00.000Z", "2026-10-26T00:00:00.000Z", "hold", EVENT)]);
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar().getAttribute("aria-label")).toContain("19:00 – 00:00"); });
    expectPlace(bar(), 768, 192);
    expectLabels([0, 4, 7, 10, 13, 16, 19, 22], LONG_DAY_HOUR);
  });

  it.each([
    ["to the second 01:30 of the long day", "2026-10-24T23:00:00Z", "2026-10-25T08:00:00Z", "2026-10-25T05:30:00Z", 4, LONG_DAY_HOUR, "Doors 01:30", "2026-10-25T01:30:00.000Z"],
    ["to the first 01:30 of the long day", "2026-10-24T23:00:00Z", "2026-10-25T08:00:00Z", "2026-10-25T05:30:00Z", 5, LONG_DAY_HOUR, "Doors 01:30", "2026-10-25T00:30:00.000Z"],
    ["to 02:30 on the short day", "2027-03-28T00:00:00Z", "2027-03-28T08:00:00Z", "2027-03-28T05:30:00Z", 4, SHORT_DAY_HOUR, "Doors 02:30", "2027-03-28T01:30:00.000Z"],
  ])("Doors pulled back %s is saved at that instant", async (_where, startsAt, endsAt, doorsAt, hours, hourPx, said, saved) => {
    await openAsStaff(startsAt, endsAt, { arrival: { startsAt: doorsAt, minutes: 60 } });
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    const from = leftOf(doors);
    pull(doors, -hours * hourPx);
    expect(legend()).toContain(said);
    expect(leftOf(doors)).toBeCloseTo(from - hours * hourPx, 3);
    letGo(doors, -hours * hourPx);
    expect(await doorsAsked()).toBe(saved);
  });

  it.each([
    ["through the repeated hour", "2026-10-25T00:00:00Z", "2026-10-25T04:00:00Z", LONG_DAY_HOUR,
      ["01:15 – 04:15", "01:30 – 04:30", "01:45 – 04:45", "01:00 – 05:00"], "2026-10-25T01:00:00.000Z", "2026-10-25T05:00:00.000Z"],
    ["over the missing hour", "2027-03-28T00:30:00Z", "2027-03-28T04:30:00Z", SHORT_DAY_HOUR,
      ["00:45 – 05:45", "02:00 – 06:00", "02:15 – 06:15", "02:30 – 06:30"], "2027-03-28T01:30:00.000Z", "2027-03-28T05:30:00.000Z"],
  ])("four nudges of the bar %s are one real hour, drawn and sent", async (_where, startsAt, endsAt, hourPx, said, sentStart, sentEnd) => {
    const ingot = await openAsStaff(startsAt, endsAt);
    const from = leftOf(ingot);
    for (const range of said) {
      fireEvent.keyDown(ingot, { key: "ArrowRight" });
      expect(ingot.getAttribute("aria-label")).toContain(range);
    }
    expect(leftOf(ingot)).toBeCloseTo(from + hourPx, 3);
    fireEvent.keyDown(ingot, { key: "Enter" });
    expect(await bookingAsked()).toEqual({ startsAt: sentStart, endsAt: sentEnd });
  });

  it.each([
    ["back through the repeated hour", "2026-10-24T23:00:00Z", "2026-10-25T08:00:00Z", "2026-10-25T02:00:00Z", LONG_DAY_HOUR,
      ["01:45", "01:30", "01:15", "01:00", "01:45", "01:30", "01:15", "01:00", "00:45"], "2026-10-24T23:45:00.000Z"],
    ["back over the missing hour", "2027-03-28T00:00:00Z", "2027-03-28T08:00:00Z", "2027-03-28T01:30:00Z", SHORT_DAY_HOUR,
      ["02:15", "02:00", "00:45"], "2027-03-28T00:45:00.000Z"],
  ])("Doors nudged %s goes a real quarter hour at a time, and is drawn so", async (_where, startsAt, endsAt, doorsAt, hourPx, said, saved) => {
    await openAsStaff(startsAt, endsAt, { arrival: { startsAt: doorsAt, minutes: 60 } });
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    const from = leftOf(doors);
    said.forEach((time, index) => {
      fireEvent.keyDown(doors, { key: "ArrowLeft" });
      expect(legend()).toContain(`Doors ${time}`);
      expect(leftOf(doors)).toBeCloseTo(from - ((index + 1) / 4) * hourPx, 3);
    });
    fireEvent.keyDown(doors, { key: "Enter" });
    expect(await doorsAsked()).toBe(saved);
  });

  it.each([
    ["the long day", "2026-10-25T10:10:00Z", "2026-10-25T12:10:00Z"],
    ["the short day", "2027-03-28T09:10:00Z", "2027-03-28T11:10:00Z"],
  ])("a tap on the bar on %s moves nothing, off the quarter hour too", async (_day, startsAt, endsAt) => {
    const ingot = await openAsStaff(startsAt, endsAt);
    const was = styleOf(ingot);
    pull(ingot, 3);
    expect(screen.queryByTestId("when-ribbon-shadow")).toBeNull();
    letGo(ingot, 3);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(bookingWriteMock).not.toHaveBeenCalled();
    expect(styleOf(bar())).toEqual(was);
  });

  it.each([
    ["the long day", "2026-10-25T10:00:00Z", "2026-10-25T12:00:00Z", "2026-10-25T19:00:00.000Z", "2026-10-26T00:00:00.000Z", 768, 192],
    ["the short day", "2027-03-28T09:00:00Z", "2027-03-28T11:00:00Z", "2027-03-28T18:00:00.000Z", "2027-03-28T23:00:00.000Z", 751.304, 208.696],
  ])("a typed 7pm to midnight on %s is sent as those hours and stands against the strip's edge", async (_day, startsAt, endsAt, sentStart, sentEnd, left, width) => {
    await openAsStaff(startsAt, endsAt);
    const field = screen.getByTestId("when-ribbon-entry");
    fireEvent.change(field, { target: { value: "7pm to midnight" } });
    const form = field.closest("form");
    if (form === null) throw new Error("the time field stands in no form");
    fireEvent.submit(form);
    expect(await bookingAsked()).toEqual({ startsAt: sentStart, endsAt: sentEnd });
    expectPlace(bar(), left, width);
  });
});

describe("the client's When ribbon at a venue on another clock", () => {
  // New York puts its clocks back on 1 November 2026, an ordinary day in Glasgow.
  it("draws New York's own 25-hour day, labelled by New York's clock", async () => {
    expectPlace(await openAsClient("2026-11-02T00:00:00.000Z", "2026-11-02T05:00:00.000Z", "America/New_York"), 768, 192);
    expectLabels([0, 4, 7, 10, 13, 16, 19, 22], LONG_DAY_HOUR);
  });

  it("asks about the hours the bar was pulled to on that scale", async () => {
    const ingot = await openAsClient("2026-11-01T19:00:00.000Z", "2026-11-02T00:00:00.000Z", "America/New_York");
    pull(ingot, 5 * LONG_DAY_HOUR);
    letGo(ingot, 5 * LONG_DAY_HOUR);
    expect((await screen.findByTestId("when-ribbon-confirm")).textContent).toContain("Propose 19:00 – 00:00 to the office?");
  });
});
