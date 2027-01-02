import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse, VenueRequest } from "@omnitwin/types";
import type { ReactElement } from "react";
import { DayBoardPage, DayBoardSlotRequestsContext } from "../DayBoardPage.js";
import { CHANGEOVER_REFRESH_MS } from "../DayBoardChangeover.js";
import { SLOT_SHEET_REFRESH_MS } from "../lib/use-slot-sheet.js";
import { DAY_BOARD_LEGEND, DAY_BOARD_RING_LEGEND, formatMinutes } from "../lib/day-board-state.js";
import { boardRange, formatWallTime, msToWallInput, wallInputToMs } from "../../diary/lib/board-time.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { __resetClockForTests, observeServerNow } from "../../../lib/clock-offset.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { CALENDAR_REUSE_MS, NEIGHBOUR_CALM_MS } from "../../diary/hooks/useCalendar.js";
import { SLOT_REQUESTS_UNAVAILABLE, SlotRequestsContext, type SlotRequestsApi, type WaitingStep } from "../../../components/requests/requests-context.js";
import { ApiError } from "../../../api/client.js";
import { ackEventDayOp, listPendingEventDayOps } from "../../../lib/event-day-offline-queue.js";
import { BOUNDARY_RETRY_MS, BOUNDARY_WAIT_MS } from "../lib/board-day.js";
import { forgetBoundaryHours, noteBoundaryHour } from "../lib/boundary-hours.js";
import { formatInlineDay } from "../../diary/lib/board-time.js";
import { turnsAsInABrowser } from "../../../test/react-turns.js";
import { marksOf, withoutMarks } from "./without-marks.js";

// ---------------------------------------------------------------------------
// Render contract for the Day Board page (goal 19 S3; the sentence first,
// T-753): the day's sentence as the headline, the next action with Take it,
// one line of counts that filter the rooms, a card per room whose slabs'
// VERB carries the meaning (the reduced-motion and colour-blind experience),
// All of today for every other slot, the panel of unclaimed requests, the
// stale band that stops every breath, the wall register, the legend, the
// quiet-house empty state, and the error/retry path — against a mocked
// calendar API. A tap on a slab opens the slot: its sheet, its event and its
// request region live there.
// ---------------------------------------------------------------------------

const { getCalendarMock, getVenueMock, liveUpdate, liveConnected, resolveLayoutsMock, getSummaryMock } = vi.hoisted(() => ({
  getCalendarMock: vi.fn<(venueId: string, from: string, to: string, signal?: AbortSignal) => Promise<CalendarResponse>>(),
  getVenueMock: vi.fn(), liveUpdate: { current: null as (() => void) | null },
  liveConnected: { current: true }, resolveLayoutsMock: vi.fn(), getSummaryMock: vi.fn(),
}));

vi.mock("../../../api/hallkeeper-summary.js", () => ({
  getSheetSummary: getSummaryMock,
}));

const settingsMock = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: () => settingsMock.get() as Promise<unknown>,
  updateOperatingSettings: () => Promise.reject(new Error("not in this test")),
}));

vi.mock("../../../api/diary.js", () => ({
  getCalendar: getCalendarMock,
}));
// The reading of the day after is proven by itself (DayBoardTomorrow): here only the day's own reads are counted, at whatever hour the suite runs.
vi.mock("../lib/tomorrow.js", () => ({ useTomorrow: () => null, tomorrowWords: () => "" }));

// The setup-sheet corridor resolves event-owned references over the network;
// the page contract under test is which STATE it paints, not the resolution.
vi.mock("../../../lib/event-linked-layouts.js", () => ({
  resolveEventLinkedLayouts: resolveLayoutsMock,
}));

// The venue keeps UK time; the device reading the board is somewhere else,
// whatever zone the machine running this suite happens to keep.
vi.mock("../../../components/hallkeeper/sheet-facts.js", async () => {
  const actual = await vi.importActual<typeof import("../../../components/hallkeeper/sheet-facts.js")>("../../../components/hallkeeper/sheet-facts.js");
  return { ...actual, deviceZone: () => "America/New_York" };
});

vi.mock("../../diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: (_enabled: boolean, onUpdate: () => void) => {
    liveUpdate.current = onUpdate;
    return { connected: liveConnected.current, presence: [] };
  },
}));

// The page wears the app shell; stub its Clerk/venue/notification edges the
// same way every other shell-wearing spec does.
vi.mock("@clerk/react", () => ({
  useClerk: () => ({ signOut: vi.fn() }),
}));
vi.mock("../../../api/spaces.js", () => ({
  getVenue: getVenueMock,
}));
// The calls and notes on what is open are proven by themselves (dashboard/notes): here, only what they are of.
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({
  NotesOn: ({ venueId, thing }: { readonly venueId: string; readonly thing: { readonly kind: string; readonly id: string } }) =>
    <p data-testid="notes-on">{`${venueId} ${thing.kind} ${thing.id}`}</p>,
}));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({
  NotificationCenter: () => null,
}));
// The shell reads the unread count for the nav chip; this suite does not
// exercise notifications, so the edge is stubbed like the rest of them.
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
  acknowledgeEventPlanChange: (eventId: string, input: { changeId: string }) => floor.acknowledge(eventId, input),
}));
// What changed since the floor last looked: the board's one read, and the
// acknowledgement, fed per case.
type BoardDayWindow = { readonly fromMs: number; readonly toMs: number } | null | undefined;
const floor = vi.hoisted(() => ({
  awaiting: vi.fn<(eventIds: readonly string[], day?: BoardDayWindow) => Promise<unknown[]>>(() => Promise.resolve([])),
  acknowledge: vi.fn<(eventId: string, input: { changeId: string }) => Promise<unknown>>(() => Promise.resolve({})),
}));
vi.mock("../../../api/event-day-ops.js", () => ({ getOpenUrgentIssues: () => Promise.resolve([]) }));
vi.mock("../../../api/plan-changes.js", () => ({
  getAwaitingAcknowledgement: (eventIds: readonly string[], day?: BoardDayWindow) => floor.awaiting(eventIds, day),
}));
// What moves at a changeover, fed per case.
const changeoverMock = vi.hoisted(() => vi.fn<(input: { from: string; to: string; fromEvent?: string | null; toEvent?: string | null }) => Promise<unknown>>());
vi.mock("../../../api/changeover.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/changeover.js")>(),
  getChangeover: (input: { from: string; to: string; fromEvent?: string | null; toEvent?: string | null }) => changeoverMock(input),
}));
// Who comes to the building for each booking: none unless a case feeds them.
const arrivalsApi = vi.hoisted(() => ({
  list: vi.fn<(venueId: string, fromMs: number, toMs: number) => Promise<unknown[]>>(() => Promise.resolve([])),
  listBooking: vi.fn<(venueId: string, bookingId: string) => Promise<unknown>>(() => Promise.resolve({ booking: null, arrivals: [] })),
  step: vi.fn<(venueId: string, id: string, step: string) => Promise<unknown>>(),
  undo: vi.fn<(venueId: string, id: string, step: string) => Promise<unknown>>(),
  create: vi.fn<(venueId: string, body: Record<string, unknown>, idempotencyKey: string) => Promise<unknown>>(),
}));
vi.mock("../../../api/supplier-arrivals.js", () => ({
  listSupplierArrivals: (venueId: string, fromMs: number, toMs: number) => arrivalsApi.list(venueId, fromMs, toMs),
  listBookingSupplierArrivals: (venueId: string, bookingId: string) => arrivalsApi.listBooking(venueId, bookingId),
  recordSupplierArrivalStep: (venueId: string, id: string, step: string) => arrivalsApi.step(venueId, id, step),
  createSupplierArrival: (venueId: string, body: Record<string, unknown>, idempotencyKey: string) => arrivalsApi.create(venueId, body, idempotencyKey),
  updateSupplierArrival: () => Promise.reject(new Error("not in this test")),
  removeSupplierArrival: () => Promise.reject(new Error("not in this test")),
  undoSupplierArrivalStep: (venueId: string, id: string, step: string) => arrivalsApi.undo(venueId, id, step),
}));
// The building's own checks: none unless a case feeds them.
const checksApi = vi.hoisted(() => ({
  get: vi.fn<(venueId: string, day: string) => Promise<unknown>>(),
  mark: vi.fn<(venueId: string, checkId: string, day: string) => Promise<unknown>>(),
}));
vi.mock("../../../api/building-checks.js", () => ({
  getBuildingChecks: (venueId: string, day: string) => checksApi.get(venueId, day),
  markBuildingCheck: (venueId: string, checkId: string, day: string) => checksApi.mark(venueId, checkId, day),
  unmarkBuildingCheck: () => Promise.reject(new Error("not in this test")),
  replaceBuildingChecks: () => Promise.reject(new Error("not in this test")),
}));
// The night: nothing happened on any, and nobody writes on one.
vi.mock("../../../api/night-close.js", async () => (await import("../../../test/quiet-nights.js")).quietNights());
// Who is on setup for each turn-round, from the published rota: a week with
// no setup planned unless a case feeds one.
const rotaMock = vi.hoisted(() => vi.fn<(venueId: string, start: string | null) => Promise<unknown>>());
vi.mock("../../../api/rota.js", () => ({
  getRotaFloorWeek: (venueId: string, start: string | null) => rotaMock(venueId, start),
}));
// The board reads what its rooms were seen doing and listens for new facts
// (goal 19 S5); this suite stubs both edges, feeds facts per case, and sends
// the live word that one landed to whoever listens.
type LiveFact = { readonly kind: "observation"; readonly venueId: string; readonly bookingId: string };
const seen = vi.hoisted(() => ({
  list: vi.fn<() => Promise<unknown[]>>(() => Promise.resolve([])),
  record: vi.fn<(venueId: string, input: unknown) => Promise<unknown>>(),
  listeners: new Set<(event: LiveFact) => void>(),
}));
vi.mock("../../../api/observations.js", () => ({
  listVenueObservations: () => seen.list(),
  recordVenueObservation: (venueId: string, input: unknown) => seen.record(venueId, input),
}));
vi.mock("../../../lib/requests-live.js", () => ({
  subscribeRequestsLive: (listener: (event: LiveFact) => void) => {
    seen.listeners.add(listener);
    return () => { seen.listeners.delete(listener); };
  },
  listensForFloorRequests: () => true,
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const EVENT_ID = "00000000-0000-4000-8000-0000000000e1";
const CONFIG_ID = "00000000-0000-4000-8000-0000000000c1";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";

function calendarFixture(entries: CalendarResponse["entries"]): CalendarResponse {
  return {
    venueId: VENUE,
    range: {
      from: new Date(Date.now() - 12 * 3_600_000).toISOString(),
      to: new Date(Date.now() + 12 * 3_600_000).toISOString(),
    },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries,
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

const JAMIE = "00000000-0000-4000-8000-0000000000f1";

/** A published rota week: Jamie on the venue's team, and these shifts. */
function rotaWeek(start: string, shifts: readonly Record<string, unknown>[]): unknown {
  return {
    venueId: VENUE, timeZone: "Europe/London", weekStart: start, from: new Date().toISOString(), to: new Date().toISOString(), access: "read",
    people: [{ id: JAMIE, displayName: "Jamie", employmentType: "casual", skills: ["setup"], isActive: true, hasAccount: true }],
    records: [], unavailability: [], rooms: [], accounts: [],
    shifts: shifts.map((shift, index) => ({
      id: `00000000-0000-4000-8000-00000000050${String(index)}`, venueId: VENUE, staffMemberId: JAMIE, role: "setup",
      breakMinutes: 0, eventId: null, eventName: null, spaceId: GRAND_HALL, spaceName: "Grand Hall", note: null, status: "published",
      revision: 1, publishedAt: null, cancelledAt: null, cancellationNoticeHours: null, updatedAt: new Date().toISOString(),
      updatedByName: null, issues: [], ...shift,
    })),
  };
}

function liveBooking(): CalendarResponse["entries"][number] {
  return {
    entryType: "booking",
    id: "00000000-0000-4000-8000-0000000000b1",
    spaceId: GRAND_HALL,
    kind: "ink",
    status: "active",
    state: "ink",
    title: "Chamber dinner",
    eventType: "dinner",
    startsAt: new Date(Date.now() - 30 * 60_000).toISOString(),
    endsAt: new Date(Date.now() + 90 * 60_000).toISOString(),
    rank: null,
    jointFlag: false,
    decisionAt: null,
    ownerUserId: null,
    nextAction: null,
    nextActionDueAt: null,
    eventId: null,
    seriesId: null,
  } as CalendarResponse["entries"][number];
}

function bookingWithEvent(): CalendarResponse["entries"][number] {
  return { ...liveBooking(), eventId: EVENT_ID } as CalendarResponse["entries"][number];
}

function renderBoard(): void {
  render(
    <MemoryRouter initialEntries={["/hallkeeper/today"]}>
      <DayBoardPage />
    </MemoryRouter>,
  );
}

/** What the dinner's room was seen doing `minutesAgo`, as the server lists it. */
function dinnerSeen(kind: "doors-open" | "live" | "done", minutesAgo: number): Record<string, unknown> {
  const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  return {
    id: `00000000-0000-4000-8000-00000000f1${String(minutesAgo).padStart(2, "0")}`,
    venueId: VENUE,
    bookingId: liveBooking().id,
    spaceId: GRAND_HALL,
    kind,
    observedAt: at,
    recordedAt: at,
    actorUserId: null,
    actorName: "Morag",
    actorRole: "hallkeeper",
    idempotencyKey: `00000000-0000-4000-8000-00000000f2${String(minutesAgo).padStart(2, "0")}`,
  };
}

/** The live word that something was recorded about the dinner's room. */
function sayDinnerSeen(): void {
  act(() => { for (const listener of [...seen.listeners]) listener({ kind: "observation", venueId: VENUE, bookingId: liveBooking().id }); });
}

/** The words above the rooms once what was recorded there could not be read again. */
const ROOMS_AS_READ = /^What other people recorded in the rooms is as read at \d{2}:\d{2}; it could not be read since\. The board tries again every 30 seconds\.$/u;

/** A tap on the slab named for `title` opens the slot. */
async function openSlot(title: string): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${title},`, "u") }));
}

/** Unfolds a room's All of today, where every slot but what the room is
 *  doing waits one tap away. */
function openAllOfToday(room: string): void {
  fireEvent.click(within(screen.getByRole("region", { name: room })).getByRole("button", { name: /^All of today/u }));
}

/** The requests lane as the provider gives it, ready, with `requests`. */
function requestsLane(requests: readonly VenueRequest[], overrides: Partial<SlotRequestsApi> = {}): SlotRequestsApi {
  return { ...SLOT_REQUESTS_UNAVAILABLE, status: "ready", requests, ...overrides };
}

/** The board inside a requests lane. */
function renderWithRequests(lane: SlotRequestsApi, path = "/hallkeeper/today"): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SlotRequestsContext.Provider value={lane}>
        <DayBoardPage />
      </SlotRequestsContext.Provider>
    </MemoryRouter>,
  );
}

/** An open request against the dinner, nobody's yet. */
function venueRequest(overrides: Partial<VenueRequest> = {}): VenueRequest {
  const now = new Date().toISOString();
  return {
    id: "00000000-0000-4000-8000-0000000000d1",
    venueId: VENUE,
    bookingId: "00000000-0000-4000-8000-0000000000b1",
    eventId: null,
    roomId: GRAND_HALL,
    roomName: "Grand Hall",
    kind: "chairs",
    quantity: 10,
    urgency: "soon",
    detail: null,
    requestedByUserId: "00000000-0000-4000-8000-0000000000fe",
    requestedByName: "Morag",
    requestedByRole: "hallkeeper",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"],
    ownerUserId: null,
    ownerName: null,
    state: "sent",
    outcome: null,
    outcomeNote: null,
    escalationDueAt: null,
    escalatedAt: null,
    acknowledgedAt: null,
    acceptedAt: null,
    resolvedAt: null,
    threadId: null,
    handoverToUserId: null,
    handoverToName: null,
    handedOverAt: null,
    underwayAt: null,
    reopenedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

interface DayRead { readonly from: string; readonly to: string }

/** The day `offset` days from today as the board asks for it: from the
 *  venue's midnight to the next, the day holding noon of that date. Worked
 *  out here from the date, not by stepping a range, so a read ahead that
 *  lands on another day's midnights would not match it. */
function dayRange(offset: number, timeZone = "Europe/London"): DayRead {
  const today = msToWallInput(Date.now(), timeZone).slice(0, 10);
  const date = new Date(Date.parse(`${today}T12:00:00.000Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const noon = wallInputToMs(`${date}T12:00`, timeZone);
  if (noon === null) throw new Error(`No noon on ${date}`);
  const range = boardRange(noon, "day", timeZone);
  return { from: new Date(range.fromMs).toISOString(), to: new Date(range.toMs).toISOString() };
}

/** How many times the board has asked for `day`. */
function readsOf(day: DayRead): number {
  return getCalendarMock.mock.calls.filter(([, from, to]) => from === day.from && to === day.to).length;
}

/** Today's reads answer from `queue` in turn, then with `fallback`; the days
 *  either side, read ahead, answer with a quiet day. */
function serveToday(fallback: CalendarResponse, queue: Promise<CalendarResponse>[] = []): void {
  const today = dayRange(0);
  getCalendarMock.mockImplementation((_venueId, from) =>
    from === today.from ? queue.shift() ?? Promise.resolve(fallback) : Promise.resolve(calendarFixture([])));
}

/** Holds the clock at 14:00 today on the venue's clock, so a case that places
 *  things around "now" never crosses midnight onto another board's day. */
function atMidday(): void {
  const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
  vi.useFakeTimers({ toFake: ["Date"], now: wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now() });
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: Error) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const promise = new Promise<T>((settle, fail) => { resolve = settle; reject = fail; });
  return { promise, resolve, reject };
}

/**
 * Has React's scheduler yield to the host after every task, as it does on a
 * busy machine when a task overruns its 5 ms slice: its slice is a browser's
 * again (test/react-turns.ts), and each read of its clock,
 * performance.now, runs 6 ms on. A passive effect then waits for a later
 * macrotask, so whatever looks at the page as soon as a commit lands sees only
 * what the commit itself did. The clock counts on from one reading and never
 * calls the one it replaces, so it holds under another spy on it too. Returns
 * the undo.
 */
function schedulerYieldingEveryTask(): () => void {
  let now = performance.now();
  const turnsAsBefore = turnsAsInABrowser();
  const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 6));
  return () => { clock.mockRestore(); turnsAsBefore(); };
}

beforeEach(() => {
  // A device that has never shown this board: it keeps the venue's boundary hour from one page to the next.
  window.localStorage.clear();
  getVenueMock.mockReset();
  getVenueMock.mockResolvedValue({ id: "venue-1", name: "Trades Hall" });
  getCalendarMock.mockReset();
  settingsMock.get.mockReset();
  settingsMock.get.mockResolvedValue(null);
  seen.list.mockReset();
  seen.list.mockResolvedValue([]);
  seen.record.mockReset();
  seen.listeners.clear();
  floor.awaiting.mockReset();
  floor.awaiting.mockResolvedValue([]);
  floor.acknowledge.mockReset();
  floor.acknowledge.mockResolvedValue({});
  changeoverMock.mockReset();
  checksApi.get.mockReset();
  checksApi.get.mockImplementation((_venueId, day) => Promise.resolve({ day, opening: [], lockup: [] }));
  checksApi.mark.mockReset();
  arrivalsApi.list.mockReset();
  arrivalsApi.list.mockResolvedValue([]);
  arrivalsApi.listBooking.mockReset();
  arrivalsApi.listBooking.mockResolvedValue({ booking: null, arrivals: [] });
  arrivalsApi.step.mockReset();
  arrivalsApi.undo.mockReset();
  arrivalsApi.undo.mockRejectedValue(new Error("not in this test"));
  arrivalsApi.create.mockReset();
  arrivalsApi.create.mockRejectedValue(new Error("not in this test"));
  rotaMock.mockReset();
  rotaMock.mockImplementation((_venueId, start) => Promise.resolve(rotaWeek(start ?? "", [])));
  resolveLayoutsMock.mockReset();
  // A summary that never arrives shows no line, which other cases expect.
  getSummaryMock.mockReset();
  getSummaryMock.mockReturnValue(new Promise(() => undefined));
  resolveLayoutsMock.mockResolvedValue({ eventName: "Chamber dinner", roomName: "Grand Hall", layouts: [], unavailableCount: 0 });
  liveUpdate.current = null;
  liveConnected.current = true;
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000ff",
    email: "keeper@example.test",
    role: "hallkeeper",
    platformRole: "none",
    venueId: VENUE,
    name: "Elaine",
  });
  // These cases' venue keeps midnight, and their boards begin with that, as one does whose link has been pressed before.
  noteBoundaryHour(VENUE, 0);
});

afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  useAuthStore.getState().logout();
  // The offline queue is a module singleton: a tap one case could not send
  // must not stand on the next case's board.
  await Promise.all((await listPendingEventDayOps()).map((op) => ackEventDayOp(op.queueKey)));
});

