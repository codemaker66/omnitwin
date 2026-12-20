import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { rotaInstant, type CalendarResponse, type ClientEventSchedule, type EventPhase, type EventPhaseMove, type RoomDay } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { WhenRibbon } from "../WhenRibbon.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { apiDefaultPhases } from "./event-phase-fixtures.js";

// ---------------------------------------------------------------------------
// The When ribbon on a night that runs past midnight.
//
// An evening typed as 7pm to 2am is shown, and judged, with the booking that
// starts at 00:30 the next morning. The strip is the bar's own day, and it
// runs on to 04:00, where the venue's day ends, only when the bar passes
// midnight or a booking begins between midnight and 04:00. On every other day
// it is what it was.
//
// The strip is 960 px wide here (nothing is laid out, so the ribbon keeps its
// first width): 40 px an hour on an ordinary day, 960 / 28 on a night that
// runs on. Expected places are worked out from those. The night is Saturday
// 19 to Sunday 20 December 2026 unless a case says otherwise: Glasgow is on
// GMT then, so its clock reads as the instants (Z) do.
//
// The two stand-ins answer as the API does: the Diary gives every booking that
// overlaps the stretch asked for, the room's day those that overlap one venue
// day, 04:00 to 04:00.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const CONFIG = "00000000-0000-4000-8000-0000000000d1";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const OTHER_EVENT = "00000000-0000-4000-8000-0000000000e2";
const SELF = "00000000-0000-4000-8000-0000000000b1";
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** One hour of a strip that runs on to 04:00, in pixels. */
const NIGHT_HOUR = 960 / 28;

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
type Span = readonly [startsAt: string, endsAt: string];
interface Neighbour {
  readonly title: string;
  readonly at: Span;
  readonly kind?: Kind;
  readonly room?: string;
  /** A set-up of that booking's event in the room. */
  readonly setUp?: Span;
}

const EVENING: Span = ["2026-12-19T18:00Z", "2026-12-19T23:00Z"];
const SEVEN_TO_TWO: Span = ["2026-12-19T19:00Z", "2026-12-20T02:00Z"];
const LATE: Neighbour = { title: "Late party", at: ["2026-12-20T00:30Z", "2026-12-20T03:30Z"] };
const BREAKFAST: Neighbour = { title: "Breakfast", at: ["2026-12-19T08:00Z", "2026-12-19T10:00Z"] };

const full = (instant: string): string => new Date(instant).toISOString();
const hoursOf = (span: Span): number => (Date.parse(span[1]) - Date.parse(span[0])) / HOUR_MS;

type Entry = CalendarResponse["entries"][number];

function booking(id: string, title: string, at: Span, kind: Kind, eventId: string | null, spaceId: string): Entry {
  return {
    entryType: "booking", id, spaceId, kind, status: "active", state: kind, title, eventType: "dinner",
    startsAt: full(at[0]), endsAt: full(at[1]), rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId, seriesId: null,
  } as Entry;
}

/** What the Diary holds: the bar's booking, and the others. */
function diaryHolds(bar: Span, kind: Kind, neighbours: readonly Neighbour[]): void {
  const entries = [booking(SELF, "Chamber dinner", bar, kind, EVENT, ROOM)];
  neighbours.forEach((one, index) => {
    const eventId = one.setUp === undefined ? null : OTHER_EVENT;
    entries.push(booking(`00000000-0000-4000-8000-0000000000c${String(index)}`, one.title, one.at, one.kind ?? "ink", eventId, one.room ?? ROOM));
    if (one.setUp !== undefined) {
      entries.push({
        entryType: "phase", id: `00000000-0000-4000-8000-0000000000f${String(index)}`, spaceId: ROOM, eventId: OTHER_EVENT, eventName: one.title,
        name: "Setup", startsAt: full(one.setUp[0]), endsAt: full(one.setUp[1]), sortOrder: 0,
      } as Entry);
    }
  });
  getCalendarMock.mockImplementation((_venue: string, from: string, to: string) => Promise.resolve({
    venueId: VENUE,
    range: { from, to },
    rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }],
    entries: entries.filter((entry) => Date.parse(entry.startsAt) < Date.parse(to) && Date.parse(entry.endsAt) > Date.parse(from)),
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    } },
    turnaroundRules: [{ spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true }],
  }));
}

async function openRibbon(): Promise<HTMLElement> {
  render(<MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><WhenRibbon /></MemoryRouter>);
  return await screen.findByTestId("when-ribbon-ingot");
}

/** Venue staff open the plan of an event booked at `bar`, its date the booking's own unless said. */
async function openAsStaff(bar: Span, kind: Kind, neighbours: readonly Neighbour[] = [], eventDate: string = bar[0]): Promise<HTMLElement> {
  linked.startsAt = full(eventDate);
  linked.phases = apiDefaultPhases(EVENT);
  diaryHolds(bar, kind, neighbours);
  return await openRibbon();
}

/** The instants between which the room's day on `date` runs, as the API counts it. */
const venueDay = (date: string, zone: string): readonly [number, number] => [
  rotaInstant(date, 4 * 60, zone),
  rotaInstant(new Date(Date.parse(`${date}T12:00Z`) + DAY_MS).toISOString().slice(0, 10), 4 * 60, zone),
];