describe("DayBoardPage", () => {
  it("tells an account not connected to a venue so, without starting a calendar request", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    useAuthStore.getState().setUser({ ...user, venueId: null });
    renderBoard();
    expect(screen.getByRole("heading", { level: 1, name: "The Day Board" })).toBeTruthy();
    expect(screen.getByText("Your account is not connected to a venue yet, so there are no bookings to show.")).toBeTruthy();
    // Nothing is reconnecting, and there is no day to step through.
    expect(screen.queryByText(/reconnecting/iu)).toBeNull();
    expect(screen.queryByRole("button", { name: "Previous day" })).toBeNull();
    expect(screen.queryByText("Loading the day’s bookings…")).toBeNull();
    await act(async () => { await Promise.resolve(); });
    expect(getCalendarMock).not.toHaveBeenCalled();
  });

  it("keeps its own line for a platform admin with no venue, and says nothing of reconnecting", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    liveConnected.current = false;
    useAuthStore.getState().setUser({ ...user, role: "admin", platformRole: "admin", venueId: null });
    renderBoard();
    expect(screen.getByText(/No venue is linked to this account/u)).toBeTruthy();
    expect(screen.queryByText(/reconnecting/iu)).toBeNull();
    expect(screen.queryByTestId("venue-not-connected")).toBeNull();
    await act(async () => { await Promise.resolve(); });
    expect(getCalendarMock).not.toHaveBeenCalled();
  });

  it("says nothing of a lost line to an account with no venue, however long it is open", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    try {
      const user = useAuthStore.getState().user;
      if (user === null) throw new Error("Expected test user");
      liveConnected.current = false;
      useAuthStore.getState().setUser({ ...user, role: "admin", platformRole: "admin", venueId: null });
      renderBoard();
      await act(async () => { await vi.advanceTimersByTimeAsync(125_000); });
      expect(screen.getByText(/No venue is linked to this account/u)).toBeTruthy();
      expect(screen.queryByText(/^Offline since/u)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["resolve", "reject"] as const)("keeps the board visible during a refresh until it %ss", async (settlement) => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    let resolveRefresh: ((value: CalendarResponse) => void) | undefined;
    let rejectRefresh: ((reason: Error) => void) | undefined;
    const response = new Promise<CalendarResponse>((resolve, reject) => { resolveRefresh = resolve; rejectRefresh = reject; });
    getCalendarMock.mockReturnValue(response);
    act(() => { liveUpdate.current?.(); });
    const activity = await screen.findByText("Refreshing the day’s bookings…");
    expect(activity.closest("[role='status']")?.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    await act(async () => {
      if (settlement === "resolve") resolveRefresh?.(calendarFixture([liveBooking()]));
      else rejectRefresh?.(new Error("Offline"));
      await response.catch(() => undefined);
    });
    expect(screen.queryByText("Refreshing the day’s bookings…")).toBeNull();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    if (settlement === "reject") {
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      // The day stays, and the notice says the refresh did not land.
      expect(screen.getByText(/^Couldn’t refresh at \d\d:\d\d\./u)).toBeTruthy();
    }
  });

  it("shows a retry of a failed refresh on the button alone, and keeps the board and from when it is", async () => {
    const queue: Promise<CalendarResponse>[] = [];
    serveToday(calendarFixture([liveBooking()]), queue);
    renderBoard();
    await screen.findByText("Chamber dinner");
    let rejectRefresh: ((reason: Error) => void) | undefined;
    let resolveRetry: ((value: CalendarResponse) => void) | undefined;
    const refresh = new Promise<CalendarResponse>((_resolve, reject) => { rejectRefresh = reject; });
    const retry = new Promise<CalendarResponse>((resolve) => { resolveRetry = resolve; });
    queue.push(refresh, retry);

    act(() => { liveUpdate.current?.(); });
    await screen.findByText("Refreshing the day’s bookings…");
    await act(async () => { rejectRefresh?.(new Error("Offline")); await refresh.catch(() => undefined); });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(readsOf(dayRange(0))).toBe(3); });

    // The board asks again each minute: a line whose words went and came with each of them would never be still.
    expect(screen.getByRole("button", { name: "Try again" }).querySelector("[data-activity-indicator]")).not.toBeNull();
    const line = document.querySelector(".dayboard-status");
    expect(line?.querySelector("[data-activity-indicator]")).toBeNull();
    expect(line?.textContent).toMatch(/^Updated \d\d:\d\d$/u);
    expect(screen.queryByText("Loading the day’s bookings…")).toBeNull();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();

    await act(async () => { resolveRetry?.(calendarFixture([liveBooking()])); await retry; });
    expect(screen.queryByText("Refreshing the day’s bookings…")).toBeNull();
    expect(screen.queryByText("Loading the day’s bookings…")).toBeNull();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
  });

  it("answers Try again where it was pressed: the notice stays, at work, with the keyboard, which goes to the day once it is read", async () => {
    const queue: Promise<CalendarResponse>[] = [];
    serveToday(calendarFixture([liveBooking()]), queue);
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    await screen.findByText("Chamber dinner");
    // Each answer fails once it has been asked for: made to fail in advance, nobody would be there to take it.
    const refresh = deferred<CalendarResponse>();
    const retry = deferred<CalendarResponse>();
    queue.push(refresh.promise, retry.promise);
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(readsOf(dayRange(0))).toBe(2); });
    refresh.reject(new Error("Offline"));
    const words = await screen.findByText(/^Couldn’t refresh at \d\d:\d\d\./u);
    const again = screen.getByRole("button", { name: "Try again" });
    expect(again.getAttribute("aria-busy")).toBe("false");

    again.focus();
    fireEvent.click(again);
    await waitFor(() => { expect(readsOf(dayRange(0))).toBe(3); });
    // The day is no fresher for being asked for: it still says from when it is.
    expect(words.isConnected).toBe(true);
    expect(again.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(again);
    expect(container.querySelector(".dayboard-status")?.textContent).toMatch(/^Updated \d\d:\d\d$/u);
    // A second press asks for nothing more.
    fireEvent.click(again);
    expect(readsOf(dayRange(0))).toBe(3);

    // It was pressed at the foot of the screen, wherever on the board somebody had got to: the page is not taken to the top.
    const focused = vi.spyOn(HTMLElement.prototype, "focus");
    await act(async () => { retry.resolve(calendarFixture([liveBooking()])); await retry.promise; });
    expect(screen.queryByText(/^Couldn’t refresh/u)).toBeNull();
    expect(again.isConnected).toBe(false);
    expect(document.activeElement).toBe(container.querySelector(".dayboard-summary"));
    expect(focused.mock.calls).toEqual([[{ preventScroll: true }]]);
    focused.mockRestore();
  });

  it("asks again each minute for a day whose refresh failed, while somebody can see it, and says so", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], now: Date.now() });
    const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      const settle = async (): Promise<void> => { for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); }); };
      const queue: Promise<CalendarResponse>[] = [];
      serveToday(calendarFixture([liveBooking()]), queue);
      renderBoard();
      await settle();
      const reads = readsOf(dayRange(0));
      const first = deferred<CalendarResponse>();
      const second = deferred<CalendarResponse>();
      queue.push(first.promise, second.promise);
      act(() => { liveUpdate.current?.(); });
      await settle();
      expect(readsOf(dayRange(0))).toBe(reads + 1);
      first.reject(new Error("Offline"));
      await settle();
      expect(screen.getByText(/^Couldn’t refresh at \d\d:\d\d\. .*The board tries again each minute\.$/u)).toBeTruthy();

      // A minute on it asks, and fails again.
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(readsOf(dayRange(0))).toBe(reads + 2);
      second.reject(new Error("Offline"));
      await settle();
      expect(screen.getByText(/^Couldn’t refresh at/u)).toBeTruthy();

      // On a screen nobody sees it waits; the moment somebody looks, it asks, and the day is there.
      seen.mockReturnValue("hidden");
      await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
      expect(readsOf(dayRange(0))).toBe(reads + 2);
      seen.mockReturnValue("visible");
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      await settle();
      expect(readsOf(dayRange(0))).toBe(reads + 3);
      expect(screen.queryByText(/^Couldn’t refresh/u)).toBeNull();

      // Read, it is not asked for any more than before.
      await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
      expect(readsOf(dayRange(0))).toBe(reads + 3);
    } finally {
      seen.mockRestore();
      vi.useRealTimers();
    }
  });

  describe("a day asked for again each minute", () => {
    const words = (): string => document.querySelector(".dayboard-foot [role='status']")?.textContent ?? "";
    const settle = async (): Promise<void> => { for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); }); };
    const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    const tryAgain = (): HTMLElement => screen.getByRole("button", { name: "Try again" });
    let asked: ReturnType<typeof deferred<CalendarResponse>>[] = [];

    /** Today's reads are answered by the case, one after another. */
    beforeEach(() => {
      const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], now: wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now() });
      asked = [];
      const shown = dayRange(0);
      getCalendarMock.mockImplementation((_venueId, from) => {
        if (from !== shown.from) return Promise.resolve(calendarFixture([]));
        const read = deferred<CalendarResponse>();
        asked.push(read);
        return read.promise;
      });
    });

    afterEach(() => { cleanup(); vi.useRealTimers(); });

    const lands = async (): Promise<void> => { asked.at(-1)?.resolve(calendarFixture([liveBooking()])); await settle(); };
    const fails = async (): Promise<void> => { asked.at(-1)?.reject(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")); await settle(); };

    it("says the same while the board tries by itself, and answers whoever pressed with when that try failed", async () => {
      renderBoard();
      await settle();
      await lands();
      await pass(60_000);
      act(() => { liveUpdate.current?.(); });
      await settle();
      await fails();
      const first = "Couldn’t refresh at 14:01. Showing the day as read at 14:00. The board tries again each minute.";
      expect(words()).toBe(first);
      // The board's own try, a minute on, fails as well: a screen reader is told nothing new.
      await pass(60_000);
      expect(asked).toHaveLength(3);
      expect(words()).toBe(first);
      await fails();
      expect(words()).toBe(first);
      // Pressed while the next one is on its way, the press is for that read, not for another.
      await pass(60_000);
      expect(asked).toHaveLength(4);
      expect(tryAgain().getAttribute("aria-busy")).toBe("true");
      fireEvent.click(tryAgain());
      await settle();
      expect(asked).toHaveLength(4);
      await fails();
      expect(words()).toContain("Couldn’t refresh at 14:03.");
      // And pressed while nothing is, it asks at once.
      await pass(20_000);
      fireEvent.click(tryAgain());
      await settle();
      expect(asked).toHaveLength(5);
      await lands();
      expect(words()).toBe("");
      expect(document.activeElement).toBe(document.body);
    });

    it.each([
      ["the office's board", "/hallkeeper/today"],
      ["the wall", "/hallkeeper/today?register=wall"],
    ])("keeps why a day could not be read at all, with Try again under it, on %s, until it is", async (_where, path) => {
      render(<MemoryRouter initialEntries={[path]}><DayBoardPage /></MemoryRouter>);
      await settle();
      expect(screen.getByText("Loading the day’s bookings…")).toBeTruthy();
      await fails();
      const alert = screen.getByRole("alert");
      const button = within(alert).getByRole("button", { name: "Try again" });
      expect(alert.querySelector("p")?.textContent).toBe("Network error — check your connection");
      expect(screen.queryByText("Loading the day’s bookings…")).toBeNull();
      // Nobody presses anything on the wall: it asks by itself, and what is said stands where it is.
      await pass(60_000);
      expect(asked).toHaveLength(2);
      expect(alert.isConnected).toBe(true);
      expect(button.getAttribute("aria-busy")).toBe("true");
      expect(screen.queryByText("Loading the day’s bookings…")).toBeNull();
      // A press then does not begin the read again: on a slow line it would never end.
      button.focus();
      fireEvent.click(button);
      await settle();
      expect(asked).toHaveLength(2);
      await fails();
      // Answered after the button, which stays where it was pressed.
      expect([...alert.children].map((part) => part.textContent)).toEqual(["Network error — check your connection", "Try again", "Tried again at 14:01."]);
      expect(document.activeElement).toBe(button);
      await pass(60_000);
      await lands();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByText("Chamber dinner")).toBeTruthy();
      expect(document.activeElement?.classList.contains("dayboard-summary")).toBe(true);
    });
  });

  it.each([
    ["the office's board", "/hallkeeper/today"],
    ["the wall", "/hallkeeper/today?register=wall"],
  ])("says once, on %s, what could not be read, however much it is", async (_where, path) => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockRejectedValue(new Error("502"));
    const { container } = render(
      <MemoryRouter initialEntries={[path]}>
        <SlotRequestsContext.Provider value={requestsLane([], { status: "error", asReadAtMs: null })}><DayBoardPage /></SlotRequestsContext.Provider>
      </MemoryRouter>,
    );
    await screen.findByText("Chamber dinner");
    const notice = await screen.findByText("Couldn’t read the changes or the requests, so they are not shown. The board keeps trying.");
    expect(container.querySelectorAll(".dayboard-notice, .dayboard-stale")).toHaveLength(1);
    const foot = container.querySelector(".dayboard-foot");
    if (path.endsWith("wall")) {
      // Above the rooms, as everything on the wall that is not a room.
      expect(foot).toBeNull();
      expect(notice.compareDocumentPosition(container.querySelector(".dayboard-rooms") as Element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      return;
    }
    // At the foot of the screen, and first in the page: nothing of the day stands under it to be pushed.
    expect(foot?.contains(notice)).toBe(true);
    expect(foot?.nextElementSibling?.classList.contains("dayboard-desk")).toBe(true);
    // All of it is asked for with the one press.
    const asked = floor.awaiting.mock.calls.length;
    const days = readsOf(dayRange(0));
    fireEvent.click(within(foot as HTMLElement).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(floor.awaiting.mock.calls.length).toBeGreaterThan(asked); });
    expect(readsOf(dayRange(0))).toBe(days + 1);
  });

  it("keeps the notice's place in the page before it has anything to say, so that its words are heard when they come", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    await screen.findByText("Chamber dinner");
    const place = container.querySelector(".dayboard-foot [role='status']");
    expect(place?.textContent).toBe("");
    expect(container.querySelector(".dayboard-foot button")).toBeNull();
    getCalendarMock.mockRejectedValue(new Error("Offline"));
    act(() => { liveUpdate.current?.(); });
    await screen.findByText(/^Couldn’t refresh at/u);
    expect(container.querySelector(".dayboard-foot [role='status']")).toBe(place);
    expect(place?.textContent).toMatch(/^Couldn’t refresh at/u);
  });

  it("does not let a superseded refresh retire the current request's activity", async () => {
    const queue: Promise<CalendarResponse>[] = [];
    serveToday(calendarFixture([liveBooking()]), queue);
    renderBoard();
    await screen.findByText("Chamber dinner");
    let resolveFirst: ((value: CalendarResponse) => void) | undefined;
    let resolveSecond: ((value: CalendarResponse) => void) | undefined;
    const first = new Promise<CalendarResponse>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<CalendarResponse>((resolve) => { resolveSecond = resolve; });
    queue.push(first, second);
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(readsOf(dayRange(0))).toBe(2); });
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(readsOf(dayRange(0))).toBe(3); });
    await act(async () => { resolveFirst?.(calendarFixture([])); await first; });
    expect(screen.getByText("Refreshing the day’s bookings…")).toBeTruthy();
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    await act(async () => { resolveSecond?.(calendarFixture([liveBooking()])); await second; });
    expect(screen.queryByText("Refreshing the day’s bookings…")).toBeNull();
  });
  it("draws a lane for each room in use, with slabs whose verb carries the meaning, and names the free rooms on one line", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Grand Hall" })).toBeTruthy();
    });
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    // The verb is the colour-blind contract: icon, words and tone together (D3).
    expect(screen.getByText(/^LIVE · \d+ min elapsed$/u)).toBeTruthy();
    const slab = screen.getByRole("button", { name: /^Chamber dinner,/u });
    expect(slab.getAttribute("data-state")).toBe("live");
    expect(slab.getAttribute("data-motion")).toBe("live-breath");
    // A room with nothing on is a name in a line, not a lane to scroll past.
    expect(screen.queryByRole("region", { name: "Saloon" })).toBeNull();
    expect(container.querySelector(".dayboard-free")?.textContent).toBe("Also free today: Saloon.");
  });

  it("gives each room a card: its photograph, what it is doing now, the function, why it is at risk and what comes then", async () => {
    getVenueMock.mockResolvedValue({ id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow" });
    const house = [{ spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true }];
    const day = calendarFixture([
      { ...liveBooking(), guestCount: 120 } as CalendarResponse["entries"][number],
      bookingAt("00000000-0000-4000-8000-0000000000c2", GRAND_HALL, "Ceilidh", 3 * 60, 5 * 60),
      bookingAt("00000000-0000-4000-8000-0000000000c3", GRAND_HALL, "Late bar", 5 * 60 + 5, 7 * 60),
    ]);
    getCalendarMock.mockResolvedValue({
      ...day,
      turnaroundRules: house,
      conflicts: { ...day.conflicts, conflicts: [{
        id: "x", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL,
        entryIds: ["00000000-0000-4000-8000-0000000000c2", "00000000-0000-4000-8000-0000000000c3"],
        explanation: "5 minutes between events; this changeover needs 60.",
      }] },
    } as CalendarResponse);
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    const room = await screen.findByRole("region", { name: "Grand Hall" });
    // The room pictured empty, from the venue's own panoramas.
    await waitFor(() => { expect(room.querySelector("img")?.getAttribute("src")).toBe("/images/rooms/day-board/grand-hall-768.webp"); });
    expect(within(room).getByRole("heading", { name: "Grand Hall" })).toBeTruthy();
    // The now line: the state's dot and its words, before the function.
    const slab = within(room).getByRole("button", { name: /^Chamber dinner,/u });
    const now = slab.querySelector(".dayboard-verb");
    expect(now?.querySelector(".dayboard-dot")).not.toBeNull();
    expect(now?.textContent).toMatch(/^LIVE · \d+\u00a0min elapsed$/u);
    expect(slab.querySelector(".dayboard-slab-time")?.textContent).toMatch(/^\d\d:\d\d – \d\d:\d\d · 120 guests$/u);
    expect(now !== null && slab.querySelector(".dayboard-slab-title") !== null
      && (now.compareDocumentPosition(slab.querySelector(".dayboard-slab-title") as Node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    // The function line keeps its name: the title first, then everything it shows.
    expect(slab.getAttribute("aria-label")).toMatch(/^Chamber dinner, \d\d:\d\d – \d\d:\d\d · 120 guests, LIVE · \d+\u00a0min elapsed$/u);
    // Why the room is at risk, though what is at risk comes later, then what comes next.
    // (The folded line of the late bar says it too, on its own slot.)
    expect(room.querySelector(".dayboard-room-why")?.textContent).toBe("5 minutes between events; this changeover needs 60.");
    expect(room.querySelector(".dayboard-room-why")?.closest(".dayboard-slab")).toBeNull();
    expect(within(room).getByText(/^then \d\d:\d\d · Ceilidh$/u).parentElement?.className).toBe("dayboard-then");
    // The late bar is held at risk with it, under All of today, which says so.
    expect(within(room).getByRole("button", { name: "All of today, 1 at risk" })).toBeTruthy();
    // No bar, no count of bookings, no request ring on a card.
    expect(room.querySelector(".dayboard-bar, .dayboard-ring, .dayboard-room-count")).toBeNull();
    expect(within(room).queryByText(/bookings?$/u)).toBeNull();
    // Every breathing slab declares the epoch phase it sampled when its breath began.
    expect(container.querySelector<HTMLElement>(".dayboard-slab")?.style.getPropertyValue("--lt-epoch-phase-ms")).toMatch(/^\d+$/u);
  });

  it("keeps every slot of a room one tap away under All of today, and opens each from there", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      bookingAt("00000000-0000-4000-8000-0000000000c1", GRAND_HALL, "Breakfast", -6 * 60, -5 * 60),
      liveBooking(),
      bookingAt("00000000-0000-4000-8000-0000000000c2", GRAND_HALL, "Ceilidh", 3 * 60, 5 * 60),
      bookingAt("00000000-0000-4000-8000-0000000000c3", GRAND_HALL, "Late bar", 5 * 60 + 30, 7 * 60),
    ]));
    renderBoard();
    const room = await screen.findByRole("region", { name: "Grand Hall" });
    // Folded: only what the room is doing is a button.
    const fold = within(room).getByRole("button", { name: "All of today" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(within(room).getAllByRole("button").filter((button) => button.classList.contains("dayboard-slab")).map((button) => button.getAttribute("data-booking")))
      .toEqual(["00000000-0000-4000-8000-0000000000b1"]);
    openAllOfToday("Grand Hall");
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    const listed = within(room).getAllByRole("listitem").map((item) => item.querySelector(".dayboard-slab-title")?.textContent);
    expect(listed).toEqual(["Breakfast", "Ceilidh", "Late bar"]);
    // Every slot of the day is reachable: the lead on the card, the rest here.
    for (const title of ["Breakfast", "Ceilidh", "Late bar"]) {
      fireEvent.click(within(room).getByRole("button", { name: new RegExp(`^${title},`, "u") }));
      expect(screen.getByRole("region", { name: `Grand Hall: ${title}` })).toBeTruthy();
      fireEvent.keyDown(document.body, { key: "Escape" });
    }
    fireEvent.click(fold);
    expect(within(room).queryByRole("button", { name: /^Ceilidh,/u })).toBeNull();
  });

  it("samples a breath's phase the moment the breath begins, on the venue's minute grid (D3 law 1)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    try {
      // Organisers are due an hour before setup: this slot's breath begins in 30 s.
      const startsAtMs = Date.now() + 60 * 60_000 + 30_000;
      const boundaryMs = startsAtMs - 60 * 60_000;
      getCalendarMock.mockResolvedValue(calendarFixture([{
        ...liveBooking(), startsAt: new Date(startsAtMs).toISOString(), endsAt: new Date(startsAtMs + 2 * 3_600_000).toISOString(),
      } as CalendarResponse["entries"][number]]));
      const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
      for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); });
      const slab = container.querySelector<HTMLElement>(".dayboard-slab");
      expect(slab?.getAttribute("data-motion")).toBe("none");
      // Exactly to the boundary: act flushes the tick's render as it ends,
      // which is the instant the real board renders too.
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(slab?.getAttribute("data-motion")).toBe("breath-4s");
      expect(slab?.style.getPropertyValue("--lt-epoch-phase-ms")).toBe(String(boundaryMs % 60_000));
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows what the room was seen doing on the slab, and records the next fact from the slot (goal 19 S5)", async () => {
    const seenAt = new Date(Date.now() - 20 * 60_000).toISOString();
    const booking = liveBooking();
    seen.list.mockResolvedValue([{
      id: "00000000-0000-4000-8000-00000000f001",
      venueId: VENUE,
      bookingId: booking.id,
      spaceId: GRAND_HALL,
      kind: "doors-open",
      observedAt: seenAt,
      recordedAt: seenAt,
      actorUserId: null,
      actorName: "Elaine",
      actorRole: "hallkeeper",
      idempotencyKey: "00000000-0000-4000-8000-00000000f002",
    }]);
    seen.record.mockImplementation((venueId, input) => {
      const tap = input as { bookingId: string; kind: string; observedAt: string; idempotencyKey: string };
      return Promise.resolve({
        id: "00000000-0000-4000-8000-00000000f003",
        venueId,
        bookingId: tap.bookingId,
        spaceId: GRAND_HALL,
        kind: tap.kind,
        observedAt: tap.observedAt,
        recordedAt: tap.observedAt,
        actorUserId: null,
        actorName: "Elaine",
        actorRole: "hallkeeper",
        idempotencyKey: tap.idempotencyKey,
      });
    });
    getCalendarMock.mockResolvedValue(calendarFixture([booking]));
    renderBoard();
    await openSlot("Chamber dinner");

    // The slab's marginal line and the slot's latest fact, in the same words;
    // the slab's name carries the fact for a reader who cannot see the margin.
    expect((await screen.findByText(/^Doors open \d{2}:\d{2}$/u)).className).toBe("dayboard-slab-seen");
    expect(screen.getByRole("button", { name: /^Chamber dinner, .*, Doors open \d{2}:\d{2}$/u })).toBeTruthy();
    expect(screen.getByText(/^Doors open \d{2}:\d{2} · Elaine$/u).className).toBe("dayboard-seen-latest");
    const group = screen.getByRole("group", { name: "Record what the room is doing" });
    expect(within(group).getAllByRole("button").map((button) => button.textContent)).toEqual(["Live", "Done"]);

    fireEvent.click(within(group).getByRole("button", { name: "Live" }));
    await waitFor(() => { expect(seen.record).toHaveBeenCalledTimes(1); });
    const [venueId, input] = seen.record.mock.calls[0] as [string, { bookingId: string; kind: string; idempotencyKey: string }];
    expect(venueId).toBe(VENUE);
    expect(input.bookingId).toBe(booking.id);
    expect(input.kind).toBe("live");
    expect((await screen.findByText("Live · recorded")).className).toBe("dayboard-seen-status");
    // The next facts follow the new latest fact.
    await waitFor(() => {
      const next = within(screen.getByRole("group", { name: "Record what the room is doing" })).getAllByRole("button");
      expect(next.map((button) => button.textContent)).toEqual(["Flipping", "Done"]);
    });
  });

  it("tells the hallkeeper while the room's facts are still being read, and when they could not be (goal 19 S5)", async () => {
    const read: { fail: ((err: unknown) => void) | null } = { fail: null };
    seen.list.mockImplementation(() => new Promise((_resolve, reject) => { read.fail = reject; }));
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await openSlot("Chamber dinner");
    expect((await screen.findByText("Reading what the room was seen doing…")).closest(".dayboard-seen-latest")).not.toBeNull();
    // The read and the tap are independent: the first facts stay on offer.
    expect(within(screen.getByRole("group", { name: "Record what the room is doing" })).getAllByRole("button").map((button) => button.textContent))
      .toEqual(["Room set", "Doors open", "Live", "Done"]);
    act(() => { read.fail?.(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")); });
    expect((await screen.findByText("What the room was seen doing could not be read.")).className).toBe("dayboard-seen-latest");
    expect(screen.queryByText("Nothing recorded for this room yet.")).toBeNull();
  });

  it("says at its foot and in the open slot from when its records are, once they cannot be read again", async () => {
    liveConnected.current = false;
    seen.list.mockResolvedValue([dinnerSeen("doors-open", 20)]);
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await openSlot("Chamber dinner");
    expect(await screen.findByText(/^Doors open \d{2}:\d{2} · Morag$/u)).toBeTruthy();
    expect(screen.queryByText(/it could not be read since/u)).toBeNull();

    // A colleague records something, and this screen cannot read what.
    seen.list.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    sayDinnerSeen();
    const notice = await screen.findByText(ROOMS_AS_READ);
    expect(notice.getAttribute("role")).toBe("status");
    expect(within(notice.closest(".dayboard-notice") as HTMLElement).queryByRole("button")).toBeNull();
    // The room stands as last recorded, on its slab and in its panel, and the
    // panel says from when beside its heading: nothing under it has moved.
    expect(screen.getByRole("button", { name: /^Chamber dinner, .*, Doors open \d{2}:\d{2}$/u })).toBeTruthy();
    const latest = screen.getByText(/^Doors open \d{2}:\d{2} · Morag$/u);
    expect(latest.className).toBe("dayboard-seen-latest");
    expect(latest.previousElementSibling?.className).toBe("dayboard-as-read-line");
    // One time in both places: when the records on screen were read.
    const clock = /\d{2}:\d{2}/u.exec(notice.textContent ?? "")?.[0] ?? "no time";
    expect(marksOf(document.body)).toEqual([`What the room is doing: as read at ${clock}`]);

    // Refresh asks for these records too, not at the next 30 seconds.
    seen.list.mockResolvedValue([dinnerSeen("doors-open", 20), dinnerSeen("live", 2)]);
    fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0] as HTMLElement);
    await waitFor(() => { expect(screen.queryByText(/it could not be read since/u)).toBeNull(); });
    expect(marksOf(document.body)).toEqual([]);
    expect(screen.getByRole("button", { name: /^Chamber dinner, .*, Live \d{2}:\d{2}$/u })).toBeTruthy();
    expect(screen.getByText(/^Live \d{2}:\d{2} · Morag$/u).className).toBe("dayboard-seen-latest");
  });

  it("gives the venue's time of that reading, however long ago it was and however wrong this device's clock is", async () => {
    atMidday();
    // This device runs six minutes slow: at the venue it is 14:06.
    observeServerNow(Date.now() + 6 * 60_000);
    try {
      liveConnected.current = false;
      seen.list.mockResolvedValue([dinnerSeen("doors-open", 20)]);
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      renderBoard();
      await openSlot("Chamber dinner");
      await screen.findByText(/^Doors open \d{2}:\d{2} · Morag$/u);

      // Nine minutes on a colleague records something, and it cannot be read.
      vi.setSystemTime(Date.now() + 9 * 60_000);
      seen.list.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
      sayDinnerSeen();
      expect((await screen.findByText(ROOMS_AS_READ)).textContent).toContain("is as read at 14:06;");
      expect(marksOf(document.body)).toEqual(["What the room is doing: as read at 14:06"]);
    } finally {
      __resetClockForTests();
    }
  });

  it("says it on the wall too", async () => {
    // The wall prints no records, but takes each room's state from them.
    seen.list.mockResolvedValue([dinnerSeen("done", 20)]);
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    render(<MemoryRouter initialEntries={["/hallkeeper/today?register=wall"]}><DayBoardPage /></MemoryRouter>);
    expect(await screen.findByText("Nothing more booked.")).toBeTruthy();
    expect(screen.queryByText(/it could not be read since/u)).toBeNull();
    seen.list.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    sayDinnerSeen();
    expect((await screen.findByText(ROOMS_AS_READ)).closest("[data-register='wall']")).not.toBeNull();
    expect(screen.getByText("Nothing more booked.")).toBeTruthy();
  });

  it("says nothing of it on a day with nothing booked", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([]));
    renderBoard();
    expect(await screen.findByText("Nothing scheduled today.")).toBeTruthy();
    await waitFor(() => { expect(seen.list).toHaveBeenCalledTimes(1); });
    seen.list.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    sayDinnerSeen();
    await waitFor(() => { expect(seen.list).toHaveBeenCalledTimes(2); });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText(/it could not be read since/u)).toBeNull();
    // Once the day has a booking, its room has a state to say it of.
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    act(() => { liveUpdate.current?.(); });
    expect(await screen.findByText(ROOMS_AS_READ)).toBeTruthy();
  });

  it("says so when the server refuses a tap, and offers the same facts again (goal 19 S5)", async () => {
    seen.record.mockRejectedValue(new ApiError(400, "An observation cannot be ahead of the clock.", "OBSERVED_IN_FUTURE"));
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await openSlot("Chamber dinner");
    expect((await screen.findByText("Nothing recorded for this room yet.")).className).toBe("dayboard-seen-latest");
    const group = screen.getByRole("group", { name: "Record what the room is doing" });
    fireEvent.click(within(group).getByRole("button", { name: "Live" }));
    expect((await screen.findByText("Couldn’t record live: An observation cannot be ahead of the clock.")).className).toBe("dayboard-seen-status");
    expect(within(screen.getByRole("group", { name: "Record what the room is doing" })).getAllByRole("button").map((button) => button.textContent))
      .toEqual(["Room set", "Doors open", "Live", "Done"]);
    expect(screen.queryByText(/waiting to send/u)).toBeNull();
  });

  it("keeps a tap the connection could not carry as this room's own, counted for this room (goal 19 S5)", async () => {
    seen.record.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await openSlot("Chamber dinner");
    const group = await screen.findByRole("group", { name: "Record what the room is doing" });
    fireEvent.click(within(group).getByRole("button", { name: "Doors open" }));
    expect((await screen.findByText("Doors open · queued, sends when the connection is back")).className).toBe("dayboard-seen-status");
    expect((await screen.findByText(/^Doors open \d{2}:\d{2} · .+ · waiting to send$/u)).className).toBe("dayboard-seen-latest");
    expect(screen.getByText("One tap for this room waiting to send.").className).toBe("dayboard-seen-pending");
    // The slab carries the fact too, and the next facts follow it.
    expect(screen.getByText(/^Doors open \d{2}:\d{2}$/u).className).toBe("dayboard-slab-seen");
    expect(within(screen.getByRole("group", { name: "Record what the room is doing" })).getAllByRole("button").map((button) => button.textContent))
      .toEqual(["Live", "Done"]);
  });

  it("never calls a kept tap recorded that the server refused, also once it was discarded", async () => {
    const offline = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
    const refused = new ApiError(400, "That is outside the booking's time.", "OBSERVED_OUTSIDE_BOOKING");
    seen.record.mockRejectedValue(offline);
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await openSlot("Chamber dinner");
    const press = async (name: string): Promise<void> => {
      fireEvent.click(within(await screen.findByRole("group", { name: "Record what the room is doing" })).getByRole("button", { name }));
    };
    const said = (): string | null | undefined => document.querySelector(".dayboard-seen-status")?.textContent;
    await press("Live");
    await screen.findByText("Live · queued, sends when the connection is back");

    // The connection is back, and the server does not take it.
    seen.record.mockRejectedValue(refused);
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByText("Live · not recorded: it is named above, to copy or discard");
    const discard = await screen.findByRole("button", { name: /^Discard: “Live”/u });

    // The same fact again, taken this time, with the refused one still there.
    seen.record.mockRejectedValue(offline);
    await press("Live");
    await screen.findByText("Live · queued, sends when the connection is back");
    seen.record.mockImplementation((venueId, input) => Promise.resolve({ ...dinnerSeen("live", 1), ...(input as Record<string, unknown>), venueId }));
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByText("Live · recorded");
    expect(await listPendingEventDayOps()).toEqual([]);

    // A third is refused again, and discarded: nothing says that it was recorded.
    seen.record.mockRejectedValue(offline);
    await press("Done");
    await screen.findByText("Done · queued, sends when the connection is back");
    seen.record.mockRejectedValue(refused);
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByText("Done · not recorded: it is named above, to copy or discard");
    fireEvent.click(await screen.findByRole("button", { name: /^Discard: “Done”/u }));
    await waitFor(() => { expect(screen.queryByRole("button", { name: /^Discard: “Done”/u })).toBeNull(); });
    expect(said()).toBe("");
    fireEvent.click(discard);
    await waitFor(() => { expect(screen.queryByRole("button", { name: /^Discard:/u })).toBeNull(); });
    expect(said()).toBe("");
  });

  it("keeps the margin fact on a slab the clock has ended, where the verb does not say it (goal 19 S5)", async () => {
    const booking = {
      ...liveBooking(),
      startsAt: new Date(Date.now() - 4 * 3_600_000).toISOString(),
      endsAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    };
    const seenAt = new Date(Date.now() - 3 * 3_600_000).toISOString();
    seen.list.mockResolvedValue([{
      id: "00000000-0000-4000-8000-00000000f021",
      venueId: VENUE,
      bookingId: booking.id,
      spaceId: GRAND_HALL,
      kind: "set",
      observedAt: seenAt,
      recordedAt: seenAt,
      actorUserId: null,
      actorName: "Elaine",
      actorRole: "hallkeeper",
      idempotencyKey: "00000000-0000-4000-8000-00000000f022",
    }]);
    getCalendarMock.mockResolvedValue(calendarFixture([booking]));
    renderBoard();
    expect((await screen.findByText(/^Room set \d{2}:\d{2}$/u)).className).toBe("dayboard-slab-seen");
  });

  it("prints a finished room's fact once: the verb says it and the margin stays quiet (goal 19 S5)", async () => {
    const booking = liveBooking();
    const doneAt = new Date(Date.now() - 5 * 60_000).toISOString();
    seen.list.mockResolvedValue([{
      id: "00000000-0000-4000-8000-00000000f011",
      venueId: VENUE,
      bookingId: booking.id,
      spaceId: GRAND_HALL,
      kind: "done",
      observedAt: doneAt,
      recordedAt: doneAt,
      actorUserId: null,
      actorName: "Elaine",
      actorRole: "hallkeeper",
      idempotencyKey: "00000000-0000-4000-8000-00000000f012",
    }]);
    getCalendarMock.mockResolvedValue(calendarFixture([booking]));
    renderBoard();
    // Marked done, the room has nothing under way: its dinner is under All of today.
    expect((await screen.findByText("Nothing more booked.")).className).toBe("dayboard-now-free");
    openAllOfToday("Grand Hall");
    await openSlot("Chamber dinner");
    expect((await screen.findByText(/^Done \d{2}:\d{2} · Elaine$/u)).className).toBe("dayboard-seen-latest");
    // On the room the verb says it once; no margin line repeats it.
    const room = screen.getByRole("region", { name: "Grand Hall" });
    expect(within(room).getAllByText(/^Done \d{2}:\d{2}$/u).map((element) => element.className)).toEqual(["dayboard-verb-words"]);
    expect(room.querySelector(".dayboard-slab-seen")).toBeNull();
    // Nothing left to record but the clear-down.
    expect(within(screen.getByRole("group", { name: "Record what the room is doing" })).getAllByRole("button").map((button) => button.textContent))
      .toEqual(["Cleaned"]);
  });

  it("puts this hallkeeper's next action in one line at the top, and a tap on it opens the slot", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    const line = await screen.findByRole("button", { name: /^Grand Hall · LIVE · \d+\u00a0min elapsed$/u });
    // The visible line is not a live region (its minutes tick); a hidden one says the action once.
    expect(line.closest("[role='status']")).toBeNull();
    await waitFor(() => { expect(container.querySelector(".dayboard-announcer")?.textContent).toMatch(/^Grand Hall · LIVE/u); });
    expect(container.querySelector(".dayboard-announcer")?.getAttribute("aria-live")).toBe("polite");
    fireEvent.click(line);
    // What was written down about the booking stands on its slot.
    expect(within(screen.getByRole("region", { name: "Grand Hall: Chamber dinner" })).getByTestId("notes-on").textContent).toBe(`${VENUE} booking ${liveBooking().id}`);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeNull();
  });

  it("says a new next action once, and not again when its minutes tick", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    try {
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      const request = venueRequest({ createdAt: new Date(Date.now() - 3 * 60_000).toISOString() });
      const { container } = render(
        <MemoryRouter initialEntries={["/hallkeeper/today"]}>
          <SlotRequestsContext.Provider value={{ ...SLOT_REQUESTS_UNAVAILABLE, status: "ready", requests: [request] }}>
            <DayBoardPage />
          </SlotRequestsContext.Provider>
        </MemoryRouter>,
      );
      for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); });
      const announcer = container.querySelector(".dayboard-announcer");
      expect(announcer?.getAttribute("aria-live")).toBe("polite");
      expect(announcer?.textContent).toMatch(/^Take now: .*waiting 3\u00a0min$/u);
      // Two minutes pass: the visible line moves on, the announcement does not.
      await act(async () => { await vi.advanceTimersByTimeAsync(125_000); });
      expect(container.querySelector(".dayboard-next-line")?.textContent).toMatch(/waiting [45]\u00a0min$/u);
      expect(announcer?.textContent).toMatch(/waiting 3\u00a0min$/u);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops every breath the instant the socket drops after it was up, and breathes again on reconnect", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    await screen.findByText("Chamber dinner");
    const board = container.querySelector(".dayboard");
    expect(board?.getAttribute("data-frozen")).toBe("false");
    liveConnected.current = false;
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(board?.getAttribute("data-frozen")).toBe("true"); });
    // Frozen at once; the band waits its minute.
    expect(screen.queryByText(/^Offline since/u)).toBeNull();
    liveConnected.current = true;
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(board?.getAttribute("data-frozen")).toBe("false"); });
  });

  it("keeps today's requests on the rail from another day, and a tap on one comes back to today", async () => {
    serveToday(calendarFixture([liveBooking()]));
    const request = venueRequest({ createdAt: new Date(Date.now() - 3 * 60_000).toISOString() });
    render(
      <MemoryRouter initialEntries={["/hallkeeper/today"]}>
        <SlotRequestsContext.Provider value={{ ...SLOT_REQUESTS_UNAVAILABLE, status: "ready", requests: [request] }}>
          <DayBoardPage />
        </SlotRequestsContext.Provider>
      </MemoryRouter>,
    );
    await screen.findByText("Chamber dinner");
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await screen.findByText("Nothing scheduled on this day.");
    // Another day has no next action of its own; the panel still carries today's request.
    expect(screen.queryByRole("button", { name: "Take it" })).toBeNull();
    const rail = screen.getByRole("complementary", { name: "Unclaimed requests" });
    expect(within(rail).getByText("Today’s requests.")).toBeTruthy();
    fireEvent.click(within(rail).getByRole("button", { name: /× 10 · Grand Hall · waiting 3\u00a0min$/u }));
    expect(screen.getByRole("button", { name: "Today", pressed: true })).toBeTruthy();
    expect(await screen.findByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeTruthy();
  });

  it("makes taking a request nobody has the next action, and Take it claims it through the slot's requests lane", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const request = venueRequest({ createdAt: new Date(Date.now() - 3 * 60_000).toISOString() });
    const move = vi.fn<SlotRequestsApi["move"]>();
    const { container } = renderWithRequests(requestsLane([request], { move }));
    await screen.findByText("Chamber dinner");
    // The slot knows a request waits on it; the card wears no ring for it.
    const slab = screen.getByRole("button", { name: /^Chamber dinner,/u });
    expect(slab.getAttribute("data-attention")).toBe("attention");
    expect(slab.querySelector(".dayboard-ring")).toBeNull();
    const next = container.querySelector(".dayboard-next");
    expect(next?.querySelector(".dayboard-next-label")?.textContent).toBe("Take now");
    expect(next?.querySelector(".dayboard-next-line")?.textContent).toBe("Chairs × 10 · Grand Hall · waiting 3\u00a0min");
    // The line's one action is Take it; it is not repeated on the panel.
    const rail = screen.getByRole("complementary", { name: "Unclaimed requests" });
    expect(within(rail).queryByRole("button", { name: /Chairs × 10/u })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Take it" }));
    expect(move).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledWith(request, { to: "accepted" });
  });

  it("says Take it is working while the lane moves the request, and why when it could not, with Take it again", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const request = venueRequest({ urgency: "now", createdAt: new Date(Date.now() - 3 * 60_000).toISOString() });
    const working = renderWithRequests(requestsLane([request], { busyIds: new Set([request.id]) }));
    await screen.findByText("Chamber dinner");
    const next = working.container.querySelector<HTMLElement>(".dayboard-next");
    // Urgent, in capitals of its own, before the words.
    expect(next?.querySelector(".dayboard-next-label")?.textContent).toBe("URGENT");
    expect(next?.getAttribute("data-urgent")).toBe("true");
    const status = within(next as HTMLElement).getByRole("status");
    expect(status.textContent).toBe("Taking it…");
    expect(status.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Take it" })).toBeNull();
    working.unmount();

    const failed = renderWithRequests(requestsLane([request], {
      failure: { requestId: request.id, message: "Graham took this first." },
    }));
    await screen.findByText("Chamber dinner");
    const alert = within(failed.container.querySelector<HTMLElement>(".dayboard-next") as HTMLElement).getByRole("alert");
    expect(alert.textContent).toBe("Graham took this first.");
    expect(alert.querySelector("[data-activity-indicator]")).toBeNull();
    expect(screen.getByRole("button", { name: "Take it" })).toBeTruthy();
  });

  it("says a Take it pressed offline is waiting to send, and offers no second press", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const request = venueRequest({ createdAt: new Date(Date.now() - 3 * 60_000).toISOString() });
    const step = (authorUserId: string): WaitingStep => ({ commandId: `step-${authorUserId}`, transition: { to: "accepted" }, authorUserId, authorName: "Elaine" });
    const lane = (author: string): SlotRequestsApi => requestsLane([request], { waitingSteps: (id) => (id === request.id ? [step(author)] : []) });
    const mine = renderWithRequests(lane("00000000-0000-4000-8000-0000000000ff"));
    await screen.findByText("Chamber dinner");
    const line = (): HTMLElement => document.querySelector(".dayboard-next") as HTMLElement;
    expect(line().querySelector(".dayboard-next-waiting")?.textContent).toBe("Waiting to send: I’ll do it");
    expect(within(line()).queryByRole("button", { name: "Take it" })).toBeNull();
    mine.unmount();
    // Another person's step on this device is not this one's to speak of.
    renderWithRequests(lane("00000000-0000-4000-8000-0000000000aa"));
    await screen.findByText("Chamber dinner");
    expect(line().querySelector(".dayboard-next-waiting")).toBeNull();
  });

  it("offers no Take it to someone who may not take the request, and the line opens its slot instead", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    // Handed to Fiona: in flight, so nobody's yet, and only hers to take.
    const request = venueRequest({
      state: "handed-over", ownerUserId: "00000000-0000-4000-8000-0000000000aa", ownerName: "Graham",
      handoverToUserId: "00000000-0000-4000-8000-0000000000bb", handoverToName: "Fiona",
      createdAt: new Date(Date.now() - 3 * 60_000).toISOString(),
    });
    const move = vi.fn<SlotRequestsApi["move"]>();
    renderWithRequests(requestsLane([request], { move }));
    await screen.findByText("Chamber dinner");
    expect(screen.queryByRole("button", { name: "Take it" })).toBeNull();
    // Nor is it told to: whose it is to take is said in place of "Take now".
    expect(document.querySelector(".dayboard-next-label")?.textContent).toBe("Not taken yet");
    expect(screen.getByText("It is the one named at the top.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Chairs × 10 · Grand Hall · handed to Fiona, waiting 3\u00a0min" }));
    expect(screen.getByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeTruthy();
    expect(move).not.toHaveBeenCalled();
  });

  it("tells the colleague it was handed to to take it, on their own board and not on the wall", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const me = useAuthStore.getState().user;
    if (me === null) throw new Error("Somebody is signed in on this board");
    const lane = requestsLane([venueRequest({
      state: "handed-over", ownerUserId: "00000000-0000-4000-8000-0000000000aa", ownerName: "Graham",
      handoverToUserId: me.id, handoverToName: me.name, createdAt: new Date(Date.now() - 60 * 60_000).toISOString(),
      handedOverAt: new Date(Date.now() - 3 * 60_000).toISOString(),
    })]);
    renderWithRequests(lane);
    await screen.findByText("Chamber dinner");
    const said = (): readonly (string | null | undefined)[] => [
      document.querySelector(".dayboard-next-label")?.textContent, document.querySelector(".dayboard-next-line")?.textContent,
    ];
    expect(said()).toEqual(["Take now", "Chairs × 10 · Grand Hall · handed to you, waiting 3\u00a0min"]);
    expect(screen.getByRole("button", { name: "Take it" })).toBeTruthy();
    cleanup();
    renderWithRequests(lane, "/hallkeeper/today?register=wall");
    await screen.findByText("Chamber dinner");
    expect(said()).toEqual(["Not taken yet", `Chairs × 10 · Grand Hall · handed to ${me.name}, waiting 3\u00a0min`]);
  });

  it("lists the requests nobody has urgent first, then the longest wait, never repeating the one to take now", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();
    const id = (n: number): string => `00000000-0000-4000-8000-0000000000e${String(n)}`;
    const lane = requestsLane([
      venueRequest({ id: id(1), kind: "tables", quantity: 2, createdAt: ago(5) }),
      venueRequest({ id: id(2), kind: "chairs", quantity: 6, urgency: "now", createdAt: ago(2) }),
      venueRequest({ id: id(3), kind: "cleaning", quantity: null, urgency: "now", createdAt: ago(4) }),
      venueRequest({ id: id(4), kind: "av", quantity: null, createdAt: ago(9) }),
    ]);
    const { container } = renderWithRequests(lane);
    await screen.findByText("Chamber dinner");
    // The oldest urgent one is the next action.
    expect(container.querySelector(".dayboard-next-line")?.textContent).toBe("Cleaning · Grand Hall · waiting 4\u00a0min");
    const rail = screen.getByRole("complementary", { name: "Unclaimed requests" });
    expect(within(rail).getByRole("heading", { name: "Unclaimed requests" })).toBeTruthy();
    expect(within(rail).getByText("4 waiting")).toBeTruthy();
    const items = (): string[] => within(rail).getAllByRole("listitem").map((item) => item.textContent ?? "");
    // Urgent first while one remains, then the longest wait; never the one above.
    expect(items()).toEqual([
      "Urgent Chairs × 6 · Grand Hall · waiting 2\u00a0min",
      "Sound and screens · Grand Hall · waiting 9\u00a0min",
      "Tables × 2 · Grand Hall · waiting 5\u00a0min",
    ]);
    expect(within(rail).getByText("After the one to take now: urgent first, then the longest wait")).toBeTruthy();
    cleanup();

    // With no urgent one left in the list, it says so in fewer words.
    renderWithRequests(requestsLane([
      venueRequest({ id: id(1), kind: "tables", quantity: 2, createdAt: ago(5) }),
      venueRequest({ id: id(4), kind: "av", quantity: null, createdAt: ago(9) }),
      venueRequest({ id: id(2), kind: "chairs", quantity: 6, urgency: "now", createdAt: ago(2) }),
    ]));
    await screen.findByText("Chamber dinner");
    const calm = screen.getByRole("complementary", { name: "Unclaimed requests" });
    expect(within(calm).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Sound and screens · Grand Hall · waiting 9\u00a0min", "Tables × 2 · Grand Hall · waiting 5\u00a0min",
    ]);
    expect(within(calm).getByText("After the one to take now: longest wait first")).toBeTruthy();
    // The heading still counts the urgent one, and the note says where it is.
    expect(within(calm).getByText("1 urgent")).toBeTruthy();
  });

  it("stops every breath and says so once the socket has been down for a minute", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    try {
      liveConnected.current = false;
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
      for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); });
      expect(screen.getByText("Chamber dinner")).toBeTruthy();
      // Down for a moment is not offline: the breaths go on, the words say reconnecting.
      expect(container.querySelector(".dayboard")?.getAttribute("data-frozen")).toBe("false");
      expect(container.querySelector(".dayboard-slab")?.getAttribute("data-motion")).toBe("live-breath");
      expect(screen.queryByText(/^Offline since/u)).toBeNull();
      // Two minute boundaries pass with the socket still down.
      await act(async () => { await vi.advanceTimersByTimeAsync(125_000); });
      expect(container.querySelector(".dayboard")?.getAttribute("data-frozen")).toBe("true");
      expect(screen.getByText(/^Offline since \d\d:\d\d · reconnecting/u)).toBeTruthy();
      // Nothing has been asked for in vain, so there is nothing to try again.
      expect(container.querySelector(".dayboard-strip-press")?.textContent).toBe("Refresh");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not say Live while the line the requests are heard on is down, though the day's own is up", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const board = (lineDown: boolean): ReactElement => (
      <MemoryRouter initialEntries={["/hallkeeper/today"]}>
        <SlotRequestsContext.Provider value={requestsLane([], { lineDown })}><DayBoardPage /></SlotRequestsContext.Provider>
      </MemoryRouter>
    );
    const { container, rerender } = render(board(false));
    await screen.findByText("Chamber dinner");
    const status = (): string => container.querySelector(".dayboard-status")?.textContent ?? "";
    expect(status()).toMatch(/^Live · updated \d{2}:\d{2}$/u);

    rerender(board(true));
    expect(status()).toMatch(/^Updated \d{2}:\d{2} · reconnecting…Refresh$/u);
    expect(container.querySelector(".dayboard-live-dot")?.classList.contains("is-connected")).toBe(false);
    expect(container.querySelector(".dayboard")?.getAttribute("data-frozen")).toBe("true");

    rerender(board(false));
    expect(status()).toMatch(/^Live · updated \d{2}:\d{2}$/u);
  });

  it("says that nobody waits only of the list as it was read, once the requests' line has been down for a minute", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    try {
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      const readAt = Date.now() - 20 * 60_000;
      const board = (lineDown: boolean): ReactElement => (
        <MemoryRouter initialEntries={["/hallkeeper/today"]}>
          <SlotRequestsContext.Provider value={requestsLane([], lineDown ? { lineDown, asReadAtMs: readAt } : {})}><DayBoardPage /></SlotRequestsContext.Provider>
        </MemoryRouter>
      );
      const { rerender } = render(board(false));
      for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); });
      const rail = (): string | null => screen.getByRole("complementary", { name: "Unclaimed requests" }).textContent;
      expect(rail()).toContain("Nobody is waiting.");
      // Down for a moment: the status line says so, and the words stay calm.
      rerender(board(true));
      expect(rail()).toContain("Nobody is waiting.");
      await act(async () => { await vi.advanceTimersByTimeAsync(125_000); });
      expect(screen.getByText(/^Offline since/u)).toBeTruthy();
      expect(rail()).toContain("Nobody is left waiting");
      expect(rail()).toContain(`as read at ${formatWallTime(readAt, "Europe/London")}`);
      expect(rail()).not.toContain("Nobody is waiting.");
      rerender(board(false));
      expect(rail()).toContain("Nobody is waiting.");
      expect(rail()).not.toContain("as read at");
    } finally {
      vi.useRealTimers();
    }
  });

  it("only names a running-order activity on the desk, including in the accessible name", async () => {
    atMidday();
    const eventId = "00000000-0000-4000-8000-0000000000e1";
    getCalendarMock.mockResolvedValue(calendarFixture([
      { ...liveBooking(), eventId },
      { entryType: "phase", id: "00000000-0000-4000-8000-0000000000f1", eventId, spaceId: GRAND_HALL,
        eventName: "Chamber dinner", name: "Private toast", sortOrder: 1,
        startsAt: new Date(Date.now() + 7 * 60_000).toISOString(), endsAt: new Date(Date.now() + 17 * 60_000).toISOString() },
    ]));
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today?register=wall"]}><DayBoardPage /></MemoryRouter>);
    await screen.findByRole("group", { name: /Phase in 7 min/u });
    expect(container.innerHTML).not.toContain("Private toast");
    fireEvent.click(screen.getByRole("button", { name: "Office view" }));
    expect(await screen.findByRole("button", { name: /Private toast in 7 min/u })).toBeTruthy();
  });

  describe("the pulse on a booking's edge", () => {
    const SALOON_TALK = "00000000-0000-4000-8000-0000000000b4";
    const ended = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();
    const edgeOf = (title: string): Element | null =>
      screen.getByRole("button", { name: new RegExp(`^${title},`, "u") }).querySelector(".dayboard-signal");
    const pulsing = (): readonly (string | null | undefined)[] =>
      [...document.querySelectorAll(".dayboard-signal[data-pulse]")].map((edge) => edge.closest(".dayboard-slab")?.querySelector(".dayboard-slab-title")?.textContent);
    const settle = async (): Promise<void> => {
      for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); });
    };

    beforeEach(() => {
      const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now() });
    });
    afterEach(() => { vi.useRealTimers(); });

    it("stands with its words while the board is frozen, and on reconnect moves once only for what changed meanwhile", async () => {
      getCalendarMock.mockResolvedValue(calendarFixture([
        { ...liveBooking(), endsAt: ended(14) },
        { ...liveBooking(), id: SALOON_TALK, spaceId: SALOON, title: "Members’ talk", endsAt: ended(17) },
      ] as CalendarResponse["entries"]));
      renderBoard();
      await settle();
      expect(screen.getByRole("button", { name: /^Chamber dinner,.*Ends in 14 min/u })).toBeTruthy();
      expect(pulsing()).toEqual([]);

      liveConnected.current = false;
      act(() => { liveUpdate.current?.(); });
      await settle();
      expect(document.querySelector(".dayboard")?.getAttribute("data-frozen")).toBe("true");
      // The words and the edge stand (D3 law 6).
      expect(screen.getByRole("button", { name: /^Chamber dinner,.*Ends in 14 min/u })).toBeTruthy();
      expect(edgeOf("Chamber dinner")).not.toBeNull();

      // The talk comes into its last quarter hour while nothing may move.
      await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
      expect(document.querySelector(".dayboard")?.getAttribute("data-frozen")).toBe("true");
      expect(screen.getByRole("button", { name: /^Members’ talk,.*Ends in 14 min/u })).toBeTruthy();
      expect(pulsing()).toEqual([]);

      liveConnected.current = true;
      act(() => { liveUpdate.current?.(); });
      await settle();
      expect(document.querySelector(".dayboard")?.getAttribute("data-frozen")).toBe("false");
      expect(pulsing()).toEqual(["Members’ talk"]);
      // Once: the edge rests as soon as its pulse has run.
      fireEvent.animationEnd(edgeOf("Members’ talk") as Element);
      expect(pulsing()).toEqual([]);
    });

    it("stays still when the suppliers are first read after the day, and moves when one of them then falls late", async () => {
      const dinner = { ...liveBooking(), startsAt: ended(55), endsAt: ended(300) } as CalendarResponse["entries"][number];
      getCalendarMock.mockResolvedValue(calendarFixture([dinner]));
      const read = deferred<unknown[]>();
      arrivalsApi.list.mockImplementation(() => read.promise);
      renderBoard();
      await settle();
      expect(edgeOf("Chamber dinner")).not.toBeNull();
      await act(async () => {
        read.resolve([{
          id: "00000000-0000-4000-8000-0000000005a1", venueId: VENUE, bookingId: dinner.id, supplierName: "Thistle & Fern Flowers", category: null,
          arrivesAt: ended(-8), leavesBy: null, entrance: null, contact: null, note: null, arrivedAt: null, arrivedByName: null,
          leftAt: null, leftByName: null, revision: 1, updatedAt: ended(-600),
        }]);
        await Promise.resolve();
      });
      await settle();
      expect(screen.getByRole("button", { name: /^Chamber dinner,.*Supplier due/u })).toBeTruthy();
      expect(pulsing()).toEqual([]);
      await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
      expect(screen.getByRole("button", { name: /^Chamber dinner,.*Supplier late/u })).toBeTruthy();
      expect(pulsing()).toEqual(["Chamber dinner"]);
    });

    it("says nobody is on setup on the slot for as long as the sentence does, and stays still when the rota fails and reads again", async () => {
      getCalendarMock.mockResolvedValue(calendarFixture([
        { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b7", title: "Lunch", startsAt: ended(-240), endsAt: ended(-180) },
        { ...liveBooking(), title: "Dinner", startsAt: ended(100), endsAt: ended(300) },
      ] as CalendarResponse["entries"]));
      const saloonOnly = (_venueId: string, start: string | null): Promise<unknown> => Promise.resolve(rotaWeek(start ?? "", [
        { spaceId: SALOON, spaceName: "Saloon", startsAt: ended(-60), endsAt: ended(90) },
      ]));
      rotaMock.mockImplementation(saloonOnly);
      // Never connected in this case, so Refresh is offered and nothing is frozen yet.
      liveConnected.current = false;
      renderBoard();
      await settle();
      const cue = (): string | null => screen.getByRole("button", { name: /^Dinner,/u }).querySelector(".dayboard-duty")?.textContent ?? null;
      const sentence = (): string => document.querySelector(".dayboard-summary")?.textContent ?? "";
      expect(cue()).toBe("Nobody on setup rota");
      expect(pulsing()).toEqual([]);

      rotaMock.mockImplementation(() => Promise.reject(new Error("offline")));
      fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0] as HTMLElement);
      await settle();
      expect(screen.getByText(/^Who is on setup is as read at/u)).toBeTruthy();
      expect(sentence()).toContain("has nobody on setup");
      expect(cue()).toBe("Nobody on setup rota");

      rotaMock.mockImplementation(saloonOnly);
      fireEvent.click(screen.getByRole("button", { name: "Try again to read the rota" }));
      await settle();
      expect(screen.queryByText(/the rota could not be read/u)).toBeNull();
      expect(cue()).toBe("Nobody on setup rota");
      expect(pulsing()).toEqual([]);
    });
  });

  it("wears the wall register on ?register=wall, without the app shell or the day controls", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today?register=wall"]}><DayBoardPage /></MemoryRouter>);
    await screen.findByText("Chamber dinner");
    expect(screen.getByRole("main", { name: "The Day Board, wall display" })).toBeTruthy();
    expect(container.querySelector(".dayboard")?.getAttribute("data-register")).toBe("wall");
    expect(screen.queryByRole("button", { name: "Previous day" })).toBeNull();
    // Nothing opens on the wall (D11): a slab is a group, not a button, and a tap shows no detail.
    fireEvent.click(screen.getByRole("group", { name: /^Chamber dinner,/u }));
    expect(screen.queryByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Office view" }));
    expect(container.querySelector(".dayboard")?.getAttribute("data-register")).toBe("paper");
    expect(screen.getByRole("button", { name: "Previous day" })).toBeTruthy();
  });

  it("names a booking's occasion in words, and keeps one typed as it was typed (roadmap N6)", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([{ ...liveBooking(), eventType: "corporate" } as CalendarResponse["entries"][number]]));
    const first = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    await openSlot("Chamber dinner");
    expect(first.container.querySelector(".dayboard-slot-meta")?.textContent).toContain(" · Corporate event");
    first.unmount();

    getCalendarMock.mockResolvedValue(calendarFixture([{ ...liveBooking(), eventType: "Burns supper" } as CalendarResponse["entries"][number]]));
    const typed = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    await openSlot("Chamber dinner");
    expect(typed.container.querySelector(".dayboard-slot-meta")?.textContent).toContain(" · Burns supper");
  });

  it("leaves a guest count nobody has stated off a slot and its detail, and says a stated one", async () => {
    // An event holds 0 until someone gives a count: 0 is not a count of guests.
    const counted = (guestCount: number): CalendarResponse["entries"][number] => ({ ...liveBooking(), eventType: "corporate", guestCount } as CalendarResponse["entries"][number]);
    getCalendarMock.mockResolvedValue(calendarFixture([counted(0)]));
    const unstated = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    const slab = await screen.findByRole("button", { name: /^Chamber dinner,/u });
    expect(slab.getAttribute("aria-label")).not.toMatch(/guests/u);
    expect(slab.textContent).not.toMatch(/guests/u);
    fireEvent.click(slab);
    expect(unstated.container.querySelector(".dayboard-slot-meta")?.textContent).toMatch(/ \u00b7 Corporate event$/u);
    unstated.unmount();

    getCalendarMock.mockResolvedValue(calendarFixture([counted(120)]));
    const stated = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    const statedSlab = await screen.findByRole("button", { name: /^Chamber dinner,/u });
    expect(statedSlab.getAttribute("aria-label")).toMatch(/^Chamber dinner, \d{2}:\d{2} \u2013 \d{2}:\d{2} \u00b7 120 guests, /u);
    fireEvent.click(statedSlab);
    expect(stated.container.querySelector(".dayboard-slot-meta")?.textContent).toMatch(/ \u00b7 Corporate event \u00b7 120 guests$/u);
  });

  it("keeps a free room's lane when the room is chosen", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    await screen.findByText("Chamber dinner");
    fireEvent.change(screen.getByRole("combobox", { name: "Room" }), { target: { value: SALOON } });
    expect(within(screen.getByRole("region", { name: "Saloon" })).getByText("Nothing scheduled.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Grand Hall" })).toBeNull();
    expect(container.querySelector(".dayboard-free")).toBeNull();
  });

  it("moves a day at a time with the arrows and their keys, and back with Today or t (roadmap N4)", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    const day = screen.getByLabelText<HTMLInputElement>("Day");
    const today = day.value;
    const plus = (days: number): string => new Date(Date.parse(`${today}T12:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
    expect(screen.getByRole("button", { name: "Today", pressed: true })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect(day.value).toBe(plus(1));
    expect(screen.getByRole("button", { name: "Today", pressed: false })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(day.value).toBe(plus(2));
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(day.value).toBe(plus(-1));
    fireEvent.keyDown(document.body, { key: "t" });
    expect(day.value).toBe(today);
    expect(screen.getByRole("button", { name: "Today", pressed: true })).toBeTruthy();

    // A field keeps its own keys, and so does anything outside the board.
    fireEvent.keyDown(day, { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Room" }), { key: "t" });
    expect(day.value).toBe(today);
    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThan(1); });
  });

  // --- The days either side, read ahead -------------------------------------

  function tomorrowsLunch(title = "Awards lunch"): CalendarResponse["entries"][number] {
    const noon = Date.parse(dayRange(1).from) + 12 * 3_600_000;
    return {
      ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b3", spaceId: SALOON, title,
      startsAt: new Date(noon).toISOString(), endsAt: new Date(noon + 3 * 3_600_000).toISOString(),
    } as CalendarResponse["entries"][number];
  }

  /** A mouse comes over the day controls: someone may step. */
  function wishToStep(): void {
    fireEvent.pointerEnter(screen.getByRole("button", { name: "Next day" }), { pointerType: "mouse" });
  }

  it("reads what a tap steps to, and cuts no read short", async () => {
    const today = dayRange(0);
    const pending = new Map<string, (value: CalendarResponse) => void>();
    const aborted: string[] = [];
    getCalendarMock.mockImplementation((_venueId, from, _to, signal) => {
      if (from === today.from) return Promise.resolve(calendarFixture([liveBooking()]));
      return new Promise<CalendarResponse>((resolve, reject) => {
        let open = true;
        pending.set(from, (value) => { open = false; resolve(value); });
        signal?.addEventListener("abort", () => {
          if (!open) return;
          open = false;
          aborted.push(from);
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    });
    renderBoard();
    await screen.findByText("Chamber dinner");
    // A finger on Next day: contact, a moment's hold, then the press.
    const next = screen.getByRole("button", { name: "Next day" });
    fireEvent.pointerEnter(next, { pointerType: "touch" });
    fireEvent.pointerDown(next, { pointerType: "touch" });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 60); }); });
    fireEvent.pointerUp(next, { pointerType: "touch" });
    fireEvent.click(next);
    await act(async () => { await Promise.resolve(); });
    expect(aborted).toEqual([]);
    expect(readsOf(dayRange(1))).toBe(1);
    expect(readsOf(dayRange(-1))).toBe(0);
    // The step was the sign: once tomorrow lands, the days beyond it are read.
    await act(async () => { pending.get(dayRange(1).from)?.(calendarFixture([])); await Promise.resolve(); });
    await waitFor(() => { expect(readsOf(dayRange(2))).toBe(1); });
    expect(aborted).toEqual([]);
  });

  /** Chrome's answer to :focus-visible: false for the focus a tap gives, true
   *  for keyboard focus. This test browser cannot tell the two apart. */
  function focusVisible(visible: boolean): () => void {
    const matches = Object.getOwnPropertyDescriptor(Element.prototype, "matches")?.value as (this: Element, selector: string) => boolean;
    const spy = vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
      return selector === ":focus-visible" ? visible : matches.call(this, selector);
    });
    return () => { spy.mockRestore(); };
  }

  it("takes the focus a tap gives for no wish to read ahead", async () => {
    const restore = focusVisible(false);
    try {
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      renderBoard();
      await screen.findByText("Chamber dinner");
      const next = screen.getByRole("button", { name: "Next day" });
      fireEvent.pointerEnter(next, { pointerType: "touch" });
      act(() => { next.focus(); });
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
      expect(readsOf(dayRange(1)) + readsOf(dayRange(-1))).toBe(0);
    } finally {
      restore();
    }
  });

  it("takes keyboard focus on the day controls as the wish to read ahead", async () => {
    const restore = focusVisible(true);
    try {
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      renderBoard();
      await screen.findByText("Chamber dinner");
      act(() => { screen.getByRole("button", { name: "Next day" }).focus(); });
      await waitFor(() => { expect(readsOf(dayRange(1))).toBe(1); });
      expect(readsOf(dayRange(-1))).toBe(1);
    } finally {
      restore();
    }
  });

  it("counts a key step as the sign to read ahead", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    await act(async () => { await Promise.resolve(); });
    expect(getCalendarMock).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() => { expect(readsOf(dayRange(1))).toBe(1); });
    await waitFor(() => { expect(readsOf(dayRange(2))).toBe(1); });
  });

  it("lets the wish to step lapse, so a board left alone reads one day per Diary change again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], now: Date.now() });
    const pass = async (ms: number): Promise<void> => {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    };
    try {
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      renderBoard();
      await pass(25);
      expect(screen.getByText("Chamber dinner")).toBeTruthy();
      wishToStep();
      await pass(25);
      expect(readsOf(dayRange(1))).toBe(1);

      // While the wish stands, a Diary change reads today at once, and both
      // days ahead once the board has been calm.
      let before = getCalendarMock.mock.calls.length;
      act(() => { liveUpdate.current?.(); });
      await pass(25);
      expect(getCalendarMock.mock.calls.length - before).toBe(1);
      await pass(NEIGHBOUR_CALM_MS);
      expect(getCalendarMock.mock.calls.length - before).toBe(3);

      // Past the reuse window, only today, however calm it is.
      await pass(CALENDAR_REUSE_MS + 30_000);
      before = getCalendarMock.mock.calls.length;
      act(() => { liveUpdate.current?.(); });
      await pass(25 + NEIGHBOUR_CALM_MS);
      expect(getCalendarMock.mock.calls.length - before).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads nothing ahead on a board nobody steps, so a Diary change costs one read", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    for (let change = 0; change < 3; change += 1) {
      act(() => { liveUpdate.current?.(); });
      await waitFor(() => { expect(readsOf(dayRange(0))).toBe(change + 2); });
      await act(async () => { await Promise.resolve(); });
    }
    expect(readsOf(dayRange(1)) + readsOf(dayRange(-1))).toBe(0);
    expect(getCalendarMock).toHaveBeenCalledTimes(4);

    // Focus on the day controls is intent enough.
    act(() => { screen.getByRole("button", { name: "Previous day" }).focus(); });
    await waitFor(() => { expect(readsOf(dayRange(-1))).toBe(1); });
    expect(readsOf(dayRange(1))).toBe(1);
  });

  it("reads the days either side once the day is on screen, on the venue's own midnights", async () => {
    // New York's midnights: a step worked out on London's would read days
    // that ← and → never show.
    const zone = "America/New_York";
    getVenueMock.mockResolvedValue({ id: VENUE, name: "Harbour Hall", timezone: zone });
    const today = deferred<CalendarResponse>();
    getCalendarMock.mockImplementation((_venueId, from) =>
      from === dayRange(0, zone).from ? today.promise : Promise.resolve(calendarFixture([])));
    renderBoard();
    await waitFor(() => { expect(readsOf(dayRange(0, zone))).toBe(1); });
    wishToStep();
    // Nothing is read ahead while the day itself is still being read.
    expect(readsOf(dayRange(1, zone)) + readsOf(dayRange(-1, zone))).toBe(0);

    await act(async () => { today.resolve(calendarFixture([liveBooking()])); await today.promise; });
    expect(screen.getByText("Chamber dinner")).toBeTruthy();
    await waitFor(() => {
      expect(readsOf(dayRange(1, zone))).toBe(1);
      expect(readsOf(dayRange(-1, zone))).toBe(1);
    });
    expect(getCalendarMock).toHaveBeenCalledWith(VENUE, dayRange(1, zone).from, dayRange(1, zone).to, expect.any(AbortSignal));
  });

  it("steps onto a day read ahead at once, reads it again, and shows what the new read says", async () => {
    const tomorrow = dayRange(1);
    const again = deferred<CalendarResponse>();
    getCalendarMock.mockImplementation((_venueId, from) => {
      if (from !== tomorrow.from) return Promise.resolve(calendarFixture([liveBooking()]));
      return readsOf(tomorrow) === 1 ? Promise.resolve(calendarFixture([tomorrowsLunch()])) : again.promise;
    });
    renderBoard();
    await screen.findByText("Chamber dinner");
    wishToStep();
    await waitFor(() => { expect(readsOf(tomorrow)).toBe(1); });
    await act(async () => { await Promise.resolve(); });

    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    // Tomorrow as it was read a moment ago, said to be refreshing.
    expect(screen.getByText("Awards lunch")).toBeTruthy();
    expect(screen.queryByText("Chamber dinner")).toBeNull();
    expect(screen.queryByText("Loading the day’s bookings…")).toBeNull();
    expect(screen.getByText("Refreshing the day’s bookings…")).toBeTruthy();
    expect(readsOf(tomorrow)).toBe(2);
    // The day beyond waits for tomorrow's own read: nothing is started to
    // be cut short.
    await act(async () => { await Promise.resolve(); });
    expect(readsOf(dayRange(2))).toBe(0);

    // The lunch became a dinner since: the board says what the new read says.
    await act(async () => { again.resolve(calendarFixture([tomorrowsLunch("Awards dinner")])); await again.promise; });
    expect(screen.getByText("Awards dinner")).toBeTruthy();
    expect(screen.queryByText("Awards lunch")).toBeNull();
    expect(screen.queryByText("Refreshing the day’s bookings…")).toBeNull();
    expect(screen.getByText(/^Live · updated \d\d:\d\d$/u)).toBeTruthy();
    await waitFor(() => { expect(readsOf(dayRange(2))).toBe(1); });
  });

  it("keeps a day read ahead on screen when its read on arrival fails, and says from when", async () => {
    const tomorrow = dayRange(1);
    const again = deferred<CalendarResponse>();
    getCalendarMock.mockImplementation((_venueId, from) => {
      if (from !== tomorrow.from) return Promise.resolve(calendarFixture([liveBooking()]));
      return readsOf(tomorrow) === 1 ? Promise.resolve(calendarFixture([tomorrowsLunch()])) : again.promise;
    });
    renderBoard();
    await screen.findByText("Chamber dinner");
    wishToStep();
    await waitFor(() => { expect(readsOf(tomorrow)).toBe(1); });
    await act(async () => { await Promise.resolve(); });

    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await act(async () => { again.reject(new Error("Offline")); await again.promise.catch(() => undefined); });
    expect(screen.getByText("Awards lunch")).toBeTruthy();
    expect(screen.getByText(/^Couldn’t refresh at \d\d:\d\d\./u)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("Refreshing the day’s bookings…")).toBeNull();
  });

  it("reads a day whose read ahead failed on arrival, saying it is loading rather than showing another day", async () => {
    const tomorrow = dayRange(1);
    const arrival = deferred<CalendarResponse>();
    getCalendarMock.mockImplementation((_venueId, from) => {
      if (from !== tomorrow.from) return Promise.resolve(calendarFixture([liveBooking()]));
      return readsOf(tomorrow) === 1 ? Promise.reject(new Error("Offline")) : arrival.promise;
    });
    renderBoard();
    await screen.findByText("Chamber dinner");
    wishToStep();
    await waitFor(() => { expect(readsOf(tomorrow)).toBe(1); });
    await act(async () => { await Promise.resolve(); });
    // A read ahead that fails says nothing.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect(screen.getByText("Loading the day’s bookings…")).toBeTruthy();
    expect(screen.queryByText("Chamber dinner")).toBeNull();
    expect(screen.queryByText(/Nothing scheduled/u)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

    await act(async () => { arrival.resolve(calendarFixture([tomorrowsLunch()])); await arrival.promise; });
    expect(screen.getByText("Awards lunch")).toBeTruthy();
    expect(screen.queryByText("Loading the day’s bookings…")).toBeNull();
  });

  it("forgets the days read ahead when the Diary changes, so a step reads the day rather than show it from before", async () => {
    const today = dayRange(0);
    const tomorrow = dayRange(1);
    const todayAgain = deferred<CalendarResponse>();
    const arrival = deferred<CalendarResponse>();
    getCalendarMock.mockImplementation((_venueId, from) => {
      if (from === today.from) return readsOf(today) === 1 ? Promise.resolve(calendarFixture([liveBooking()])) : todayAgain.promise;
      if (from === tomorrow.from) return readsOf(tomorrow) === 1 ? Promise.resolve(calendarFixture([tomorrowsLunch()])) : arrival.promise;
      return Promise.resolve(calendarFixture([]));
    });
    renderBoard();
    await screen.findByText("Chamber dinner");
    wishToStep();
    await waitFor(() => { expect(readsOf(tomorrow)).toBe(1); });
    await act(async () => { await Promise.resolve(); });

    // A committed Diary change can touch any day: the board reads today again,
    // and tomorrow's earlier read is no longer one to show.
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(readsOf(today)).toBe(2); });
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect(screen.getByText("Loading the day’s bookings…")).toBeTruthy();
    expect(screen.queryByText("Awards lunch")).toBeNull();

    await act(async () => { arrival.resolve(calendarFixture([tomorrowsLunch("Awards dinner")])); await arrival.promise; });
    expect(screen.getByText("Awards dinner")).toBeTruthy();
  });

  it("says how fresh the day is while live updates reconnect, with a Refresh that reads it now", async () => {
    liveConnected.current = false;
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    expect(screen.getByText(/^Updated \d\d:\d\d · reconnecting…$/u)).toBeTruthy();
    const calls = readsOf(dayRange(0));
    const read = deferred<CalendarResponse>();
    getCalendarMock.mockImplementation((_venueId, from) => (from === dayRange(0).from ? read.promise : Promise.resolve(calendarFixture([]))));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => { expect(readsOf(dayRange(0))).toBe(calls + 1); });
    // Pressed again while that read is on its way, it is for that read: begun again each time, on a slow line it would never end.
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(async () => { read.resolve(calendarFixture([liveBooking()])); await read.promise; });
    expect(screen.getByText(/^Updated \d\d:\d\d · reconnecting…$/u)).toBeTruthy();
    expect(readsOf(dayRange(0))).toBe(calls + 1);
  });

  it("says when it last read the day while connected, with no Refresh to press", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    expect(screen.getByText(/^Live · updated \d\d:\d\d$/u)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  });

  it("moves a slot's verb on when its room's state does, with nothing to stamp (D3)", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    await screen.findByText(/^LIVE · \d+ min elapsed$/u);
    expect(container.querySelector(".dayboard-slab")?.getAttribute("data-state")).toBe("live");
    // The dinner ends early: the same booking, now finished.
    getCalendarMock.mockResolvedValue(calendarFixture([{
      ...liveBooking(), endsAt: new Date(Date.now() - 60_000).toISOString(),
    } as CalendarResponse["entries"][number]]));
    act(() => { liveUpdate.current?.(); });
    await screen.findByText(/^Ended \d\d:\d\d$/u);
    const slab = container.querySelector(".dayboard-slab");
    expect(slab?.getAttribute("data-state")).toBe("done");
    expect(slab?.getAttribute("data-motion")).toBe("none");
    expect(container.querySelector(".is-stamped")).toBeNull();
  });

  it("names each kind of booking in the house's own words", async () => {
    // Screens say Provisional and Confirmed; the Diary's internal words
    // (pencil, ink, prospect) never reach a hallkeeper's board. A hold says
    // so on its slab; a confirmed booking says so once opened.
    const hold = {
      ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b2", spaceId: SALOON,
      kind: "hold", state: "hold", rank: 1, title: "Awards lunch",
    } as CalendarResponse["entries"][number];
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking(), hold]));
    renderBoard();
    expect(await screen.findByText("Awards lunch")).toBeTruthy();
    expect(screen.getByText(/Provisional · 1st option/u)).toBeTruthy();
    await openSlot("Chamber dinner");
    expect(screen.getByText(/Confirmed booking/u)).toBeTruthy();
    expect(screen.queryByText(/pencil|prospect|\bink\b/iu)).toBeNull();
  });

  it("teaches the colour system in the words the slots use (roadmap N4)", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    const footer = await screen.findByLabelText("What the colours mean");
    const legend = within(footer);
    for (const entry of DAY_BOARD_LEGEND) expect(legend.getByText(entry.label)).toBeTruthy();
    for (const entry of DAY_BOARD_RING_LEGEND) expect(legend.getByText(entry.label)).toBeTruthy();
    expect(legend.getAllByText(/./u)).toHaveLength(DAY_BOARD_LEGEND.length + DAY_BOARD_RING_LEGEND.length);
    // At the foot, folded until asked for.
    const fold = screen.getByRole("button", { name: "What the colours mean" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(footer.hidden).toBe(true);
    fireEvent.click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(footer.hidden).toBe(false);
  });

  it("keys only the marks the page draws, each by the icon it wears", async () => {
    const icon = (selector: string): string | null | undefined => document.querySelector(selector)?.getAttribute("class");
    const keyed = (key: string): string | null | undefined => icon(`.dayboard-chip-ring-${key} svg`);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    try {
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      const settle = async (): Promise<void> => { for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); }); };
      const drawn: string[] = [];
      for (const [urgency, level] of [["soon", "attention"], ["now", "urgent"]] as const) {
        const board = renderWithRequests(requestsLane([venueRequest({ urgency })]));
        await settle();
        expect(icon(`.dayboard-next-mark[data-level="${level}"] svg`)).toContain("lucide-bell");
        expect(keyed(level)).toBe(icon(`.dayboard-next-mark[data-level="${level}"] svg`));
        drawn.push(level);
        board.unmount();
      }
      liveConnected.current = false;
      renderBoard();
      await settle();
      await act(async () => { await vi.advanceTimersByTimeAsync(125_000); });
      expect(icon(".dayboard-stale svg")).toContain("lucide-wifi-off");
      expect(keyed("stale")).toBe(icon(".dayboard-stale svg"));
      drawn.push("stale");
      expect(DAY_BOARD_RING_LEGEND.map((entry) => entry.key)).toEqual(drawn);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a day with nothing in the diary says so plainly", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([]));
    renderBoard();
    await waitFor(() => {
      expect(screen.getByText("Nothing scheduled today.")).toBeTruthy();
    });
  });

  // --- The setup-sheet corridor (Ship Friday gate line 20) -----------------
  // The board must reach the room's sheet WITHOUT a compiled handoff pack,
  // and must say plainly when it cannot, with the next action attached.

  it("reaches the room's setup sheet from the slot, carrying the event", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    resolveLayoutsMock.mockResolvedValue({
      eventName: "Chamber dinner", roomName: "Grand Hall", unavailableCount: 0,
      layouts: [{ configurationId: CONFIG_ID, name: "Banquet 120", spaceName: "Grand Hall" }],
    });
    renderBoard();
    await openSlot("Chamber dinner");

    const link = await screen.findByRole("link", { name: /Open setup sheet/u });
    expect(link.getAttribute("href")).toBe(`/hallkeeper/${CONFIG_ID}?eventId=${EVENT_ID}`);
    expect(resolveLayoutsMock).toHaveBeenCalledWith(expect.objectContaining({ eventId: EVENT_ID, spaceSlug: "grand-hall" }));
  });

  it("says under the sheet's door when setup must be done and how far it has got", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    resolveLayoutsMock.mockResolvedValue({
      eventName: "Chamber dinner", roomName: "Grand Hall", unavailableCount: 0,
      layouts: [{ configurationId: CONFIG_ID, name: "Banquet 120", spaceName: "Grand Hall" }],
    });
    // 15:00 UTC is 16:00 in Glasgow in June.
    getSummaryMock.mockResolvedValue({
      configId: CONFIG_ID, readyBy: "2026-06-12T15:00:00.000Z", eventStart: "2026-06-12T17:30:00.000Z", total: 43, checked: 12,
    });
    renderBoard();
    await openSlot("Chamber dinner");

    expect(await screen.findByText("Ready by 16:00 · 12 of 43 checked")).toBeTruthy();
    expect(getSummaryMock).toHaveBeenCalledWith(CONFIG_ID, EVENT_ID, expect.any(AbortSignal));
  });

  it("marks a finished sheet as all checked, and shows no line it could not read", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    resolveLayoutsMock.mockResolvedValue({
      eventName: "Chamber dinner", roomName: "Grand Hall", unavailableCount: 0,
      layouts: [{ configurationId: CONFIG_ID, name: "Banquet 120", spaceName: "Grand Hall" }],
    });
    getSummaryMock.mockResolvedValue({
      configId: CONFIG_ID, readyBy: null, eventStart: "2026-06-12T17:30:00.000Z", total: 43, checked: 43,
    });
    renderBoard();
    await openSlot("Chamber dinner");
    const line = await screen.findByText("Ready by not set · All 43 checked");
    expect(line.closest(".dayboard-slot-progress")?.classList.contains("is-complete")).toBe(true);
    cleanup();

    getSummaryMock.mockRejectedValue(new Error("offline"));
    renderBoard();
    await openSlot("Chamber dinner");
    await screen.findByRole("link", { name: /Open setup sheet/u });
    await waitFor(() => { expect(getSummaryMock).toHaveBeenCalledTimes(2); });
    expect(screen.queryByText(/checked$/u)).toBeNull();
  });

  describe("once the setup sheet cannot be read again", () => {
    /** The sheet is read each minute while its slot is open. */
    const MINUTE_MS = 60_000;
    const RELINKED = "00000000-0000-4000-8000-0000000000c2";
    // The clock's own timers are faked, so the page is let settle on the real one.
    const realTimeout = globalThis.setTimeout;

    beforeEach(() => {
      const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
      vi.useFakeTimers({
        toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"],
        now: wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now(),
      });
      getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
      linkLayout(CONFIG_ID);
    });

    afterEach(() => {
      cleanup();
      vi.useRealTimers();
    });

    function linkLayout(configurationId: string): void {
      resolveLayoutsMock.mockResolvedValue({
        eventName: "Chamber dinner", roomName: "Grand Hall", unavailableCount: 0,
        layouts: [{ configurationId, name: "Banquet 120", spaceName: "Grand Hall" }],
      });
    }

    function sheetWith(checked: number): Record<string, unknown> {
      return { configId: CONFIG_ID, readyBy: "2026-06-12T15:00:00.000Z", eventStart: "2026-06-12T17:30:00.000Z", total: 43, checked };
    }

    /** A reading nobody answers; called off, it rejects, as the client's own does. */
    function unanswered(_configId: string, _eventId: string | null, signal: AbortSignal): Promise<unknown> {
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => { reject(new DOMException("The reading was called off.", "AbortError")); });
      });
    }

    async function flush(): Promise<void> {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => { await new Promise((resolve) => { realTimeout(resolve, 5); }); });
      }
    }

    async function pass(ms: number): Promise<void> {
      act(() => { vi.advanceTimersByTime(ms); });
      await flush();
    }

    async function pressDinner(): Promise<void> {
      fireEvent.click(screen.getByRole("button", { name: /^Chamber dinner,/u }));
      await flush();
    }

    it("keeps the sheet's line and says when it was read, once it cannot be read again", async () => {
      getSummaryMock.mockResolvedValueOnce(sheetWith(12))
        .mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
        .mockResolvedValueOnce(sheetWith(20));
      renderBoard();
      await flush();
      await pressDinner();
      const setup = screen.getByText("Ready by 16:00 · 12 of 43 checked").closest(".dayboard-detail-section") as HTMLElement;
      const before = setup.innerHTML;
      expect(marksOf(document.body)).toEqual([]);

      // The line was asked for at two; the reading a minute later fails.
      await pass(MINUTE_MS);
      expect(getSummaryMock).toHaveBeenCalledTimes(2);
      expect(marksOf(document.body)).toEqual(["Setup: as read at 14:00"]);
      expect(withoutMarks(setup)).toBe(before);

      await pass(MINUTE_MS);
      expect(screen.getByText("Ready by 16:00 · 20 of 43 checked")).toBeTruthy();
      expect(marksOf(document.body)).toEqual([]);
      // Answered, that reading has nothing left to run out.
      await pass(30_000);
      expect(marksOf(document.body)).toEqual([]);
    });

    it("says it beside the layout it is about, where there are several", async () => {
      resolveLayoutsMock.mockResolvedValue({
        eventName: "Chamber dinner", roomName: "Grand Hall", unavailableCount: 0,
        layouts: [{ configurationId: CONFIG_ID, name: "Banquet 120", spaceName: "Grand Hall" }, { configurationId: RELINKED, name: "Theatre 200", spaceName: "Grand Hall" }],
      });
      getSummaryMock.mockImplementation((configId: string) => Promise.resolve({ ...sheetWith(12), configId }));
      renderBoard();
      await flush();
      await pressDinner();
      expect(screen.getAllByText("Ready by 16:00 · 12 of 43 checked")).toHaveLength(2);
      expect(marksOf(document.body)).toEqual([]);

      getSummaryMock.mockImplementation((configId: string) => (configId === RELINKED
        ? Promise.reject(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
        : Promise.resolve({ ...sheetWith(20), configId })));
      await pass(MINUTE_MS);
      expect(marksOf(document.body)).toEqual(["Theatre 200: as read at 14:00"]);
      expect(screen.getByText("Ready by 16:00 · 20 of 43 checked")).toBeTruthy();
      expect(screen.getByText("Ready by 16:00 · 12 of 43 checked")).toBeTruthy();
    });

    it("gives the venue's time of that reading on a device whose clock is wrong", async () => {
      // This device runs six minutes slow: at the venue it is 14:06.
      observeServerNow(Date.now() + 6 * 60_000);
      try {
        getSummaryMock.mockResolvedValueOnce(sheetWith(12))
          .mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
        renderBoard();
        await flush();
        await pressDinner();
        await pass(MINUTE_MS);
        expect(marksOf(document.body)).toEqual(["Setup: as read at 14:06"]);
      } finally {
        __resetClockForTests();
      }
    });

    it("says so when the next reading is never answered", async () => {
      const late = deferred<unknown>();
      getSummaryMock.mockResolvedValueOnce(sheetWith(12)).mockReturnValueOnce(late.promise);
      renderBoard();
      await flush();
      await pressDinner();
      await pass(MINUTE_MS);
      expect(getSummaryMock).toHaveBeenCalledTimes(2);
      await pass(24_000);
      expect(marksOf(document.body)).toEqual([]);
      await pass(1_000);
      expect(marksOf(document.body)).toEqual(["Setup: as read at 14:00"]);
      expect(screen.getByText("Ready by 16:00 · 12 of 43 checked")).toBeTruthy();

      // Late, but nothing has asked since: it lands.
      await act(async () => { late.resolve(sheetWith(15)); await late.promise; });
      await flush();
      expect(screen.getByText("Ready by 16:00 · 15 of 43 checked")).toBeTruthy();
      expect(marksOf(document.body)).toEqual([]);
    });

    it("dates the line from when it was asked for, not from when a slow answer came", async () => {
      vi.setSystemTime(Date.now() + 50_000);
      const slow = deferred<unknown>();
      getSummaryMock.mockReturnValueOnce(slow.promise)
        .mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
      renderBoard();
      await flush();
      await pressDinner();
      // Asked for ten seconds before 14:01, answered five seconds after it.
      await pass(15_000);
      await act(async () => { slow.resolve(sheetWith(12)); await slow.promise; });
      await flush();
      expect(screen.getByText("Ready by 16:00 · 12 of 43 checked")).toBeTruthy();
      await pass(MINUTE_MS);
      expect(marksOf(document.body)).toEqual(["Setup: as read at 14:00"]);
    });

    it("shows no line and no words while no reading has landed, however long the first one takes", async () => {
      getSummaryMock.mockImplementation(unanswered);
      renderBoard();
      await flush();
      await pressDinner();
      await pass(30_000);
      expect(getSummaryMock).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/checked$/u)).toBeNull();
      expect(marksOf(document.body)).toEqual([]);
    });

    it("says nothing when a reading was only called off", async () => {
      getSummaryMock.mockResolvedValueOnce(sheetWith(12)).mockImplementation(unanswered);
      renderBoard();
      await flush();
      await pressDinner();
      expect(screen.getByText("Ready by 16:00 · 12 of 43 checked")).toBeTruthy();

      // The office links another layout as the minute's reading goes out: that
      // reading is called off, and the other sheet has no line of its own yet.
      linkLayout(RELINKED);
      await pass(MINUTE_MS);
      expect(getSummaryMock.mock.calls.map(([configId]) => configId as string)).toEqual([CONFIG_ID, CONFIG_ID, RELINKED]);
      expect(screen.queryByText(/checked$/u)).toBeNull();
      expect(marksOf(document.body)).toEqual([]);
      // And links the first again: its line is back, and no reading of it failed.
      linkLayout(CONFIG_ID);
      await pass(MINUTE_MS);
      expect(getSummaryMock).toHaveBeenLastCalledWith(CONFIG_ID, EVENT_ID, expect.any(AbortSignal));
      expect(screen.getByText("Ready by 16:00 · 12 of 43 checked")).toBeTruthy();
      expect(marksOf(document.body)).toEqual([]);

      // The slot is closed on a reading still out, and opened again.
      fireEvent.click(screen.getByRole("button", { name: /^Close, back to/u }));
      await flush();
      getSummaryMock.mockResolvedValueOnce(sheetWith(14));
      await pressDinner();
      expect(screen.getByText("Ready by 16:00 · 14 of 43 checked")).toBeTruthy();
      expect(marksOf(document.body)).toEqual([]);
    });
  });

  it("says why there is no sheet yet and what to do instead of rendering nothing", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    renderBoard();
    await openSlot("Chamber dinner");

    expect(await screen.findByText(/No setup sheet yet for Grand Hall/u)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the event and link the room's layout." }).getAttribute("href"))
      .toBe(`/ops/events/${EVENT_ID}`);
  });

  it("says a house block has no sheet and points at the Diary rather than a dead sheet link", async () => {
    // Since the bind (migration 0090) every provisional and confirmed booking
    // has its event; on the board only the venue's own blocks have none.
    getCalendarMock.mockResolvedValue(calendarFixture([{
      ...liveBooking(), kind: "internal_block", state: "internal_block", title: "Floor maintenance",
    } as CalendarResponse["entries"][number]]));
    renderBoard();
    await openSlot("Floor maintenance");

    expect(await screen.findByText("A house block has no setup sheet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See the block in the Diary." }).getAttribute("href")).toBe("/diary");
    expect(screen.queryByText(/link it to an event/u)).toBeNull();
    expect(resolveLayoutsMock).not.toHaveBeenCalled();
  });

  // --- Lane 9's mount point ------------------------------------------------

  it("reserves a request region in the open slot and renders nothing there by default", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await openSlot("Chamber dinner");
    const region = document.querySelector("[data-slot-requests]");
    expect(region).not.toBeNull();
    expect(region?.textContent).toBe("");
  });

  it("mounts the request surface with the slot's identity when one is supplied", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    const seen: string[] = [];
    function SlotRequests(props: { readonly bookingId: string; readonly roomName: string }): ReactElement {
      seen.push(`${props.roomName}:${props.bookingId}`);
      return <span>2 requests</span>;
    }
    render(
      <MemoryRouter initialEntries={["/hallkeeper/today"]}>
        <DayBoardSlotRequestsContext.Provider value={SlotRequests}>
          <DayBoardPage />
        </DayBoardSlotRequestsContext.Provider>
      </MemoryRouter>,
    );
    await openSlot("Chamber dinner");
    expect(await screen.findByText("2 requests")).toBeTruthy();
    expect(seen[0]).toBe("Grand Hall:00000000-0000-4000-8000-0000000000b1");
  });

  it("names the venue's clock in words for a device on another, never by its IANA name", async () => {
    // The suite runs on UTC; the venue keeps UK time.
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
    await screen.findByText("Chamber dinner");
    expect(container.querySelector(".dayboard-overline")?.textContent).toMatch(/ · UK time$/u);
    expect(screen.queryByText(/Europe\/London/u)).toBeNull();
  });

  it("a failed load shows the error and a retry that refetches", async () => {
    getCalendarMock.mockRejectedValueOnce(new Error("network down"));
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();

    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(getCalendarMock).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    await waitFor(() => {
      expect(screen.getByText("Chamber dinner")).toBeTruthy();
    });
  });

  // It drew a day, took the rooms away as the venue's hour came in, and drew them again (T-1080).
  describe("opened by its address, the hour its day ends at not read yet", () => {
    const OPENED = Date.parse("2026-01-21T01:30:00.000Z");
    let hourIs: (settings: { readonly dayBoundaryHour: number } | null) => Promise<void>;
    const settle = async (): Promise<void> => { for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); }); };
    const rangesAsked = (): ReadonlySet<string> => new Set(getCalendarMock.mock.calls.map(([, from, to]) => `${from.slice(0, 13)} to ${to.slice(0, 13)}`));

    /** Half past one on Wednesday morning, with a dinner on each of the two days that the board may be for. */
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: OPENED });
      forgetBoundaryHours();
      const settings = deferred<unknown>();
      settingsMock.get.mockReturnValue(settings.promise);
      hourIs = async (own) => { settings.resolve(own); await settle(); };
      const dinner = (day: string, id: string, title: string): CalendarResponse["entries"][number] => ({
        ...liveBooking(), id: `00000000-0000-4000-8000-0000000000${id}`, title, startsAt: `2026-01-${day}T19:00:00.000Z`, endsAt: `2026-01-${day}T23:00:00.000Z`,
      } as CalendarResponse["entries"][number]);
      const booked = [dinner("20", "d1", "Tuesday's dinner"), dinner("21", "d2", "Wednesday's dinner")];
      getCalendarMock.mockImplementation((_venueId, from, to) => Promise.resolve(calendarFixture(booked.filter((entry) => entry.endsAt > from && entry.startsAt < to))));
    });
    afterEach(() => { vi.useRealTimers(); });

    it("asks for the day that ends at the standard hour at once, and shows it when the venue says the same", async () => {
      renderBoard();
      await settle();
      expect(rangesAsked()).toEqual(new Set(["2026-01-20T00 to 2026-01-21T04"]));
      expect(screen.queryByText("Tuesday's dinner")).toBeNull();
      expect(screen.getByText("Loading the day’s bookings…")).toBeTruthy();
      await hourIs({ dayBoundaryHour: 4 });
      expect(screen.getByText("Tuesday's dinner")).toBeTruthy();
      expect(rangesAsked().size).toBe(1);
    });

    it("shows nothing of that day to a venue whose own ends at midnight", async () => {
      renderBoard();
      await settle();
      expect(screen.queryByText("Tuesday's dinner")).toBeNull();
      await hourIs(null);
      expect(rangesAsked()).toEqual(new Set(["2026-01-20T00 to 2026-01-21T04", "2026-01-21T00 to 2026-01-22T00"]));
      expect(screen.getByText("Wednesday's dinner")).toBeTruthy();
      expect(screen.queryByText("Tuesday's dinner")).toBeNull();
    });

    it("shows the day after three seconds when the venue's hour does not come", async () => {
      renderBoard();
      await settle();
      await act(async () => { await vi.advanceTimersByTimeAsync(BOUNDARY_WAIT_MS - 1); });
      expect(screen.queryByText("Tuesday's dinner")).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.getByText("Tuesday's dinner")).toBeTruthy();
    });
  });

  it("between midnight and the boundary hour the board shows the venue's day to its end, and the new calendar day can still be opened (goal 19 S8)", async () => {
    // 00:30 London on Wed 21 Jan 2026; the venue's day ends at 04:00.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.parse("2026-01-21T00:30:00.000Z") });
    settingsMock.get.mockResolvedValue({ dayBoundaryHour: 4 });
    const lateBar = { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b2", title: "Late bar", startsAt: "2026-01-21T00:15:00.000Z", endsAt: "2026-01-21T02:00:00.000Z" };
    getCalendarMock.mockImplementation((_venueId, from, to) =>
      Promise.resolve(calendarFixture([lateBar].filter((entry) => entry.endsAt > from && entry.startsAt < to))));
    try {
      renderBoard();
      const settle = async (): Promise<void> => { for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); }); };
      await settle();
      // Yesterday's board, read to this morning's boundary, with the bar on it.
      expect(screen.getByText(/^Tuesday 20 January/u)).toBeTruthy();
      expect(getCalendarMock.mock.calls.some(([, from, to]) => from === "2026-01-20T00:00:00.000Z" && to === "2026-01-21T04:00:00.000Z")).toBe(true);
      expect(screen.getByText("Late bar")).toBeTruthy();
      // The calendar day that has just begun is one step ahead, not the day on screen.
      fireEvent.click(screen.getByRole("button", { name: "Next day" }));
      await settle();
      expect(screen.getByText(/^Wednesday 21 January/u)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  // When the display dies, the day prints (goal 19 S8).
  it("the paper register offers Print today, which prints the board", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const print = vi.fn();
    Object.defineProperty(window, "print", { value: print, configurable: true, writable: true });
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: "Print today" }));
    expect(print).toHaveBeenCalledOnce();
    expect(screen.getByText(/Printed from the Day Board; the screen is the record\./u)).toBeTruthy();
  });

  it("the wall register offers no print", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    render(
      <MemoryRouter initialEntries={["/hallkeeper/today?register=wall"]}>
        <DayBoardPage />
      </MemoryRouter>,
    );
    await screen.findByText("Chamber dinner");
    expect(screen.queryByRole("button", { name: "Print today" })).toBeNull();
    // The wall's landmark keeps its name and the shell draws nothing round it.
    expect(screen.getByRole("main", { name: "The Day Board, wall display" })).toBeTruthy();
    expect(document.querySelector("header.dashboard-layout-header")).toBeNull();
    expect(screen.queryByRole("link", { name: "Diary" })).toBeNull();
  });

  // --- The rooms, in the desks' register (concept C) ---------------------

  /** A booking in a room at offsets from now, in minutes. */
  function bookingAt(id: string, room: string, title: string, fromMin: number, toMin: number, overrides: Partial<CalendarResponse["entries"][number]> = {}): CalendarResponse["entries"][number] {
    return {
      ...liveBooking(), id, spaceId: room, title,
      startsAt: new Date(Date.now() + fromMin * 60_000).toISOString(), endsAt: new Date(Date.now() + toMin * 60_000).toISOString(),
      ...overrides,
    } as CalendarResponse["entries"][number];
  }

  it("reads a room's day in words: what it is doing now, then what comes next, and the rest under All of today", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      bookingAt("00000000-0000-4000-8000-0000000000c1", GRAND_HALL, "Breakfast", -6 * 60, -5 * 60),
      liveBooking(),
      bookingAt("00000000-0000-4000-8000-0000000000c2", GRAND_HALL, "Ceilidh", 3 * 60, 5 * 60),
      bookingAt("00000000-0000-4000-8000-0000000000c3", GRAND_HALL, "Late bar", 5 * 60 + 30, 7 * 60),
    ]));
    renderBoard();
    const room = await screen.findByRole("region", { name: "Grand Hall" });
    expect(within(room).getByRole("button", { name: /^Chamber dinner,/u }).className).toContain("is-lead");
    expect(within(room).getByText(/^then \d\d:\d\d · Ceilidh$/u)).toBeTruthy();
    // No earlier, next or later lines: the day's other slots are folded away.
    expect(within(room).queryByText(/^(Earlier|Next|Later)$/u)).toBeNull();
    openAllOfToday("Grand Hall");
    for (const title of ["Breakfast", "Ceilidh", "Late bar"]) {
      expect(within(room).getByRole("button", { name: new RegExp(`^${title},`, "u") }).className).toContain("is-line");
    }
  });

  it("heads the day with its date and the venue's time, then its sentence, the title kept for assistive technology", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.parse("2026-11-14T14:20:00.000Z") });
    try {
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      const request = venueRequest({ createdAt: new Date(Date.now() - 7 * 60_000).toISOString() });
      const { container } = renderWithRequests(requestsLane([request]));
      for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); });
      expect(screen.getByText("Chamber dinner")).toBeTruthy();
      // "SATURDAY 14 NOVEMBER · 14:20" on screen, its capitals the stylesheet's.
      const overline = container.querySelector(".dayboard-overline");
      expect(overline?.querySelector(".dayboard-subtitle")?.textContent).toBe("Saturday 14 November");
      expect(overline?.querySelector(".dayboard-overline-time")?.textContent).toBe("14:20");
      // No greeting; the title is for assistive technology, the sentence for the eye.
      expect(screen.queryByText(/^Good (morning|afternoon|evening)/u)).toBeNull();
      const title = screen.getByRole("heading", { level: 1, name: "The Day Board" });
      expect(title.className).toContain("dayboard-sr");
      const sentence = container.querySelector(".dayboard-summary");
      expect(sentence?.textContent).toBe("One request has no one on it, waiting 7\u00a0min. One function is live.");
      expect(sentence?.querySelector("strong[data-tone='copper']")?.textContent).toBe("One request");
      // The day controls and how fresh the day is sit on the overline's line.
      const row = overline?.closest(".dayboard-overline-row");
      expect(row?.querySelector(".dayboard-days")).not.toBeNull();
      expect(row?.querySelector(".dayboard-status")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts the day in one quiet line, and a count shows only the rooms it names", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      liveBooking(),
      bookingAt("00000000-0000-4000-8000-0000000000c4", SALOON, "Awards lunch", 4 * 60, 6 * 60),
    ]));
    const request = venueRequest({ createdAt: new Date(Date.now() - 3 * 60_000).toISOString() });
    const { container } = renderWithRequests(requestsLane([request]));
    await screen.findByText("Chamber dinner");
    const counts = screen.getByRole("group", { name: "The day in numbers" });
    // What is there to count, in words; no bookings total, no requests (the panel counts them).
    expect(within(counts).getAllByRole("button").map((count) => count.textContent)).toEqual(["1 live", "1 still to come"]);
    expect(counts.textContent).not.toMatch(/Bookings|Requests|waiting/u);
    expect(container.querySelector(".dayboard-plane")).toBeNull();
    expect(screen.getByText("Two rooms in use")).toBeTruthy();

    fireEvent.click(within(counts).getByRole("button", { name: "1 live" }));
    expect(within(counts).getByRole("button", { name: "1 live", pressed: true })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Grand Hall" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Saloon" })).toBeNull();
    expect(screen.getByText("Live now in Grand Hall")).toBeTruthy();
    // The same count again lets the filter go.
    fireEvent.click(within(counts).getByRole("button", { name: "1 live", pressed: true }));
    expect(screen.getByRole("region", { name: "Saloon" })).toBeTruthy();

    // A room from the list and a count are two ways to narrow: one lets the other go.
    fireEvent.click(within(counts).getByRole("button", { name: "1 still to come" }));
    expect(screen.queryByRole("region", { name: "Grand Hall" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Room" }), { target: { value: GRAND_HALL } });
    expect(within(counts).getByRole("button", { name: "1 still to come", pressed: false })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Grand Hall" })).toBeTruthy();
    fireEvent.click(within(counts).getByRole("button", { name: "1 live" }));
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Room" }).value).toBe("");
  });

  it("shows every room in use on the wall, whatever the office was narrowed to", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      liveBooking(),
      bookingAt("00000000-0000-4000-8000-0000000000c4", SALOON, "Awards lunch", 4 * 60, 6 * 60),
    ]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    // Only the lunch is still to come, so the office shows only its room.
    fireEvent.click(within(screen.getByRole("group", { name: "The day in numbers" })).getByRole("button", { name: "1 still to come" }));
    expect(screen.getByText("Still to come in Saloon")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Grand Hall" })).toBeNull();
    // The wall says nothing of a filter and offers no way out of one: it
    // shows every room in use.
    fireEvent.click(screen.getByRole("button", { name: "Wall display" }));
    expect(screen.getByRole("main", { name: "The Day Board, wall display" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Grand Hall" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Saloon" })).toBeTruthy();
    // A room chosen from the list does not narrow the wall either. (This
    // router keeps the board mounted across the switch; the app's staff
    // shell remounts it, and the wall must not depend on that.)
    fireEvent.click(screen.getByRole("button", { name: "Office view" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Room" }), { target: { value: SALOON } });
    expect(screen.queryByRole("region", { name: "Grand Hall" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Wall display" }));
    expect(screen.getByRole("region", { name: "Grand Hall" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Saloon" })).toBeTruthy();
  });

  it("shows today on the wall, with nothing opened, whatever day or slot the office had", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    const subtitle = (): string | null | undefined => document.querySelector(".dayboard-subtitle")?.textContent;
    const today = subtitle();
    await openSlot("Chamber dinner");
    expect(document.querySelector(".dayboard-slab.is-selected")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => { expect(subtitle()).not.toBe(today); });
    // The wall has no day controls to come back with, and opens nothing.
    fireEvent.click(screen.getByRole("button", { name: "Wall display" }));
    expect(screen.getByRole("main", { name: "The Day Board, wall display" })).toBeTruthy();
    expect(subtitle()).toBe(today);
    expect(await screen.findByRole("group", { name: /^Chamber dinner,/u })).toBeTruthy();
    expect(document.querySelector(".dayboard-slab.is-selected")).toBeNull();
  });

  it("counts every request nobody has today on the panel's heading, wherever it belongs", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    // A request on a booking that is not on today's board: on the panel, in no room.
    const elsewhere = venueRequest({ bookingId: "00000000-0000-4000-8000-0000000000ee", createdAt: new Date(Date.now() - 4 * 60_000).toISOString() });
    const other = venueRequest({ id: "00000000-0000-4000-8000-0000000000d2", bookingId: "00000000-0000-4000-8000-0000000000ef", createdAt: new Date(Date.now() - 2 * 60_000).toISOString() });
    renderWithRequests(requestsLane([elsewhere, other]));
    await screen.findByText("Chamber dinner");
    const rail = screen.getByRole("complementary", { name: "Unclaimed requests" });
    expect(within(rail).getByText("2 waiting")).toBeTruthy();
    // The oldest is the next action; the other is listed, and the counts say nothing of either.
    expect(within(rail).getAllByRole("listitem")).toHaveLength(1);
    expect(within(screen.getByRole("group", { name: "The day in numbers" })).queryByText(/waiting|request/iu)).toBeNull();
  });

  it("says a later function's short turn-round on its line, and why it is at risk, in the words a screen reader hears", async () => {
    const house = [{ spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true }];
    const entries = [
      liveBooking(),
      bookingAt("00000000-0000-4000-8000-0000000000c2", GRAND_HALL, "Ceilidh", 3 * 60, 5 * 60),
      bookingAt("00000000-0000-4000-8000-0000000000c3", GRAND_HALL, "Late bar", 5 * 60 + 5, 7 * 60),
      bookingAt("00000000-0000-4000-8000-0000000000c4", GRAND_HALL, "Last orders", 7 * 60 + 5, 8 * 60),
    ];
    getCalendarMock.mockResolvedValue({ ...calendarFixture(entries), turnaroundRules: house });
    renderBoard();
    await screen.findByRole("region", { name: "Grand Hall" });
    openAllOfToday("Grand Hall");
    const lateBar = await screen.findByRole("button", { name: /^Late bar,/u });
    expect(lateBar.className).toContain("is-line");
    expect(within(lateBar).getByText("Turn-round 5 min · needs 1 h")).toBeTruthy();
    expect(lateBar.getAttribute("aria-label")).toContain(", Turn-round 5\u00a0min · needs 1\u00a0h");
    cleanup();

    // The Diary holds the pair after the Ceilidh blocking.
    const atRisk = calendarFixture(entries);
    getCalendarMock.mockResolvedValue({
      ...atRisk,
      turnaroundRules: house,
      conflicts: { ...atRisk.conflicts, conflicts: [{
        id: "x", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL,
        entryIds: ["00000000-0000-4000-8000-0000000000c3", "00000000-0000-4000-8000-0000000000c4"],
        explanation: "5 minutes between events; this changeover needs 60.",
      }] },
    } as CalendarResponse);
    renderBoard();
    // The room's card says why once, on its own line; the pair's lines under
    // All of today keep it to their labels.
    const room = await screen.findByRole("region", { name: "Grand Hall" });
    expect(within(room).getByText("5 minutes between events; this changeover needs 60.").className).toBe("dayboard-room-why");
    openAllOfToday("Grand Hall");
    const risky = await screen.findByRole("button", { name: /^Late bar,/u });
    expect(risky.className).toContain("is-line");
    expect(within(risky).queryByText("5 minutes between events; this changeover needs 60.")).toBeNull();
    expect(risky.getAttribute("aria-label")).toContain(", 5 minutes between events; this changeover needs 60.");
    const lastOrders = screen.getByRole("button", { name: /^Last orders,/u });
    expect(within(lastOrders).queryByText("5 minutes between events; this changeover needs 60.")).toBeNull();
    expect(lastOrders.getAttribute("aria-label")).toContain(", 5 minutes between events; this changeover needs 60.");
  });

  it("says on the card's own line what comes then turns round from: when it is short, and who is on setup when the rota plans it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: wallInputToMs(`${msToWallInput(Date.now(), "Europe/London").slice(0, 10)}T14:00`, "Europe/London") ?? Date.now() });
    try {
      const day = calendarFixture([liveBooking(), bookingAt("00000000-0000-4000-8000-0000000000c2", GRAND_HALL, "Ceilidh", 150, 300)]);
      const line = (): string | null | undefined => document.querySelector(".dayboard-then")?.textContent;
      const time = formatWallTime(Date.now() + 150 * 60_000, "Europe/London");
      // An hour between the two, enough for the house, and no setup planned anywhere: nothing to say of it.
      getCalendarMock.mockResolvedValue({ ...day, turnaroundRules: [{ spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true }] });
      renderBoard();
      await screen.findByText("Chamber dinner");
      await waitFor(() => { expect(line()).toBe(`then ${time} · Ceilidh`); });
      cleanup();
      // Short of what the house needs: said, though nothing is unfolded.
      getCalendarMock.mockResolvedValue({ ...day, turnaroundRules: [{ spaceId: null, eventType: null, name: "House", minutes: 90, isActive: true }] });
      renderBoard();
      await waitFor(() => { expect(line()).toBe(`then ${time} · CeilidhTurn-round 1\u00a0h · needs ${formatMinutes(90)}`); });
      expect(document.querySelector(".dayboard-then .dayboard-gap-words")?.className).toContain("is-short");
      cleanup();
      // The crew the published rota puts on it, over a dinner still live.
      getCalendarMock.mockResolvedValue(day);
      rotaMock.mockImplementation((_venueId, start) => Promise.resolve(rotaWeek(start ?? "", [{
        startsAt: new Date(Date.now() + 85 * 60_000).toISOString(), endsAt: new Date(Date.now() + 150 * 60_000).toISOString(),
      }])));
      renderBoard();
      await waitFor(() => { expect(line()).toBe(`then ${time} · CeilidhTurn-round 1\u00a0h · 1 on setup`); });
    } finally {
      vi.useRealTimers();
    }
  });

  it("says a pair's changeover reason once in its room: a line under the slot that says it keeps it to its label", async () => {
    const day = calendarFixture([
      liveBooking(),
      bookingAt("00000000-0000-4000-8000-0000000000c2", GRAND_HALL, "Ceilidh", 3 * 60, 5 * 60),
      bookingAt("00000000-0000-4000-8000-0000000000c3", GRAND_HALL, "Late bar", 5 * 60 + 5, 7 * 60),
    ]);
    const why = "5 minutes between events; this changeover needs 60.";
    getCalendarMock.mockResolvedValue({
      ...day,
      turnaroundRules: [{ spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true }],
      conflicts: { ...day.conflicts, conflicts: [{
        id: "x", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL,
        entryIds: ["00000000-0000-4000-8000-0000000000c2", "00000000-0000-4000-8000-0000000000c3"], explanation: why,
      }] },
    } as CalendarResponse);
    renderBoard();
    // The room's card says why once, on its own line.
    const room = await screen.findByRole("region", { name: "Grand Hall" });
    expect(within(room).getByText(why).className).toBe("dayboard-room-why");
    openAllOfToday("Grand Hall");
    for (const title of ["Ceilidh", "Late bar"]) {
      const line = screen.getByRole("button", { name: new RegExp(`^${title},`, "u") });
      expect(line.className).toContain("is-line");
      expect(line.textContent).toContain("Changeover at risk");
      expect(within(line).queryByText(why)).toBeNull();
      // A screen reader hears one slot at a time, so its label still says why.
      expect(line.getAttribute("aria-label")).toContain(`, ${why}`);
    }
    expect(within(room).getAllByText(why)).toHaveLength(1);
  });

  it("keeps the Diary's turnaround advice off a slot named in passing: a line says its short turn-round, never another pair's warning or one already over", async () => {
    const house = [{ spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true }];
    const id = (n: number): string => `00000000-0000-4000-8000-0000000000f${String(n)}`;
    const warning = (first: number, second: number, words: string): CalendarResponse["conflicts"]["conflicts"][number] => ({
      id: `w${String(first)}`, type: "insufficient_turnaround", severity: "warning", spaceId: GRAND_HALL,
      entryIds: [id(first), id(second)], explanation: words,
    } as CalendarResponse["conflicts"]["conflicts"][number]);
    const day = calendarFixture([
      bookingAt(id(1), GRAND_HALL, "Breakfast", -6 * 60, -5 * 60),
      bookingAt(id(2), GRAND_HALL, "Brunch", -4 * 60 - 50, -4 * 60),
      liveBooking(),
      bookingAt(id(3), GRAND_HALL, "Ceilidh", 3 * 60, 5 * 60),
      bookingAt(id(4), GRAND_HALL, "Late bar", 5 * 60 + 5, 7 * 60),
      bookingAt(id(5), GRAND_HALL, "Last orders", 7 * 60 + 10, 8 * 60),
    ]);
    // As production sends them: every short turn-round only advised, on both
    // bookings of its pair.
    getCalendarMock.mockResolvedValue({
      ...day,
      turnaroundRules: house,
      conflicts: { ...day.conflicts, conflicts: [
        warning(1, 2, "Only 10 minutes between \"Breakfast\" and \"Brunch\"."),
        warning(3, 4, "Only 5 minutes between \"Ceilidh\" and \"Late bar\"."),
        warning(4, 5, "Only 10 minutes between \"Late bar\" and \"Last orders\"."),
      ] },
    } as CalendarResponse);
    renderBoard();
    await screen.findByRole("region", { name: "Grand Hall" });
    openAllOfToday("Grand Hall");
    const brunch = await screen.findByRole("button", { name: /^Brunch,/u });
    expect(brunch.className).toContain("is-line");
    // Over and done: nothing about its turn-round, on screen or spoken.
    expect(brunch.textContent).not.toMatch(/minutes between|Turn-round/u);
    expect(brunch.getAttribute("aria-label")).not.toMatch(/minutes between/u);
    // Later: each says its own turn-round, and no pair's advice.
    const lateBar = screen.getByRole("button", { name: /^Late bar,/u });
    expect(within(lateBar).getByText("Turn-round 5 min · needs 1 h")).toBeTruthy();
    expect(lateBar.textContent).not.toMatch(/minutes between/u);
    const lastOrders = screen.getByRole("button", { name: /^Last orders,/u });
    expect(within(lastOrders).getByText("Turn-round 10 min · needs 1 h")).toBeTruthy();
    expect(lastOrders.textContent).not.toMatch(/minutes between/u);
    expect(lastOrders.getAttribute("aria-label")).not.toMatch(/minutes between/u);
  });

  it("says a slot's guests, its hold and its other rooms in the words a screen reader hears, and on the wall names no other room", async () => {
    // A first-option hold for 120 guests, one event across two rooms.
    const held = { kind: "hold", state: "hold", rank: 1, guestCount: 120, eventId: EVENT_ID } as Partial<CalendarResponse["entries"][number]>;
    getCalendarMock.mockResolvedValue(calendarFixture([
      bookingAt("00000000-0000-4000-8000-0000000000c1", GRAND_HALL, "Awards dinner", -30, 90, held),
      bookingAt("00000000-0000-4000-8000-0000000000c2", SALOON, "Awards dinner", -30, 90, held),
    ]));
    renderBoard();
    const room = await screen.findByRole("region", { name: "Grand Hall" });
    const office = within(room).getByRole("button", { name: /^Awards dinner,/u }).getAttribute("aria-label") ?? "";
    expect(office).toContain("120 guests");
    expect(office).toContain("Provisional · 1st option");
    expect(office).toContain("also Saloon");

    // The wall names no other room, on screen or in its words.
    fireEvent.click(screen.getByRole("button", { name: "Wall display" }));
    const wallRoom = screen.getByRole("region", { name: "Grand Hall" });
    const wall = within(wallRoom).getByRole("group", { name: /^Awards dinner,/u });
    expect(wall.getAttribute("aria-label")).not.toMatch(/\balso\b/u);
    expect(wall.textContent).not.toMatch(/\balso\b/u);
  });

  it("names what comes next past everything under way beside the lead, and keeps those under All of today", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      bookingAt("00000000-0000-4000-8000-0000000000e1", GRAND_HALL, "Exhibition", -50 * 60, 52 * 60),
      bookingAt("00000000-0000-4000-8000-0000000000e2", GRAND_HALL, "Morning talk", -30, 60),
      bookingAt("00000000-0000-4000-8000-0000000000e3", GRAND_HALL, "Panel", -20, 40),
      bookingAt("00000000-0000-4000-8000-0000000000e4", GRAND_HALL, "Dinner", 3 * 60, 5 * 60),
    ]));
    renderBoard();
    const room = await screen.findByRole("region", { name: "Grand Hall" });
    // A talk inside the running exhibition is never "then": the dinner is.
    expect(within(room).getByText(/^then \d\d:\d\d · Dinner$/u)).toBeTruthy();
    openAllOfToday("Grand Hall");
    expect([...room.querySelectorAll(".dayboard-today-list .dayboard-slab-title")].map((title) => title.textContent))
      .toEqual(["Morning talk", "Panel", "Dinner"]);

    // The wall: the room, what it is doing and what comes then; nothing folds or opens.
    fireEvent.click(screen.getByRole("button", { name: "Wall display" }));
    const wallRoom = screen.getByRole("region", { name: "Grand Hall" });
    expect(within(wallRoom).getByRole("group", { name: /^Exhibition,/u })).toBeTruthy();
    expect(within(wallRoom).getByText(/^then \d\d:\d\d · Dinner$/u)).toBeTruthy();
    expect(within(wallRoom).queryByRole("button")).toBeNull();
    expect(wallRoom.querySelector(".dayboard-today-toggle, .dayboard-today-list")).toBeNull();
  });

  it("counts a long booking's days on the venue's day, as the heading does (goal 19 S8)", async () => {
    // 01:00 on Sunday 15 November; the venue's day ends at 04:00, so the
    // board still shows Saturday, the exhibition's third day of five.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.parse("2026-11-15T01:00:00.000Z") });
    settingsMock.get.mockResolvedValue({ dayBoundaryHour: 4 });
    const exhibition = { ...liveBooking(), title: "Exhibition", startsAt: "2026-11-12T10:00:00.000Z", endsAt: "2026-11-16T17:00:00.000Z" };
    getCalendarMock.mockResolvedValue(calendarFixture([exhibition]));
    try {
      renderBoard();
      for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); });
      expect(screen.getByText(/^Saturday 14 November/u)).toBeTruthy();
      expect(screen.getByRole("button", { name: /^Exhibition,/u }).textContent).toContain("LIVE · day 3 of 5");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says on the wall, in one band, the counts and the next action in words, with no request on a card", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      liveBooking(),
      bookingAt("00000000-0000-4000-8000-0000000000c2", GRAND_HALL, "Ceilidh", 3 * 60, 5 * 60),
    ]));
    const request = venueRequest({ bookingId: "00000000-0000-4000-8000-0000000000c2", urgency: "now", createdAt: new Date(Date.now() - 7 * 60_000).toISOString() });
    const { container } = renderWithRequests(requestsLane([request]), "/hallkeeper/today?register=wall");
    await screen.findByText("Chamber dinner");
    const band = container.querySelector(".dayboard-wall-band");
    // Nothing opens on the wall: the counts are words, and so is the next action.
    expect([...(band?.querySelectorAll(".dayboard-count") ?? [])].map((count) => count.textContent)).toEqual(["1 live", "1 still to come"]);
    expect(band?.querySelector(".dayboard-next-label")?.textContent).toBe("URGENT");
    expect(band?.querySelector(".dayboard-next-line")?.textContent).toBe("Chairs × 10 · Grand Hall · waiting 7\u00a0min");
    expect(within(band as HTMLElement).queryByRole("button")).toBeNull();
    // The card says the room, what it is doing and then what; no request is counted there.
    const room = screen.getByRole("region", { name: "Grand Hall" });
    expect(within(room).getByText(/^then \d\d:\d\d · Ceilidh$/u)).toBeTruthy();
    expect(room.textContent).not.toMatch(/waiting|request/iu);
    // The day's sentence over the clock's line, the title for assistive technology.
    expect(container.querySelector(".dayboard-wall-head .dayboard-summary")?.textContent).toMatch(/^One request has no one on it/u);
    expect(screen.getByRole("heading", { level: 1, name: "The Day Board" }).className).toContain("dayboard-sr");
  });

  it("keeps the next action at the top of a phone, where the stylesheet holds it while the rooms scroll", async () => {
    const phone = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query === "(max-width: 760px)" || query === "(max-width: 767px)", media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    }));
    try {
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
      await screen.findByText("Chamber dinner");
      const next = container.querySelector(".dayboard-next");
      // day-board-css.test.ts holds this selector sticky at the top.
      expect(next?.matches(".dayboard[data-layout=\"phone\"] .dayboard-next")).toBe(true);
      // It comes before the rooms it stays above.
      const rooms = container.querySelector(".dayboard-rooms");
      expect(next !== null && rooms !== null && (next.compareDocumentPosition(rooms) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    } finally {
      phone.mockRestore();
    }
  });

  it("lists the first few requests on a narrower screen, and the rest on a press", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    const requests = [1, 2, 3, 4, 5, 6].map((minutes) => venueRequest({
      id: `00000000-0000-4000-8000-0000000000e${String(minutes)}`, createdAt: new Date(Date.now() - minutes * 60_000).toISOString(),
    }));
    render(
      <MemoryRouter initialEntries={["/hallkeeper/today"]}>
        <SlotRequestsContext.Provider value={{ ...SLOT_REQUESTS_UNAVAILABLE, status: "ready", requests }}>
          <DayBoardPage />
        </SlotRequestsContext.Provider>
      </MemoryRouter>,
    );
    await screen.findByText("Chamber dinner");
    const rail = screen.getByRole("complementary", { name: "Unclaimed requests" });
    expect(within(rail).getByText("6 waiting")).toBeTruthy();
    // The oldest is the one to take now; the other five wait on the panel, four at first.
    expect(within(rail).getAllByRole("listitem")).toHaveLength(4);
    // The one to take now, the four, and the one more: six, as the heading says.
    fireEvent.click(within(rail).getByRole("button", { name: "Show 1 more" }));
    expect(within(rail).getAllByRole("listitem")).toHaveLength(5);
  });

  it("puts the requests in the forest panel beside the rooms on a wide desk, and an opened slot in their place", async () => {
    const wide = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query === "(min-width: 1180px)", media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    }));
    try {
      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      const request = venueRequest({ createdAt: new Date(Date.now() - 3 * 60_000).toISOString() });
      const { container } = render(
        <MemoryRouter initialEntries={["/hallkeeper/today"]}>
          <SlotRequestsContext.Provider value={{ ...SLOT_REQUESTS_UNAVAILABLE, status: "ready", requests: [request] }}>
            <DayBoardPage />
          </SlotRequestsContext.Provider>
        </MemoryRouter>,
      );
      await screen.findByText("Chamber dinner");
      expect(container.querySelector(".dayboard")?.getAttribute("data-layout")).toBe("desk");
      const panel = container.querySelector(".dayboard-panel");
      expect(panel?.getAttribute("data-register")).toBe("forest");
      expect(within(panel as HTMLElement).getByRole("complementary", { name: "Unclaimed requests" })).toBeTruthy();

      await openSlot("Chamber dinner");
      expect(within(panel as HTMLElement).getByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeTruthy();
      expect(screen.queryByRole("complementary", { name: "Unclaimed requests" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Close, back to the requests" }));
      expect(within(panel as HTMLElement).getByRole("complementary", { name: "Unclaimed requests" })).toBeTruthy();
    } finally {
      wide.mockRestore();
    }
  });

  describe("when the board is quiet", () => {
    /** A desk wide enough for the panel beside the sheet. */
    const wideDesk = (): { readonly mockRestore: () => void } => vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query === "(min-width: 1180px)", media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    }));
    const at = (path: string, requests: readonly VenueRequest[] = []): HTMLElement => render(
      <MemoryRouter initialEntries={[path]}>
        <SlotRequestsContext.Provider value={{ ...SLOT_REQUESTS_UNAVAILABLE, status: "ready", requests }}>
          <DayBoardPage />
        </SlotRequestsContext.Provider>
      </MemoryRouter>,
    ).container;
    const holds = (container: HTMLElement): string | null | undefined => container.querySelector(".dayboard-panel")?.getAttribute("data-holds");

    beforeEach(() => {
      getVenueMock.mockResolvedValue({ id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow" });
    });

    it("fills the panel under the requests with a room, which gives way to an opened slot", async () => {
      const wide = wideDesk();
      try {
        getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
        const container = at("/hallkeeper/today");
        await screen.findByText("Chamber dinner");
        await waitFor(() => { expect(holds(container)).toBe("picture"); });
        const picture = container.querySelector(".dayboard-panel-picture");
        expect(picture?.querySelector("figcaption")?.textContent).toBe("Grand HallIn use now");
        // The name is said in words; the photograph is not said twice.
        expect(picture?.querySelector("img")?.getAttribute("alt")).toBe("");
        expect(screen.getByText("Nobody is waiting.")).toBeTruthy();

        await openSlot("Chamber dinner");
        expect(holds(container)).toBe("slot");
        expect(container.querySelector(".dayboard-panel-picture")).toBeNull();
      } finally {
        wide.mockRestore();
      }
    });

    it("pictures the room an urgent request is for, not the one in use", async () => {
      const wide = wideDesk();
      try {
        getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
        const container = at("/hallkeeper/today", [venueRequest({ urgency: "now", roomId: SALOON, roomName: "Saloon" })]);
        await screen.findByText("Chamber dinner");
        await waitFor(() => { expect(container.querySelector(".dayboard-panel-picture figcaption")?.textContent).toBe("SaloonFree all day"); });
      } finally {
        wide.mockRestore();
      }
    });

    it("holds its height while the day is read, and has no panel for a day that could not be", async () => {
      const wide = wideDesk();
      try {
        const reading = deferred<CalendarResponse>();
        getCalendarMock.mockReturnValue(reading.promise);
        const container = at("/hallkeeper/today");
        await waitFor(() => { expect(holds(container)).toBe("loading"); });
        await act(async () => { reading.reject(new Error("Offline")); await reading.promise.catch(() => undefined); });
        await screen.findByRole("alert");
        expect(container.querySelector(".dayboard-panel")).toBeNull();
      } finally {
        wide.mockRestore();
      }
    });

    it("keeps the panel to its words for a venue with no photographs", async () => {
      const wide = wideDesk();
      try {
        getVenueMock.mockResolvedValue({ id: VENUE, name: "Harbour Hall", slug: "harbour-hall" });
        getCalendarMock.mockResolvedValue(calendarFixture([]));
        const container = at("/hallkeeper/today");
        await screen.findByText("Nobody is waiting.");
        await waitFor(() => { expect(holds(container)).toBe("words"); });
        expect(container.querySelector(".dayboard-panel img")).toBeNull();
      } finally {
        wide.mockRestore();
      }
    });

    it("says an empty day in the sentence's place, once, on the office view and the wall", async () => {
      getCalendarMock.mockResolvedValue(calendarFixture([]));
      const office = at("/hallkeeper/today");
      const said = await screen.findByText("Nothing scheduled today.");
      expect(said.className).toBe("dayboard-summary");
      expect(office.querySelector(".dayboard-free")?.textContent).toBe("Free today: Grand Hall, Saloon.");
      // A narrow screen has no space to fill, and loads no photograph for it.
      expect(office.querySelector(".dayboard-panel-picture, .dayboard-rest")).toBeNull();
      cleanup();
      at("/hallkeeper/today?register=wall");
      expect((await screen.findByText("Nothing scheduled today.")).className).toBe("dayboard-summary");
    });

    it("pictures the free rooms in the space the sheet has left, and never the one on the panel twice", async () => {
      const wide = wideDesk();
      const names = (container: HTMLElement): readonly (string | null)[] =>
        [...container.querySelectorAll(".dayboard-sheet .dayboard-rest-room")].map((room) => room.textContent);
      try {
        getCalendarMock.mockResolvedValue(calendarFixture([]));
        const empty = at("/hallkeeper/today");
        await waitFor(() => { expect(empty.querySelector(".dayboard-panel-picture figcaption")?.textContent).toBe("Grand HallFree all day"); });
        expect(names(empty)).toEqual(["Saloon"]);
        cleanup();

        // The Grand Hall is in use and on the panel; the Saloon is free, until
        // the list of rooms is narrowed.
        getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
        const busy = at("/hallkeeper/today");
        await waitFor(() => { expect(names(busy)).toEqual(["Saloon"]); });
        fireEvent.change(screen.getByRole("combobox", { name: "Room" }), { target: { value: GRAND_HALL } });
        expect(names(busy)).toEqual([]);

        // An empty day has no menu to undo that choice, so it is not held to it.
        getCalendarMock.mockResolvedValue(calendarFixture([]));
        fireEvent.click(screen.getByRole("button", { name: "Next day" }));
        await waitFor(() => { expect(names(busy)).toEqual(["Saloon"]); });
        expect(busy.querySelector(".dayboard-free")?.textContent).toBe("Free this day: Grand Hall, Saloon.");
        expect(screen.queryByRole("combobox", { name: "Room" })).toBeNull();
      } finally {
        wide.mockRestore();
      }
    });

    it("hangs the rooms on a wall with nothing booked, beside any request, and takes them down for a booking", async () => {
      getCalendarMock.mockResolvedValue(calendarFixture([]));
      const wall = at("/hallkeeper/today?register=wall", [venueRequest({ urgency: "now" })]);
      await waitFor(() => { expect([...wall.querySelectorAll(".dayboard-rest-room")].map((room) => room.textContent)).toEqual(["Grand Hall", "Saloon"]); });
      // A request on a day with nothing booked is still said, and nothing is
      // there to press.
      expect(wall.querySelector(".dayboard-wall-band .dayboard-next")?.textContent).toContain("URGENT");
      expect(wall.querySelector(".dayboard-summary")?.textContent).toMatch(/^One request has no one on it, .+ Nothing scheduled today\.$/u);
      expect(wall.querySelector(".dayboard-rest a, .dayboard-rest button")).toBeNull();
      // The key explains marks, and there are none.
      expect(wall.querySelector(".dayboard-legend")).toBeNull();
      cleanup();

      getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
      const busy = at("/hallkeeper/today?register=wall");
      await screen.findByText("Chamber dinner");
      expect(busy.querySelector(".dayboard-rest")).toBeNull();
      expect(busy.querySelector(".dayboard-legend")).toBeTruthy();
    });
  });

  it("unfolds an opened slot under its own room on a narrower screen", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      liveBooking(),
      bookingAt("00000000-0000-4000-8000-0000000000c4", SALOON, "Awards lunch", 4 * 60, 6 * 60),
    ]));
    renderBoard();
    await openSlot("Awards lunch");
    const detail = screen.getByRole("region", { name: "Saloon: Awards lunch" });
    expect(detail.closest(".dayboard-room-item")?.querySelector(".dayboard-room")?.getAttribute("aria-label")).toBe("Saloon");
    fireEvent.click(within(detail).getByRole("button", { name: "Close, back to the rooms" }));
    expect(screen.queryByRole("region", { name: "Saloon: Awards lunch" })).toBeNull();
  });

  it("keeps an opened slot's room on the board when a count would hide it, so a Done says it was recorded", async () => {
    const booking = liveBooking();
    const liveAt = new Date(Date.now() - 20 * 60_000).toISOString();
    seen.list.mockResolvedValue([{
      id: "00000000-0000-4000-8000-00000000f030", venueId: VENUE, bookingId: booking.id, spaceId: GRAND_HALL, kind: "live",
      observedAt: liveAt, recordedAt: liveAt, actorUserId: null, actorName: "Elaine", actorRole: "hallkeeper", idempotencyKey: "00000000-0000-4000-8000-00000000f032",
    }]);
    seen.record.mockImplementation((venueId, input) => {
      const tap = input as { bookingId: string; kind: string; observedAt: string; idempotencyKey: string };
      return Promise.resolve({
        id: "00000000-0000-4000-8000-00000000f031", venueId, bookingId: tap.bookingId, spaceId: GRAND_HALL, kind: tap.kind,
        observedAt: tap.observedAt, recordedAt: tap.observedAt, actorUserId: null, actorName: "Elaine", actorRole: "hallkeeper", idempotencyKey: tap.idempotencyKey,
      });
    });
    getCalendarMock.mockResolvedValue(calendarFixture([booking, bookingAt("00000000-0000-4000-8000-0000000000c4", SALOON, "Awards lunch", 4 * 60, 6 * 60)]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    const counts = screen.getByRole("group", { name: "The day in numbers" });
    fireEvent.click(within(counts).getByRole("button", { name: "1 live" }));
    await openSlot("Chamber dinner");
    const group = screen.getByRole("group", { name: "Record what the room is doing" });
    fireEvent.click(within(group).getByRole("button", { name: "Done" }));
    // The dinner is done and no longer live, yet its room and slot stay.
    expect(await screen.findByText("Done · recorded")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Grand Hall: Chamber dinner" })).toBeTruthy();
    expect(screen.getByText("Nothing is live")).toBeTruthy();
    // The count it was narrowed by stays, at nothing, to be let go.
    expect(within(counts).getByRole("button", { name: "0 live", pressed: true })).toBeTruthy();

    // The next action opens a room the count hides, and the slot shows.
    fireEvent.click(screen.getByRole("button", { name: "Close, back to the rooms" }));
    fireEvent.click(within(counts).getByRole("button", { name: "1 still to come" }));
    expect(screen.queryByRole("region", { name: "Grand Hall" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Next: Saloon · Awards lunch/u }));
    expect(screen.getByRole("region", { name: "Saloon: Awards lunch" })).toBeTruthy();
  });

  it("links each room the sentence names to its card on a phone, and puts Take it across the next action", async () => {
    const phone = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query === "(max-width: 760px)" || query === "(max-width: 767px)", media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    }));
    try {
      const atRisk = calendarFixture([
        liveBooking(),
        bookingAt("00000000-0000-4000-8000-0000000000c2", GRAND_HALL, "Ceilidh", 3 * 60, 5 * 60),
        bookingAt("00000000-0000-4000-8000-0000000000c3", GRAND_HALL, "Late bar", 5 * 60 + 5, 7 * 60),
        bookingAt("00000000-0000-4000-8000-0000000000c4", SALOON, "Recital", 45, 2 * 60),
      ]);
      getCalendarMock.mockResolvedValue({
        ...atRisk,
        conflicts: { ...atRisk.conflicts, conflicts: [{
          id: "x", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL,
          entryIds: ["00000000-0000-4000-8000-0000000000c2", "00000000-0000-4000-8000-0000000000c3"],
          explanation: "5 minutes between events; this changeover needs 60.",
        }] },
      } as CalendarResponse);
      const request = venueRequest({ createdAt: new Date(Date.now() - 3 * 60_000).toISOString() });
      const { container } = renderWithRequests(requestsLane([request]));
      await screen.findByText("Chamber dinner");
      const link = within(container.querySelector(".dayboard-summary") as HTMLElement).getByRole("link", { name: "Grand Hall" });
      const card = container.querySelector(`#${link.getAttribute("href")?.slice(1) ?? "none"}`);
      expect(card?.querySelector(".dayboard-room")?.getAttribute("aria-label")).toBe("Grand Hall");
      const scrolled = vi.fn();
      Object.defineProperty(card as HTMLElement, "scrollIntoView", { value: scrolled, configurable: true });
      fireEvent.click(link);
      expect(scrolled).toHaveBeenCalledTimes(1);
      // The keyboard and a screen reader land on the card, not only the eye.
      expect(document.activeElement).toBe(card?.querySelector(".dayboard-room"));
      // A count that hides the room lets go of the rooms before it goes there.
      fireEvent.click(within(screen.getByRole("group", { name: "The day in numbers" })).getByRole("button", { name: /1 setting up/u }));
      expect(container.querySelector(".dayboard-room-item:not([hidden]) .dayboard-room[aria-label='Grand Hall']")).toBeNull();
      const reached = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
      fireEvent.click(within(container.querySelector(".dayboard-summary") as HTMLElement).getByRole("link", { name: "Grand Hall" }));
      expect(reached).toHaveBeenCalledTimes(1);
      reached.mockRestore();
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Grand Hall");
      expect(within(screen.getByRole("group", { name: "The day in numbers" })).queryByRole("button", { pressed: true })).toBeNull();
      // The one to take now, with Take it across the card.
      expect(within(container.querySelector(".dayboard-next") as HTMLElement).getByRole("button", { name: "Take it" }).className).toContain("dayboard-take");
    } finally {
      phone.mockRestore();
    }
  });

  it("keeps the keyboard on a slot that moves from All of today to what the room is doing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    try {
      getCalendarMock.mockResolvedValue(calendarFixture([
        bookingAt("00000000-0000-4000-8000-0000000000c5", GRAND_HALL, "Lunch", -60, 1),
        bookingAt("00000000-0000-4000-8000-0000000000c6", GRAND_HALL, "Supper", 5 * 60, 7 * 60),
      ]));
      const { container } = render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
      for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); });
      openAllOfToday("Grand Hall");
      const supper = screen.getByRole("button", { name: /^Supper,/u });
      expect(supper.className).toContain("is-line");
      act(() => { supper.focus(); });
      // The lunch ends: the supper becomes what the room will do first.
      await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
      const moved = container.querySelector(".dayboard-slab[data-booking='00000000-0000-4000-8000-0000000000c6']");
      expect(moved?.className).toContain("is-lead");
      expect(document.activeElement).toBe(moved);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives the keyboard the room's All of today when the slot it was on ends and folds away, and leaves it there", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
    try {
      // Over an hour and a minute from now, once its clear-down has run too.
      getCalendarMock.mockResolvedValue(calendarFixture([
        bookingAt("00000000-0000-4000-8000-0000000000c5", GRAND_HALL, "Lunch", -60, 1),
        bookingAt("00000000-0000-4000-8000-0000000000c6", GRAND_HALL, "Supper", 5 * 60, 7 * 60),
      ]));
      render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
      for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); });
      const lunch = screen.getByRole("button", { name: /^Lunch,/u });
      expect(lunch.className).toContain("is-lead");
      act(() => { lunch.focus(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(62 * 60_000); });
      expect(document.querySelector(".is-lead")?.getAttribute("aria-label")).toMatch(/^Supper,/u);
      const fold = screen.getByRole("button", { name: "All of today" });
      expect(document.activeElement).toBe(fold);
      // Another tick draws the board again and moves nothing.
      await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
      expect(document.activeElement).toBe(fold);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the paper register's landmark is still named for the staff shell's header", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([liveBooking()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    expect(screen.getByRole("main", { name: "The Day Board" })).toBeTruthy();
  });
});

const CHANGE_ID = "00000000-0000-4000-8000-0000000000d1";
const DINNER_BOOKING = "00000000-0000-4000-8000-0000000000b1";

/** Where a Diary move put the dinner: `hours` from the start of today's dinner, on its own length. */
function placeFrom(hours: number): Record<string, unknown> {
  const dinner = liveBooking();
  return {
    spaceId: GRAND_HALL,
    startsAt: new Date(Date.parse(dinner.startsAt) + hours * 3_600_000).toISOString(),
    endsAt: new Date(Date.parse(dinner.endsAt) + hours * 3_600_000).toISOString(),
  };
}

function timesMoved(minutesAgo: number, id = CHANGE_ID, sourceId = EVENT_ID, movedTo: Record<string, unknown> | null = placeFrom(1)): Record<string, unknown> {
  return {
    id, eventId: EVENT_ID, venueId: VENUE, configurationId: null, proposalId: null, handoffPackId: null,
    actorUserId: null, actorRole: "staff", actorLabel: "Diary desk", sourceKind: "event", sourceId,
    title: "Times moved",
    summary: "Grand Hall: Sat 14 Nov, 18:00 – 23:00 to Sat 14 Nov, 19:00 – Sun 15 Nov, 00:00.",
    beforeSummary: "Grand Hall, Sat 14 Nov, 18:00 – 23:00",
    afterSummary: "Grand Hall, Sat 14 Nov, 19:00 – Sun 15 Nov, 00:00",
    affectedSurfaces: ["timings"], audienceRoles: ["staff", "hallkeeper"], riskLevel: "attention",
    requiresHallkeeperAcknowledgement: true,
    createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    movedTo,
  };
}