interface Taken { readonly kind: "busy" | "held"; readonly at: Span }

/** The dates of the room's day that cannot be read. */
const unreadable = new Set<string>();

/** A client opens the plan of their own event, held at `bar`, in a room otherwise taken as said. */
function showToClient(bar: Span, taken: readonly Taken[], zone = "Europe/London"): void {
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000cc", email: "client@test.invalid", role: "client", platformRole: "none", venueId: null, name: "A Client" });
  const own = { startsAt: full(bar[0]), endsAt: full(bar[1]) };
  const schedule: ClientEventSchedule = {
    event: { id: EVENT, venueId: VENUE, name: "Our dinner", eventType: "dinner", status: "in_planning", ...own, guestCount: 80 },
    venue: { id: VENUE, name: "A venue", timezone: zone },
    scheduleState: "working",
    phases: [],
    layouts: [{ id: CONFIG, name: "Dinner layout", space: { id: ROOM, name: "Grand Hall" } }],
    slots: [{ bookingId: SELF, kind: "hold", title: "Our dinner", space: { id: ROOM, name: "Grand Hall" }, ...own }],
  };
  client.schedule = { status: "loaded", data: schedule, refresh: vi.fn() };
  getRoomDayMock.mockImplementation((_event: string, query: { spaceId: string; day: string }): Promise<RoomDay> => {
    if (unreadable.has(query.day)) return Promise.reject(new ApiError(503, "The stand-in cannot be read.", "UNAVAILABLE"));
    const [fromMs, toMs] = venueDay(query.day, zone);
    const within = (span: Span): boolean => Date.parse(span[0]) < toMs && Date.parse(span[1]) > fromMs;
    return Promise.resolve({
      eventId: EVENT, space: { id: ROOM, name: "Grand Hall" }, day: query.day, timezone: zone,
      range: { startsAt: new Date(fromMs).toISOString(), endsAt: new Date(toMs).toISOString() }, turnaroundMinutes: 90,
      spans: [
        ...(within(bar) ? [{ kind: "yours" as const, bookingId: SELF, title: "Our dinner", ...own }] : []),
        ...taken.filter((one) => within(one.at)).map((one) => ({ kind: one.kind, startsAt: full(one.at[0]), endsAt: full(one.at[1]) })),
      ],
    });
  });
}

async function openAsClient(bar: Span, taken: readonly Taken[], zone = "Europe/London"): Promise<HTMLElement> {
  showToClient(bar, taken, zone);
  return await openRibbon();
}

const bar = (): HTMLElement => screen.getByTestId("when-ribbon-ingot");
const leftOf = (element: HTMLElement): number => Number.parseFloat(element.style.left);
const widthOf = (element: HTMLElement): number => Number.parseFloat(element.style.width);
/** How far an element is carried off its place by the hand or a spring. */
const carriedPx = (element: HTMLElement): number => (element.style.transform === "" ? 0 : Number.parseFloat(element.style.transform.replace("translateX(", "")));
const ghosts = (): HTMLElement[] => screen.queryAllByTestId("when-ribbon-ghost");
const hatching = (): HTMLElement[] => screen.queryAllByTestId("when-ribbon-buffer");
/** The hour labels from left to right. */
const labels = (): (readonly [string | null, number])[] => [...document.querySelectorAll<HTMLElement>(".when-ribbon__tick")]
  .map((label) => [label.textContent, Math.round(leftOf(label) * 1000) / 1000] as const).sort((a, b) => a[1] - b[1]);
const spoken = (): string => document.querySelector(".when-ribbon__sr")?.textContent ?? "";
/** How many hours the strip shows, by the width of a bar of known length. */
const stripHours = (span: Span): number => (hoursOf(span) * 960) / widthOf(bar());
const ORDINARY_LABELS = [["00:00", 0], ["03:00", 120], ["06:00", 240], ["09:00", 360], ["12:00", 480], ["15:00", 600], ["18:00", 720], ["21:00", 840]];
/** The same hours at 34.286 px each, then midnight by the next day's name, then the line of 03:00, too near the end for its label. */
const NIGHT_LABELS = [["00:00", 0], ["03:00", 102.857], ["06:00", 205.714], ["09:00", 308.571], ["12:00", 411.429], ["15:00", 514.286], ["18:00", 617.143], ["21:00", 720], ["Sun", 822.857], ["", 925.714]];

function expectPlace(element: HTMLElement | undefined, left: number, width: number): void {
  if (element === undefined) throw new Error("nothing stands there");
  expect(leftOf(element)).toBeCloseTo(left, 3);
  expect(widthOf(element)).toBeCloseTo(width, 3);
}

function type(text: string): void {
  const field = screen.getByTestId("when-ribbon-entry");
  fireEvent.change(field, { target: { value: text } });
  const form = field.closest("form");
  if (form === null) throw new Error("the time field stands in no form");
  fireEvent.submit(form);
}