/** An edit to the event itself, as an older row wrote it: its Was and Now
 *  carry only the guests, whatever else changed. */
function eventEdited(minutesAgo: number, id: string, summary: string): Record<string, unknown> {
  return {
    ...timesMoved(minutesAgo, id, EVENT_ID, null), title: "Event plan updated", summary,
    beforeSummary: "80 guests", afterSummary: "80 guests", affectedSurfaces: ["timings"],
  };
}

type Waiting = { readonly eventId: string; readonly changes: readonly Record<string, unknown>[]; readonly lastAcknowledgement: unknown };

/** The API as the board meets it: it remembers what the floor acknowledged. */
function serve(entries: readonly Waiting[]): void {
  const acknowledged = new Set<string>();
  floor.awaiting.mockImplementation(() => Promise.resolve(entries.map((entry) => ({
    ...entry,
    changes: entry.changes.filter((change) => !acknowledged.has(String(change["id"]))),
    lastAcknowledgement: entry.changes.some((change) => acknowledged.has(String(change["id"])))
      ? { at: new Date().toISOString(), by: "Elaine", byUserId: "00000000-0000-4000-8000-0000000000ff" }
      : entry.lastAcknowledgement,
  }))));
  floor.acknowledge.mockImplementation((_eventId, input) => {
    acknowledged.add(input.changeId);
    return Promise.resolve({});
  });
}