const press = (element: HTMLElement): void => { fireEvent.pointerDown(element, { pointerId: 1, clientX: 400 }); };
const pullTo = (element: HTMLElement, travelPx: number): void => { fireEvent.pointerMove(element, { pointerId: 1, clientX: 400 + travelPx }); };
const letGo = (element: HTMLElement, travelPx: number): void => { fireEvent.pointerUp(element, { pointerId: 1, clientX: 400 + travelPx }); };

/** Everything already on its way lands. */
async function settled(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
}

/** The hours of the one change of the booking the ribbon asked for. */
async function bookingAsked(): Promise<readonly [string, string]> {
  await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
  const call = bookingWriteMock.mock.calls[0] as [string, { startsAt: string; endsAt: string }];
  expect(call[0]).toBe(SELF);
  return [call[1].startsAt, call[1].endsAt];
}

let reducedMotion = true;

beforeEach(() => {
  // Reduced motion, unless a case looks at the spring: a bar let go lands at once rather than over frames.
  reducedMotion = true;
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: reducedMotion && query.includes("prefers-reduced-motion"), media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  }));
  unreadable.clear();
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000ff", email: "staff@test.invalid", role: "staff", platformRole: "none", venueId: VENUE, name: "Test User" });
  useEditorStore.setState({ spaceId: ROOM, configId: CONFIG, venueId: VENUE });
  // No write is answered unless a case says so: what is looked at is what was asked, and the bar where it was put.
  for (const write of [bookingWriteMock, moveMock, proposeWindowMock]) write.mockImplementation(() => new Promise(() => undefined));
  getPhaseGraphMock.mockImplementation(() => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const mock of [getCalendarMock, bookingWriteMock, moveMock, getPhaseGraphMock, getRoomDayMock, proposeWindowMock]) mock.mockReset();
  live.refetch = null;
  useEditorStore.setState({ spaceId: null, configId: null, venueId: null });
  useAuthStore.getState().logout();
});

describe("an ordinary day's ribbon stays as it was, to the pixel", () => {
  it("with a party that ended at midnight the night before and a booking the next morning in the same read", async () => {
    const ingot = await openAsStaff(EVENING, "ink", [
      { title: "Friday party", at: ["2026-12-18T19:00Z", "2026-12-19T00:00Z"] },
      { title: "Sunday lunch", at: ["2026-12-20T09:00Z", "2026-12-20T12:00Z"] },
    ]);
    expect(labels()).toEqual(ORDINARY_LABELS);
    expect([ingot.style.left, ingot.style.width]).toEqual(["720px", "200px"]);
    expect(ghosts()).toEqual([]);
    expect(hatching()).toEqual([]);
  });

  it("with another booking of its own day beside it, and its turnaround", async () => {
    await openAsStaff(EVENING, "ink", [BREAKFAST]);
    expect(labels()).toEqual(ORDINARY_LABELS);
    expect(ghosts().map((ghost) => [ghost.style.left, ghost.style.width])).toEqual([["320px", "80px"]]);
    expect(hatching().map((gap) => [gap.style.left, gap.style.width])).toEqual([["260px", "60px"], ["400px", "60px"]]);
  });
});