/** Each read of the calendar is a fresh answer, as it is over the network. */
function calendarOf(entries: () => CalendarResponse["entries"]): void {
  const first = calendarFixture(entries());
  getCalendarMock.mockImplementation(() => Promise.resolve({ ...first, entries: entries() }));
}

describe("DayBoardPage: what changed since the floor last looked", () => {
  // An acknowledgement half an hour ago is yesterday's just after midnight.
  beforeEach(atMidday);
  afterEach(() => { vi.useRealTimers(); });

  it("marks the slot whose event has a change to read, and says so in the day's sentence", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    renderBoard();
    const slab = await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u });
    expect(within(slab).getByText("Changed")).toBeTruthy();
    expect(floor.awaiting.mock.calls.map(([eventIds]) => eventIds)).toContainEqual([EVENT_ID]);
    await waitFor(() => { expect(screen.getByText(/has a change to read\./u).closest("p")?.textContent).toContain("Grand Hall has a change to read."); });
  });

  it("says on the closed All of today that a function under it has a change to read, and lets it go once the floor has it", async () => {
    const later = (id: string, title: string, from: number, eventId: string | null = null): CalendarResponse["entries"][number] => ({
      ...liveBooking(), id, title, eventId, startsAt: new Date(Date.now() + from * 60_000).toISOString(), endsAt: new Date(Date.now() + (from + 50) * 60_000).toISOString(),
    } as CalendarResponse["entries"][number]);
    getCalendarMock.mockResolvedValue(calendarFixture([
      liveBooking(),
      later("00000000-0000-4000-8000-0000000000c6", "Recital", 150),
      later("00000000-0000-4000-8000-0000000000c7", "Late bar", 300, EVENT_ID),
    ]));
    const change = timesMoved(20, CHANGE_ID, EVENT_ID, null);
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [change], lastAcknowledgement: null }]);
    renderBoard();
    const fold = await screen.findByRole("button", { name: "All of today, 1 changed, a function with a change to read" });
    expect(fold.textContent).toBe("All of today1 changed");
    // Nothing else on the closed card says it; the function's own mark waits inside the fold.
    expect(within(screen.getByRole("region", { name: "Grand Hall" })).getAllByText(/changed/iu).filter((mark) => mark.closest("[hidden]") === null)).toHaveLength(1);
    // Another device's Got it, read when somebody looks at this screen again.
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [], lastAcknowledgement: null }]);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(fold.getAttribute("aria-label")).toBeNull(); });
    expect(fold.textContent).toBe("All of today");
  });

  it("names the slab with the mark's own word, so a voice user can open it by what it shows", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    renderBoard();
    const slab = await screen.findByRole("button", { name: /, changed, a change to read/u });
    expect(within(slab).getByText("Changed")).toBeTruthy();
  });

  it("opens the change with Got it as the panel's one cream button, and puts it in hand for the floor", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    serve([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    expect(within(section).getByText("Times moved")).toBeTruthy();
    expect(within(section).getByText("Grand Hall, Sat 14 Nov, 18:00 – 23:00")).toBeTruthy();
    expect(within(section).getByText("Grand Hall, Sat 14 Nov, 19:00 – Sun 15 Nov, 00:00")).toBeTruthy();
    const gotIt = within(section).getByRole("button", { name: "Got it" });
    expect(gotIt.className).toContain("is-primary");
    // The facts to record wait their turn: one cream button on the panel.
    const facts = within(screen.getByRole("group", { name: "Record what the room is doing" })).getAllByRole("button");
    expect(facts.some((button) => button.className.includes("is-primary"))).toBe(false);

    act(() => { gotIt.focus(); });
    fireEvent.click(gotIt);
    await waitFor(() => { expect(floor.acknowledge).toHaveBeenCalledWith(EVENT_ID, { changeId: CHANGE_ID }); });
    const seenBy = await screen.findByText(/^You last acknowledged a change to this event, \d{2}:\d{2}\.$/u);
    expect(screen.queryByRole("region", { name: "What changed" })).toBeNull();
    expect(document.activeElement).toBe(seenBy);
    // In hand: the mark leaves the slot, and the facts take the cream button back.
    expect(screen.queryByText("Changed")).toBeNull();
    const after = within(screen.getByRole("group", { name: "Record what the room is doing" })).getAllByRole("button");
    expect(after[0]?.className).toContain("is-primary");
  });

  it("hands the keyboard to who has the changes when another device's Got it takes them from under it", async () => {
    // A fresh read each time, as the live calendar brings one: the board reads what changed with it.
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([bookingWithEvent()])));
    serve([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    act(() => { within(section).getByRole("button", { name: "Got it" }).focus(); });
    // Jamie at the door has it; the board learns so at its next read.
    serve([{ eventId: EVENT_ID, changes: [], lastAcknowledgement: { at: new Date().toISOString(), by: "Jamie at the door", byUserId: "00000000-0000-4000-8000-0000000000aa" } }]);
    act(() => { liveUpdate.current?.(); });
    const seenBy = await screen.findByText(/^Jamie at the door last acknowledged a change to this event, \d{2}:\d{2}\.$/u);
    expect(screen.queryByRole("region", { name: "What changed" })).toBeNull();
    expect(document.activeElement).toBe(seenBy);
    expect(floor.acknowledge).not.toHaveBeenCalled();
  });

  it("leaves the keyboard where it went when it left What changed before another device's Got it took the changes", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([bookingWithEvent()])));
    serve([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    const gotIt = within(section).getByRole("button", { name: "Got it" });
    act(() => { gotIt.focus(); });
    // A tap on the page: the keyboard leaves What changed for nowhere.
    act(() => { gotIt.blur(); });
    expect(document.activeElement).toBe(document.body);
    serve([{ eventId: EVENT_ID, changes: [], lastAcknowledgement: { at: new Date().toISOString(), by: "Jamie at the door", byUserId: "00000000-0000-4000-8000-0000000000aa" } }]);
    act(() => { liveUpdate.current?.(); });
    await screen.findByText(/^Jamie at the door last acknowledged a change to this event, \d{2}:\d{2}\.$/u);
    expect(screen.queryByRole("region", { name: "What changed" })).toBeNull();
    // Not pulled back to the panel: it had already left.
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves the keyboard where it went when it left during this device's own slow send", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([bookingWithEvent()])));
    serve([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    const sent = deferred<unknown>();
    floor.acknowledge.mockReturnValue(sent.promise);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    const gotIt = within(section).getByRole("button", { name: "Got it" });
    act(() => { gotIt.focus(); });
    fireEvent.click(gotIt);
    // While it sends, a tap on the page takes the keyboard out of What changed.
    act(() => { gotIt.blur(); });
    expect(document.activeElement).toBe(document.body);
    serve([{ eventId: EVENT_ID, changes: [], lastAcknowledgement: { at: new Date().toISOString(), by: "Elaine", byUserId: "00000000-0000-4000-8000-0000000000ab" } }]);
    await act(async () => { sent.resolve({}); await sent.promise; });
    await waitFor(() => { expect(screen.queryByRole("region", { name: "What changed" })).toBeNull(); });
    // The send landed with the keyboard elsewhere: it stays there.
    expect(document.activeElement).toBe(document.body);
  });

  it("acknowledges several changes oldest first with one button", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    const older = timesMoved(50, "00000000-0000-4000-8000-0000000000d2");
    serve([{ eventId: EVENT_ID, changes: [timesMoved(5), older], lastAcknowledgement: null }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*2 changes to read/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Got all 2" }));
    await waitFor(() => { expect(floor.acknowledge).toHaveBeenCalledTimes(2); });
    expect(floor.acknowledge.mock.calls.map(([, input]) => input.changeId)).toEqual(["00000000-0000-4000-8000-0000000000d2", CHANGE_ID]);
  });

  it("keeps the change waiting when the acknowledgement does not go through, says so, and reads again", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    // The server's own full stop is not doubled by the sentence around it.
    floor.acknowledge.mockRejectedValue(new Error("the connection dropped."));
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const gotIt = await screen.findByRole("button", { name: "Got it" });
    const reads = floor.awaiting.mock.calls.length;
    act(() => { gotIt.focus(); });
    fireEvent.click(gotIt);
    expect(await screen.findByText("Couldn’t send that: the connection dropped. Try again.")).toBeTruthy();
    await waitFor(() => { expect(floor.awaiting.mock.calls.length).toBeGreaterThan(reads); });
    // Never disabled, so the keyboard's place stays on it through a failed send.
    expect(screen.getByRole("button", { name: "Got it" }).hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Got it" }));
    expect(screen.getByText("Changed")).toBeTruthy();
  });

  it("does not ask twice when the server's own words already say to try again", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    // The server's answer to a lock conflict on Got it (409 RETRY_ANSWER).
    floor.acknowledge.mockRejectedValue(new ApiError(409, "Someone else changed this at the same moment. Please try again.", "RETRY_ANSWER"));
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Got it" }));
    expect(await screen.findByText("Couldn’t send that: Someone else changed this at the same moment. Please try again.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("try again. Try again.");
  });

  it("goes on past a change replaced on the server, shows the newer one, and says it moved again", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    const newerId = "00000000-0000-4000-8000-0000000000d7";
    const newer = { ...timesMoved(0, newerId), afterSummary: "Grand Hall, Sat 14 Nov, 20:00 – Sun 15 Nov, 01:00" };
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    floor.acknowledge.mockImplementation(() => {
      floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [newer], lastAcknowledgement: null }]);
      return Promise.reject(new ApiError(409, "This change was replaced by a newer one", "CHANGE_SUPERSEDED", { supersededBy: newerId }));
    });
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Got it" }));
    expect(await screen.findByText("It changed again before your Got it went through. This is where it stands now.")).toBeTruthy();
    const section = await screen.findByRole("region", { name: "What changed" });
    expect(within(section).getByText("Grand Hall, Sat 14 Nov, 20:00 – Sun 15 Nov, 01:00")).toBeTruthy();
    expect(screen.queryByText(/^Couldn’t send that/u)).toBeNull();
  });

  it("says at the foot when what changed could not be read, and beside its heading from when it is", async () => {
    // Held at 14:00, so that "20 min ago" is the same before and after.
    atMidday();
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockRejectedValue(new Error("502"));
    renderBoard();
    const missing = "What changed could not be read, so it is not shown. The board tries again each minute.";
    expect(await screen.findByText(missing)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,/u }));
    // Never read, the panel has no part for it, and none comes only to say so: the strip is in sight under it.
    const panel = await screen.findByRole("region", { name: "Grand Hall: Chamber dinner" });
    expect(within(panel).queryByText(/^What changed/u)).toBeNull();
    expect(screen.getByText(missing)).toBeTruthy();
    // Try again reads now.
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const changes = await screen.findByRole("region", { name: "What changed" });
    expect(screen.queryByText(missing)).toBeNull();
    // The next read fails: Got it stays under the finger, and the heading says from when they are.
    const before = changes.innerHTML;
    floor.awaiting.mockRejectedValue(new Error("502"));
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByText("What changed is as read at 14:00; it could not be read since. The board tries again each minute.");
    expect(marksOf(changes)).toEqual(["What changed: as read at 14:00"]);
    expect(withoutMarks(changes)).toBe(before);
  });

  it("reads what changed again when the day moves, not a minute later", async () => {
    calendarOf(() => [bookingWithEvent()]);
    renderBoard();
    await screen.findByText("Chamber dinner");
    await waitFor(() => { expect(floor.awaiting).toHaveBeenCalled(); });
    const before = floor.awaiting.mock.calls.length;
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(1)], lastAcknowledgement: null }]);
    act(() => { liveUpdate.current?.(); });
    expect(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u })).toBeTruthy();
    expect(floor.awaiting.mock.calls.length).toBeGreaterThan(before);
  });

  it("tells the day a function moved off it, in the panel's words, until the floor has it", async () => {
    let moved = false;
    calendarOf(() => (moved ? [] : [bookingWithEvent()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    // The notices' one live region is there before any notice, so what it says is announced.
    const spoken = (): string[] => screen.getAllByRole("status").map((element) => element.textContent ?? "");
    expect(spoken()).not.toContain("Chamber dinner has moved off this day.");
    // Its own region: other sections keep visually hidden status lines of their own.
    const notices = (): HTMLElement[] => screen.getAllByRole("status").filter((element) => element.classList.contains("dayboard-left-said"));
    const [region] = notices();
    expect(notices()).toHaveLength(1);
    expect(region?.isConnected).toBe(true);
    expect(region?.textContent).toBe("");
    // The dinner is moved to tomorrow: it leaves today's rooms, and its move waits.
    moved = true;
    serve([{ eventId: EVENT_ID, changes: [{ ...timesMoved(1, CHANGE_ID, DINNER_BOOKING, placeFrom(24)), summary: "Grand Hall: 1 day later.",
      beforeSummary: "Grand Hall, Sat 14 Nov, 18:00 – 23:00", afterSummary: "Grand Hall, Sun 15 Nov, 18:00 – 23:00" }], lastAcknowledgement: null }]);
    act(() => { liveUpdate.current?.(); });
    const head = await screen.findByText((_, element) => element?.tagName === "P" && element.textContent === "Chamber dinner has moved off this day.");
    expect(floor.awaiting.mock.calls.at(-1)?.[0]).toEqual([EVENT_ID]);
    const box = head.closest(".dayboard-moved-off");
    if (!(box instanceof HTMLElement)) throw new Error("expected the moved-off notice");
    // Announced in one sentence, by the same region that stood empty before
    // (a region mounted with its words is not reliably read); the notice itself
    // is no live region, and its Got it is described by that sentence.
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toBe(region);
    // Said on the tick after the region was emptied, so the words are announced.
    await waitFor(() => { expect(region?.textContent).toBe("Chamber dinner has moved off this day."); });
    expect(spoken()).toContain("Chamber dinner has moved off this day.");
    expect(box.getAttribute("role")).toBeNull();
    expect(within(box).getByRole("button", { name: "Got it" }).getAttribute("aria-describedby")).toBe(head.id);
    expect(within(box).getByText("Grand Hall, Sun 15 Nov, 18:00 – 23:00")).toBeTruthy();
    // Said once, by its Was and Now, as on the panel.
    expect(within(box).queryByText("Grand Hall: 1 day later.")).toBeNull();
    fireEvent.click(within(box).getByRole("button", { name: "Got it" }));
    await waitFor(() => { expect(floor.acknowledge).toHaveBeenCalledWith(EVENT_ID, { changeId: CHANGE_ID }); });
    await waitFor(() => { expect(document.querySelector(".dayboard-moved-off")).toBeNull(); });
  });

  it("says a function that left the day without a move is no longer on it, with its change in full", async () => {
    let cancelled = false;
    calendarOf(() => (cancelled ? [] : [bookingWithEvent()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    // The dinner is cancelled; an older edit to its hours still waits, its Was and Now both "80 guests".
    cancelled = true;
    serve([{ eventId: EVENT_ID, changes: [eventEdited(30, "00000000-0000-4000-8000-0000000000d6", "Chamber dinner: hours now Sat 14 Nov, 19:00 – 23:00.")], lastAcknowledgement: null }]);
    act(() => { liveUpdate.current?.(); });
    const head = await screen.findByText((_, element) => element?.tagName === "P" && element.textContent === "Chamber dinner is no longer on this day.");
    const box = head.closest(".dayboard-moved-off");
    if (!(box instanceof HTMLElement)) throw new Error("expected the notice");
    expect(within(box).getByText("Chamber dinner: hours now Sat 14 Nov, 19:00 – 23:00.")).toBeTruthy();
    expect(within(box).queryByText(/now 80 guests/u)).toBeNull();
    expect(screen.queryByText(/has moved off this day/u)).toBeNull();
  });

  it("gives the left-the-day notice the panel's working Got all, and the keyboard the day's sentence once it goes", async () => {
    let moved = false;
    calendarOf(() => (moved ? [] : [bookingWithEvent()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    moved = true;
    const sent = deferred<unknown>();
    serve([{ eventId: EVENT_ID, changes: [
      timesMoved(1, CHANGE_ID, DINNER_BOOKING, placeFrom(24)),
      eventEdited(5, "00000000-0000-4000-8000-0000000000d8", "Chamber dinner: guests 80 to 96."),
    ], lastAcknowledgement: null }]);
    const answer = floor.acknowledge.getMockImplementation();
    floor.acknowledge.mockImplementationOnce(async (eventId, input) => {
      await sent.promise;
      return answer?.(eventId, input);
    });
    act(() => { liveUpdate.current?.(); });
    const gotAll = await screen.findByRole("button", { name: "Got all 2" });
    act(() => { gotAll.focus(); });
    fireEvent.click(gotAll);
    await waitFor(() => { expect(gotAll.getAttribute("aria-busy")).toBe("true"); });
    expect(gotAll.getAttribute("aria-disabled")).toBe("true");
    expect(gotAll.querySelector(".vv-activity-indicator")).not.toBeNull();
    await act(async () => { sent.resolve({}); await Promise.resolve(); });
    await waitFor(() => { expect(document.querySelector(".dayboard-moved-off")).toBeNull(); });
    await waitFor(() => { expect(document.activeElement?.classList.contains("dayboard-summary") === true || document.activeElement?.id === "dayboard-title").toBe(true); });
  });

  it("keeps a change to the same event's booking on another day off this day's slots", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [
      timesMoved(10, "00000000-0000-4000-8000-0000000000d9", "00000000-0000-4000-8000-0000000000b9", placeFrom(24.5)),
      // And, as a control, a move of this day's own dinner within the day.
      timesMoved(5, "00000000-0000-4000-8000-0000000000da", DINNER_BOOKING, placeFrom(1)),
    ], lastAcknowledgement: null }]);
    renderBoard();
    // The dinner carries its own move, and only that one: the other day's stays on its own board.
    expect(await screen.findByRole("button", { name: /^Chamber dinner,.*changed, a change to read/u })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /changes to read/u })).toBeNull();
  });

  it("reads again after Got it, and clears a failure once the waiting changes are different", async () => {
    calendarOf(() => [bookingWithEvent()]);
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    floor.acknowledge.mockRejectedValueOnce(new Error("the connection dropped"));
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Got it" }));
    expect(await screen.findByText("Couldn’t send that: the connection dropped. Try again.")).toBeTruthy();
    // A colleague has it on another device, and a new change arrives: the old failure says nothing about it.
    serve([{ eventId: EVENT_ID, changes: [timesMoved(1, "00000000-0000-4000-8000-0000000000d9")], lastAcknowledgement: null }]);
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(screen.queryByText(/^Couldn’t send that/u)).toBeNull(); });
    const calls = floor.awaiting.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    await waitFor(() => { expect(floor.awaiting.mock.calls.length).toBeGreaterThan(calls); });
  });

  it("lets a manager say Got it, as anybody who works the floor may", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    useAuthStore.getState().setUser({ ...user, role: "manager" });
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    fireEvent.click(within(section).getByRole("button", { name: "Got it" }));
    await waitFor(() => { expect(floor.acknowledge).toHaveBeenCalledTimes(1); });
  });

  it("shows somebody who does not work the floor the change to read with no button", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    useAuthStore.getState().setUser({ ...user, role: "sales" });
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    expect(within(section).queryByRole("button")).toBeNull();
  });

  it("says a move once: the Was and Now lines, not the sentence too", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [
      timesMoved(20),
      { ...timesMoved(10, "00000000-0000-4000-8000-0000000000d3", EVENT_ID, null), title: "Event plan updated",
        summary: "Chamber dinner: guests 80 to 96; hours now Sat 14 Nov, 19:00 – 23:00.", beforeSummary: "80 guests", afterSummary: "96 guests",
        affectedSurfaces: ["guest_count", "timings"] },
    ], lastAcknowledgement: null }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*2 changes to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    expect(within(section).queryByText(/^Grand Hall: Sat 14 Nov/u)).toBeNull();
    // An event edit keeps its sentence: an older row's Was and Now carry only
    // the guests, so the hours would be lost without it.
    expect(within(section).getByText("Chamber dinner: guests 80 to 96; hours now Sat 14 Nov, 19:00 – 23:00.")).toBeTruthy();
    expect(within(section).getByText("96 guests")).toBeTruthy();
  });

  it("shows a moved booking's change on that booking alone, and an edit to the event on each of its rooms", async () => {
    const dinner = "00000000-0000-4000-8000-0000000000b2";
    getCalendarMock.mockResolvedValue(calendarFixture([
      bookingWithEvent(),
      { ...bookingWithEvent(), id: dinner, spaceId: SALOON, title: "Chamber dinner · Saloon" } as CalendarResponse["entries"][number],
    ]));
    serve([{ eventId: EVENT_ID, changes: [
      timesMoved(20, "00000000-0000-4000-8000-0000000000d4", dinner),
      timesMoved(10, "00000000-0000-4000-8000-0000000000d5", EVENT_ID),
    ], lastAcknowledgement: null }]);
    renderBoard();
    expect(await screen.findByRole("button", { name: /^Chamber dinner · Saloon,.*2 changes to read/u })).toBeTruthy();
    const hall = screen.getByRole("button", { name: /^Chamber dinner, .*a change to read/u });
    fireEvent.click(hall);
    fireEvent.click(await screen.findByRole("button", { name: "Got it" }));
    // Only what the Grand Hall's slot showed: the Saloon's own move still waits.
    await waitFor(() => { expect(floor.acknowledge).toHaveBeenCalledTimes(1); });
    expect(floor.acknowledge).toHaveBeenCalledWith(EVENT_ID, { changeId: "00000000-0000-4000-8000-0000000000d5" });
    expect(await screen.findByRole("button", { name: /^Chamber dinner · Saloon,.*a change to read/u })).toBeTruthy();
  });

  it("keeps a failed or working Got it on the slot it was pressed on, not on the event's other rooms", async () => {
    const saloon = "00000000-0000-4000-8000-0000000000b2";
    getCalendarMock.mockResolvedValue(calendarFixture([
      bookingWithEvent(),
      { ...bookingWithEvent(), id: saloon, spaceId: SALOON, title: "Chamber dinner · Saloon" } as CalendarResponse["entries"][number],
    ]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [
      timesMoved(20, "00000000-0000-4000-8000-0000000000d4", saloon),
      timesMoved(10, "00000000-0000-4000-8000-0000000000d5", DINNER_BOOKING),
    ], lastAcknowledgement: null }]);
    floor.acknowledge.mockRejectedValue(new Error("the connection dropped"));
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner, .*a change to read/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Got it" }));
    expect(await screen.findByText("Couldn’t send that: the connection dropped. Try again.")).toBeTruthy();
    // The Saloon's own move was never sent: its panel says nothing of the Grand Hall's failure.
    fireEvent.click(screen.getByRole("button", { name: /^Chamber dinner · Saloon,.*a change to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    expect(within(section).getByText("Times moved")).toBeTruthy();
    expect(screen.queryByText(/^Couldn’t send that/u)).toBeNull();
    expect(within(section).getByRole("button", { name: "Got it" }).getAttribute("aria-busy")).toBe("false");
  });

  it("leaves the mark off a function that has ended, and says a room holding several changes has changes to read", async () => {
    const ended = { ...bookingWithEvent(), id: "00000000-0000-4000-8000-0000000000b4", spaceId: SALOON, title: "Breakfast",
      startsAt: new Date(Date.now() - 5 * 3_600_000).toISOString(), endsAt: new Date(Date.now() - 3 * 3_600_000).toISOString() } as CalendarResponse["entries"][number];
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent(), ended]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(5), timesMoved(20, "00000000-0000-4000-8000-0000000000d2")], lastAcknowledgement: null }]);
    renderBoard();
    expect(await screen.findByRole("button", { name: /^Chamber dinner,.*2 changes to read/u })).toBeTruthy();
    // The ended breakfast waits under the Saloon's All of today, unmarked.
    openAllOfToday("Saloon");
    expect(screen.getByRole("button", { name: /^Breakfast,/u }).getAttribute("aria-label")).not.toMatch(/to read/u);
    await waitFor(() => { expect(screen.getByText(/has changes to read\./u).closest("p")?.textContent).toContain("Grand Hall has changes to read."); });
  });

  it("says who last acknowledged a change to the event, as the event's, once someone on the floor has", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [], lastAcknowledgement: { at: new Date(Date.now() - 30 * 60_000).toISOString(), by: "Jamie at the door", byUserId: "00000000-0000-4000-8000-0000000000aa" } }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,/u }));
    expect(await screen.findByText(/^Jamie at the door last acknowledged a change to this event, \d{2}:\d{2}\.$/u)).toBeTruthy();
    expect(screen.queryByText("Changed")).toBeNull();
  });

  /** The board's day as it reads it: the window of its calendar read for the day `offset` from today. */
  function boardDay(offset: number): { readonly fromMs: number; readonly toMs: number } | undefined {
    const read = getCalendarMock.mock.calls.find(([, from]) => from === dayRange(offset).from);
    return read === undefined ? undefined : { fromMs: Date.parse(read[1]), toMs: Date.parse(read[2]) };
  }

  it("reads what changed for the board's own day, and the next day's when it steps", async () => {
    calendarOf(() => [bookingWithEvent()]);
    renderBoard();
    await screen.findByText("Chamber dinner");
    await waitFor(() => { expect(floor.awaiting.mock.calls.map(([, day]) => day)).toContainEqual(boardDay(0)); });
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => { expect(floor.awaiting.mock.calls.map(([, day]) => day)).toContainEqual(boardDay(1)); });
  });

  it("shows a change with no place of its own on every slot of its event, as the server marks it", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    // A phase with no room: the calendar lists it nowhere, so no slot holds it.
    const roomless = { ...timesMoved(15, "00000000-0000-4000-8000-0000000000da", "00000000-0000-4000-8000-0000000000f7", null),
      title: "Event phase updated", summary: "Speeches phase changed: service notes.", beforeSummary: "Speeches, 20 min", afterSummary: "Speeches, 20 min",
      affectedSurfaces: ["service_notes"], eventWide: true };
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [roomless], truncated: false, lastAcknowledgement: null }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    expect(within(section).getByText("Speeches phase changed: service notes.")).toBeTruthy();
  });

  it("says when an event has more changes waiting than the board shows at once", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [{ ...timesMoved(20, CHANGE_ID, EVENT_ID, null), eventWide: true }], truncated: true, lastAcknowledgement: null }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    expect(within(section).getByText("More changes to this event are waiting than the board shows at once. The rest appear once the floor has these.")).toBeTruthy();
  });

  it("says where an event's other changes wait on a slot that lists none of them", async () => {
    const saloon = "00000000-0000-4000-8000-0000000000b2";
    getCalendarMock.mockResolvedValue(calendarFixture([
      bookingWithEvent(),
      { ...bookingWithEvent(), id: saloon, spaceId: SALOON, title: "Chamber dinner · Saloon" } as CalendarResponse["entries"][number],
    ]));
    // The read's newest are all the Saloon's: any of the Grand Hall's are among the rest.
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [
      timesMoved(10, "00000000-0000-4000-8000-0000000000d4", saloon),
    ], truncated: true, lastAcknowledgement: null }]);
    renderBoard();
    await screen.findByRole("button", { name: /^Chamber dinner · Saloon,.*a change to read/u });
    await openSlot("Chamber dinner");
    expect(await screen.findByText("More changes to this event are waiting than the board shows at once. Any for this booking appear once the floor has read those on the event's other bookings.")).toBeTruthy();
    expect(screen.queryByText(/The rest appear once the floor has these/u)).toBeNull();
    expect(screen.queryByRole("region", { name: "What changed" })).toBeNull();
  });

  it("reads an answer from an API without the newer fields as it read one before", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    const unseenPhase = { ...timesMoved(15, "00000000-0000-4000-8000-0000000000db", "00000000-0000-4000-8000-0000000000f9", null),
      title: "Event phase updated", summary: "Toasts phase changed: timings." };
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [
      eventEdited(10, "00000000-0000-4000-8000-0000000000dc", "Chamber dinner: guests 80 to 96."), unseenPhase,
    ], lastAcknowledgement: null }]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const section = await screen.findByRole("region", { name: "What changed" });
    expect(within(section).getByText("Chamber dinner: guests 80 to 96.")).toBeTruthy();
    expect(screen.queryByText("Toasts phase changed: timings.")).toBeNull();
    expect(screen.queryByText(/More changes to this event are waiting/u)).toBeNull();
  });

  it("keeps the panel, its working Got it and the keyboard through a replaced Got it until the board has read again, then says so in the same live line", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([bookingWithEvent()]));
    const newerId = "00000000-0000-4000-8000-0000000000d7";
    const newer = { ...timesMoved(0, newerId), afterSummary: "Grand Hall, Sat 14 Nov, 20:00 – Sun 15 Nov, 01:00" };
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20)], lastAcknowledgement: null }]);
    const reread = deferred<unknown[]>();
    floor.acknowledge.mockImplementation(() => {
      floor.awaiting.mockImplementation(() => reread.promise);
      return Promise.reject(new ApiError(409, "This change was replaced by a newer one", "CHANGE_SUPERSEDED", { supersededBy: newerId }));
    });
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,.*a change to read/u }));
    const gotIt = await screen.findByRole("button", { name: "Got it" });
    const live = document.querySelector(".dayboard-changes-status");
    expect(live).not.toBeNull();
    const reads = floor.awaiting.mock.calls.length;
    act(() => { gotIt.focus(); });
    fireEvent.click(gotIt);
    await waitFor(() => { expect(floor.awaiting.mock.calls.length).toBeGreaterThan(reads); });
    await act(async () => { await Promise.resolve(); });
    // While the board reads again: the change stays, the button works on, the keyboard stays with it.
    expect(within(screen.getByRole("region", { name: "What changed" })).getByText("Grand Hall, Sat 14 Nov, 19:00 – Sun 15 Nov, 00:00")).toBeTruthy();
    expect(document.activeElement).toBe(gotIt);
    expect(gotIt.getAttribute("aria-busy")).toBe("true");
    // The floor's answer: the newer change stands in the old one's place, said in the live line that was there all along.
    await act(async () => { reread.resolve([{ eventId: EVENT_ID, changes: [newer], lastAcknowledgement: null }]); await Promise.resolve(); });
    await waitFor(() => { expect(gotIt.getAttribute("aria-busy")).toBe("false"); });
    expect(within(screen.getByRole("region", { name: "What changed" })).getByText("Grand Hall, Sat 14 Nov, 20:00 – Sun 15 Nov, 01:00")).toBeTruthy();
    expect(document.querySelector(".dayboard-changes-status")).toBe(live);
    expect(live?.textContent).toBe("It changed again before your Got it went through. This is where it stands now.");
    expect(document.activeElement).toBe(gotIt);
  });

  it("keeps a left-the-day notice and the keyboard on it through a replaced Got it until the board has read again", async () => {
    let moved = false;
    calendarOf(() => (moved ? [] : [bookingWithEvent()]));
    renderBoard();
    await screen.findByText("Chamber dinner");
    moved = true;
    const newerId = "00000000-0000-4000-8000-0000000000d7";
    const newer = { ...timesMoved(0, newerId, DINNER_BOOKING, placeFrom(48)), afterSummary: "Grand Hall, Mon 16 Nov, 18:00 – 23:00" };
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(1, CHANGE_ID, DINNER_BOOKING, placeFrom(24))], lastAcknowledgement: null }]);
    const reread = deferred<unknown[]>();
    floor.acknowledge.mockImplementation(() => {
      floor.awaiting.mockImplementation(() => reread.promise);
      return Promise.reject(new ApiError(409, "This change was replaced by a newer one", "CHANGE_SUPERSEDED", { supersededBy: newerId }));
    });
    act(() => { liveUpdate.current?.(); });
    const head = await screen.findByText((_, element) => element?.tagName === "P" && element.textContent === "Chamber dinner has moved off this day.");
    const box = head.closest(".dayboard-moved-off");
    if (!(box instanceof HTMLElement)) throw new Error("expected the moved-off notice");
    const gotIt = within(box).getByRole("button", { name: "Got it" });
    const reads = floor.awaiting.mock.calls.length;
    act(() => { gotIt.focus(); });
    fireEvent.click(gotIt);
    await waitFor(() => { expect(floor.awaiting.mock.calls.length).toBeGreaterThan(reads); });
    await act(async () => { await Promise.resolve(); });
    expect(document.contains(box)).toBe(true);
    expect(document.activeElement).toBe(gotIt);
    expect(gotIt.getAttribute("aria-busy")).toBe("true");
    await act(async () => { reread.resolve([{ eventId: EVENT_ID, changes: [newer], lastAcknowledgement: null }]); await Promise.resolve(); });
    await waitFor(() => { expect(within(box).getByText("Grand Hall, Mon 16 Nov, 18:00 – 23:00")).toBeTruthy(); });
    expect(within(box).getByText("It changed again before your Got it went through. This is where it stands now.")).toBeTruthy();
    expect(document.activeElement).toBe(gotIt);
  });

  it("says nothing of a change taken back before Got it went through, keeps the keyboard on the next step, and says nothing under a later change", async () => {
    const saloon = "00000000-0000-4000-8000-0000000000b2";
    calendarOf(() => [
      bookingWithEvent(),
      { ...bookingWithEvent(), id: saloon, spaceId: SALOON, title: "Chamber dinner · Saloon" } as CalendarResponse["entries"][number],
    ]);
    const undone = timesMoved(20, "00000000-0000-4000-8000-0000000000e7", DINNER_BOOKING);
    const elsewhere = timesMoved(30, "00000000-0000-4000-8000-0000000000e8", saloon);
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [undone, elsewhere], lastAcknowledgement: null }]);
    // The office took the move back before the Got it arrived: nothing replaced it.
    floor.acknowledge.mockImplementation(() => {
      floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [elsewhere], lastAcknowledgement: null }]);
      return Promise.reject(new ApiError(409, "This change was replaced by a newer one", "CHANGE_SUPERSEDED", { supersededBy: null }));
    });
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner, .*a change to read/u }));
    const gotIt = await screen.findByRole("button", { name: "Got it" });
    act(() => { gotIt.focus(); });
    fireEvent.click(gotIt);
    await waitFor(() => { expect(screen.queryByRole("region", { name: "What changed" })).toBeNull(); });
    expect(screen.queryByText(/It changed again/u)).toBeNull();
    // The keyboard goes to the panel's next step, not to the page.
    const facts = within(screen.getByRole("group", { name: "Record what the room is doing" })).getAllByRole("button");
    expect(document.activeElement).toBe(facts[0]);
    // Hours later the office moves the dinner for real: its change is read as itself.
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(0, "00000000-0000-4000-8000-0000000000e9", DINNER_BOOKING, placeFrom(2)), elsewhere], lastAcknowledgement: null }]);
    act(() => { liveUpdate.current?.(); });
    await screen.findByRole("region", { name: "What changed" });
    expect(screen.queryByText(/It changed again/u)).toBeNull();
  });

  it("hands the keyboard on in the commit that takes What changed away, even when React yields between its tasks as on a busy machine", async () => {
    const saloon = "00000000-0000-4000-8000-0000000000b2";
    calendarOf(() => [
      bookingWithEvent(),
      { ...bookingWithEvent(), id: saloon, spaceId: SALOON, title: "Chamber dinner · Saloon" } as CalendarResponse["entries"][number],
    ]);
    const undone = timesMoved(20, "00000000-0000-4000-8000-0000000000e7", DINNER_BOOKING);
    const elsewhere = timesMoved(30, "00000000-0000-4000-8000-0000000000e8", saloon);
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [undone, elsewhere], lastAcknowledgement: null }]);
    floor.acknowledge.mockImplementation(() => {
      floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [elsewhere], lastAcknowledgement: null }]);
      return Promise.reject(new ApiError(409, "This change was replaced by a newer one", "CHANGE_SUPERSEDED", { supersededBy: null }));
    });
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner, .*a change to read/u }));
    const gotIt = await screen.findByRole("button", { name: "Got it" });
    act(() => { gotIt.focus(); });
    // Where the keyboard is the first moment anything outside React can see the section gone.
    let focusWhenGone: Element | null | undefined;
    const watcher = new MutationObserver(() => {
      if (focusWhenGone === undefined && document.querySelector(".dayboard-changes") === null) focusWhenGone = document.activeElement;
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    const restore = schedulerYieldingEveryTask();
    try {
      fireEvent.click(gotIt);
      await waitFor(() => { expect(screen.queryByRole("region", { name: "What changed" })).toBeNull(); });
    } finally {
      restore();
      watcher.disconnect();
    }
    const facts = within(screen.getByRole("group", { name: "Record what the room is doing" })).getAllByRole("button");
    expect(focusWhenGone).toBe(facts[0]);
    expect(document.activeElement).toBe(facts[0]);
  });

  it("ties 'It changed again' to the change that replaced it, and lets it go once that one is in hand", async () => {
    const saloon = "00000000-0000-4000-8000-0000000000b2";
    calendarOf(() => [
      bookingWithEvent(),
      { ...bookingWithEvent(), id: saloon, spaceId: SALOON, title: "Chamber dinner · Saloon" } as CalendarResponse["entries"][number],
    ]);
    const newerId = "00000000-0000-4000-8000-0000000000d7";
    const newer = { ...timesMoved(0, newerId, DINNER_BOOKING), afterSummary: "Grand Hall, Sat 14 Nov, 20:00 – Sun 15 Nov, 01:00" };
    const elsewhere = timesMoved(30, "00000000-0000-4000-8000-0000000000e8", saloon);
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(20, CHANGE_ID, DINNER_BOOKING), elsewhere], lastAcknowledgement: null }]);
    floor.acknowledge.mockImplementation(() => {
      floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [newer, elsewhere], lastAcknowledgement: null }]);
      return Promise.reject(new ApiError(409, "This change was replaced by a newer one", "CHANGE_SUPERSEDED", { supersededBy: newerId }));
    });
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner, .*a change to read/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Got it" }));
    expect(await screen.findByText("It changed again before your Got it went through. This is where it stands now.")).toBeTruthy();
    // A colleague has the newer change on another device; later the dinner moves again. The Saloon's change waits throughout.
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [elsewhere], lastAcknowledgement: { at: new Date().toISOString(), by: "Jamie at the door", byUserId: "00000000-0000-4000-8000-0000000000aa" } }]);
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(screen.queryByRole("region", { name: "What changed" })).toBeNull(); });
    floor.awaiting.mockResolvedValue([{ eventId: EVENT_ID, changes: [timesMoved(0, "00000000-0000-4000-8000-0000000000e9", DINNER_BOOKING, placeFrom(2)), elsewhere], lastAcknowledgement: null }]);
    act(() => { liveUpdate.current?.(); });
    await screen.findByRole("region", { name: "What changed" });
    expect(screen.queryByText(/It changed again/u)).toBeNull();
  });
});