describe("what staff see of a night that runs on", () => {
  it("a booking at 00:30 the next morning stands on the strip, which runs on to 04:00 and names the day it runs into", async () => {
    const ingot = await openAsStaff(EVENING, "hold", [LATE]);
    expect(labels()).toEqual(NIGHT_LABELS);
    expect(ghosts().map((ghost) => ghost.textContent)).toEqual(["Late party"]);
    expectPlace(ghosts()[0], 840, 102.857);
    expectPlace(ingot, 617.143, 171.429);
    // The ribbon's day is still the one the bar starts on.
    expect(document.querySelector(".when-ribbon__day")?.textContent).toContain("19 Dec");
  });

  it("the next day's name stands over a booking that begins soon after midnight, and under the bar", async () => {
    await openAsStaff(EVENING, "hold", [LATE]);
    const name = screen.getByText("Sun");
    expect((ghosts()[0]?.compareDocumentPosition(name) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(name.compareDocumentPosition(bar()) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it("on a wider strip the label of 03:00 has the room to be read, and is there", async () => {
    // A window of 1920 px gives the strip about this width: 46.9 px an hour.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1312);
    await openAsStaff(SEVEN_TO_TWO, "hold");
    // The strip is measured just after it is first drawn.
    await waitFor(() => { expect(labels().slice(-2)).toEqual([["Sun", 1124.571], ["03:00", 1265.143]]); });
  });

  it("the turnaround round that booking is hatched, cut where the strip ends", async () => {
    await openAsStaff(EVENING, "ink", [LATE]);
    expectPlace(hatching()[0], 23 * NIGHT_HOUR, 1.5 * NIGHT_HOUR);
    expectPlace(hatching()[1], 27.5 * NIGHT_HOUR, 0.5 * NIGHT_HOUR);
  });

  it("a bar saved as 7pm to 2am stands whole on the strip, its end and its markers within reach", async () => {
    const ingot = await openAsStaff(SEVEN_TO_TWO, "hold");
    expectPlace(ingot, 651.429, 240);
    // Doors at 20:00, Live at 20:30, Clear-down at 01:00, measured from the bar's start.
    expect(["doors", "live", "clear-down"].map((grip) => Math.round(leftOf(screen.getByTestId(`when-ribbon-grip-${grip}`)) * 1000) / 1000)).toEqual([34.286, 51.429, 205.714]);
  });

  it("the line at now is on it at one in the morning", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-20T01:00:00Z") });
    await openAsStaff(SEVEN_TO_TWO, "hold");
    const now = document.querySelector<HTMLElement>(".when-ribbon__now");
    if (now === null) throw new Error("no line at now");
    expect(leftOf(now)).toBeCloseTo(25 * NIGHT_HOUR, 3);
  });

  it.each<readonly [string, Span, Neighbour | null, number]>([
    ["a bar that ends at 23:00, alone", EVENING, null, 24],
    ["a bar that ends at midnight exactly", ["2026-12-19T19:00Z", "2026-12-20T00:00Z"], null, 24],
    ["a bar that ends a minute past midnight", ["2026-12-19T19:00Z", "2026-12-20T00:01Z"], null, 28],
    ["a bar that ends at 09:00 the next day: never past 04:00", ["2026-12-19T19:00Z", "2026-12-20T09:00Z"], null, 28],
    ["a booking that begins at midnight", EVENING, { title: "Other", at: ["2026-12-20T00:00Z", "2026-12-20T02:00Z"] }, 28],
    ["a booking that begins at 03:59", EVENING, { title: "Other", at: ["2026-12-20T03:59Z", "2026-12-20T08:00Z"] }, 28],
    ["a booking that begins at 04:00", EVENING, { title: "Other", at: ["2026-12-20T04:00Z", "2026-12-20T08:00Z"] }, 24],
    ["a booking that began the same evening and crosses midnight", EVENING, { title: "Other", at: ["2026-12-19T22:00Z", "2026-12-20T01:00Z"] }, 24],
    ["a booking at 00:30 whose set-up begins at 23:00", EVENING, { ...LATE, setUp: ["2026-12-19T23:00Z", "2026-12-20T00:30Z"] }, 28],
    ["a booking at 04:30 whose set-up begins at 03:00", EVENING, { title: "Other", at: ["2026-12-20T04:30Z", "2026-12-20T09:00Z"], setUp: ["2026-12-20T03:00Z", "2026-12-20T04:30Z"] }, 28],
    ["a booking at 00:30 the night after", EVENING, { title: "Other", at: ["2026-12-21T00:30Z", "2026-12-21T03:30Z"] }, 24],
    ["the night before the clocks go back", ["2026-10-24T18:00Z", "2026-10-25T02:00Z"], null, 29],
    ["the night the 25-hour day ends", ["2026-10-25T19:00Z", "2026-10-26T02:00Z"], null, 29],
    ["the night before the clocks go forward", ["2027-03-27T19:00Z", "2027-03-28T01:00Z"], null, 27],
    ["the night the 23-hour day ends", ["2027-03-28T18:00Z", "2027-03-29T01:00Z"], null, 27],
  ])("how far the strip runs: %s", async (_night, span, other, hours) => {
    await openAsStaff(span, "hold", other === null ? [] : [other]);
    expect(stripHours(span)).toBeCloseTo(hours, 6);
  });
});

describe("what a typed time is told", () => {
  it("a provisional 7pm to 2am goes, and says it lands under the booking at 00:30", async () => {
    await openAsStaff(EVENING, "hold", [LATE]);
    bookingWriteMock.mockImplementation(() => {
      diaryHolds(SEVEN_TO_TWO, "hold", [LATE]);
      return Promise.resolve({});
    });
    type("7pm-2am");
    expect(await bookingAsked()).toEqual(SEVEN_TO_TWO.map(full));
    await waitFor(() => { expect(screen.getByTestId("when-ribbon-say").textContent).toContain("Moved to 19:00 – 02:00."); });
    // Said still once the Diary has been read again, with the bar where it was put.
    await waitFor(() => { expect(screen.queryByText("Refreshing event times…")).toBeNull(); });
    expect(screen.getByTestId("when-ribbon-say").textContent).toContain("Lands under \"Late party\"");
    expectPlace(bar(), 651.429, 240);
  });

  it("a confirmed one is refused as booked: nothing is asked, nothing is sent, and the booking in the way is on the strip", async () => {
    await openAsStaff(EVENING, "ink", [LATE]);
    type("7pm-2am");
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("That time is already booked in this room. Try another.");
    expect(ghosts().map((ghost) => ghost.textContent)).toEqual(["Late party"]);
    await settled();
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("the night the clocks go forward, the question carries the turnaround before a 02:30 booking", async () => {
    await openAsStaff(["2027-03-27T18:00Z", "2027-03-27T22:00Z"], "ink", [{ title: "Run club", at: ["2027-03-28T01:30Z", "2027-03-28T04:00Z"] }]);
    type("7pm-2am");
    const question = screen.getByTestId("when-ribbon-confirm").textContent;
    expect(question).toContain("Move the confirmed booking to 19:00 – 02:00?");
    expect(question).toContain("turnaround guideline (90 minutes)");
  });

  it("the same booking in the Saloon is neither drawn nor in the way", async () => {
    await openAsStaff(EVENING, "ink", [{ ...LATE, room: SALOON }]);
    expect(ghosts()).toEqual([]);
    type("7pm-2am");
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("Move the confirmed booking to 19:00 – 02:00?");
  });

  it("what is typed is a time of the day the bar starts on, on a strip that shows the next morning too", async () => {
    await openAsStaff(SEVEN_TO_TWO, "hold");
    type("1pm-3pm");
    expect(await bookingAsked()).toEqual(["2026-12-19T13:00:00.000Z", "2026-12-19T15:00:00.000Z"]);
  });
});

describe("what the arrow keys are told", () => {
  it("a confirmed bar stepped later stops at the 00:30 booking, and that booking is the one named", async () => {
    const ingot = await openAsStaff(EVENING, "ink", [BREAKFAST, LATE]);
    for (let step = 0; step < 6; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    expect(spoken()).toContain("19:30 – 00:30");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    expect(spoken()).toContain("Stopped at \"Late party\"");
  });

  it("the booking named is the one met, not the day's first", async () => {
    const ingot = await openAsStaff(["2026-12-19T12:00Z", "2026-12-19T14:00Z"], "ink", [BREAKFAST, { title: "Tea", at: ["2026-12-19T14:00Z", "2026-12-19T16:00Z"] }]);
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    expect(spoken()).toContain("Stopped at \"Tea\"");
  });

  it("a confirmed bar that starts at midnight cannot be stepped back into the evening that ended then", async () => {
    const ingot = await openAsStaff(["2026-12-20T00:00Z", "2026-12-20T04:00Z"], "ink", [{ title: "Long dinner", at: ["2026-12-19T20:00Z", "2026-12-20T00:00Z"] }]);
    fireEvent.keyDown(ingot, { key: "ArrowLeft" });
    expect(spoken()).toContain("Stopped at \"Long dinner\"");
  });

  it("the strip runs on as the bar is stepped over midnight, and not before", async () => {
    const ingot = await openAsStaff(EVENING, "hold");
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    expect(stripHours(EVENING)).toBeCloseTo(24, 6);
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    expectPlace(ingot, 19.25 * NIGHT_HOUR, 5 * NIGHT_HOUR);
  });
});

describe("the strip keeps its scale under the hand", () => {
  it("a read that brings the 00:30 booking while the bar is held changes no hour's place until it is let go, and the bar goes where it was pulled", async () => {
    const ingot = await openAsStaff(EVENING, "hold");
    press(ingot);
    pullTo(ingot, 80);
    diaryHolds(EVENING, "hold", [LATE]);
    act(() => { live.refetch?.(); });
    await settled();
    expect(labels()).toEqual(ORDINARY_LABELS);
    pullTo(ingot, 80);
    letGo(ingot, 80);
    expect(await bookingAsked()).toEqual(["2026-12-19T20:00:00.000Z", "2026-12-20T01:00:00.000Z"]);
    expect(labels()).toEqual(NIGHT_LABELS);
    expect(ghosts().map((ghost) => ghost.textContent)).toEqual(["Late party"]);
  });

  it("the same while a marker is held, and the strip runs on once it is let go, though it was not moved", async () => {
    await openAsStaff(EVENING, "hold");
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    press(doors);
    diaryHolds(EVENING, "hold", [LATE]);
    act(() => { live.refetch?.(); });
    await settled();
    expect(labels()).toEqual(ORDINARY_LABELS);
    letGo(doors, 0);
    expect(labels()).toEqual(NIGHT_LABELS);
  });

  it("the same while the bar let go is still settling", async () => {
    reducedMotion = false;
    const ingot = await openAsStaff(EVENING, "hold");
    press(ingot);
    pullTo(ingot, 80);
    letGo(ingot, 80);
    diaryHolds(EVENING, "hold", [LATE]);
    act(() => { live.refetch?.(); });
    await settled();
    expect(bookingWriteMock).not.toHaveBeenCalled();
    expect(labels()).toEqual(ORDINARY_LABELS);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); }, { timeout: 10_000 });
    await waitFor(() => { expect(labels()).toEqual(NIGHT_LABELS); });
  });

  it.each(["the bar", "a marker"] as const)("a colleague who moves the booking to another night under %s in the hand ends the hold: the strip is the new night's", async (what) => {
    await openAsStaff(EVENING, "hold");
    const taken = what === "the bar" ? bar() : screen.getByTestId("when-ribbon-grip-doors");
    press(taken);
    pullTo(taken, 80);
    diaryHolds(["2026-12-20T19:00Z", "2026-12-21T02:00Z"], "hold", []);
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(labels().map(([label]) => label)).toContain("Mon"); });
    expectPlace(bar(), 651.429, 240);
    expect(carriedPx(bar())).toBe(0);
  });

  it("a colleague's new phases end a marker's hold too, and the strip runs on", async () => {
    await openAsStaff(EVENING, "hold");
    press(screen.getByTestId("when-ribbon-grip-doors"));
    linked.phases = linked.phases.map((phase) => (phase.templateKey === "arrival" ? { ...phase, spaceId: ROOM, startsAt: "2026-12-19T18:30:00.000Z" } : phase));
    diaryHolds(EVENING, "hold", [LATE]);
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(labels()).toEqual(NIGHT_LABELS); });
  });

  it("Clear-down pulled back an hour over a night that runs on is saved at midnight", async () => {
    await openAsStaff(SEVEN_TO_TWO, "hold");
    const clearDown = screen.getByTestId("when-ribbon-grip-clear-down");
    press(clearDown);
    pullTo(clearDown, -NIGHT_HOUR);
    letGo(clearDown, -NIGHT_HOUR);
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    const saved = (moveMock.mock.calls[0] as [string, EventPhaseMove])[1].changes.map((change) => change.write.startsAt);
    expect(saved).toEqual(["2026-12-20T00:00:00.000Z"]);
  });
});