describe("DayBoardPage: the building", () => {
  // The dinner is this evening's: past by 23:00, when the wall would drop it.
  beforeEach(atMidday);
  afterEach(() => { vi.useRealTimers(); });

  const ALARM = "00000000-0000-4000-8000-0000000006c1";
  const KEYS = "00000000-0000-4000-8000-0000000006c2";
  const CONFERENCE_EVENT = "00000000-0000-4000-8000-0000000000e9";
  const tonight = (hours: number): string => new Date(Date.parse(dayRange(0).from) + hours * 3_600_000).toISOString();
  /** The board's own words for an instant: its hour and minute on the venue's clock. */
  const at = (iso: string): string => formatWallTime(Date.parse(iso), "Europe/London");

  function day(): CalendarResponse["entries"] {
    return [
      { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b8", title: "Dinner", eventId: "00000000-0000-4000-8000-0000000000e8", startsAt: tonight(18), endsAt: tonight(22) },
    ] as CalendarResponse["entries"];
  }

  /** Today's lunch, and tomorrow's conference's setup on today's read, as the calendar returns a phase:
   *  saying how its event is booked, or, from an older server, not. */
  function lunchAndSetup(setupFrom: number, setupTo: number, eventBooking?: "ink" | "hold" | null): CalendarResponse["entries"] {
    return [
      { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b9", title: "Trades lunch", eventId: "00000000-0000-4000-8000-0000000000ea", startsAt: tonight(12), endsAt: tonight(15) },
      { entryType: "phase", id: "00000000-0000-4000-8000-0000000007a1", spaceId: GRAND_HALL, eventId: CONFERENCE_EVENT, eventName: "Trades conference",
        name: "Setup", startsAt: tonight(setupFrom), endsAt: tonight(setupTo), sortOrder: 0, ...(eventBooking === undefined ? {} : { eventBooking }) },
    ] as CalendarResponse["entries"];
  }

  /** The building's one line, once it reads `words`. */
  async function line(words: string): Promise<HTMLElement> {
    const section = await screen.findByRole("region", { name: "The building" });
    return await waitFor(() => within(section).getByText(words));
  }

  it("says when the building opens and locks up, and lets the floor tick its own checks", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    checksApi.get.mockImplementation((_venueId, shown) => Promise.resolve({
      day: shown, opening: [{ id: ALARM, kind: "opening", label: "Alarm unset", retired: false, mark: null }], lockup: [],
    }));
    checksApi.mark.mockImplementation(() => Promise.resolve({
      id: ALARM, kind: "opening", label: "Alarm unset", retired: false, mark: { doneAt: new Date().toISOString(), doneByUserId: null, doneByName: "Elaine" },
    }));
    renderBoard();
    // The dinner's own hours: no setup phase and no turn-round rule, so it opens at its doors and locks up at its end.
    await line(`Open by ${at(tonight(18))} · Lock up after ${at(tonight(22))} · opening 0 of 1`);
    const section = screen.getByRole("region", { name: "The building" });
    fireEvent.click(within(section).getByText("The building"));
    expect(within(section).getByText(`· Dinner begins`, { exact: false })).toBeTruthy();
    fireEvent.click(within(section).getByRole("checkbox", { name: "Alarm unset" }));
    await waitFor(() => { expect(checksApi.mark).toHaveBeenCalled(); });
    // Ticked against the board's own day (the tests' venue keeps midnight).
    expect(checksApi.mark.mock.calls[0]).toEqual([VENUE, ALARM, msToWallInput(Date.now(), "Europe/London").slice(0, 10)]);
    expect(await within(section).findByText(/^Elaine · \d{2}:\d{2}$/u)).toBeTruthy();
    // Suppliers are read from a day and a half before the day too, for whoever is still in.
    expect(arrivalsApi.list).toHaveBeenCalledWith(VENUE, Date.parse(dayRange(0).from) - 36 * 3_600_000, Date.parse(dayRange(0).to));
  });

  it("offers the office the lists' editor on today's board and later ones, never on a past day's", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    useAuthStore.getState().setUser({ ...user, role: "admin" });
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    renderBoard();
    /** The building's section on the day now shown, opened. */
    const opened = async (): Promise<HTMLElement> => {
      const section = await screen.findByRole("region", { name: "The building" });
      if (section.querySelector("details")?.open !== true) fireEvent.click(within(section).getByText("The building"));
      return section;
    };
    expect(await within(await opened()).findByRole("button", { name: "Write the opening checks" })).toBeTruthy();
    const shown = screen.getByLabelText<HTMLInputElement>("Day");
    const today = shown.value;
    // Yesterday's lists are a record: read, never written.
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(shown.value < today).toBe(true);
    await waitFor(() => { expect(checksApi.get).toHaveBeenCalledWith(VENUE, shown.value); });
    const past = await opened();
    expect(await within(past).findByText("No opening checks were set up for this day.")).toBeTruthy();
    expect(within(past).queryByRole("button", { name: /^(Write|Change) the / })).toBeNull();
    // Tomorrow's list is the venue's list now: the office writes it there too.
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect(shown.value > today).toBe(true);
    expect(await within(await opened()).findByRole("button", { name: "Write the opening checks" })).toBeTruthy();
  });

  it("reads no checks on the wall, which ticks nothing", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    render(<MemoryRouter initialEntries={["/hallkeeper/today?register=wall"]}><DayBoardPage /></MemoryRouter>);
    expect(await screen.findByText("Dinner")).toBeTruthy();
    expect(checksApi.get).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "The building" })).toBeNull();
  });

  it("means no lock-up tonight when tomorrow's setup on today's read runs through the night", async () => {
    serveToday(calendarFixture(lunchAndSetup(22, 33)));
    renderBoard();
    await line(`Open by ${at(tonight(12))} · No lock-up tonight`);
    fireEvent.click(screen.getByText("The building"));
    expect(screen.getByText("No lock-up tonight: Trades conference setup runs through the night.")).toBeTruthy();
    // Tomorrow's booking is not on today's board: only its setup tonight counts here.
    expect(screen.queryByText("Trades conference")).toBeNull();
  });

  it("locks up after tomorrow's setup this evening, not after the day's own last booking", async () => {
    serveToday(calendarFixture(lunchAndSetup(18, 21)));
    renderBoard();
    await line(`Open by ${at(tonight(12))} · Lock up after ${at(tonight(21))}`);
    fireEvent.click(screen.getByText("The building"));
    expect(screen.getByText("· Trades conference setup ends", { exact: false })).toBeTruthy();
  });

  it("holds the lock-up for a long booking's breakdown on its last day, read as the calendar gives it", async () => {
    const FAIR_EVENT = "00000000-0000-4000-8000-0000000000eb";
    serveToday(calendarFixture([
      { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000ba", title: "Print fair", eventId: FAIR_EVENT, startsAt: tonight(-38), endsAt: tonight(17) },
      { entryType: "phase", id: "00000000-0000-4000-8000-0000000007a2", spaceId: GRAND_HALL, eventId: FAIR_EVENT, eventName: "Print fair",
        name: "Breakdown", startsAt: tonight(17), endsAt: tonight(21), sortOrder: 0, eventBooking: "ink" },
    ] as CalendarResponse["entries"]));
    renderBoard();
    const section = await screen.findByRole("region", { name: "The building" });
    await waitFor(() => { expect(section.querySelector(".dayboard-building-line")?.textContent ?? "").toContain(`Lock up after ${at(tonight(21))}`); });
    fireEvent.click(within(section).getByText("The building"));
    expect(within(section).getByText("· Print fair breakdown ends", { exact: false })).toBeTruthy();
    // Its breakdown opens the building at 17:00, which says nothing of the hour the fair itself opened today.
    expect(within(section).getByText(/^Print fair runs from .*; its opening hour today is not on the Diary\.$/u)).toBeTruthy();
  });

  it("sets no lock-up from a long booking's phases on a day it runs on past, and opens for them, read as the calendar gives it", async () => {
    const FAIR_EVENT = "00000000-0000-4000-8000-0000000000eb";
    const fair = (startsAt: string, endsAt: string): CalendarResponse["entries"][number] =>
      ({ ...liveBooking(), id: "00000000-0000-4000-8000-0000000000ba", title: "Print fair", eventId: FAIR_EVENT, startsAt, endsAt }) as CalendarResponse["entries"][number];
    const fairPhase = (name: string, from: number, to: number): CalendarResponse["entries"][number] =>
      ({ entryType: "phase", id: "00000000-0000-4000-8000-0000000007a3", spaceId: GRAND_HALL, eventId: FAIR_EVENT, eventName: "Print fair",
        name, startsAt: tonight(from), endsAt: tonight(to), sortOrder: 0, eventBooking: "ink" }) as CalendarResponse["entries"][number];
    /** The building's line and body, opened, once the line has read the open-by. */
    const opened = async (openBy: string): Promise<HTMLElement> => {
      const section = await screen.findByRole("region", { name: "The building" });
      await waitFor(() => { expect(section.querySelector(".dayboard-building-line")?.textContent ?? "").toContain(`Open by ${openBy}`); });
      fireEvent.click(within(section).getByText("The building"));
      return section;
    };
    // Its first day: a setup this morning before its doors, and nothing else on.
    serveToday(calendarFixture([fair(tonight(10), tonight(24 * 3 + 17)), fairPhase("Setup", 8, 10)]));
    renderBoard();
    const first = await opened(at(tonight(8)));
    expect(first.querySelector(".dayboard-building-line")?.textContent ?? "").not.toMatch(/Lock up/u);
    expect(within(first).getByText("· Print fair sets up", { exact: false })).toBeTruthy();
    expect(within(first).getByText(/^Print fair runs from .*; its closing hour today is not on the Diary\.$/u)).toBeTruthy();
    cleanup();
    // A day in between: a trade preview this morning, and a dinner this evening.
    serveToday(calendarFixture([
      fair(tonight(-38), tonight(24 + 17)), fairPhase("Trade preview", 8, 10),
      { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b8", title: "Dinner", eventId: "00000000-0000-4000-8000-0000000000e8", startsAt: tonight(18), endsAt: tonight(22) },
    ] as CalendarResponse["entries"]));
    renderBoard();
    const between = await opened(at(tonight(8)));
    expect(between.querySelector(".dayboard-building-line")?.textContent ?? "").toContain(`Open by ${at(tonight(8))} · Lock up after ${at(tonight(22))} · Print fair runs all day`);
    expect(within(between).getByText("· Print fair trade preview begins", { exact: false })).toBeTruthy();
    expect(within(between).getByText(/^Print fair runs from .*; its daily hours are not on the Diary\.$/u)).toBeTruthy();
  });

  it("says tomorrow's setup is provisional when its event is only held, and leaves out one booked nowhere", async () => {
    serveToday(calendarFixture(lunchAndSetup(22, 33, "hold")));
    renderBoard();
    await line(`Open by ${at(tonight(12))} · No lock-up tonight`);
    fireEvent.click(screen.getByText("The building"));
    expect(screen.getByText("No lock-up tonight: Trades conference setup (provisional) runs through the night.")).toBeTruthy();
    cleanup();
    // Interest only, or an event with no booking: its setup keeps nobody in.
    serveToday(calendarFixture(lunchAndSetup(22, 33, null)));
    renderBoard();
    await line(`Open by ${at(tonight(12))} · Lock up after ${at(tonight(15))}`);
    expect(screen.queryByText(/Trades conference/u)).toBeNull();
  });

  it("says at the foot when the suppliers could not be read, and beside its times that they are not counted, and reads them on a press", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    arrivalsApi.list.mockRejectedValue(new Error("offline"));
    renderBoard();
    const hours = `Open by ${at(tonight(18))} · Lock up after ${at(tonight(22))}`;
    const notice = await screen.findByText("The suppliers could not be read, so they are not shown. The board tries again each minute.");
    expect(notice.closest(".dayboard-foot")).not.toBeNull();
    await line(`${hours} · suppliers not counted`);
    // A press in vain leaves all the words as they are, and is answered after them.
    const said = notice.textContent ?? "";
    fireEvent.click(screen.getByRole("button", { name: "Try again to read the suppliers" }));
    await waitFor(() => { expect(notice.textContent).toMatch(/ Tried again at \d{2}:\d{2}\.$/u); });
    expect(notice.textContent?.startsWith(said)).toBe(true);
    const reads = arrivalsApi.list.mock.calls.length;
    arrivalsApi.list.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Try again to read the suppliers" }));
    await waitFor(() => { expect(arrivalsApi.list.mock.calls.length).toBeGreaterThan(reads); });
    await waitFor(() => { expect(screen.queryByText(/^The suppliers /u)).toBeNull(); });
    await line(hours);
    // Later they cannot be read again: from when they are is said there too, and the line is as it was.
    arrivalsApi.list.mockRejectedValue(new Error("offline"));
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText(/^The suppliers are as read at \d{2}:\d{2}; they could not be read since\. The board tries again each minute\.$/u)).toBeTruthy();
    await line(hours);
  });

  it("says at the foot when the building's checks could not be read, but not for a venue that keeps none", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    checksApi.get.mockRejectedValue(new Error("offline"));
    renderBoard();
    const hours = `Open by ${at(tonight(18))} · Lock up after ${at(tonight(22))}`;
    expect(await screen.findByText("The building’s checks could not be read, so they are not shown. The board tries again each minute.")).toBeTruthy();
    await line(hours);
    checksApi.get.mockImplementation((_venueId, shown) => Promise.resolve({
      day: shown, opening: [{ id: ALARM, kind: "opening", label: "Alarm unset", retired: false, mark: null }], lockup: [],
    }));
    fireEvent.click(screen.getByRole("button", { name: "Try again to read the building’s checks" }));
    await line(`${hours} · opening 0 of 1`);
    expect(screen.queryByText(/^The building’s checks /u)).toBeNull();
    checksApi.get.mockRejectedValue(new Error("offline"));
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText(/^The building’s checks are as read at \d{2}:\d{2}; they could not be read since\. The board tries again each minute\.$/u)).toBeTruthy();
    await line(`${hours} · opening 0 of 1`);
    cleanup();

    checksApi.get.mockImplementation((_venueId, shown) => Promise.resolve({ day: shown, opening: [], lockup: [] }));
    renderBoard();
    await line(hours);
    const reads = checksApi.get.mock.calls.length;
    checksApi.get.mockRejectedValue(new Error("offline"));
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(checksApi.get.mock.calls.length).toBeGreaterThan(reads); });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText(/^The building’s checks /u)).toBeNull();
  });

  it("says while the building's checks are being read", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    const read = deferred<unknown>();
    checksApi.get.mockReturnValue(read.promise);
    renderBoard();
    const section = await screen.findByRole("region", { name: "The building" });
    fireEvent.click(within(section).getByText("The building"));
    expect(within(section).getByText("Reading the building’s checks…")).toBeTruthy();
    await act(async () => {
      read.resolve({ day: msToWallInput(Date.now(), "Europe/London").slice(0, 10), opening: [{ id: ALARM, kind: "opening", label: "Alarm unset", retired: false, mark: null }], lockup: [] });
      await read.promise;
    });
    expect(within(section).queryByText("Reading the building’s checks…")).toBeNull();
    expect(within(section).getByRole("checkbox", { name: "Alarm unset" })).toBeTruthy();
  });

  it("stands last night's lock-up on the board in the morning, ticked against last night", async () => {
    // 05:00: the board shows today, and last night may still be ticked until 08:00.
    const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
    vi.setSystemTime(wallInputToMs(`${today}T05:00`, "Europe/London") ?? Date.now());
    const lastNight = new Date(Date.parse(`${today}T12:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10);
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    checksApi.get.mockImplementation((_venueId, shown) => Promise.resolve(shown === lastNight
      ? { day: shown, opening: [], lockup: [{ id: KEYS, kind: "lockup", label: "Keys in the safe", retired: false, mark: null }] }
      : { day: shown, opening: [], lockup: [] }));
    checksApi.mark.mockImplementation(() => Promise.resolve({
      id: KEYS, kind: "lockup", label: "Keys in the safe", retired: false, mark: { doneAt: new Date().toISOString(), doneByUserId: null, doneByName: "Elaine" },
    }));
    renderBoard();
    await line(`Open by ${at(tonight(18))} · Lock up after ${at(tonight(22))} · last night’s lock-up 0 of 1`);
    fireEvent.click(screen.getByText("The building"));
    const list = screen.getByRole("group", { name: /^Last night’s lock-up, / });
    fireEvent.click(within(list).getByRole("checkbox", { name: "Keys in the safe" }));
    await waitFor(() => { expect(checksApi.mark).toHaveBeenCalled(); });
    expect(checksApi.mark.mock.calls[0]).toEqual([VENUE, KEYS, lastNight]);
    // Done, last night leaves the board, and the board says so.
    await waitFor(() => { expect(screen.queryByRole("group", { name: /^Last night’s lock-up, / })).toBeNull(); });
    expect(screen.getByText("Last night’s lock-up is done.")).toBeTruthy();
  });

  it("says last night's lock-up is done in the commit that takes its list away, even when React yields between its tasks as on a busy machine", async () => {
    const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
    vi.setSystemTime(wallInputToMs(`${today}T05:00`, "Europe/London") ?? Date.now());
    const lastNight = new Date(Date.parse(`${today}T12:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10);
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    checksApi.get.mockImplementation((_venueId, shown) => Promise.resolve(shown === lastNight
      ? { day: shown, opening: [], lockup: [{ id: KEYS, kind: "lockup", label: "Keys in the safe", retired: false, mark: null }] }
      : { day: shown, opening: [], lockup: [] }));
    checksApi.mark.mockImplementation(() => Promise.resolve({
      id: KEYS, kind: "lockup", label: "Keys in the safe", retired: false, mark: { doneAt: new Date().toISOString(), doneByUserId: null, doneByName: "Elaine" },
    }));
    renderBoard();
    await line(`Open by ${at(tonight(18))} · Lock up after ${at(tonight(22))} · last night’s lock-up 0 of 1`);
    fireEvent.click(screen.getByText("The building"));
    const list = screen.getByRole("group", { name: /^Last night’s lock-up, / });
    // Whether the board says so the first moment anything outside React can see last night's list gone.
    let saidWhenGone: boolean | undefined;
    const watcher = new MutationObserver(() => {
      if (saidWhenGone === undefined && !document.contains(list)) saidWhenGone = screen.queryByText("Last night’s lock-up is done.") !== null;
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    const restore = schedulerYieldingEveryTask();
    try {
      fireEvent.click(within(list).getByRole("checkbox", { name: "Keys in the safe" }));
      await waitFor(() => { expect(screen.queryByRole("group", { name: /^Last night’s lock-up, / })).toBeNull(); });
    } finally {
      restore();
      watcher.disconnect();
    }
    expect(saidWhenGone).toBe(true);
    expect(screen.getByText("Last night’s lock-up is done.")).toBeTruthy();
  });
});

describe("DayBoardPage: who comes to the building", () => {
  // A supplier due twenty minutes ago is yesterday's just after midnight.
  beforeEach(atMidday);
  afterEach(() => { vi.useRealTimers(); });

  const at = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();
  const DINNER = "00000000-0000-4000-8000-0000000000b8";

  function day(): CalendarResponse["entries"] {
    return [
      { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b7", title: "Lunch", eventId: "00000000-0000-4000-8000-0000000000e7", startsAt: at(-240), endsAt: at(-180) },
      { ...liveBooking(), id: DINNER, title: "Dinner", eventId: "00000000-0000-4000-8000-0000000000e8", startsAt: at(60), endsAt: at(300) },
    ] as CalendarResponse["entries"];
  }

  function arrival(id: string, name: string, arrivesIn: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id, venueId: VENUE, bookingId: DINNER, supplierName: name, category: null, arrivesAt: at(arrivesIn), leavesBy: null,
      entrance: null, contact: null, note: null, arrivedAt: null, arrivedByName: null, leftAt: null, leftByName: null,
      revision: 1, updatedAt: at(-600), ...overrides,
    };
  }

  const FLOWERS = "00000000-0000-4000-8000-0000000005a1";
  const KITCHEN = "00000000-0000-4000-8000-0000000005a2";

  it("says who is late at the door and who is due within the hour", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    arrivalsApi.list.mockResolvedValue([
      arrival(FLOWERS, "Thistle & Fern Flowers", -20),
      arrival(KITCHEN, "Clydeside Kitchen Co.", 30, { entrance: "the kitchen lift" }),
    ]);
    renderBoard();
    await waitFor(() => {
      const sentence = document.querySelector(".dayboard-summary")?.textContent ?? "";
      expect(sentence).toMatch(/Thistle & Fern Flowers is late: due at \d{2}:\d{2}\./u);
      expect(sentence).toMatch(/Clydeside Kitchen Co\. is due at \d{2}:\d{2} \(the kitchen lift\)\./u);
    });
    expect(document.querySelector(".dayboard-summary strong[data-tone='copper']")?.textContent).toBe("Thistle & Fern Flowers");
  });

  it("lets the floor mark a supplier in from the booking's panel, and offers it no planning", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    arrivalsApi.list.mockResolvedValue([arrival(FLOWERS, "Thistle & Fern Flowers", -20)]);
    arrivalsApi.step.mockResolvedValue(arrival(FLOWERS, "Thistle & Fern Flowers", -20, { arrivedAt: at(0), arrivedByName: "Elaine" }));
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
    const section = await screen.findByRole("region", { name: "Suppliers" });
    expect(within(section).getByText("Not marked in yet")).toBeTruthy();
    expect(within(section).queryByRole("button", { name: "Add a supplier" })).toBeNull();
    fireEvent.click(within(section).getByRole("button", { name: "Mark Thistle & Fern Flowers arrived" }));
    expect(arrivalsApi.step).toHaveBeenCalledWith(VENUE, FLOWERS, "arrived");
    expect(await within(section).findByText(/^In at \d{2}:\d{2} · Elaine$/u)).toBeTruthy();
  });

  it("offers the office a way to add a supplier to a booking", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    useAuthStore.getState().setUser({ ...user, role: "admin" });
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
    const section = await screen.findByRole("region", { name: "Suppliers" });
    expect(within(section).getByRole("button", { name: "Add a supplier" })).toBeTruthy();
  });

  it("keeps the office's open form and what is typed in it when the venue's night hours arrive late and the day is read again", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    useAuthStore.getState().setUser({ ...user, role: "admin" });
    // 14:00, with the venue's settings unread: the first read fails, and the
    // board runs on midnight until the read tried again 30 s on lands at 04:00.
    vi.useRealTimers();
    const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
    const midday = wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: midday });
    settingsMock.get.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    settingsMock.get.mockResolvedValue({ dayBoundaryHour: 4 });
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    arrivalsApi.create.mockImplementation((_venueId, body) => Promise.resolve({ ...arrival(FLOWERS, "Night porter", 0), ...body }));
    const settle = async (): Promise<void> => { for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); }); };
    const tomorrow = new Date(Date.parse(`${today}T12:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
    const tonight = wallInputToMs(`${tomorrow}T00:30`, "Europe/London");
    if (tonight === null) throw new Error("No 00:30 tonight");

    renderBoard();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /^Dinner,/u }));
    await settle();
    fireEvent.click(within(screen.getByRole("region", { name: "Suppliers" })).getByRole("button", { name: "Add a supplier" }));
    const form = screen.getByRole("form", { name: "Add a supplier" });
    fireEvent.change(within(form).getByLabelText("Supplier"), { target: { value: "Night porter" } });
    fireEvent.change(within(form).getByLabelText("Arrives"), { target: { value: "00:30" } });
    expect(within(form).getByText("The venue’s night hours could not be read yet; trying again.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(within(form).getByText("The venue’s night hours are not read yet, so these times cannot be placed. Save again in a moment.")).toBeTruthy();

    // The read tried again lands: the day runs to 04:00, and is read again to there.
    await act(async () => { await vi.advanceTimersByTimeAsync(BOUNDARY_RETRY_MS); });
    await settle();
    const tomorrowAtFour = wallInputToMs(`${tomorrow}T04:00`, "Europe/London");
    expect(getCalendarMock.mock.calls.some(([, , to]) => tomorrowAtFour !== null && to === new Date(tomorrowAtFour).toISOString())).toBe(true);
    // The same form, with what was typed, placed on tonight's night, and no word of hours unread.
    const kept = screen.getByRole("form", { name: "Add a supplier" });
    expect(within(kept).getByLabelText<HTMLInputElement>("Supplier").value).toBe("Night porter");
    expect(within(kept).getByLabelText<HTMLInputElement>("Arrives").value).toBe("00:30");
    // What is typed next goes into the form, not to the board, whose keys change the day.
    expect(document.activeElement).toBe(within(kept).getByLabelText("Supplier"));
    expect(within(kept).getByText(`Due ${formatInlineDay(tonight, Date.now(), "Europe/London")} at 00:30.`)).toBeTruthy();
    expect(screen.queryByText(/night hours/u)).toBeNull();
    fireEvent.click(within(kept).getByRole("button", { name: "Add" }));
    await settle();
    expect(arrivalsApi.create).toHaveBeenCalledTimes(1);
    expect(arrivalsApi.create.mock.calls[0]?.[1]).toMatchObject({ supplierName: "Night porter", arrivesAt: new Date(tonight).toISOString() });
  });

  it("gives the keyboard back to the office's open form with nothing typed in it when the day is read again", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    useAuthStore.getState().setUser({ ...user, role: "admin" });
    vi.useRealTimers();
    const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: wallInputToMs(`${today}T14:00`, "Europe/London") ?? Date.now() });
    settingsMock.get.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    settingsMock.get.mockResolvedValue({ dayBoundaryHour: 4 });
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    const settle = async (): Promise<void> => { for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); }); };
    renderBoard();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /^Dinner,/u }));
    await settle();
    fireEvent.click(within(screen.getByRole("region", { name: "Suppliers" })).getByRole("button", { name: "Add a supplier" }));
    const first = within(screen.getByRole("form", { name: "Add a supplier" })).getByLabelText("Supplier");
    expect(document.activeElement).toBe(first);

    await act(async () => { await vi.advanceTimersByTimeAsync(BOUNDARY_RETRY_MS); });
    await settle();
    const again = within(screen.getByRole("form", { name: "Add a supplier" })).getByLabelText("Supplier");
    // Drawn afresh with the day it was read again for.
    expect(again).not.toBe(first);
    expect(document.activeElement).toBe(again);
  });

  it("names on the booking's panel a supplier due on a day the booking does not cover, read by its id, for the office to change or remove", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    useAuthStore.getState().setUser({ ...user, role: "admin" });
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    // The dinner's start was moved to today alone; its crew kept yesterday morning.
    const yesterday = Date.now() - 26 * 3_600_000;
    arrivalsApi.listBooking.mockResolvedValue({ booking: { startsAt: at(60), endsAt: at(300) }, arrivals: [{ ...arrival(KITCHEN, "Clyde Staging", 0), arrivesAt: new Date(yesterday).toISOString() }] });
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
    const section = await screen.findByRole("region", { name: "Suppliers" });
    const elsewhere = await within(section).findByRole("list", { name: "Due on days this booking does not cover" });
    const due = `Due ${formatInlineDay(yesterday, Date.now(), "Europe/London")} at ${msToWallInput(yesterday, "Europe/London").slice(11, 16)}, before this booking’s first day`;
    expect(within(elsewhere).getByText(due)).toBeTruthy();
    expect(within(elsewhere).getByRole("button", { name: "Change Clyde Staging" })).toBeTruthy();
    expect(within(elsewhere).getByRole("button", { name: "Remove Clyde Staging" })).toBeTruthy();
    expect(arrivalsApi.listBooking).toHaveBeenCalledWith(VENUE, DINNER);
  });

  it("says among the left-the-day notices that a change open on a supplier was not saved when its booking leaves the day, and brings the keyboard there", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    useAuthStore.getState().setUser({ ...user, role: "admin" });
    let moved = false;
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture(moved ? day().filter((entry) => entry.id !== DINNER) : day())));
    arrivalsApi.list.mockResolvedValue([arrival(FLOWERS, "Govan Hire", 30)]);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
    const section = await screen.findByRole("region", { name: "Suppliers" });
    fireEvent.click(within(section).getByRole("button", { name: "Change Govan Hire" }));
    const note = within(screen.getByRole("form", { name: "Change Govan Hire" })).getByLabelText("Note");
    act(() => { note.focus(); });
    fireEvent.change(note, { target: { value: "Two vans, use the lane" } });
    // A colleague moves the dinner to tomorrow in the Diary; the board reads the day again.
    moved = true;
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(screen.queryByRole("region", { name: "Suppliers" })).toBeNull(); });
    // With no panel open for it, the dinner's own suppliers are read no more as the day is.
    const bookingReads = arrivalsApi.listBooking.mock.calls.length;
    const dayReads = arrivalsApi.list.mock.calls.length;
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(arrivalsApi.list.mock.calls.length).toBeGreaterThan(dayReads); });
    expect(arrivalsApi.listBooking.mock.calls.length).toBe(bookingReads);
    const words = "Dinner is no longer on this day, so the change to Govan Hire was not saved.";
    const said = await screen.findByText((_, element) => element?.tagName === "P" && element.textContent === words);
    // Announced by the notices' live region, which takes its words a tick after it is
    // emptied, so a repeat is still announced; the keyboard is on its OK, which the words describe.
    await waitFor(() => { expect(screen.getAllByRole("status").some((element) => element.textContent === words)).toBe(true); });
    const box = said.closest(".dayboard-moved-off");
    if (!(box instanceof HTMLElement)) throw new Error("expected the notice");
    const ok = within(box).getByRole("button", { name: "OK" });
    await waitFor(() => { expect(document.activeElement).toBe(ok); });
    expect(ok.getAttribute("aria-describedby")).toBe(said.id);
    // Put away, the keyboard goes to the day's sentence.
    fireEvent.click(ok);
    await waitFor(() => { expect(document.querySelector(".dayboard-moved-off")).toBeNull(); });
    await waitFor(() => { expect(document.activeElement?.classList.contains("dayboard-summary") === true || document.activeElement?.id === "dayboard-title").toBe(true); });
    // The dinner comes back: its panel opens with no form from before, which would be refused as stale.
    moved = false;
    act(() => { liveUpdate.current?.(); });
    const again = await screen.findByRole("region", { name: "Suppliers" });
    expect(within(again).queryByRole("form", { name: "Change Govan Hire" })).toBeNull();
    expect(within(again).getByRole("button", { name: "Change Govan Hire" })).toBeTruthy();
  });

  describe("the board come back to before the venue's night hours are read", () => {
    const LATE = "00000000-0000-4000-8000-0000000000b9";
    const settle = async (): Promise<void> => { for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); }); };
    /** An instant after midnight tonight: on today's board once its hours are known to run to 04:00. */
    const afterMidnight = (clock: string): string => {
      const tomorrow = new Date(Date.parse(`${msToWallInput(Date.now(), "Europe/London").slice(0, 10)}T12:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
      const ms = wallInputToMs(`${tomorrow}T${clock}`, "Europe/London");
      if (ms === null) throw new Error(`No ${clock} tonight`);
      return new Date(ms).toISOString();
    };
    const open = async (booking: RegExp): Promise<HTMLElement> => {
      fireEvent.click(screen.getByRole("button", { name: booking }));
      await settle();
      return screen.getByRole("region", { name: "Suppliers" });
    };
    /** The board left, and opened again on a line where the venue's settings cannot be read at first. As this tab last
     *  read them, the day ended at midnight: the hour has been chosen since. With `keptHour` it is opened in a new tab,
     *  which goes by the hour that this device keeps. */
    const comeBack = async ({ keptHour = false } = {}): Promise<void> => {
      cleanup();
      if (keptHour) forgetBoundaryHours();
      else noteBoundaryHour(VENUE, 0);
      settingsMock.get.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
      renderBoard();
      await settle();
    };
    const hoursArrive = async (): Promise<void> => {
      await act(async () => { await vi.advanceTimersByTimeAsync(BOUNDARY_RETRY_MS); });
      await settle();
    };
    const nightShoot = (): CalendarResponse["entries"][number] => ({ ...liveBooking(), id: LATE, spaceId: SALOON, title: "Night shoot", startsAt: afterMidnight("00:30"), endsAt: afterMidnight("02:00") } as CalendarResponse["entries"][number]);
    const supplier = (): HTMLInputElement => within(screen.getByRole("form", { name: "Add a supplier" })).getByLabelText<HTMLInputElement>("Supplier");
    /** Each read answers with what falls in it, as the server does. */
    const answerEachRead = (entries: () => CalendarResponse["entries"], arrivals: readonly Record<string, unknown>[] = []): void => {
      getCalendarMock.mockImplementation((_venueId, _from, to) => Promise.resolve(calendarFixture(entries().filter((entry) => Date.parse(entry.startsAt) < Date.parse(to)))));
      arrivalsApi.list.mockImplementation((_venueId, fromMs, toMs) => Promise.resolve(arrivals.filter((one) => {
        const dueMs = Date.parse(String(one["arrivesAt"]));
        return dueMs >= fromMs && dueMs < toMs;
      })));
    };

    beforeEach(() => {
      const user = useAuthStore.getState().user;
      if (user === null) throw new Error("Expected test user");
      useAuthStore.getState().setUser({ ...user, role: "admin" });
      const midday = Date.now();
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: midday });
      settingsMock.get.mockResolvedValue({ dayBoundaryHour: 4 });
    });
    afterEach(() => { cleanup(); forgetUnsentWords(); });

    it("keeps a change half written on a supplier due after midnight", async () => {
      const porter = { ...arrival(FLOWERS, "Night porter", 0), arrivesAt: afterMidnight("00:30") };
      answerEachRead(day, [porter]);
      arrivalsApi.listBooking.mockResolvedValue({ booking: { startsAt: at(60), endsAt: at(300) }, arrivals: [porter] });
      const note = (): HTMLTextAreaElement => within(screen.getByRole("form", { name: "Change Night porter" })).getByLabelText<HTMLTextAreaElement>("Note");
      renderBoard();
      await settle();
      fireEvent.click(within(await open(/^Dinner,/u)).getByRole("button", { name: "Change Night porter" }));
      fireEvent.change(note(), { target: { value: "Keys at the desk" } });

      await comeBack();
      await open(/^Dinner,/u);
      expect(screen.queryByText(/no longer on the board/u)).toBeNull();
      await hoursArrive();
      expect(note().value).toBe("Keys at the desk");
    });

    it("keeps a supplier half written on a booking that begins after midnight, with no slot opened", async () => {
      answerEachRead(() => [...day(), nightShoot()]);
      renderBoard();
      await settle();
      fireEvent.click(within(await open(/^Night shoot,/u)).getByRole("button", { name: "Add a supplier" }));
      fireEvent.change(supplier(), { target: { value: "Ferry Road Cakes" } });

      await comeBack();
      expect(screen.queryByRole("button", { name: /^Night shoot,/u })).toBeNull();
      expect(screen.queryByText(/no longer on this day/u)).toBeNull();
      await hoursArrive();
      expect(screen.queryByText(/no longer on this day/u)).toBeNull();
      await open(/^Night shoot,/u);
      expect(supplier().value).toBe("Ferry Road Cakes");
    });

    it("goes by the hour this device last read, and has that booking and what was typed on it there at once", async () => {
      answerEachRead(() => [...day(), nightShoot()]);
      renderBoard();
      await settle();
      fireEvent.click(within(await open(/^Night shoot,/u)).getByRole("button", { name: "Add a supplier" }));
      fireEvent.change(supplier(), { target: { value: "Ferry Road Cakes" } });

      await comeBack({ keptHour: true });
      await open(/^Night shoot,/u);
      expect(supplier().value).toBe("Ferry Road Cakes");
    });

    it("says that a form's booking has left the day once the hours are read, and keeps the keyboard on the page until then", async () => {
      let moved = false;
      // A venue that has set no hours: nothing is read again when that is known.
      settingsMock.get.mockResolvedValue(null);
      answerEachRead(() => day().filter((entry) => !moved || entry.id !== DINNER));
      const words = "Dinner is no longer on this day, so Ferry Road Cakes was not added.";
      const notice = (_: string, element: Element | null): boolean => element?.tagName === "P" && element.textContent === words;
      await comeBack();
      fireEvent.click(within(await open(/^Dinner,/u)).getByRole("button", { name: "Add a supplier" }));
      act(() => { supplier().focus(); });
      fireEvent.change(supplier(), { target: { value: "Ferry Road Cakes" } });
      moved = true;
      act(() => { liveUpdate.current?.(); });
      await settle();
      expect(screen.queryByRole("region", { name: "Suppliers" })).toBeNull();
      expect(screen.queryByText(notice)).toBeNull();
      expect(document.activeElement).not.toBe(document.body);
      await hoursArrive();
      expect(screen.getByText(notice)).toBeTruthy();
    });
  });

  it("keeps last night's supplier whose arrival was taken back by mistake listed when the slot is closed and opened again, for as long as the page", async () => {
    settingsMock.get.mockResolvedValue({ dayBoundaryHour: 4 });
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    // The case runs at 14:00 on the venue's clock (atMidday, for every case here):
    // the security below is then neither on the board's day nor late, so only
    // the store above the panel keeps their row.
    expect(msToWallInput(Date.now(), "Europe/London").slice(11, 16)).toBe("14:00");
    // Overnight security, due at 00:30 (last night's board day) and marked in then.
    const today = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
    const halfPast = wallInputToMs(`${today}T00:30`, "Europe/London");
    if (halfPast === null) throw new Error("No 00:30 today");
    const inside = { ...arrival(FLOWERS, "Overnight security", 0), arrivesAt: new Date(halfPast).toISOString(), arrivedAt: new Date(halfPast + 60_000).toISOString(), arrivedByName: "Elaine" };
    const undone = { ...inside, arrivedAt: null, arrivedByName: null };
    arrivalsApi.list.mockResolvedValue([inside]);
    arrivalsApi.undo.mockImplementation(() => {
      arrivalsApi.list.mockResolvedValue([undone]);
      return Promise.resolve(undone);
    });
    renderBoard();
    // The day is read once more when the venue's own hour is in, and its slots are drawn anew: a button
    // found before that is off the page by the time it is pressed.
    const midnights = dayRange(0);
    await waitFor(() => { expect(getCalendarMock.mock.calls.some(([, from, to]) => from === midnights.from && to > midnights.to)).toBe(true); });
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
    const section = await screen.findByRole("region", { name: "Suppliers" });
    // The floor takes their arrival back by mistake: not in, not late, not gone today, and still listed.
    fireEvent.click(await within(section).findByRole("button", { name: "Undo: Overnight security marked in" }));
    expect(await within(section).findByRole("button", { name: "Mark Overnight security arrived" })).toBeTruthy();
    // The slot is closed and opened again: the row, and its Arrived, are there still.
    fireEvent.click(screen.getByRole("button", { name: /^Close, back to the/u }));
    await waitFor(() => { expect(screen.queryByRole("region", { name: "Suppliers" })).toBeNull(); });
    fireEvent.click(screen.getByRole("button", { name: /^Dinner,/u }));
    const again = await screen.findByRole("region", { name: "Suppliers" });
    expect(await within(again).findByRole("button", { name: "Mark Overnight security arrived" })).toBeTruthy();
  });

  it("offers the door only on today's board", async () => {
    const tomorrow = dayRange(1);
    const noon = Date.parse(tomorrow.from) + 12 * 3_600_000;
    const AWARDS = "00000000-0000-4000-8000-0000000000b3";
    getCalendarMock.mockImplementation((_venueId, from) => Promise.resolve(from === tomorrow.from
      ? calendarFixture([{ ...liveBooking(), id: AWARDS, spaceId: SALOON, title: "Awards lunch", startsAt: new Date(noon).toISOString(), endsAt: new Date(noon + 3 * 3_600_000).toISOString() } as CalendarResponse["entries"][number]])
      : calendarFixture([liveBooking()])));
    arrivalsApi.list.mockImplementation((_venueId, _fromMs, toMs) => Promise.resolve(toMs === Date.parse(tomorrow.to)
      ? [{ ...arrival(FLOWERS, "Thistle & Fern Flowers", 0), bookingId: AWARDS, arrivesAt: new Date(noon - 2 * 3_600_000).toISOString() }]
      : []));
    renderBoard();
    await screen.findByText("Chamber dinner");
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Awards lunch,/u }));
    const section = await screen.findByRole("region", { name: "Suppliers" });
    expect(await within(section).findByText("Thistle & Fern Flowers")).toBeTruthy();
    expect(within(section).queryByRole("button", { name: "Mark Thistle & Fern Flowers arrived" })).toBeNull();
  });

  it("says it is reading the suppliers while their first read is on its way", async () => {
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected test user");
    useAuthStore.getState().setUser({ ...user, role: "admin" });
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    arrivalsApi.list.mockReturnValue(new Promise(() => undefined));
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
    const section = await screen.findByRole("region", { name: "Suppliers" });
    expect(within(section).getByText("Reading the suppliers…")).toBeTruthy();
    expect(within(section).queryByText("No suppliers are due today for this booking.")).toBeNull();
  });

  it("keeps a failed tap with its own booking's panel", async () => {
    const LUNCH = "00000000-0000-4000-8000-0000000000b7";
    const CAKE = "00000000-0000-4000-8000-0000000005a3";
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    arrivalsApi.list.mockResolvedValue([
      arrival(FLOWERS, "Thistle & Fern Flowers", -20),
      { ...arrival(CAKE, "Ferry Road Cakes", -300), bookingId: LUNCH, arrivedAt: at(-300), arrivedByName: "Jamie" },
    ]);
    arrivalsApi.step.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
    const dinner = await screen.findByRole("region", { name: "Suppliers" });
    fireEvent.click(within(dinner).getByRole("button", { name: "Mark Thistle & Fern Flowers arrived" }));
    expect(await within(dinner).findByText("That may not have gone through: Network error — check your connection.")).toBeTruthy();
    // The lunch has ended: it waits under the room's All of today.
    openAllOfToday("Grand Hall");
    fireEvent.click(screen.getByRole("button", { name: /^Lunch,/u }));
    const lunch = await screen.findByRole("region", { name: "Suppliers" });
    expect(await within(lunch).findByText("Ferry Road Cakes")).toBeTruthy();
    expect(within(lunch).queryByText(/That may not have gone through/u)).toBeNull();
  });

  it("calls nobody late from a read that has since failed: it says when they were due, in the same place", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    let failing = false;
    arrivalsApi.list.mockImplementation(() => (failing
      ? Promise.reject(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      : Promise.resolve([arrival(FLOWERS, "Thistle & Fern Flowers", -20)])));
    renderBoard();
    const sentence = (): string => document.querySelector(".dayboard-summary")?.textContent ?? "";
    /** The wordings that only keep room for theirs, under the one that is said. */
    const held = (): readonly string[] => [...document.querySelectorAll(".dayboard-headline > [aria-hidden='true']")].map((words) => words.textContent ?? "");
    await waitFor(() => { expect(sentence()).toMatch(/Thistle & Fern Flowers is late/u); });
    const due = sentence();
    const wasDue = due.replace("is late: due at", "was due at");
    expect(held()).toEqual([wasDue]);
    const before = arrivalsApi.list.mock.calls.length;
    failing = true;
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(arrivalsApi.list.mock.calls.length).toBeGreaterThan(before); });
    // A tap at the door may be missing since. Taken out, the clause would move the whole board up, and back down; and so would
    // the fewer letters of the new words, where they take a line less.
    await waitFor(() => { expect(sentence()).toBe(wasDue); });
    expect(held()).toEqual([due]);
  });

  it("reads no arrivals on the wall, which shows no contacts", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    render(<MemoryRouter initialEntries={["/hallkeeper/today?register=wall"]}><DayBoardPage /></MemoryRouter>);
    expect(await screen.findByText("Dinner")).toBeTruthy();
    expect(arrivalsApi.list).not.toHaveBeenCalled();
  });

  it("keeps a supplier marked gone from the building's list, with Undo, once a read leaves them out as their booking is cancelled", async () => {
    // Clyde Staging, in since this morning for a wedding cancelled since: on no panel of this board.
    const CLYDE = "00000000-0000-4000-8000-0000000005a3";
    const clyde = arrival(CLYDE, "Clyde Staging", -300, { bookingId: "00000000-0000-4000-8000-0000000000b6", arrivedAt: at(-295), arrivedByName: "Ngozi" });
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    arrivalsApi.list.mockResolvedValue([clyde]);
    // The stand-in's reads hold what it has accepted, as the server's do: the
    // board may have a read out at a tap, and then reads again after the answer.
    const left = { ...clyde, leftAt: at(0), leftByName: "Elaine" };
    arrivalsApi.step.mockImplementation(() => { arrivalsApi.list.mockResolvedValue([left]); return Promise.resolve(left); });
    arrivalsApi.undo.mockImplementation(() => { arrivalsApi.list.mockResolvedValue([clyde]); return Promise.resolve(clyde); });
    renderBoard();
    const section = await screen.findByRole("region", { name: "The building" });
    fireEvent.click(within(section).getByText("The building"));
    fireEvent.click(await within(section).findByRole("button", { name: "Mark Clyde Staging gone" }));
    expect(await within(section).findByRole("button", { name: "Undo: Clyde Staging marked gone" })).toBeTruthy();
    expect(arrivalsApi.step).toHaveBeenCalledWith(VENUE, CLYDE, "left");
    expect(within(section).getByText(/· Clyde Staging due$/u)).toBeTruthy();
    // The server now leaves them out: gone, from a booking off the Diary. Once
    // that read is on the board, Clyde no longer opens the building.
    arrivalsApi.list.mockResolvedValue([]);
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await within(section).findByText(/· Lunch begins$/u)).toBeTruthy();
    fireEvent.click(within(section).getByRole("button", { name: "Undo: Clyde Staging marked gone" }));
    await waitFor(() => { expect(arrivalsApi.undo).toHaveBeenCalledWith(VENUE, CLYDE, "left"); });
    // In again, and the floor can mark them gone when they do go.
    expect(await within(section).findByRole("button", { name: "Mark Clyde Staging gone" })).toBeTruthy();
    expect(within(section).getByText(/· 1 marked in, not out$/u)).toBeTruthy();
  });
});