describe("where the bar stands while its question is open", () => {
  it("a confirmed bar pulled an hour along an ordinary day stands an hour along, not two, and goes back on \"Leave it\"", async () => {
    const ingot = await openAsStaff(EVENING, "ink");
    press(ingot);
    pullTo(ingot, 40);
    letGo(ingot, 40);
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("19:00 – 00:00");
    expect(leftOf(bar()) + carriedPx(bar())).toBeCloseTo(760, 3);
    fireEvent.click(screen.getByRole("button", { name: "Leave it" }), { detail: 0 });
    expect(leftOf(bar()) + carriedPx(bar())).toBe(720);
  });

  it("pulled over midnight, it stands where it was let go on a strip that has run on", async () => {
    const ingot = await openAsStaff(EVENING, "ink");
    press(ingot);
    pullTo(ingot, 120);
    letGo(ingot, 120);
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("21:00 – 02:00");
    expect(leftOf(bar()) + carriedPx(bar())).toBeCloseTo(21 * NIGHT_HOUR, 3);
    expect(widthOf(bar())).toBeCloseTo(5 * NIGHT_HOUR, 3);
  });

  it("an edge pulled in, then left, goes back in place: the whole bar does not slide", async () => {
    reducedMotion = false;
    await openAsStaff(EVENING, "ink");
    const start = screen.getByTestId("when-ribbon-handle-start");
    press(start);
    pullTo(start, 80);
    letGo(start, 80);
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("20:00 – 23:00");
    fireEvent.click(screen.getByRole("button", { name: "Leave it" }), { detail: 0 });
    expect([bar().style.left, bar().style.width, bar().style.transform]).toEqual(["720px", "200px", ""]);
  });

  it.each(["Leave it", "Escape"] as const)("%s slides it back from where it stood to where the booking is", async (how) => {
    reducedMotion = false;
    const ingot = await openAsStaff(EVENING, "ink");
    press(ingot);
    pullTo(ingot, 40);
    letGo(ingot, 40);
    await screen.findByTestId("when-ribbon-confirm", {}, { timeout: 10_000 });
    expect(leftOf(bar()) + carriedPx(bar())).toBeCloseTo(760, 3);
    const leave = screen.getByRole("button", { name: "Leave it" });
    if (how === "Escape") {
      act(() => { leave.focus(); });
      fireEvent.keyDown(leave, { key: "Escape" });
    } else fireEvent.click(leave, { detail: 0 });
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    // It starts from the place it was asked about, never from home or from twice as far.
    expect(leftOf(bar())).toBe(720);
    expect(carriedPx(bar())).toBeCloseTo(40, 3);
    await waitFor(() => { expect(bar().style.transform).toBe(""); }, { timeout: 10_000 });
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("pulled over midnight and left, it slides back by the hours it was pulled, on the day's own strip again", async () => {
    reducedMotion = false;
    const ingot = await openAsStaff(EVENING, "ink");
    press(ingot);
    pullTo(ingot, 120);
    letGo(ingot, 120);
    await screen.findByTestId("when-ribbon-confirm", {}, { timeout: 10_000 });
    expect(leftOf(bar())).toBeCloseTo(21 * NIGHT_HOUR, 3);
    fireEvent.click(screen.getByRole("button", { name: "Leave it" }), { detail: 0 });
    expect(labels()).toEqual(ORDINARY_LABELS);
    expect(leftOf(bar())).toBe(720);
    expect(carriedPx(bar())).toBeCloseTo(120, 3);
  });

  it("a confirmed evening typed as 7pm to 2am stands whole on the strip while it asks, and the strip is the day's again on \"Leave it\"", async () => {
    await openAsStaff(EVENING, "ink");
    type("7pm-2am");
    expectPlace(bar(), 651.429, 240);
    fireEvent.click(screen.getByRole("button", { name: "Leave it" }), { detail: 0 });
    expect([bar().style.left, bar().style.width]).toEqual(["720px", "200px"]);
    expect(labels()).toEqual(ORDINARY_LABELS);
  });
});

describe("how far the Diary is searched", () => {
  const EVENT_DATE = "2026-12-19T12:00Z";
  const asked = (): number[] => getCalendarMock.mock.calls.map((call: unknown[]) => (Date.parse(String(call[2])) - Date.parse(String(call[1]))) / DAY_MS);

  it("a bar whose next day is past the edge of the week's read is read for again, wider, once", async () => {
    await openAsStaff(["2026-12-25T19:00Z", "2026-12-25T23:00Z"], "ink", [{ title: "Boxing Day party", at: ["2026-12-26T13:00Z", "2026-12-26T18:00Z"] }], EVENT_DATE);
    await waitFor(() => { expect(asked()).toEqual([14, 180]); });
    await settled();
    type("7pm-2pm");
    expect(screen.getByRole("alert").textContent).toContain("already booked");
    expect(asked()).toEqual([14, 180]);
  });

  it("while that wider read cannot be had, a typed time waits, unsent, and is judged by it once it lands", async () => {
    linked.startsAt = full(EVENT_DATE);
    linked.phases = apiDefaultPhases(EVENT);
    diaryHolds(["2026-12-25T19:00Z", "2026-12-25T23:00Z"], "hold", [{ title: "Boxing Day party", at: ["2026-12-26T13:00Z", "2026-12-26T18:00Z"] }]);
    const answers = getCalendarMock.getMockImplementation() as ((venue: string, from: string, to: string) => Promise<CalendarResponse>) | undefined;
    if (answers === undefined) throw new Error("the Diary's stand-in is not set");
    let widerFails = true;
    getCalendarMock.mockImplementation((venue: string, from: string, to: string) =>
      (widerFails && Date.parse(to) - Date.parse(from) > 14 * DAY_MS ? Promise.reject(new ApiError(503, "The stand-in cannot be read.", "UNAVAILABLE")) : answers(venue, from, to)));
    await openRibbon();
    await waitFor(() => { expect(asked()).toEqual([14, 180]); });
    await settled();
    type("7pm-2pm");
    await settled();
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    expect(bookingWriteMock).not.toHaveBeenCalled();
    widerFails = false;
    act(() => { live.refetch?.(); });
    expect(await bookingAsked()).toEqual(["2026-12-25T19:00:00.000Z", "2026-12-26T14:00:00.000Z"]);
    expect(screen.getByTestId("when-ribbon-say").textContent).toContain("Lands under \"Boxing Day party\"");
  });

  it("so is one whose day before is past the other edge", async () => {
    await openAsStaff(["2026-12-13T10:00Z", "2026-12-13T15:00Z"], "hold", [], EVENT_DATE);
    await waitFor(() => { expect(asked()).toEqual([14, 180]); });
    await settled();
    expect(asked()).toEqual([14, 180]);
  });

  it("so is a bar of several days that ends past that edge", async () => {
    await openAsStaff(["2026-12-24T09:00Z", "2026-12-27T17:00Z"], "hold", [], EVENT_DATE);
    await waitFor(() => { expect(asked()).toEqual([14, 180]); });
    await settled();
    expect(asked()).toEqual([14, 180]);
  });

  it.each([
    ["four days after", ["2026-12-23T19:00Z", "2026-12-24T02:00Z"]],
    ["five days before", ["2026-12-14T19:00Z", "2026-12-15T02:00Z"]],
  ] as const)("a booking %s the event's date needs only the week", async (_when, span) => {
    await openAsStaff(span, "hold", [], EVENT_DATE);
    await settled();
    expect(asked()).toEqual([14]);
  });
});

describe("the client's ribbon of such a night", () => {
  // 10 May 2030, on summer time: 18:00 in Glasgow is 17:00Z.
  const OWN: Span = ["2030-05-10T17:00Z", "2030-05-10T22:00Z"];
  const busyAt = (startsAt: string, endsAt: string): Taken => ({ kind: "busy", at: [startsAt, endsAt] });
  const FROM_HALF_PAST_MIDNIGHT = busyAt("2030-05-10T23:30Z", "2030-05-11T02:30Z");

  it("a time booked from 00:30 is on the strip as \"Booked\" and no more, and 7pm to 2am is refused: no question, no request", async () => {
    await openAsClient(OWN, [FROM_HALF_PAST_MIDNIGHT]);
    expect(ghosts().map((ghost) => [ghost.textContent, ghost.title])).toEqual([["Booked", "Booked · 00:30 – 03:30"]]);
    expectPlace(ghosts()[0], 840, 102.857);
    type("7pm-2am");
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("That time is already booked in this room. Try another.");
    expect(proposeWindowMock).not.toHaveBeenCalled();
  });

  it("a time booked from 04:30, in the next venue day, refuses 7pm to 5am, and is not drawn", async () => {
    await openAsClient(OWN, [busyAt("2030-05-11T03:30Z", "2030-05-11T08:00Z")]);
    expect(ghosts()).toEqual([]);
    expect(stripHours(OWN)).toBeCloseTo(24, 6);
    type("7pm-5am");
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("already booked");
  });

  it("another event's provisional time in the small hours is shown as \"Held\" and stops nothing", async () => {
    await openAsClient(OWN, [{ kind: "held", at: FROM_HALF_PAST_MIDNIGHT.at }]);
    expect(ghosts().map((ghost) => ghost.textContent)).toEqual(["Held"]);
    type("7pm-2am");
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("Propose 19:00 – 02:00 to the office?");
  });

  it("it asks about this room and the venue days the bar can reach, and shows nothing of a booking past the strip", async () => {
    await openAsClient(OWN, [FROM_HALF_PAST_MIDNIGHT, busyAt("2030-05-11T11:00Z", "2030-05-11T15:00Z")]);
    const calls = getRoomDayMock.mock.calls.map((call: unknown[]) => call[1] as { spaceId: string; day: string });
    expect(calls.map((query) => query.day).sort()).toEqual(["2030-05-09", "2030-05-10", "2030-05-11"]);
    expect(new Set(calls.map((query) => query.spaceId))).toEqual(new Set([ROOM]));
    expect(ghosts()).toHaveLength(1);
    expect(screen.getByTestId("when-ribbon").outerHTML).not.toContain("12:00 – 16:00");
  });

  it("their own 7pm to 2am asks for the same three days", async () => {
    await openAsClient(["2030-05-10T18:00Z", "2030-05-11T01:00Z"], []);
    expect(getRoomDayMock.mock.calls.map((call: unknown[]) => (call[1] as { day: string }).day).sort()).toEqual(["2030-05-09", "2030-05-10", "2030-05-11"]);
    expect(stripHours(["2030-05-10T18:00Z", "2030-05-11T01:00Z"])).toBeCloseTo(28, 6);
  });

  it("a hire of three days is judged by what stands on its last, and asks for no day past the one after", async () => {
    // Held from 09:00 on the 10th to 17:00 on the 12th; another booking from 19:00 on the 12th.
    const ingot = await openAsClient(["2030-05-10T08:00Z", "2030-05-12T16:00Z"], [busyAt("2030-05-12T18:00Z", "2030-05-12T22:00Z")]);
    expect(getRoomDayMock.mock.calls.map((call: unknown[]) => (call[1] as { day: string }).day).sort()).toEqual(["2030-05-09", "2030-05-10", "2030-05-11", "2030-05-12", "2030-05-13"]);
    for (let step = 0; step < 8; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    expect(spoken()).toContain("11:00 – 19:00");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    expect(spoken()).toContain("Stopped at \"Booked\"");
  });

  it("New York's night before its clocks go back is 29 hours long, by New York's clock", async () => {
    // 31 October 2026, 19:00 to 23:00 there; another booking from 00:30 the next morning.
    const own: Span = ["2026-10-31T23:00Z", "2026-11-01T03:00Z"];
    await openAsClient(own, [busyAt("2026-11-01T04:30Z", "2026-11-01T06:30Z")], "America/New_York");
    expect(stripHours(own)).toBeCloseTo(29, 6);
    expectPlace(ghosts()[0], 24.5 * (960 / 29), 2 * (960 / 29));
    expect(labels().map(([label]) => label)).toEqual(["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00", "Sun", ""]);
  });

  describe("when the next day could not be read", () => {
    const UNREAD = "The room's bookings from 04:00 on Sat 11 May could not be read";

    it("the rest of the room's day still stands, and the ribbon says which hours it does not know", async () => {
      unreadable.add("2030-05-11");
      await openAsClient(OWN, [FROM_HALF_PAST_MIDNIGHT]);
      expect(ghosts().map((ghost) => ghost.textContent)).toEqual(["Booked"]);
      expect(screen.getByTestId("when-ribbon-say").textContent).toContain(UNREAD);
    });

    it("a time that runs into those hours is asked about with that said; one clear of them is not", async () => {
      unreadable.add("2030-05-11");
      await openAsClient(OWN, []);
      type("7pm-5am");
      expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("Propose 19:00 – 05:00 to the office?");
      expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain(UNREAD);
      type("7pm-11pm");
      expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("Propose 19:00 – 23:00 to the office?");
      expect(screen.getByTestId("when-ribbon-confirm").textContent).not.toContain(UNREAD);
    });

    it("\"Try again\" reads the room again, and once the day is read the sentence goes and the booking is in the way", async () => {
      unreadable.add("2030-05-11");
      await openAsClient(OWN, [busyAt("2030-05-11T03:30Z", "2030-05-11T08:00Z")]);
      const again = screen.getByRole("button", { name: "Try again" });
      unreadable.clear();
      fireEvent.click(again, { detail: 0 });
      await waitFor(() => { expect(screen.queryByText(UNREAD, { exact: false })).toBeNull(); });
      type("7pm-5am");
      expect(screen.getByRole("alert").textContent).toContain("already booked");
    });

    it("the ribbon rests, as before, when the bar's own day could not be read", async () => {
      unreadable.add("2030-05-10");
      showToClient(OWN, []);
      render(<MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><WhenRibbon /></MemoryRouter>);
      await waitFor(() => { expect(screen.getByTestId("when-ribbon").textContent).toContain("The room's day could not be reached"); });
      expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
    });
  });
});