describe("DayBoardPage: who is on setup for a turn-round", () => {
  const at = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();

  function day(): CalendarResponse["entries"] {
    return [
      { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b7", title: "Lunch", eventId: "00000000-0000-4000-8000-0000000000e7", startsAt: at(-240), endsAt: at(-180) },
      { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b8", title: "Dinner", eventId: "00000000-0000-4000-8000-0000000000e8", startsAt: at(60), endsAt: at(300) },
    ] as CalendarResponse["entries"];
  }

  it("names who is on setup on the dinner's turn-round, on its slot and in its panel", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    rotaMock.mockImplementation((_venueId, start) => Promise.resolve(rotaWeek(start ?? "", [{ startsAt: at(-60), endsAt: at(90) }])));
    renderBoard();
    const dinner = await screen.findByRole("button", { name: /^Dinner,/u });
    await waitFor(() => { expect(dinner.textContent).toContain("Turn-round 4\u00a0h · 1 on setup"); });
    fireEvent.click(dinner);
    const section = await screen.findByRole("region", { name: "Changeover from Lunch" });
    expect(within(section).getByText(/^On setup: Jamie \d{2}:\d{2}–\d{2}:\d{2}\.$/u)).toBeTruthy();
    expect(document.querySelector(".dayboard-summary")?.textContent ?? "").not.toContain("nobody on setup");
  });

  it("says plainly when the rota plans setup but puts nobody on the dinner's turn-round", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    // Setup is planned this week, in another room only.
    rotaMock.mockImplementation((_venueId, start) => Promise.resolve(rotaWeek(start ?? "", [
      { spaceId: SALOON, spaceName: "Saloon", startsAt: at(-60), endsAt: at(90) },
      { staffMemberId: null, startsAt: at(0), endsAt: at(60) },
    ])));
    renderBoard();
    const dinner = await screen.findByRole("button", { name: /^Dinner,/u });
    await waitFor(() => { expect(dinner.textContent).toContain("Turn-round 4\u00a0h · nobody on setup"); });
    expect(document.querySelector(".dayboard-summary")?.textContent).toContain("Grand Hall’s turn-round has nobody on setup.");
    fireEvent.click(dinner);
    const section = await screen.findByRole("region", { name: "Changeover from Lunch" });
    expect(within(section).getByText("Nobody is on setup for this turn-round. One setup shift is still to fill.")).toBeTruthy();
  });

  it("says nobody is on setup when the day's only setup shift has been called off, not that none was planned", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    // Jamie was rostered for the dinner's turn-round and has called in sick.
    rotaMock.mockImplementation((_venueId, start) => Promise.resolve(rotaWeek(start ?? "", [
      { status: "cancelled", cancelledAt: new Date().toISOString(), startsAt: at(-60), endsAt: at(90) },
    ])));
    renderBoard();
    const dinner = await screen.findByRole("button", { name: /^Dinner,/u });
    await waitFor(() => { expect(dinner.textContent).toContain("Turn-round 4\u00a0h · nobody on setup"); });
    expect(document.querySelector(".dayboard-summary")?.textContent).toContain("Grand Hall’s turn-round has nobody on setup.");
    fireEvent.click(dinner);
    const section = await screen.findByRole("region", { name: "Changeover from Lunch" });
    expect(within(section).getByText("Nobody is on setup for this turn-round.")).toBeTruthy();
  });

  it("puts the crew words in the slot's spoken name, as on its face", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    rotaMock.mockImplementation((_venueId, start) => Promise.resolve(rotaWeek(start ?? "", [{ startsAt: at(-60), endsAt: at(90) }])));
    renderBoard();
    expect(await screen.findByRole("button", { name: /^Dinner,.*, Turn-round 4\u00a0h · 1 on setup/u })).toBeTruthy();
  });

  it("reads the rota again at once on Refresh, and says when the crew was read once the rota cannot be", async () => {
    liveConnected.current = false;
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    rotaMock.mockImplementation((_venueId, start) => Promise.resolve(rotaWeek(start ?? "", [{ startsAt: at(-60), endsAt: at(90) }])));
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,.*1 on setup/u }));
    const section = await screen.findByRole("region", { name: "Changeover from Lunch" });
    expect(await within(section).findByText(/^On setup: Jamie \d{2}:\d{2}–\d{2}:\d{2}\.$/u)).toBeTruthy();
    const reads = rotaMock.mock.calls.length;
    rotaMock.mockImplementation(() => Promise.reject(new Error("offline")));
    fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0] as HTMLElement);
    await waitFor(() => { expect(rotaMock.mock.calls.length).toBeGreaterThan(reads); });
    await waitFor(() => { expect(marksOf(section)).toEqual([expect.stringMatching(/^Changeover: crew as read at \d{2}:\d{2}$/u)]); });
    expect(within(section).getByText(/^On setup: Jamie \d{2}:\d{2}–\d{2}:\d{2}\.$/u)).toBeTruthy();
  });

  it("reads a rota that failed on the one press for everything, though the day is on its way already", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    rotaMock.mockImplementation(() => Promise.reject(new Error("offline")));
    renderBoard();
    await screen.findByRole("button", { name: "Try again to read the rota" });
    getCalendarMock.mockRejectedValueOnce(new Error("Unavailable"));
    act(() => { liveUpdate.current?.(); });
    const again = await screen.findByRole("button", { name: "Try again" });

    // A colleague's change has the day read again when the press comes.
    getCalendarMock.mockReturnValueOnce(new Promise(() => undefined));
    act(() => { liveUpdate.current?.(); });
    await waitFor(() => { expect(again.getAttribute("aria-busy")).toBe("true"); });
    const days = getCalendarMock.mock.calls.length;
    const reads = rotaMock.mock.calls.length;
    fireEvent.click(again);
    expect(getCalendarMock).toHaveBeenCalledTimes(days);
    expect(rotaMock.mock.calls.length).toBeGreaterThan(reads);
  });

  it("reads no rota on the wall, which shows no crew", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    rotaMock.mockImplementation((_venueId, start) => Promise.resolve(rotaWeek(start ?? "", [{ startsAt: at(-60), endsAt: at(90) }])));
    render(<MemoryRouter initialEntries={["/hallkeeper/today?register=wall"]}><DayBoardPage /></MemoryRouter>);
    expect(await screen.findByText("Dinner")).toBeTruthy();
    expect(rotaMock).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("on setup");
  });

  it("says nothing about crew when the rota plans no setup at all", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    renderBoard();
    const dinner = await screen.findByRole("button", { name: /^Dinner,/u });
    await waitFor(() => { expect(rotaMock).toHaveBeenCalled(); });
    expect(dinner.textContent).toContain("Turn-round 4\u00a0h");
    expect(dinner.textContent).not.toContain("on setup");
    fireEvent.click(dinner);
    const section = await screen.findByRole("region", { name: "Changeover from Lunch" });
    expect(within(section).queryByText(/on setup/u)).toBeNull();
  });

  it("keeps what a failed re-read leaves on the slot and in the sentence, and says above the rooms when it was read", async () => {
    liveConnected.current = false;
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    // Setup is planned in the Saloon only: the dinner's turn-round has nobody.
    const saloonOnly = (_venueId: string, start: string | null): Promise<unknown> => Promise.resolve(rotaWeek(start ?? "", [
      { spaceId: SALOON, spaceName: "Saloon", startsAt: at(-60), endsAt: at(90) },
    ]));
    rotaMock.mockImplementation(saloonOnly);
    renderBoard();
    const dinner = await screen.findByRole("button", { name: /^Dinner,/u });
    await waitFor(() => { expect(dinner.textContent).toContain("Turn-round 4\u00a0h · nobody on setup"); });
    const sentence = (): string => document.querySelector(".dayboard-summary")?.textContent ?? "";
    expect(sentence()).toContain("Grand Hall’s turn-round has nobody on setup.");
    expect(screen.queryByText(/the rota could not be read/u)).toBeNull();
    const reads = rotaMock.mock.calls.length;
    rotaMock.mockImplementation(() => Promise.reject(new Error("offline")));
    fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0] as HTMLElement);
    await waitFor(() => { expect(rotaMock.mock.calls.length).toBeGreaterThan(reads); });
    // The slot and the sentence still say what the rota said when last read,
    // and the board says when that was.
    const notice = await screen.findByText(/^Who is on setup is as read at \d{2}:\d{2}; the rota could not be read since\. The board tries again each minute\.$/u);
    expect(dinner.textContent).toContain("Turn-round 4\u00a0h · nobody on setup");
    expect(sentence()).toContain("Grand Hall’s turn-round has nobody on setup.");
    // Once the rota reads again, the board stops saying so.
    rotaMock.mockImplementation(saloonOnly);
    fireEvent.click(within(notice.closest(".dayboard-notice") as HTMLElement).getByRole("button", { name: "Try again to read the rota" }));
    await waitFor(() => { expect(screen.queryByText(/the rota could not be read/u)).toBeNull(); });
    expect(dinner.textContent).toContain("Turn-round 4\u00a0h · nobody on setup");
  });

  it("shows the rota being read in the slot's panel, then says on the board and in the panel when it could not be read at all", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    const read = deferred<unknown>();
    rotaMock.mockImplementation(() => read.promise);
    renderBoard();
    const dinner = await screen.findByRole("button", { name: /^Dinner,/u });
    fireEvent.click(dinner);
    const section = await screen.findByRole("region", { name: "Changeover from Lunch" });
    expect(within(section).getByText("Reading the rota…")).toBeTruthy();
    expect(screen.queryByText(/the rota could not be read/u)).toBeNull();
    await act(async () => { read.reject(new Error("offline")); await Promise.resolve(); });
    expect(await within(section).findByText("Who is on setup could not be read just now.")).toBeTruthy();
    expect(within(section).queryByText("Reading the rota…")).toBeNull();
    expect(screen.getByText("The rota could not be read, so who is on setup is not shown. The board tries again each minute.")).toBeTruthy();
    // Nothing read, nothing said of a crew on the slot.
    expect(dinner.textContent).toContain("Turn-round 4\u00a0h");
    expect(dinner.textContent).not.toContain("on setup");
  });

  it("shows the rota being read in the slot's panel until it lands", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    const read = deferred<unknown>();
    rotaMock.mockImplementation(() => read.promise);
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
    const section = await screen.findByRole("region", { name: "Changeover from Lunch" });
    expect(within(section).getByText("Reading the rota…")).toBeTruthy();
    await act(async () => { read.resolve(rotaWeek(rotaMock.mock.calls[0]?.[1] ?? "", [{ startsAt: at(-60), endsAt: at(90) }])); await Promise.resolve(); });
    expect(await within(section).findByText(/^On setup: Jamie \d{2}:\d{2}–\d{2}:\d{2}\.$/u)).toBeTruthy();
    expect(within(section).queryByText("Reading the rota…")).toBeNull();
    expect(screen.queryByText(/the rota could not be read/u)).toBeNull();
  });

  it("tries the rota again under a name of its own, shows the read running, and gives the keyboard to the day when the notice goes", async () => {
    liveConnected.current = false;
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    rotaMock.mockImplementation((_venueId, start) => Promise.resolve(rotaWeek(start ?? "", [{ startsAt: at(-60), endsAt: at(90) }])));
    renderBoard();
    await screen.findByRole("button", { name: /^Dinner,.*1 on setup/u });
    rotaMock.mockImplementation(() => Promise.reject(new Error("offline")));
    fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0] as HTMLElement);
    // Named apart from the board's other Try agains, which can show beside it when the network drops.
    const retry = await screen.findByRole("button", { name: "Try again to read the rota" });
    await waitFor(() => { expect(retry.getAttribute("aria-busy")).toBe("false"); });
    const read = deferred<unknown>();
    rotaMock.mockImplementation(() => read.promise);
    act(() => { retry.focus(); });
    const reads = rotaMock.mock.calls.length;
    fireEvent.click(retry);
    // The press reads the rota, and says so while it does.
    expect(rotaMock.mock.calls.length).toBeGreaterThan(reads);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    // aria-disabled, never disabled: a disabled button would drop the keyboard in a browser,
    // and happy-dom keeps its focus either way, so the property itself is what is checked.
    expect((retry as HTMLButtonElement).disabled).toBe(false);
    expect(retry.querySelector(".vv-activity-indicator")).not.toBeNull();
    // Never disabled: the keyboard keeps its place while the rota is read.
    expect(document.activeElement).toBe(retry);
    // A second press while it reads asks for nothing more.
    const during = rotaMock.mock.calls.length;
    fireEvent.click(retry);
    expect(rotaMock.mock.calls.length).toBe(during);
    await act(async () => { read.resolve(rotaWeek(rotaMock.mock.calls.at(-1)?.[1] ?? "", [{ startsAt: at(-60), endsAt: at(90) }])); await Promise.resolve(); });
    await waitFor(() => { expect(screen.queryByText(/the rota could not be read/u)).toBeNull(); });
    await waitFor(() => { expect(document.activeElement?.classList.contains("dayboard-summary") === true || document.activeElement?.id === "dayboard-title").toBe(true); });
  });
});

describe("DayBoardPage: what moves at a changeover", () => {
  const LUNCH_EVENT = "00000000-0000-4000-8000-0000000000e7";
  const DINNER_EVENT = "00000000-0000-4000-8000-0000000000e8";
  const LUNCH_LAYOUT = "00000000-0000-4000-8000-0000000000c7";
  const DINNER_LAYOUT = "00000000-0000-4000-8000-0000000000c8";

  function day(): CalendarResponse["entries"] {
    const at = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();
    return [
      { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b7", title: "Lunch", eventId: LUNCH_EVENT, startsAt: at(-240), endsAt: at(-180) },
      { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b8", title: "Dinner", eventId: DINNER_EVENT, startsAt: at(60), endsAt: at(300) },
    ] as CalendarResponse["entries"];
  }

  /** Each event's layouts for the room; an event named in `failFirst` fails its first read. */
  function layouts(byEvent: Record<string, readonly string[]>, failFirst: readonly string[] = []): void {
    const failing = new Set(failFirst);
    resolveLayoutsMock.mockImplementation((input: { eventId: string }) => {
      if (failing.delete(input.eventId)) return Promise.reject(new Error("offline"));
      return Promise.resolve({
        eventName: "", roomName: "Grand Hall", unavailableCount: 0,
        layouts: (byEvent[input.eventId] ?? []).map((configurationId) => ({ configurationId, name: `Layout ${configurationId.slice(-2)}`, spaceName: "Grand Hall" })),
      });
    });
  }

  /** The lunch's eight trestles go back to store; both sheets have plans. */
  function trestles(count = 8): unknown {
    return {
      from: { configId: LUNCH_LAYOUT, name: "Lunch layout", guests: 60, hasPlan: true },
      to: { configId: DINNER_LAYOUT, name: "Dinner layout", guests: 120, hasPlan: true },
      items: [{ name: "Trestle", category: "table", phase: "furniture", isAccessory: false, before: count, after: 0, zones: [] }],
      zonesCompared: true,
      plan: { staysPut: 0, moved: [], fromStore: [], toStore: [{ name: "Trestle", category: "table", count }], movedIds: [], fromStoreIds: [], toStoreFootprints: [] },
      tooManyPieces: false,
    };
  }

  async function openDinner(): Promise<HTMLElement> {
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
    return screen.findByRole("region", { name: "Changeover from Lunch" });
  }

  it("lists what goes back to store, what comes from it and what stays, from the lunch's layout to the dinner's", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] });
    changeoverMock.mockResolvedValue({
      from: { configId: LUNCH_LAYOUT, name: "Lunch layout", guests: 60, hasPlan: false },
      to: { configId: DINNER_LAYOUT, name: "Dinner layout", guests: 120, hasPlan: true },
      items: [
        { name: "Trestle", category: "table", phase: "furniture", isAccessory: false, before: 8, after: 0, zones: [] },
        { name: "6ft Round Table", category: "table", phase: "furniture", isAccessory: false, before: 0, after: 12, zones: [] },
      ],
      zonesCompared: false,
      plan: null,
      tooManyPieces: false,
    });
    renderBoard();
    const section = await openDinner();
    expect(await within(section).findByText("8 × Trestle")).toBeTruthy();
    expect(within(section).getByText("12 × 6ft Round Table")).toBeTruthy();
    // The lunch's sheet was frozen without a plan: the list says what it can't.
    expect(within(section).getByText("The sheet for Lunch has no plan, so what moves within the room isn’t shown.")).toBeTruthy();
    expect(changeoverMock).toHaveBeenCalledWith({ from: LUNCH_LAYOUT, to: DINNER_LAYOUT, fromEvent: LUNCH_EVENT, toEvent: DINNER_EVENT });
    // The dinner's layouts are read in one read, for its sheet link and the changeover.
    expect(resolveLayoutsMock.mock.calls.filter(([input]) => (input as { eventId: string }).eventId === DINNER_EVENT)).toHaveLength(1);
  });

  it("runs the dinner's changeover from the lunch, past a viewing in between, and gives the viewing none", async () => {
    const at = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();
    const [lunch, dinner] = day();
    getCalendarMock.mockResolvedValue(calendarFixture([
      lunch,
      { ...liveBooking(), id: "00000000-0000-4000-8000-0000000000b9", title: "Show-round", kind: "viewing", state: "viewing", eventId: null, startsAt: at(-120), endsAt: at(-90) },
      dinner,
    ] as CalendarResponse["entries"]));
    layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] });
    changeoverMock.mockResolvedValue(trestles());
    renderBoard();
    const section = await openDinner();
    expect(await within(section).findByText("8 × Trestle")).toBeTruthy();
    expect(changeoverMock).toHaveBeenCalledWith({ from: LUNCH_LAYOUT, to: DINNER_LAYOUT, fromEvent: LUNCH_EVENT, toEvent: DINNER_EVENT });
    // The viewing has ended: it waits under the room's All of today.
    openAllOfToday("Grand Hall");
    fireEvent.click(screen.getByRole("button", { name: /^Show-round,/u }));
    await screen.findByRole("region", { name: /Grand Hall: Show-round/u });
    expect(screen.queryByRole("region", { name: /^Changeover/u })).toBeNull();
  });

  it("offers Try again when the lunch's layouts could not be checked, and then works it out", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] }, [LUNCH_EVENT]);
    changeoverMock.mockResolvedValue(trestles());
    renderBoard();
    const section = await openDinner();
    expect(await within(section).findByText("What moves could not be worked out just now.")).toBeTruthy();
    // Only the changeover needed the lunch's layouts: the dinner's sheet link stands.
    expect(await screen.findByRole("link", { name: /Layout c8/u })).toBeTruthy();
    expect(changeoverMock).not.toHaveBeenCalled();
    const said = within(section).getByRole("status");
    expect(said.textContent).toBe("");
    fireEvent.click(within(section).getByRole("button", { name: "Try again to work out what moves" }));
    expect(await within(section).findByText("8 × Trestle")).toBeTruthy();
    // The list replaces the note; the outcome is said, from a region that was there all along.
    expect(within(section).getByRole("status")).toBe(said);
    expect(said.textContent).toBe("What moves is worked out.");
  });

  it("asks again after the changeover itself failed, and keeps focus on its heading while it reads", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] });
    const second = deferred<unknown>();
    changeoverMock.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockReturnValueOnce(second.promise);
    renderBoard();
    const section = await openDinner();
    const retry = await within(section).findByRole("button", { name: "Try again to work out what moves" });
    retry.focus();
    fireEvent.click(retry);
    // While it reads, the button has gone and focus waits on the heading, not the page.
    expect(await within(section).findByText("Working out what moves…")).toBeTruthy();
    expect(document.activeElement).toBe(within(section).getByRole("heading", { name: "Changeover" }));
    await act(async () => { second.resolve(trestles()); await second.promise; });
    expect(await within(section).findByText("8 × Trestle")).toBeTruthy();
    expect(changeoverMock).toHaveBeenCalledTimes(2);
  });

  it("names each Try again for what it reads, and keeps focus in the setup section when the sheet link is tried again", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] }, [DINNER_EVENT]);
    changeoverMock.mockResolvedValue(trestles());
    renderBoard();
    const section = await openDinner();
    // The dinner's layouts serve both its sheet link and its changeover; both say they failed, each its own way.
    const sheetRetry = await screen.findByRole("button", { name: "Try again to check the setup sheet link" });
    expect(within(section).getByRole("button", { name: "Try again to work out what moves" })).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: "Try again" })).toEqual([]);
    sheetRetry.focus();
    fireEvent.click(sheetRetry);
    expect(document.activeElement?.classList.contains("dayboard-slot-sheet")).toBe(true);
    expect(await screen.findByRole("link", { name: /Layout c8/u })).toBeTruthy();
    // The one read mended both.
    expect(await within(section).findByText("8 × Trestle")).toBeTruthy();
  });

  it("says plainly when the booking before has more than one layout for the room, without asking", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT, "00000000-0000-4000-8000-0000000000c9"], [DINNER_EVENT]: [DINNER_LAYOUT] });
    renderBoard();
    const section = await openDinner();
    expect(await within(section).findByText("Lunch has more than one layout for this room, so what moves can’t be worked out here.")).toBeTruthy();
    expect(changeoverMock).not.toHaveBeenCalled();
  });

  it("says a refusal no retry mends, names whose layout it is, and offers no Try again", async () => {
    const refusals: [ApiError, string][] = [
      [new ApiError(503, "The approved setup sheet is unavailable.", "APPROVED_SNAPSHOT_UNAVAILABLE", { configIds: [LUNCH_LAYOUT] }),
        "The approved sheet for Lunch can’t be read, so what moves can’t be worked out. Ask the office to check it."],
      [new ApiError(404, "Configuration not found", "NOT_FOUND", { configIds: [DINNER_LAYOUT] }),
        "The layout for Dinner has been removed, so what moves can’t be worked out. Ask the office which layout it uses now."],
      [new ApiError(409, "A changeover runs between two layouts of one room", "NOT_ONE_ROOM", { configIds: [LUNCH_LAYOUT, DINNER_LAYOUT] }),
        "The two layouts are for different rooms, so what moves can’t be worked out here."],
      [new ApiError(403, "Insufficient permissions", "FORBIDDEN", { configIds: [LUNCH_LAYOUT] }),
        "This board can’t open the layout for Lunch, so what moves can’t be worked out here."],
    ];
    for (const [refusal, words] of refusals) {
      getCalendarMock.mockResolvedValue(calendarFixture(day()));
      layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] });
      changeoverMock.mockReset();
      changeoverMock.mockRejectedValue(refusal);
      renderBoard();
      const section = await openDinner();
      expect(await within(section).findByText(words)).toBeTruthy();
      expect(within(section).queryByRole("button")).toBeNull();
      cleanup();
    }
  });

  it("offers Try again, not a removed layout, when the API does not serve the changeover yet", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] });
    // The web can be served before the API that answers it: an API without
    // the route answers its own not-found, naming no layouts.
    changeoverMock.mockRejectedValueOnce(new ApiError(404, `Route GET /hallkeeper/changeover?from=${LUNCH_LAYOUT}&to=${DINNER_LAYOUT} not found.`, "NOT_FOUND"))
      .mockResolvedValueOnce(trestles());
    renderBoard();
    const section = await openDinner();
    expect(await within(section).findByText("What moves could not be worked out just now.")).toBeTruthy();
    expect(within(section).queryByText(/has been removed/u)).toBeNull();
    // Once the API serves it, the next read works it out.
    fireEvent.click(within(section).getByRole("button", { name: "Try again to work out what moves" }));
    expect(await within(section).findByText("8 × Trestle")).toBeTruthy();
  });

  it("reads the changeover again each minute, keeping the last list on screen while it reads and when a read fails", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: Date.now() });
    const flush = async (): Promise<void> => {
      for (let round = 0; round < 5; round += 1) {
        await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
      }
    };
    try {
      getCalendarMock.mockResolvedValue(calendarFixture(day()));
      layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] });
      const later = deferred<unknown>();
      changeoverMock.mockResolvedValueOnce(trestles(8)).mockReturnValueOnce(later.promise)
        .mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
      renderBoard();
      await flush();
      const section = await openDinner();
      await flush();
      expect(within(section).getByText("8 × Trestle")).toBeTruthy();

      // The planner adds two trestles to the lunch's layout this afternoon.
      act(() => { vi.advanceTimersByTime(CHANGEOVER_REFRESH_MS); });
      await flush();
      expect(changeoverMock).toHaveBeenCalledTimes(2);
      expect(within(section).getByText("8 × Trestle")).toBeTruthy();
      expect(within(section).queryByText("Working out what moves…")).toBeNull();
      await act(async () => { later.resolve(trestles(10)); await later.promise; });
      await flush();
      expect(within(section).getByText("10 × Trestle")).toBeTruthy();

      // A read that fails for now keeps the list, and offers nothing to press.
      act(() => { vi.advanceTimersByTime(CHANGEOVER_REFRESH_MS); });
      await flush();
      expect(changeoverMock).toHaveBeenCalledTimes(3);
      expect(within(section).getByText("10 × Trestle")).toBeTruthy();
      expect(within(section).queryByRole("button")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("works the changeover out each minute from the layouts as linked now, and lets a lasting refusal replace the list", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: Date.now() });
    const flush = async (): Promise<void> => {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
      }
    };
    const RELINKED = "00000000-0000-4000-8000-0000000000c9";
    try {
      getCalendarMock.mockResolvedValue(calendarFixture(day()));
      const linked: Record<string, readonly string[]> = { [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] };
      resolveLayoutsMock.mockImplementation((input: { eventId: string }) => Promise.resolve({
        eventName: "", roomName: "Grand Hall", unavailableCount: 0,
        layouts: (linked[input.eventId] ?? []).map((configurationId) => ({ configurationId, name: `Layout ${configurationId.slice(-2)}`, spaceName: "Grand Hall" })),
      }));
      changeoverMock.mockImplementation((pair) => Promise.resolve(pair.to === RELINKED ? trestles(10) : trestles(8)));
      renderBoard();
      await flush();
      const section = await openDinner();
      await flush();
      expect(within(section).getByText("8 × Trestle")).toBeTruthy();

      // The office links the dinner to another layout while the panel is open.
      linked[DINNER_EVENT] = [RELINKED];
      act(() => { vi.advanceTimersByTime(CHANGEOVER_REFRESH_MS); });
      await flush();
      expect(changeoverMock).toHaveBeenLastCalledWith({ from: LUNCH_LAYOUT, to: RELINKED, fromEvent: LUNCH_EVENT, toEvent: DINNER_EVENT });
      expect(within(section).getByText("10 × Trestle")).toBeTruthy();

      // That layout is then removed: a lasting refusal replaces the list, which no longer holds.
      changeoverMock.mockRejectedValue(new ApiError(404, "Configuration not found", "NOT_FOUND", { configIds: [RELINKED] }));
      act(() => { vi.advanceTimersByTime(CHANGEOVER_REFRESH_MS); });
      await flush();
      expect(within(section).getByText("The layout for Dinner has been removed, so what moves can’t be worked out. Ask the office which layout it uses now.")).toBeTruthy();
      expect(within(section).queryByText("10 × Trestle")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says the sheet link could not be checked when the first read never answers and the minute's read fails", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: Date.now() });
    const flush = async (): Promise<void> => {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
      }
    };
    try {
      getCalendarMock.mockResolvedValue(calendarFixture(day()));
      let dinnerReads = 0;
      resolveLayoutsMock.mockImplementation((input: { eventId: string }) => {
        if (input.eventId === DINNER_EVENT) {
          dinnerReads += 1;
          // The first read never answers; the next fails.
          return dinnerReads === 1 ? new Promise(() => undefined) : Promise.reject(new Error("offline"));
        }
        return Promise.resolve({ eventName: "", roomName: "Grand Hall", unavailableCount: 0,
          layouts: [{ configurationId: LUNCH_LAYOUT, name: "Layout L", spaceName: "Grand Hall" }] });
      });
      changeoverMock.mockResolvedValue(trestles(8));
      renderBoard();
      await flush();
      fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
      await flush();
      expect(screen.queryByText("The setup sheet link could not be checked.")).toBeNull();
      act(() => { vi.advanceTimersByTime(SLOT_SHEET_REFRESH_MS); });
      await flush();
      expect(dinnerReads).toBe(2);
      // Nothing was on screen to keep: the failure is said, with Try again.
      expect(screen.getByText("The setup sheet link could not be checked.")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads nothing while the board is hidden, once it has an answer", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: Date.now() });
    const flush = async (): Promise<void> => {
      for (let round = 0; round < 6; round += 1) {
        await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
      }
    };
    const hidden = vi.spyOn(document, "hidden", "get");
    try {
      getCalendarMock.mockResolvedValue(calendarFixture(day()));
      layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] });
      changeoverMock.mockResolvedValue(trestles(8));
      renderBoard();
      await flush();
      const section = await openDinner();
      await flush();
      expect(within(section).getByText("8 × Trestle")).toBeTruthy();
      const reads = [changeoverMock.mock.calls.length, resolveLayoutsMock.mock.calls.length];
      hidden.mockReturnValue(true);
      act(() => { vi.advanceTimersByTime(CHANGEOVER_REFRESH_MS * 3); });
      await flush();
      expect([changeoverMock.mock.calls.length, resolveLayoutsMock.mock.calls.length]).toEqual(reads);
      expect(within(section).getByText("8 × Trestle")).toBeTruthy();
    } finally {
      hidden.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps the furniture of a layout two events share, and still has the lunch's linen cleared and the dinner's laid", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [LUNCH_LAYOUT] });
    changeoverMock.mockResolvedValue({
      from: { configId: LUNCH_LAYOUT, name: "House rounds", guests: 120, hasPlan: true },
      to: { configId: LUNCH_LAYOUT, name: "House rounds", guests: 120, hasPlan: true },
      items: [
        { name: "6ft Round Table", category: "table", phase: "furniture", isAccessory: false, before: 12, after: 12, zones: [] },
        { name: "White cloth", category: "linen", phase: "dress", isAccessory: true, before: 12, after: 12, zones: [] },
      ],
      zonesCompared: true,
      plan: { staysPut: 12, moved: [], fromStore: [], toStore: [], movedIds: [], fromStoreIds: [], toStoreFootprints: [] },
      tooManyPieces: false,
    });
    renderBoard();
    const section = await openDinner();
    expect(await within(section).findByText("The same layout as Lunch: the furniture stays as it is.")).toBeTruthy();
    expect(within(section).getByText("White cloth: clear 12, lay 12")).toBeTruthy();
    expect(changeoverMock).toHaveBeenCalledWith({ from: LUNCH_LAYOUT, to: LUNCH_LAYOUT, fromEvent: LUNCH_EVENT, toEvent: DINNER_EVENT });
  });

  it("says nothing moves, without asking, when one event keeps its own layout from one booking to the next", async () => {
    const [lunch, dinner] = day();
    getCalendarMock.mockResolvedValue(calendarFixture([lunch, { ...dinner, eventId: LUNCH_EVENT }] as CalendarResponse["entries"]));
    layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT] });
    renderBoard();
    const section = await openDinner();
    expect(await within(section).findByText("The same layout as Lunch: nothing moves.")).toBeTruthy();
    expect(changeoverMock).not.toHaveBeenCalled();
  });

  it("says plainly when the booking before has no layout for the room", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    layouts({ [DINNER_EVENT]: [DINNER_LAYOUT] });
    renderBoard();
    fireEvent.click(await screen.findByRole("button", { name: /^Dinner,/u }));
    expect(await screen.findByText("Lunch has no layout for this room yet, so what moves can’t be worked out until it has one.")).toBeTruthy();
    expect(changeoverMock).not.toHaveBeenCalled();
  });

  it("has no changeover for the first booking of the day in its room", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture(day()));
    layouts({ [LUNCH_EVENT]: [LUNCH_LAYOUT], [DINNER_EVENT]: [DINNER_LAYOUT] });
    renderBoard();
    // The lunch has ended: it waits under the room's All of today.
    await screen.findByRole("region", { name: "Grand Hall" });
    openAllOfToday("Grand Hall");
    fireEvent.click(screen.getByRole("button", { name: /^Lunch,/u }));
    await screen.findByRole("region", { name: /Grand Hall: Lunch/u });
    expect(screen.queryByRole("region", { name: /^Changeover/u })).toBeNull();
  });
});
