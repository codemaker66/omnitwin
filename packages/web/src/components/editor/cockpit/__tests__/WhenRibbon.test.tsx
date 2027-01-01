import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Profiler } from "react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { CONFIRM_RULE_NOT_MET, refusedByRule, type CalendarResponse, type ConfirmBasis, type ConfirmRule, type EventPhase, type EventPhaseMove } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { WhenRibbon } from "../WhenRibbon.js";
import { COMMAND_ACK_TIMEOUT_MS } from "../../../../pages/diary/lib/live-protocol.js";
import { registerKeyBindings } from "../../../../lib/planner-keys.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { apiDefaultPhases, apiEventPhase, defaultPhaseId } from "./event-phase-fixtures.js";
import { turnsAsInABrowser } from "../../../../test/react-turns.js";

// ---------------------------------------------------------------------------
// The When ribbon's render contract (Day Board S2): gating (staff/admin
// write, hallkeeper read-only, customers use their event projection), the honest "not in the Diary" state,
// ghosts + hatched buffers on the strip, and the commit path — keyboard
// driven (the pointer physics live in the pure model's own tests), with
// the ink-resists confirm step and the raced-slot rollback.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const SELF = "00000000-0000-4000-8000-0000000000b1";
const GHOST = "00000000-0000-4000-8000-0000000000c1";
const MIN = 60_000;
const NOON = Date.parse("2026-09-16T12:00:00.000Z");

const {
  getCalendarMock,
  moveBookingMock,
  transitionBookingMock,
  estimatePriceMock,
  moveMock,
  getPhaseGraphMock,
  linked,
  live,
} = vi.hoisted(() => ({
  getCalendarMock: vi.fn(),
  moveBookingMock: vi.fn(),
  transitionBookingMock: vi.fn(),
  estimatePriceMock: vi.fn(),
  moveMock: vi.fn(),
  getPhaseGraphMock: vi.fn(),
  /** The linked event's phases, as the planner read them on opening, and its
   *  date when a case opens an event on another day (null: noon on the day). */
  linked: { phases: [] as readonly EventPhase[], startsAt: null as string | null },
  /** What the Diary's live channel calls when someone changes a booking. */
  live: { refetch: null as (() => void) | null },
}));

vi.mock("../../../../api/events.js", () => ({
  moveEventPhases: moveMock,
  getEventPhaseGraph: getPhaseGraphMock,
}));

// The booking's own write (a move or an Undo) goes as a booking update that
// says what the person saw (updateBookingAsSeen); the stand-in keeps its name.
vi.mock("../../../../api/diary.js", () => ({
  getCalendar: getCalendarMock,
  moveBooking: moveBookingMock,
  updateBookingAsSeen: moveBookingMock,
  transitionBooking: transitionBookingMock,
}));
vi.mock("../../../../api/pricing.js", () => ({
  estimatePrice: estimatePriceMock,
}));

vi.mock("../../../../hooks/use-linked-event.js", () => ({
  useLinkedEvent: () => ({
    status: "loaded",
    eventName: "Chamber dinner",
    graph: {
      event: {
        id: EVENT,
        venueId: VENUE,
        name: "Chamber dinner",
        startsAt: linked.startsAt ?? new Date(NOON).toISOString(),
        endsAt: new Date(NOON + 120 * MIN).toISOString(),
        guestCount: 80,
      },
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

function booking(
  id: string,
  startMs: number,
  endMs: number,
  overrides: Record<string, unknown> = {},
): CalendarResponse["entries"][number] {
  return {
    entryType: "booking",
    id,
    spaceId: ROOM,
    kind: "ink",
    status: "active",
    state: "ink",
    title: `Booking ${id.slice(-2)}`,
    eventType: "dinner",
    startsAt: new Date(startMs).toISOString(),
    endsAt: new Date(endMs).toISOString(),
    rank: null,
    jointFlag: false,
    decisionAt: null,
    ownerUserId: null,
    nextAction: null,
    nextActionDueAt: null,
    eventId: null,
    seriesId: null,
    ...overrides,
  } as CalendarResponse["entries"][number];
}

function calendarFixture(entries: CalendarResponse["entries"]): CalendarResponse {
  return {
    venueId: VENUE,
    range: {
      from: new Date(NOON - 7 * 24 * 60 * MIN).toISOString(),
      to: new Date(NOON + 7 * 24 * 60 * MIN).toISOString(),
    },
    rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries,
    conflicts: {
      conflicts: [],
      checks: {
        inkDoubleBook: { status: "checked" },
        holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      },
    },
    turnaroundRules: [
      { spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true },
    ],
  };
}

/** The Diary's answer to a confirmation, as the API gives it: the booking as
 *  it now stands, confirmed (the fields the ribbon reads), at the span given. */
function confirmedAnswer(startMs: number, endMs: number): { readonly booking: Readonly<Record<string, unknown>>; readonly promotedToFirst: readonly never[] } {
  return {
    booking: { id: SELF, spaceId: ROOM, kind: "ink", state: "ink", startsAt: new Date(startMs).toISOString(), endsAt: new Date(endMs).toISOString() },
    promotedToFirst: [],
  };
}

/** What the person saw of the booking on the bar, as a move, an Undo or a
 *  confirmation says it: its standing, room, event and hours. */
function seenOf(startMs: number, endMs: number, state: "hold" | "ink" = "hold"): Record<string, unknown> {
  return { state, spaceId: ROOM, eventId: EVENT, startsAt: new Date(startMs).toISOString(), endsAt: new Date(endMs).toISOString() };
}

function seedUser(role: string, platformRole: "none" | "admin" = "none"): void {
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000ff",
    email: "user@example.test",
    role,
    platformRole,
    venueId: VENUE,
    name: "Test User",
  });
}

function renderRibbon(): void {
  render(
    <MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}>
      <WhenRibbon />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  seedUser("staff");
  // The plan open in the planner is laid out in ROOM: the bar is the event's
  // booking there.
  useEditorStore.setState({ spaceId: ROOM });
  // Every event the product makes carries the eight default phases, untimed;
  // none has no phases at all.
  linked.phases = apiDefaultPhases(EVENT);
  linked.startsAt = null;
  moveMock.mockReset();
  getPhaseGraphMock.mockReset();
  getPhaseGraphMock.mockImplementation(() => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useEditorStore.setState({ spaceId: null });
  useAuthStore.getState().logout();
});

describe("WhenRibbon", () => {
  beforeEach(() => {
    // The price line asks once the window has rested a moment. A case that
    // does not look at it still gets an answer, so a slow run never meets a
    // stand-in with none: the line then shows nothing, as for a venue whose
    // price book cannot be read.
    estimatePriceMock.mockRejectedValue(new Error("No price book in this case"));
    // Each case sets the calendar and the booking write it needs; one left
    // over from a case that failed part way would answer the next.
    getCalendarMock.mockReset();
    moveBookingMock.mockReset();
  });

  it("a key pressed on the bar just as the day arrives keeps its hold: ArrowRight then Enter moves the booking, after a slow commit too", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" })]));
    moveBookingMock.mockResolvedValue({});
    // The order a slow, busy device produces: the commit that brings the day
    // takes longer than the scheduler's slice, and the thread is busy a moment
    // after the page has seen the bar, so the next key comes before the
    // effects of that commit have run.
    onTestFinished(turnsAsInABrowser());
    let stalled = false;
    const stall = new MutationObserver(() => {
      if (stalled || document.querySelector('[data-testid="when-ribbon-ingot"]') === null) return;
      stalled = true;
      let hops = 0;
      const hop = (): void => {
        hops += 1;
        if (hops < 40) { queueMicrotask(hop); return; }
        const until = performance.now() + 3;
        while (performance.now() < until) { /* the thread is busy */ }
      };
      queueMicrotask(hop);
    });
    stall.observe(document.body, { childList: true, subtree: true });
    render(
      <MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}>
        <Profiler id="slow-commit" onRender={() => { const until = performance.now() + 8; while (performance.now() < until) { /* a slow commit */ } }}>
          <WhenRibbon />
        </Profiler>
      </MemoryRouter>,
    );
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    stall.disconnect();
    expect(stalled).toBe(true);
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    expect(moveBookingMock.mock.calls[0]?.[1]).toEqual({ startsAt: new Date(NOON + 15 * MIN).toISOString(), endsAt: new Date(NOON + 135 * MIN).toISOString(), seen: seenOf(NOON, NOON + 120 * MIN) });
  });

  it("a marker nudge held when a late read brings a colleague's phases dies in that commit: Enter just after it writes nothing over the colleague's Clear-down, after a slow commit too", async () => {
    const evening = Date.parse("2026-09-16T17:30:00.000Z");
    const at = (minutes: number): string => new Date(evening + minutes * MIN).toISOString();
    const arrivalId = defaultPhaseId(0);
    const breakdownId = defaultPhaseId(7);
    const phasesWith = (clearDown: readonly [number, number]): EventPhase[] => [
      ...apiDefaultPhases(EVENT).map((phase) => (phase.id === arrivalId
        ? { ...phase, spaceId: ROOM, startsAt: at(60), durationMinutes: 30 }
        : phase.id === breakdownId ? { ...phase, spaceId: ROOM, startsAt: at(clearDown[0]), durationMinutes: clearDown[1] } : phase)),
      apiEventPhase({ id: "00000000-0000-4000-8000-0000000000f1", eventId: EVENT, name: "Setup", sortOrder: 8, spaceId: ROOM, startsAt: at(0), durationMinutes: 60 }),
    ];
    const before = phasesWith([240, 60]);
    // A colleague's Clear-down, a quarter hour earlier.
    const theirs = phasesWith([225, 75]);
    linked.phases = before;
    getCalendarMock.mockResolvedValue(calendarFixture([booking(SELF, evening, evening + 300 * MIN, { eventId: EVENT })]));
    let saves = 0;
    moveMock.mockImplementation(() => {
      saves += 1;
      return saves === 1 ? Promise.reject(new ApiError(403, "Insufficient permissions", "FORBIDDEN")) : Promise.resolve({ phases: theirs });
    });
    let answerLate: (graph: { event: { id: string; venueId: string }; phases: readonly EventPhase[] }) => void = () => undefined;
    getPhaseGraphMock.mockImplementationOnce(() => new Promise((resolve) => { answerLate = resolve; }));
    onTestFinished(turnsAsInABrowser());
    const busy = (ms: number): void => { const until = performance.now() + ms; while (performance.now() < until) { /* busy */ } };
    const legendText = (): string => screen.getByTestId("when-ribbon-legend").textContent ?? "";
    render(
      <MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}>
        <Profiler id="slow-commit" onRender={() => { busy(8); }}>
          <WhenRibbon />
        </Profiler>
      </MemoryRouter>,
    );
    const liveGrip = await screen.findByTestId("when-ribbon-grip-live");
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 30); }); });
    // A save refused; the read after it is late.
    fireEvent.keyDown(liveGrip, { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-live"), { key: "Enter" });
    await waitFor(() => { expect(screen.queryByRole("alert")?.textContent).toBe("The phases could not be saved."); });
    // Past the read's bound (real time) the markers are free again: Doors is nudged and not saved yet.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5_300); }); });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    expect(legendText()).toContain("Doors 19:15");
    // The late read now brings the colleague's phases. The thread is busy a
    // moment once the activity line goes, so Enter comes before the effects of
    // that commit have run: the order a slow, busy device produces.
    let stalled = false;
    const observer = new MutationObserver(() => {
      if (stalled || screen.queryByText("Refreshing event times…") !== null) return;
      stalled = true;
      let hops = 0;
      const hop = (): void => { hops += 1; if (hops < 40) { queueMicrotask(hop); return; } busy(3); };
      queueMicrotask(hop);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    answerLate({ event: { id: EVENT, venueId: VENUE }, phases: theirs });
    await waitFor(() => { expect(screen.queryByText("Refreshing event times…")).toBeNull(); });
    observer.disconnect();
    expect(stalled).toBe(true);
    const inTheGap = legendText();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "Enter" });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 150); }); });
    expect(saves).toBe(1);
    expect(inTheGap).toContain("Clear-down 22:15");
    expect(legendText()).toContain("Clear-down 22:15");
  }, 30_000);

  it.each(["checking", "signed out", "unknown role"])("does not mount the venue calendar while %s", (state) => {
    if (state === "checking") useAuthStore.getState().setLoading(true);
    else if (state === "signed out") useAuthStore.getState().logout();
    else seedUser("caterer");
    renderRibbon();
    expect(getCalendarMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
  });

  it("retains the venue calendar for a platform admin with a customer base role", async () => {
    seedUser("planner", "admin");
    getCalendarMock.mockResolvedValue(calendarFixture([booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT })]));
    renderRibbon();
    expect(await screen.findByTestId("when-ribbon-ingot")).toBeTruthy();
    expect(getCalendarMock).toHaveBeenCalledTimes(1);
  });

  it.each(["client", "planner"] as const)("does not request the venue calendar for a %s", (role) => {
    seedUser(role);
    renderRibbon();
    expect(getCalendarMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
  });
  it("shows activity during the calendar request", () => {
    getCalendarMock.mockReturnValue(new Promise(() => {}));
    renderRibbon();
    expect(screen.getByRole("status").textContent).toContain("Loading event times");
    expect(screen.getByRole("status").querySelector("[data-activity-indicator]")).not.toBeNull();
  });

  it.each(["answers", "fails"] as const)("keeps refresh activity visible with a loaded day until a read after the move has landed, when the first such read %s", async (outcome) => {
    const loaded = calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
    ]);
    const moved = calendarFixture([booking(SELF, NOON + 15 * MIN, NOON + 135 * MIN, { eventId: EVENT, kind: "hold", state: "hold" })]);
    let resolveRefresh: ((value: CalendarResponse) => void) | undefined;
    let rejectRefresh: ((reason: Error) => void) | undefined;
    const refresh = new Promise<CalendarResponse>((resolve, reject) => {
      resolveRefresh = resolve;
      rejectRefresh = reject;
    });
    // Any read after these two finds the booking where the move put it.
    getCalendarMock.mockResolvedValue(moved);
    getCalendarMock.mockResolvedValueOnce(loaded).mockReturnValueOnce(refresh);
    moveBookingMock.mockResolvedValue({});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      renderRibbon();
      const ingot = await screen.findByTestId("when-ribbon-ingot");
      fireEvent.keyDown(ingot, { key: "ArrowRight" });
      fireEvent.keyDown(ingot, { key: "Enter" });

      const activity = await screen.findByText("Refreshing event times…");
      expect(activity.closest('[role="status"]')?.querySelector("[data-activity-indicator]")).not.toBeNull();
      expect(screen.getByTestId("when-ribbon-ingot")).toBe(ingot);

      // The activity can be up a moment before the read itself has set out, and a read nobody has asked for
      // yet must not fail here.
      await waitFor(() => { expect(getCalendarMock).toHaveBeenCalledTimes(2); });
      await act(() => {
        if (outcome === "answers") resolveRefresh?.(moved);
        else rejectRefresh?.(new Error("Calendar unavailable"));
        return Promise.resolve();
      });
      if (outcome === "fails") {
        // The read after the move's answer is owed: the activity stays up, and
        // the calendar is read again five seconds on.
        expect(screen.getByText("Refreshing event times…")).toBeTruthy();
        await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
        await waitFor(() => { expect(getCalendarMock).toHaveBeenCalledTimes(3); });
      }
      // The read that lands shows the booking where the move put it.
      await waitFor(() => { expect(screen.queryByText("Refreshing event times…")).toBeNull(); });
      expect(screen.getByTestId("when-ribbon-ingot")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  }, 15_000);

  it("ends save activity when a booking update fails", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
    ]));
    let rejectMove: ((reason: Error) => void) | undefined;
    moveBookingMock.mockReturnValue(new Promise((_resolve, reject) => { rejectMove = reject; }));
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    expect(screen.getByText("Saving event times…").closest('[role="status"]')?.querySelector("[data-activity-indicator]")).not.toBeNull();
    rejectMove?.(new Error("Network unavailable"));
    await screen.findByRole("alert");
    expect(screen.queryByText("Saving event times…")).toBeNull();
  });

  it("renders the ingot, ink ghosts and hatched guideline buffers on the day strip", async () => {
    getCalendarMock.mockResolvedValue(
      calendarFixture([
        booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT }),
        booking(GHOST, NOON + 300 * MIN, NOON + 420 * MIN),
      ]),
    );
    renderRibbon();

    const ingot = await screen.findByTestId("when-ribbon-ingot");
    expect(ingot.getAttribute("aria-label")).toContain("Booking b1");
    expect(screen.getAllByTestId("when-ribbon-ghost")).toHaveLength(1);
    // 90m house default: one buffer each side of the single ink ghost.
    expect(screen.getAllByTestId("when-ribbon-buffer")).toHaveLength(2);
  });

  it("says so plainly when the plan has no booking, and links to the Diary", async () => {
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => Promise.resolve({
      ...calendarFixture([booking(GHOST, NOON, NOON + 60 * MIN)]),
      range: { from, to },
    }));
    renderRibbon();

    await waitFor(() => {
      expect(screen.getByText(/isn't in the Diary yet/u)).toBeTruthy();
    });
    const link = screen.getByText("Open the Diary");
    expect(link.getAttribute("href")).toBe("/diary?view=day");
    // The empty conclusion is only reached after the widened 90-day search.
    expect(getCalendarMock.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it.each(["empty", "found", "error"] as const)("waits for the expanded calendar search before its %s conclusion", async (outcome) => {
    let resolveWide: ((response: CalendarResponse) => void) | undefined;
    let rejectWide: ((error: Error) => void) | undefined;
    const wideResponse = new Promise<CalendarResponse>((resolve, reject) => {
      resolveWide = resolve;
      rejectWide = reject;
    });
    const narrowResponse = calendarFixture([booking(GHOST, NOON, NOON + 60 * MIN)]);
    const from = new Date(NOON - 90 * 24 * 60 * MIN).toISOString();
    const to = new Date(NOON + 90 * 24 * 60 * MIN).toISOString();
    getCalendarMock.mockResolvedValueOnce(narrowResponse).mockReturnValueOnce(wideResponse);
    const committedStates: string[] = [];
    render(
      <Profiler id="when-ribbon" onRender={() => { committedStates.push(document.body.textContent ?? ""); }}>
        <MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}>
          <WhenRibbon />
        </MemoryRouter>
      </Profiler>,
    );
    await waitFor(() => {
      expect(getCalendarMock).toHaveBeenCalledWith(VENUE, from, to, expect.anything());
    });
    // Observe committed DOM, including the short transition before the next
    // effect starts. Awaiting only the eventual loading state misses that flash.
    expect(committedStates.some((text) => text.includes("isn't in the Diary yet"))).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("Loading event times");
    expect(screen.queryByRole("link", { name: "Open the Diary" })).toBeNull();
    await act(async () => {
      if (outcome === "error") rejectWide?.(new Error("Wide calendar unavailable"));
      else resolveWide?.({
        ...calendarFixture(outcome === "found"
          ? [booking(SELF, NOON + 30 * 24 * 60 * MIN, NOON + 30 * 24 * 60 * MIN + 120 * MIN, { eventId: EVENT })]
          : []),
        range: { from, to },
      });
      await wideResponse.catch(() => undefined);
    });
    expect(screen.queryByText("Loading event times…")).toBeNull();
    if (outcome === "empty") {
      expect(screen.getByText(/isn't in the Diary yet/u)).toBeTruthy();
      expect(screen.getByRole("link", { name: "Open the Diary" }).getAttribute("href")).toBe("/diary?view=day");
    } else {
      expect(screen.queryByText(/isn't in the Diary yet/u)).toBeNull();
      if (outcome === "found") expect(screen.getByTestId("when-ribbon-ingot")).toBeTruthy();
      else expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    }
  });

  it("a non-staff viewer gets a read-only strip: no handles, no drag affordance", async () => {
    useAuthStore.getState().logout();
    seedUser("hallkeeper");
    getCalendarMock.mockResolvedValue(
      calendarFixture([booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT })]),
    );
    renderRibbon();

    const ingot = await screen.findByTestId("when-ribbon-ingot");
    expect(ingot.getAttribute("role")).toBeNull();
    expect(screen.queryByTestId("when-ribbon-handle-end")).toBeNull();
    expect(ingot.getAttribute("aria-label")).toContain("Read-only");
  });

  it("keyboard: a pencil moves without ceremony — arrows, Enter, one PATCH with both instants", async () => {
    getCalendarMock.mockResolvedValue(
      calendarFixture([
        booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
      ]),
    );
    moveBookingMock.mockResolvedValue({});
    renderRibbon();

    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });

    await waitFor(() => {
      expect(moveBookingMock).toHaveBeenCalledWith(SELF, {
        startsAt: new Date(NOON + 30 * MIN).toISOString(),
        endsAt: new Date(NOON + 150 * MIN).toISOString(),
        seen: seenOf(NOON, NOON + 120 * MIN),
      }, { restTimeoutMs: 10_000 });
    });
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
  });

  it("keyboard: Escape puts a held hour back, so the Enter after it moves nothing", async () => {
    getCalendarMock.mockResolvedValue(
      calendarFixture([
        booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
      ]),
    );
    moveBookingMock.mockResolvedValue({});
    renderRibbon();

    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    const escape = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
    act(() => { ingot.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    fireEvent.keyDown(ingot, { key: "Enter" });

    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(moveBookingMock).not.toHaveBeenCalled();
  });

  // Delta review, 5 Nov (C3): clearing the planner's chrome hides the ribbon,
  // and an hour still held there from the keyboard took the next Esc, which
  // then did nothing anyone could see. While the ribbon is hidden, Esc passes
  // the held hour by, and it is still held when the ribbon comes back.
  it("keyboard: a held hour on a hidden ribbon leaves the Esc to what can be seen", async () => {
    getCalendarMock.mockResolvedValue(
      calendarFixture([
        booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
      ]),
    );
    moveBookingMock.mockResolvedValue({});
    renderRibbon();

    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    const strip = screen.getByTestId("when-ribbon-strip");
    strip.style.visibility = "hidden";
    const escape = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
    act(() => { window.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(false);

    strip.style.visibility = "";
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => {
      expect(moveBookingMock).toHaveBeenCalledWith(SELF, {
        startsAt: new Date(NOON + 15 * MIN).toISOString(),
        endsAt: new Date(NOON + 135 * MIN).toISOString(),
        seen: seenOf(NOON, NOON + 120 * MIN),
      }, { restTimeoutMs: 10_000 });
    });
  });

  it("keyboard: an ink move demands the confirm step before any PATCH — ink resists", async () => {
    getCalendarMock.mockResolvedValue(
      calendarFixture([booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT })]),
    );
    moveBookingMock.mockResolvedValue({});
    renderRibbon();

    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });

    const confirm = await screen.findByTestId("when-ribbon-confirm");
    expect(confirm.textContent).toContain("Move the confirmed booking to");
    expect(moveBookingMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Move it"));
    await waitFor(() => {
      expect(moveBookingMock).toHaveBeenCalledWith(SELF, {
        startsAt: new Date(NOON + 15 * MIN).toISOString(),
        endsAt: new Date(NOON + 135 * MIN).toISOString(),
        seen: seenOf(NOON, NOON + 120 * MIN, "ink"),
      }, { restTimeoutMs: 10_000 });
    });
  });

  it("a raced slot rolls the ingot back and says why", async () => {
    getCalendarMock.mockResolvedValue(
      calendarFixture([
        booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
      ]),
    );
    moveBookingMock.mockRejectedValue(new ApiError(409, "taken", "INK_SLOT_TAKEN"));
    renderRibbon();

    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("just confirmed by someone else");
    });
    // The optimistic override rolled back: the label shows the original span.
    expect(screen.getByTestId("when-ribbon-ingot").getAttribute("aria-label")).toContain("13:00");
  });
  it("goal 19 S6: a typed time moves a provisional booking without ceremony, and an impossible one is explained", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
    ]));
    moveBookingMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    const entry = screen.getByTestId("when-ribbon-entry");
    fireEvent.change(entry, { target: { value: "25:00" } });
    fireEvent.submit(entry.closest("form") as HTMLFormElement);
    expect((await screen.findByRole("status")).textContent).toContain("24 hours");
    fireEvent.change(entry, { target: { value: "14:00-16:30" } });
    fireEvent.submit(entry.closest("form") as HTMLFormElement);
    // NOON is 2026-09-16T12:00Z, 13:00 in Glasgow; 14:00 wall time is 13:00Z.
    await waitFor(() => {
      expect(moveBookingMock).toHaveBeenCalledWith(SELF, {
        startsAt: new Date(NOON + 60 * MIN).toISOString(),
        endsAt: new Date(NOON + 210 * MIN).toISOString(),
        seen: seenOf(NOON, NOON + 120 * MIN),
      }, { restTimeoutMs: 10_000 });
    });
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
  });

  it("a second time typed (\"2 for 2:30\") is not dropped without a word: the move says it was not set, and where it belongs", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
    ]));
    moveBookingMock.mockImplementation(() => {
      getCalendarMock.mockResolvedValue(calendarFixture([
        booking(SELF, NOON + 60 * MIN, NOON + 210 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
      ]));
      return Promise.resolve({});
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    const entry = screen.getByTestId("when-ribbon-entry");
    expect(entry.getAttribute("placeholder")).not.toMatch(/\d for \d/u);
    fireEvent.change(entry, { target: { value: "2 for 2:30 till 4:30" } });
    fireEvent.submit(entry.closest("form") as HTMLFormElement);
    await waitFor(() => {
      expect(moveBookingMock).toHaveBeenCalledWith(SELF, {
        startsAt: new Date(NOON + 60 * MIN).toISOString(),
        endsAt: new Date(NOON + 210 * MIN).toISOString(),
        seen: seenOf(NOON, NOON + 120 * MIN),
      }, { restTimeoutMs: 10_000 });
    });
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("Moved to 14:00 – 16:30. 14:30 is not set here: Doors and Live have their own markers");
    });
  });

  it("goal 19 S6: the office confirms a provisional time from the ribbon, after the question", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
    ]));
    transitionBookingMock.mockResolvedValue(confirmedAnswer(NOON, NOON + 120 * MIN));
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    const question = screen.getByTestId("when-ribbon-confirm-time");
    expect(question.textContent).toContain("Confirm 13:00 – 15:00 for Booking b1?");
    expect(transitionBookingMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledWith(SELF, "ink", undefined, undefined, undefined, seenOf(NOON, NOON + 120 * MIN)); });
    // The status line says "Saving event times…" first, then what was done.
    await waitFor(() => { expect(screen.getByRole("status").textContent).toContain("Confirmed 13:00 – 15:00."); });
  });

  it("API-9: a booking stored without a title is named by its event on the office's bar and in the confirm question, and one with no event says it is untitled", async () => {
    // Rows written before #350 can carry an empty or blank title, and GET
    // /calendar reads them as stored (#382). The office still sees whose
    // booking each bar is.
    getCalendarMock.mockResolvedValue(calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold", title: "", eventName: "Chamber dinner" }),
      booking(GHOST, NOON + 300 * MIN, NOON + 420 * MIN, { title: "   ", eventName: null }),
    ]));
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(ingot.querySelector(".when-ribbon__ingot-title")?.textContent).toBe("Chamber dinner");
    expect(ingot.getAttribute("aria-label")).toMatch(/^Chamber dinner, 13:00 – 15:00\. /u);
    const ghost = screen.getByTestId("when-ribbon-ghost");
    expect(ghost.textContent).toBe("Untitled booking");
    expect(ghost.getAttribute("title")).toBe("Untitled booking · 18:00 – 20:00");
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    expect(screen.getByTestId("when-ribbon-confirm-time").textContent).toContain("Confirm 13:00 – 15:00 for Chamber dinner?");
  });

  it("API-9: the keyboard names the confirmed booking it stops at, even one stored without a title", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT }),
      booking(GHOST, NOON + 120 * MIN, NOON + 240 * MIN, { title: "", eventName: "Burns supper" }),
    ]));
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    expect(document.querySelector(".when-ribbon__sr")?.textContent).toBe(
      "Stopped at \"Burns supper\" — two confirmed bookings cannot share a room.",
    );
  });

  it("the keyboard names the booking it stops at, not the day's first one", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT }),
      booking("00000000-0000-4000-8000-0000000000c2", NOON - 240 * MIN, NOON - 120 * MIN, { title: "Morning fair" }),
      booking(GHOST, NOON + 120 * MIN, NOON + 240 * MIN, { title: "Burns supper" }),
    ]));
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    expect(document.querySelector(".when-ribbon__sr")?.textContent).toContain("Stopped at \"Burns supper\"");
  });

  it("past midnight: the question names the day, and a confirmed booking read for that day stops the move, though the strip does not draw it", async () => {
    // Booked from 02:00 to 04:00 on Thursday; the strip is Wednesday's.
    getCalendarMock.mockResolvedValue(calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT }),
      booking(GHOST, NOON + 780 * MIN, NOON + 900 * MIN),
    ]));
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    expect(screen.queryByTestId("when-ribbon-ghost")).toBeNull();
    expect(screen.queryByTestId("when-ribbon-buffer")).toBeNull();
    const entry = screen.getByTestId("when-ribbon-entry");
    fireEvent.change(entry, { target: { value: "midnight till 3am" } });
    fireEvent.submit(entry.closest("form") as HTMLFormElement);
    expect((await screen.findByRole("alert")).textContent).toContain("already booked");
    fireEvent.change(entry, { target: { value: "midnight till 2am" } });
    fireEvent.submit(entry.closest("form") as HTMLFormElement);
    const question = (await screen.findByTestId("when-ribbon-confirm")).textContent;
    expect(question).toMatch(/Move the confirmed booking to Thu 17 Sept?, 00:00 – 02:00\?/u);
    expect(question).toContain("90");
    expect(question).not.toContain("not shown here");
    expect(moveBookingMock).not.toHaveBeenCalled();
  });

  it("a provisional booking moved past midnight under a confirmed one is warned of it, as on the day drawn", async () => {
    const standsAt = (startMs: number, endMs: number): CalendarResponse => calendarFixture([
      booking(SELF, startMs, endMs, { eventId: EVENT, kind: "hold", state: "hold" }),
      booking(GHOST, NOON + 780 * MIN, NOON + 900 * MIN, { title: "Burns supper" }),
    ]);
    getCalendarMock.mockResolvedValue(standsAt(NOON, NOON + 120 * MIN));
    moveBookingMock.mockImplementation(() => {
      getCalendarMock.mockResolvedValue(standsAt(NOON + 660 * MIN, NOON + 840 * MIN));
      return Promise.resolve({});
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    const entry = screen.getByTestId("when-ribbon-entry");
    fireEvent.change(entry, { target: { value: "midnight till 3am" } });
    fireEvent.submit(entry.closest("form") as HTMLFormElement);
    await waitFor(() => { expect(screen.getByRole("status").textContent).toMatch(/^Moved to Thu 17 Sept?, 00:00 – 03:00\..*Burns supper/u); });
  });

  it("goal 19 S6: the office sees the phase grips and their legend; a hallkeeper sees neither; a confirmed booking offers no confirm", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT })]));
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    // A two-hour slot cannot hold the default 60/30/60 phases: setup shrinks first (model doctrine).
    expect(screen.getByTestId("when-ribbon-grip-doors").getAttribute("aria-valuetext")).toBe("Doors 13:15");
    expect(screen.getByTestId("when-ribbon-grip-live").getAttribute("aria-valuetext")).toBe("Live 13:45");
    expect(screen.getByTestId("when-ribbon-grip-clear-down").getAttribute("aria-valuetext")).toBe("Clear-down 14:00");
    expect(screen.getByTestId("when-ribbon-legend").textContent).toBe("Setup 13:00 · Doors 13:15 · Live 13:45 · Clear-down 14:00 · Ends 15:00");
    expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull();
    cleanup();
    useAuthStore.getState().logout();
    seedUser("hallkeeper");
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    expect(screen.queryByTestId("when-ribbon-grip-doors")).toBeNull();
    expect(screen.queryByTestId("when-ribbon-legend")).toBeNull();
    expect(screen.queryByTestId("when-ribbon-entry")).toBeNull();
  });

  it("goal 19 S6: the snap tick is off until asked for, and the choice is kept on the device", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT })]));
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    const toggle = screen.getByTestId("when-ribbon-tick");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("venviewer.when-ribbon.tick")).toBe("on");
    fireEvent.click(toggle);
    expect(localStorage.getItem("venviewer.when-ribbon.tick")).toBe("off");
  });
  it("goal 19 S6: the price line is the venue's rate for the window: a Grand Hall evening reads £1,500 (Blake, 16 October 2026)", async () => {
    // 2026-09-16 18:00Z–22:00Z is 19:00–23:00 in Glasgow: the evening slot.
    const evening = Date.parse("2026-09-16T18:00:00.000Z");
    getCalendarMock.mockResolvedValue(calendarFixture([booking(SELF, evening, evening + 240 * MIN, { eventId: EVENT })]));
    estimatePriceMock.mockResolvedValue({
      lineItems: [{ ruleName: "Grand Hall — Evening Event (19:00–00:30)", description: "Flat rate", amount: 1500 }],
      subtotal: 1500, modifiers: [], total: 1500, currency: "GBP",
    });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    const price = await screen.findByTestId("when-ribbon-price", {}, { timeout: 3000 });
    expect(price.textContent).toBe("£1,500 · the venue's current rate for this window");
    expect(price.textContent).not.toContain("indicative");
    expect(estimatePriceMock).toHaveBeenCalledWith(VENUE, { spaceId: ROOM, eventDate: "2026-09-16", startTime: "19:00", endTime: "23:00", guestCount: 80 });
  });

  it("goal 19 S6: a window no slot holds shows the no-slot note instead of a nought", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([booking(SELF, NOON, NOON + 600 * MIN, { eventId: EVENT })]));
    estimatePriceMock.mockResolvedValue({ lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    const price = await screen.findByTestId("when-ribbon-price", {}, { timeout: 3000 });
    expect(price.textContent).toContain("no slot for this window");
    expect(price.textContent).not.toContain("£0");
  });
});

// ---------------------------------------------------------------------------
// The phase markers on an event the product made: the eight default phases as
// the API returns them, on an evening booking, 18:30 to 23:30 in Glasgow. The
// keyboard drives a marker (an arrow moves it a quarter hour, Enter saves), as
// a person's ArrowLeft and Enter do. A small server answers the move route as
// the API does, writing a move whole or not at all, and keeps what it wrote.
// A case about a time bound runs on a clock the case moves itself, so it does
// not depend on how fast the machine is.
// ---------------------------------------------------------------------------

describe("WhenRibbon phase markers on an event the product made", () => {
  // 2026-09-16 17:30Z to 22:30Z is 18:30 to 23:30 in Glasgow (BST).
  const EVENING = Date.parse("2026-09-16T17:30:00.000Z");
  const ARRIVAL_ID = defaultPhaseId(0);
  const BREAKDOWN_ID = defaultPhaseId(7);
  const SETUP_ID = "00000000-0000-4000-8000-0000000000f1";
  const atEvening = (minutes: number): string => new Date(EVENING + minutes * MIN).toISOString();
  /** What the person saw of the booking on the bar, minutes after 18:30. */
  const seenAt = (startMinutes: number, endMinutes: number, state: "hold" | "ink" = "hold"): Record<string, unknown> =>
    seenOf(EVENING + startMinutes * MIN, EVENING + endMinutes * MIN, state);
  const DEFAULT_LEGEND = "Setup 18:30 · Doors 19:30 · Live 20:00 · Clear-down 22:30 · Ends 23:30";
  const MOVED_LEGEND = "Setup 19:30 · Doors 20:15 · Live 21:00 · Clear-down 23:45 · Ends 00:30";
  const NOT_SAVED = "The phases could not be saved.";
  const SAVED_TIMES_SHOWN = "The phases could not be saved. The markers show the saved times.";
  const OTHER_ROOM = "00000000-0000-4000-8000-0000000000a2";
  const network = (): ApiError => new ApiError(0, "Network error", "NETWORK_ERROR");
  type Graph = { event: { id: string; venueId: string }; phases: readonly EventPhase[] };

  function setupPhase(startMinutes: number, durationMinutes: number): EventPhase {
    return apiEventPhase({ id: SETUP_ID, eventId: EVENT, name: "Setup", sortOrder: 8, spaceId: ROOM, startsAt: atEvening(startMinutes), durationMinutes });
  }

  /** The default phases with some timed in this room: key -> [minutes after 18:30, minutes long]. */
  function timed(spans: Readonly<Record<string, readonly [number, number]>>): EventPhase[] {
    return apiDefaultPhases(EVENT).map((phase) => {
      const span = phase.templateKey === null ? undefined : spans[phase.templateKey];
      return span === undefined ? phase : { ...phase, spaceId: ROOM, startsAt: atEvening(span[0]), durationMinutes: span[1] };
    });
  }

  /** Every timed phase in the room moved by the same minutes, as the API's own booking move does. */
  function shifted(phases: readonly EventPhase[], minutes: number): EventPhase[] {
    return phases.map((phase) => (phase.startsAt === null || phase.spaceId !== ROOM
      ? phase
      : { ...phase, startsAt: new Date(Date.parse(phase.startsAt) + minutes * MIN).toISOString() }));
  }

  interface Served {
    readonly stored: () => readonly EventPhase[];
    readonly set: (phases: readonly EventPhase[]) => void;
    /** Where the Diary holds the plan's booking, for the route to check the
     *  booking a move names against: minutes after 18:30. Unchecked until set. */
    readonly standAt: (startMinutes: number, endMinutes: number) => void;
    /** The move route as the API answers it, over the stored copy: whole or not at all. */
    readonly move: (eventId: string, move: EventPhaseMove) => Promise<{ phases: readonly EventPhase[] }>;
    /** What the route writes for a move, without answering it. */
    readonly write: (move: EventPhaseMove) => void;
  }

  function sameInstant(a: string | null, b: string | null): boolean {
    if (a === null || b === null) return a === b;
    return Date.parse(a) === Date.parse(b);
  }

  function serve(phases: readonly EventPhase[]): Served {
    let stored = [...phases];
    let made = 0;
    let standing: { readonly startMs: number; readonly endMs: number } | null = null;
    const write = (move: EventPhaseMove): void => {
      stored = stored.map((phase) => {
        const change = move.changes.find((candidate) => candidate.phaseId === phase.id);
        return change === undefined ? phase : { ...phase, startsAt: change.write.startsAt, durationMinutes: change.write.durationMinutes, spaceId: change.write.spaceId };
      });
      const create = move.create;
      if (create === undefined) return;
      made += 1;
      stored = [...stored, apiEventPhase({
        id: made === 1 ? SETUP_ID : `00000000-0000-4000-8000-0000000009${String(made).padStart(2, "0")}`,
        eventId: EVENT, templateKey: create.templateKey ?? null, name: create.name, sortOrder: stored.length,
        spaceId: create.spaceId ?? null, startsAt: create.startsAt ?? null, durationMinutes: create.durationMinutes,
      })];
    };
    const move = (_eventId: string, body: EventPhaseMove): Promise<{ phases: readonly EventPhase[] }> => {
      const named = body.booking;
      if (standing !== null && (named.id !== SELF || named.spaceId !== ROOM
        || Date.parse(named.startsAt) !== standing.startMs || Date.parse(named.endsAt) !== standing.endMs)) {
        return Promise.reject(new ApiError(409, "Booking moved", "EVENT_BOOKING_MOVED", { phases: stored }));
      }
      for (const change of body.changes) {
        const now = stored.find((phase) => phase.id === change.phaseId);
        if (now === undefined) return Promise.reject(new ApiError(404, "Event phase not found", "NOT_FOUND"));
        if (!sameInstant(now.startsAt, change.before.startsAt) || now.durationMinutes !== change.before.durationMinutes || now.spaceId !== change.before.spaceId) {
          return Promise.reject(new ApiError(409, "Changed", "EVENT_PHASES_CHANGED", { phases: stored }));
        }
      }
      const create = body.create;
      if (create !== undefined && stored.some((phase) => phase.templateKey === null && phase.name === create.name
        && (phase.spaceId === null || phase.spaceId === (create.spaceId ?? null)))) {
        return Promise.reject(new ApiError(409, "Exists", "EVENT_PHASE_EXISTS", { phases: stored }));
      }
      write(body);
      return Promise.resolve({ phases: stored });
    };
    moveMock.mockImplementation(move);
    getPhaseGraphMock.mockImplementation(() => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: stored }));
    return {
      stored: () => stored,
      set: (next) => { stored = [...next]; },
      standAt: (startMinutes, endMinutes) => { standing = { startMs: EVENING + startMinutes * MIN, endMs: EVENING + endMinutes * MIN }; },
      move,
      write,
    };
  }

  /** Every phase change the ribbon asked for, in order, as [phase, what to write]. */
  function sentChanges(): (readonly [string, EventPhaseMove["changes"][number]["write"]])[] {
    return moveMock.mock.calls.flatMap((call: unknown[]) => (call[1] as EventPhaseMove).changes.map((change) => [change.phaseId, change.write] as const));
  }

  /** Every phase the ribbon asked to make. */
  function sentCreates(): NonNullable<EventPhaseMove["create"]>[] {
    return moveMock.mock.calls.flatMap((call: unknown[]) => {
      const create = (call[1] as EventPhaseMove).create;
      return create === undefined ? [] : [create];
    });
  }

  function bookingAt(startMinutes: number, endMinutes: number, kind: "ink" | "hold" = "ink", spaceId = ROOM): CalendarResponse["entries"][number] {
    return booking(SELF, EVENING + startMinutes * MIN, EVENING + endMinutes * MIN, { eventId: EVENT, kind, state: kind, spaceId });
  }

  function renderEvening(phases: readonly EventPhase[], entry = bookingAt(0, 300)): void {
    linked.phases = phases;
    if (getCalendarMock.getMockImplementation() === undefined) getCalendarMock.mockResolvedValue(calendarFixture([entry]));
    estimatePriceMock.mockResolvedValue({ lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" });
    renderRibbon();
  }

  function legend(): string | null {
    return screen.getByTestId("when-ribbon-legend").textContent;
  }

  /** Let every answer already given reach the screen. */
  async function settle(): Promise<void> {
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  }

  /** Until the ribbon has finished with the phases: saved, or answered and read again. */
  async function untilQuiet(): Promise<void> {
    await waitFor(() => {
      expect(screen.queryByText("Saving phases…")).toBeNull();
      expect(screen.queryByText("Refreshing event times…")).toBeNull();
    });
    await settle();
  }

  async function moveAndSave(grip: string, key: "ArrowLeft" | "ArrowRight"): Promise<void> {
    const marker = await screen.findByTestId(`when-ribbon-grip-${grip}`);
    fireEvent.keyDown(marker, { key });
    fireEvent.keyDown(marker, { key: "Enter" });
    await untilQuiet();
  }

  function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((settleWith) => { resolve = settleWith; });
    return { promise, resolve };
  }

  /** Someone else moves the booking an hour later in the Diary; the API takes the room's phases with it. */
  function colleagueMovesBooking(server: Served, minutes = 60): void {
    server.set(shifted(server.stored(), minutes));
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(minutes, 300 + minutes)]));
    act(() => { live.refetch?.(); });
  }

  const MOVE_FAILED = "The Diary could not record that change. The booking keeps its previous time.";
  /** How long the ribbon waits for the booking's own write in all: the live
   *  channel's wait for an ack, then a REST request's own bound, and a second. */
  const BOOKING_WRITE_LIMIT_MS = COMMAND_ACK_TIMEOUT_MS + 10_000 + 1_000;
  /** How long the ribbon waits before reading again phases it could not read after the booking moved. */
  const PHASE_REREAD_MS = 5_000;
  const alertText = (): string | null => screen.queryByRole("alert")?.textContent ?? null;
  /** The ribbon's one notice, whichever kind it is. */
  const noticeText = (): string | null => document.querySelector(".when-ribbon__notice")?.textContent ?? null;
  /** The bar's own label: the booking and its time. */
  const bar = (): string => screen.getByTestId("when-ribbon-ingot").getAttribute("aria-label") ?? "";
  const entry = (): HTMLElement => screen.getByTestId("when-ribbon-entry");

  /** From here on the case moves the clock itself (timers only; the clock also
   *  runs on as real time passes, so waiting for the screen still works). */
  function ownClock(): void {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  }

  /** Move the case's clock on, and let what that sets off reach the screen. */
  async function advance(ms: number): Promise<void> {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  }

  /** A stand-in that answers when the case says, and tells the case when it was asked. */
  function asked<T>(): { readonly called: Promise<void>; readonly answer: Promise<T>; readonly resolve: (value: T) => void; readonly respond: () => Promise<T> } {
    const answer = deferred<T>();
    const call = deferred<undefined>();
    return { called: call.promise, answer: answer.promise, resolve: answer.resolve, respond: () => { call.resolve(undefined); return answer.promise; } };
  }

  beforeEach(() => {
    getCalendarMock.mockReset();
    moveBookingMock.mockReset();
    live.refetch = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("moving Doors saves the arrival and the Setup it makes in one request, naming the booking it was planned on, and asks for no second phase of a kind; the legend then shows what was saved", async () => {
    const server = serve(apiDefaultPhases(EVENT));
    server.standAt(0, 300);
    renderEvening(server.stored());
    await screen.findByTestId("when-ribbon-grip-doors");
    expect(legend()).toBe(DEFAULT_LEGEND);

    await moveAndSave("doors", "ArrowLeft");

    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(moveMock.mock.calls[0]?.[0]).toBe(EVENT);
    expect(moveMock.mock.calls[0]?.[1]).toEqual({
      booking: { id: SELF, startsAt: atEvening(0), endsAt: atEvening(300), spaceId: ROOM },
      changes: [{ phaseId: ARRIVAL_ID, before: { startsAt: null, durationMinutes: 30, spaceId: null }, write: { startsAt: atEvening(45), durationMinutes: 45, spaceId: ROOM } }],
      create: { templateKey: null, spaceId: ROOM, name: "Setup", startsAt: atEvening(0), durationMinutes: 45, opsTasksCount: 0, reviewGatesCount: 0 },
    });
    expect(server.stored().filter((phase) => phase.templateKey !== null)).toHaveLength(8);
    expect(await screen.findByText("Phases saved, with Live at 20:00.")).toBeTruthy();
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 22:30 · Ends 23:30");
  });

  it("a click on a marker with no movement, or Enter with nothing moved, writes nothing", async () => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.pointerDown(doors, { pointerId: 1, clientX: 200 });
    fireEvent.pointerUp(doors, { pointerId: 1, clientX: 200 });
    fireEvent.keyDown(doors, { key: "Enter" });
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(legend()).toBe(DEFAULT_LEGEND);
  });

  it("the legend shows the event's saved Setup, and moving Doors keeps where that Setup starts", async () => {
    const phases = [...apiDefaultPhases(EVENT), setupPhase(15, 45)];
    serve(phases);
    renderEvening(phases);
    await screen.findByTestId("when-ribbon-grip-doors");
    expect(legend()).toBe("Setup 18:45 · Doors 19:30 · Live 20:00 · Clear-down 22:30 · Ends 23:30");

    await moveAndSave("doors", "ArrowLeft");

    expect(sentChanges()).toEqual([
      [SETUP_ID, { startsAt: atEvening(15), durationMinutes: 30, spaceId: ROOM }],
      [ARRIVAL_ID, { startsAt: atEvening(45), durationMinutes: 45, spaceId: ROOM }],
    ]);
    expect(sentCreates()).toEqual([]);
    expect(legend()).toBe("Setup 18:45 · Doors 19:15 · Live 20:00 · Clear-down 22:30 · Ends 23:30");
  });

  it("an event whose Setup is saved hours before the booking: that Setup is left alone, and Doors and Clear-down change their own phases", async () => {
    // Setup 14:00 to 18:00 (four and a half hours before the booking's 18:30).
    const before = [...apiDefaultPhases(EVENT), setupPhase(-270, 240)];
    const server = serve(before);
    renderEvening(before);
    await screen.findByTestId("when-ribbon-grip-doors");
    expect(legend()).toBe(DEFAULT_LEGEND);

    await moveAndSave("doors", "ArrowLeft");
    expect(await screen.findByText("Phases saved, with Live at 20:00.")).toBeTruthy();
    await moveAndSave("clear-down", "ArrowRight");

    expect(sentChanges()).toEqual([
      [ARRIVAL_ID, { startsAt: atEvening(45), durationMinutes: 45, spaceId: ROOM }],
      [BREAKDOWN_ID, { startsAt: atEvening(255), durationMinutes: 45, spaceId: ROOM }],
    ]);
    expect(sentCreates()).toEqual([]);
    expect(server.stored().find((phase) => phase.id === SETUP_ID)).toEqual(setupPhase(-270, 240));
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 22:45 · Ends 23:30");
  });

  it("while a save is on its way, a second gesture sends nothing", async () => {
    serve(apiDefaultPhases(EVENT));
    moveMock.mockImplementation(() => new Promise(() => {}));
    renderEvening(apiDefaultPhases(EVENT));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await settle();
    expect(moveMock).toHaveBeenCalledTimes(1);
  });

  it("after the ribbon moves its booking, it reads the event's phases again, which the Diary moved with it", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    expect(getPhaseGraphMock).not.toHaveBeenCalled();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledWith(EVENT, expect.any(AbortSignal)); });
  });

  // --- a booking made shorter -------------------------------------------------

  it("on a booking whose end is pulled in to 23:00, the saved clear-down stands at 22:30 and its own marker moves it within the booking", async () => {
    // Breakdown saved 22:30 to 23:30; the booking now ends at 23:00.
    const phases = timed({ breakdown: [240, 60] });
    const server = serve(phases);
    renderEvening(phases, bookingAt(0, 270));
    await screen.findByTestId("when-ribbon-grip-clear-down");
    expect(legend()).toBe("Setup 18:30 · Doors 19:30 · Live 20:00 · Clear-down 22:30 · Ends 23:00");

    await moveAndSave("clear-down", "ArrowRight");

    expect(sentChanges()).toEqual([[BREAKDOWN_ID, { startsAt: atEvening(255), durationMinutes: 15, spaceId: ROOM }]]);
    expect(sentCreates()).toEqual([]);
    expect(screen.getByText("Phases saved.")).toBeTruthy();
    expect(server.stored().find((phase) => phase.id === BREAKDOWN_ID)).toMatchObject({ startsAt: atEvening(255), durationMinutes: 15 });
    expect(legend()).toBe("Setup 18:30 · Doors 19:30 · Live 20:00 · Clear-down 22:45 · Ends 23:00");
  });

  it("on a booking cut to three hours, Doors and Live stand at their saved times, and nudging Live keeps the arrival's start", async () => {
    const phases = [...timed({ arrival: [60, 60], breakdown: [240, 60] }), setupPhase(0, 60)];
    serve(phases);
    renderEvening(phases, bookingAt(0, 180));
    await screen.findByTestId("when-ribbon-grip-live");
    // The default clear-down gives way to what was saved, never the other way round.
    expect(legend()).toBe("Setup 18:30 · Doors 19:30 · Live 20:30 · Clear-down 20:45 · Ends 21:30");

    await moveAndSave("live", "ArrowLeft");

    expect(sentChanges()).toEqual([[ARRIVAL_ID, { startsAt: atEvening(60), durationMinutes: 45, spaceId: ROOM }]]);
    expect(sentCreates()).toEqual([]);
  });

  it("a move over only a phase this booking does not show writes nothing and says only that the phases could not be saved", async () => {
    // The arrival is placed in another room, where the event has a live booking: the Live marker stands for
    // nothing this booking may write.
    const phases = apiDefaultPhases(EVENT).map((phase) =>
      (phase.templateKey === "arrival" ? { ...phase, spaceId: OTHER_ROOM, startsAt: atEvening(60), durationMinutes: 30 } : phase));
    serve(phases);
    getCalendarMock.mockResolvedValue(calendarFixture([
      bookingAt(0, 300),
      booking(OTHER_BOOKING, EVENING - 24 * 60 * MIN, EVENING - 24 * 60 * MIN + 180 * MIN, { eventId: EVENT, spaceId: OTHER_ROOM }),
    ]));
    renderEvening(phases);
    await moveAndSave("live", "ArrowLeft");
    expect(moveMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(NOT_SAVED);
    expect(legend()).toBe(DEFAULT_LEGEND);
  });

  it("an arrival left in a room where the event no longer has a live booking (its option there given up) is set again by its own marker, into this booking's room", async () => {
    const phases = apiDefaultPhases(EVENT).map((phase) =>
      (phase.templateKey === "arrival" ? { ...phase, spaceId: OTHER_ROOM, startsAt: atEvening(60), durationMinutes: 30 } : phase));
    serve(phases);
    renderEvening(phases);
    expect(await screen.findByTestId("when-ribbon-grip-live")).toBeTruthy();
    await moveAndSave("live", "ArrowLeft");
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(sentChanges().map(([id, write]) => [id, write.spaceId])).toEqual([[ARRIVAL_ID, ROOM]]);
    expect(screen.getByText("Phases saved.")).toBeTruthy();
  });

  // --- how a save ends ------------------------------------------------------------

  it("a colleague saved the arrival after this planner read it: nothing is written, their times stay, the answer's phases are shown at once, and the full sentence is true", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    renderEvening(before);
    await screen.findByTestId("when-ribbon-grip-doors");
    // Saved elsewhere: arrival 19:30 to 20:15. This planner still sees it untimed.
    server.set(timed({ arrival: [60, 45] }));

    await moveAndSave("doors", "ArrowLeft");

    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(server.stored()).toEqual(timed({ arrival: [60, 45] }));
    expect(getPhaseGraphMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(SAVED_TIMES_SHOWN);
    expect(legend()).toBe("Setup 18:30 · Doors 19:30 · Live 20:15 · Clear-down 22:30 · Ends 23:30");
  });

  it.each([
    ["a person who may not write", new ApiError(403, "Insufficient permissions", "FORBIDDEN")],
    ["an API from before this route", new ApiError(404, "Route POST /events/e/phase-moves not found.", "NOT_FOUND")],
    ["a room deleted", new ApiError(422, "Event phase room must be an active room at the event venue", "EVENT_PHASE_SPACE_MISMATCH")],
  ])("refused (%s): nothing written, the short sentence, then a read", async (_name, refusal) => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    moveMock.mockImplementation(() => Promise.reject(refusal));
    renderEvening(before);

    await moveAndSave("doors", "ArrowLeft");

    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(server.stored()).toEqual(before);
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toBe(NOT_SAVED);
    expect(legend()).toBe(DEFAULT_LEGEND);
  });

  it("no answer, but it landed: read again, the event reads as asked, so it was saved", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    moveMock.mockImplementation((_eventId: string, move: EventPhaseMove) => {
      server.write(move);
      return Promise.reject(network());
    });
    renderEvening(before);

    await moveAndSave("doors", "ArrowLeft");

    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Phases saved, with Live at 20:00.")).toBeTruthy();
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 22:30 · Ends 23:30");
  });

  it("no answer, and it did not land (a server error): read again, the full sentence, the markers on the saved times", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    moveMock.mockImplementation(() => Promise.reject(new ApiError(500, "Internal server error.", "INTERNAL_ERROR")));
    renderEvening(before);

    await moveAndSave("doors", "ArrowLeft");

    expect(server.stored()).toEqual(before);
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toBe(SAVED_TIMES_SHOWN);
    expect(legend()).toBe(DEFAULT_LEGEND);
  });

  it("while the read after an unanswered save is out, nothing claims the markers show the saved times", async () => {
    const before = apiDefaultPhases(EVENT);
    serve(before);
    moveMock.mockImplementation(() => Promise.reject(network()));
    const read = asked<Graph>();
    getPhaseGraphMock.mockImplementationOnce(read.respond);
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await act(async () => { await read.called; });
    await settle();
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => {
      read.resolve({ event: { id: EVENT, venueId: VENUE }, phases: before });
      await read.answer;
    });
    await untilQuiet();
    expect(screen.getByRole("alert").textContent).toBe(SAVED_TIMES_SHOWN);
  });

  it("the connection goes after the save landed and its reads fail three times: nothing is said of the save, the activity line stays up, the event is read every five seconds and no sooner, a touch moves nothing, and the first read that answers says it was saved; the same nudge again makes no second Setup", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    let offline = false;
    let dropNextAnswer = true;
    moveMock.mockImplementation((eventId: string, move: EventPhaseMove) => {
      if (offline) return Promise.reject(network());
      return server.move(eventId, move).then((answer) => {
        if (!dropNextAnswer) return answer;
        dropNextAnswer = false;
        offline = true;
        throw network();
      });
    });
    let reads = 0;
    getPhaseGraphMock.mockImplementation(() => {
      reads += 1;
      return offline
        ? Promise.reject(network())
        : Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() });
    });
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    ownClock();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(reads).toBe(1); });
    await settle();
    expect(server.stored().filter((phase) => phase.name === "Setup")).toHaveLength(1);
    expect(noticeText()).toBeNull();
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();

    // Still offline: read again five seconds on, no sooner; a touch in between
    // reads at once and moves nothing.
    await advance(PHASE_REREAD_MS - 300);
    expect(reads).toBe(1);
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "Enter" });
    await waitFor(() => { expect(reads).toBe(2); });
    await settle();
    expect(moveMock).toHaveBeenCalledTimes(1);
    await advance(PHASE_REREAD_MS + 100);
    await waitFor(() => { expect(reads).toBe(3); });
    expect(noticeText()).toBeNull();
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();

    // Back online: the next read answers, and the event holds what was asked.
    offline = false;
    await advance(PHASE_REREAD_MS + 100);
    await waitFor(() => { expect(noticeText()).toBe("Phases saved, with Live at 20:00."); });
    expect(reads).toBe(4);
    expect(moveMock).toHaveBeenCalledTimes(1);
    await untilQuiet();
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 22:30 · Ends 23:30");

    // The same nudge again changes the Setup it made rather than making another.
    await moveAndSave("doors", "ArrowLeft");
    expect(screen.getByText("Phases saved.")).toBeTruthy();
    expect(sentCreates()).toHaveLength(1);
    expect(server.stored().filter((phase) => phase.name === "Setup").map((phase) => [phase.startsAt, phase.durationMinutes, phase.spaceId])).toEqual([
      [atEvening(0), 30, ROOM],
    ]);
  }, 25_000);

  it("after a save gets no answer the markers take no move until the read has answered", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    moveMock.mockImplementation(() => Promise.reject(network()));
    const read = deferred<Graph>();
    getPhaseGraphMock.mockImplementationOnce(() => read.promise);
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();

    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    fireEvent.pointerDown(doors, { pointerId: 1, clientX: 200 });
    fireEvent.pointerMove(doors, { pointerId: 1, clientX: 180 });
    fireEvent.pointerUp(doors, { pointerId: 1, clientX: 180 });
    await settle();
    expect(moveMock).toHaveBeenCalledTimes(1);
    // Held, not freed: no touch starts a second read beside the one still out.
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();

    await act(async () => {
      read.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() });
      await read.promise;
    });
    await untilQuiet();
    expect(server.stored()).toEqual(before);
    expect(screen.getByRole("alert").textContent).toBe(SAVED_TIMES_SHOWN);
  });

  // --- every write is bounded in time ---------------------------------------------

  it("a save that never answers is let go at the bound: aborted, the event read again, and the bar takes a move", async () => {
    const before = apiDefaultPhases(EVENT);
    serve(before);
    let signal: AbortSignal | undefined;
    moveMock.mockImplementation((_eventId: string, _move: EventPhaseMove, given: AbortSignal) => {
      signal = given;
      return new Promise(() => {});
    });
    moveBookingMock.mockResolvedValue({});
    renderEvening(before, bookingAt(0, 300, "hold"));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    ownClock();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(screen.getByText("Saving phases…")).toBeTruthy(); });
    await advance(9_000);
    expect(screen.getByText("Saving phases…")).toBeTruthy();
    await advance(1_100);
    expect(screen.queryByText("Saving phases…")).toBeNull();
    await untilQuiet();
    expect(signal?.aborted).toBe(true);
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toBe(SAVED_TIMES_SHOWN);

    const ingot = screen.getByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
  }, 25_000);

  it("the booking's own move that never answers is let go at its bound: the calendar is read again, which still has it where it was, the controls work, and the next marker touch reads first", async () => {
    const before = apiDefaultPhases(EVENT);
    serve(before);
    moveBookingMock.mockImplementation(() => new Promise(() => {}));
    renderEvening(before, bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    ownClock();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(screen.getByText("Saving event times…")).toBeTruthy(); });
    const calendarReads = getCalendarMock.mock.calls.length;
    await advance(BOOKING_WRITE_LIMIT_MS + 100);
    await waitFor(() => { expect(alertText()).toBe(MOVE_FAILED); });
    expect(getCalendarMock.mock.calls.length).toBeGreaterThan(calendarReads);
    expect(entry()).toHaveProperty("readOnly", false);

    const reads = getPhaseGraphMock.mock.calls.length;
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(reads); });
    await untilQuiet();
    expect(moveMock).not.toHaveBeenCalled();
  }, 25_000);

  it("the booking's own move and the calendar read after it both get no answer: past the move's bound the typed time, the markers and the bar work again, and nothing is said of the move", async () => {
    const before = apiDefaultPhases(EVENT);
    serve(before);
    moveBookingMock.mockImplementation(() => new Promise(() => {}));
    let calendarReads = 0;
    getCalendarMock.mockImplementation(() => {
      calendarReads += 1;
      return calendarReads === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : new Promise(() => {});
    });
    renderEvening(before, bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    ownClock();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(screen.getByText("Saving event times…")).toBeTruthy(); });
    await advance(BOOKING_WRITE_LIMIT_MS + 1_500);
    expect(calendarReads).toBeGreaterThan(1);
    expect(entry()).toHaveProperty("readOnly", false);
    expect(noticeText()).toBeNull();

    // A marker touch reads the phases (the move may have taken them with it) and moves nothing.
    const reads = getPhaseGraphMock.mock.calls.length;
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(reads); });
    await waitFor(() => { expect(entry()).toHaveProperty("readOnly", false); });
    expect(moveMock).not.toHaveBeenCalled();

    // The bar takes a second move.
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
  }, 25_000);

  it("a booking move that landed but lost its answer: the calendar read shows it moved, the ribbon says so, and no phase is then written at the old hours", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(0, 300, "hold")]));
    moveBookingMock.mockImplementation(() => {
      server.set(shifted(server.stored(), 60));
      getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(60, 360, "hold")]));
      return Promise.reject(network());
    });
    renderEvening(before, bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(screen.getByText("Undo")).toBeTruthy(); });
    // The notice, not the activity line beside it, which may still be up.
    expect(noticeText()).toContain("Moved to");
    await waitFor(() => { expect(legend()).toBe(MOVED_LEGEND); });
    await untilQuiet();

    await moveAndSave("doors", "ArrowLeft");
    const earliest = Math.min(...sentChanges().map(([, write]) => Date.parse(write.startsAt)));
    expect(earliest).toBeGreaterThanOrEqual(EVENING + 60 * MIN);
    expect(screen.getByText("Phases saved.")).toBeTruthy();
  });

  // --- the booking moves under a marker -----------------------------------------

  it("a marker nudged and not saved dies when the booking moves: the legend shows the moved times, and Enter or a click sends nothing", async () => {
    const before = [...timed({ arrival: [45, 45], breakdown: [255, 45] }), setupPhase(0, 45)];
    const server = serve(before);
    moveBookingMock.mockImplementation(() => {
      // As the API does for a whole move: the room's phases go with the booking.
      server.set(shifted(server.stored(), 60));
      return Promise.resolve({});
    });
    getCalendarMock.mockResolvedValueOnce(calendarFixture([bookingAt(0, 300, "hold")]))
      .mockResolvedValue(calendarFixture([bookingAt(60, 360, "hold")]));
    renderEvening(before, bookingAt(0, 300, "hold"));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowRight" });
    const ingot = screen.getByTestId("when-ribbon-ingot");
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(legend()).toBe(MOVED_LEGEND); });
    await untilQuiet();

    const doorsAgain = screen.getByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doorsAgain, { key: "Enter" });
    fireEvent.pointerDown(doorsAgain, { pointerId: 1, clientX: 300 });
    fireEvent.pointerUp(doorsAgain, { pointerId: 1, clientX: 300 });
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
  });

  it("a marker held by the pointer when a colleague moves the booking sends nothing when it is let go", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.pointerDown(doors, { pointerId: 1, clientX: 200 });
    colleagueMovesBooking(server);
    await waitFor(() => { expect(legend()).toBe(MOVED_LEGEND); });
    await untilQuiet();
    const held = screen.getByTestId("when-ribbon-grip-doors");
    fireEvent.pointerMove(held, { pointerId: 1, clientX: 170 });
    fireEvent.pointerUp(held, { pointerId: 1, clientX: 170 });
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
    expect(legend()).toBe(MOVED_LEGEND);
  });

  it("a marker nudged and not saved dies when the booking goes to another room: the plan's own room no longer holds it, so there is nothing left here to save", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    serve(before);
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    expect(legend()).toBe("Setup 18:30 · Doors 19:00 · Live 20:00 · Clear-down 22:45 · Ends 23:30");
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => Promise.resolve(overlapping([bookingAt(0, 300, "ink", OTHER_ROOM)], from, to)));
    act(() => { live.refetch?.(); });
    // The plan is the Grand Hall's: a booking in the other room is not on its bar, and the ribbon says where the event stands.
    await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("This event is booked in another room:"); });
    expect(screen.queryByTestId("when-ribbon-grip-doors")).toBeNull();
    expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
  });

  it("a colleague's move arriving through the live channel reads the phases again", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(0, 300)]));
    renderEvening(before);
    await screen.findByTestId("when-ribbon-grip-doors");
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 22:45 · Ends 23:30");
    expect(getPhaseGraphMock).not.toHaveBeenCalled();

    colleagueMovesBooking(server);

    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledWith(EVENT, expect.any(AbortSignal)); });
    await waitFor(() => { expect(legend()).toBe(MOVED_LEGEND); });
  });

  it("the bar's own keyboard hold dies when a colleague moves the booking: Enter then sends nothing", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    moveBookingMock.mockResolvedValue({});
    renderEvening(before, bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowLeft" });
    server.set(shifted(server.stored(), 120));
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(120, 420, "hold")]));
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.getByTestId("when-ribbon-ingot").getAttribute("aria-label")).toContain("20:30"); });
    await untilQuiet();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await settle();
    expect(moveBookingMock).not.toHaveBeenCalled();
  });

  it("a booking move that arrives while a save is out is read once the save has answered", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    const answer = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementationOnce(() => answer.promise);
    renderEvening(before);
    const clearDown = await screen.findByTestId("when-ribbon-grip-clear-down");
    fireEvent.keyDown(clearDown, { key: "ArrowRight" });
    fireEvent.keyDown(clearDown, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    colleagueMovesBooking(server);
    await waitFor(() => { expect(screen.getByTestId("when-ribbon-ingot").getAttribute("aria-label")).toContain("19:30"); });
    expect(getPhaseGraphMock).not.toHaveBeenCalled();

    // The save answers with the phases as they stood before the move.
    await act(async () => {
      answer.resolve({ phases: before });
      await answer.promise;
    });
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(0); });
    await untilQuiet();
    expect(legend()).toBe(MOVED_LEGEND);
  });

  // --- one write at a time ------------------------------------------------------

  it("while the booking's own move is on its way, a marker save does not go out", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockImplementation(() => new Promise(() => {}));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await settle();
    expect(screen.getByText("Saving event times…")).toBeTruthy();
    expect(moveMock).not.toHaveBeenCalled();
  });

  it("a marker held by the pointer while Enter saves another nudge ends in one save, not two", async () => {
    serve(apiDefaultPhases(EVENT));
    moveMock.mockImplementation(() => new Promise(() => {}));
    renderEvening(apiDefaultPhases(EVENT));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.pointerDown(doors, { pointerId: 1, clientX: 200 });
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await settle();
    expect(moveMock).toHaveBeenCalledTimes(1);
    fireEvent.pointerMove(doors, { pointerId: 1, clientX: 180 });
    fireEvent.pointerUp(doors, { pointerId: 1, clientX: 180 });
    await settle();
    expect(moveMock).toHaveBeenCalledTimes(1);
  });

  it("a pointer press on another marker during a save starts nothing", async () => {
    serve(apiDefaultPhases(EVENT));
    moveMock.mockImplementation(() => new Promise(() => {}));
    renderEvening(apiDefaultPhases(EVENT));
    const clearDown = await screen.findByTestId("when-ribbon-grip-clear-down");
    fireEvent.keyDown(clearDown, { key: "ArrowLeft" });
    fireEvent.keyDown(clearDown, { key: "Enter" });
    await settle();
    expect(moveMock).toHaveBeenCalledTimes(1);
    const during = legend();
    const liveGrip = screen.getByTestId("when-ribbon-grip-live");
    fireEvent.pointerDown(liveGrip, { pointerId: 2, clientX: 300 });
    fireEvent.pointerMove(liveGrip, { pointerId: 2, clientX: 260 });
    // The marker does not follow the pointer: nothing moves while a save is out.
    expect(legend()).toBe(during);
    fireEvent.pointerUp(liveGrip, { pointerId: 2, clientX: 260 });
    await settle();
    expect(moveMock).toHaveBeenCalledTimes(1);
  });

  it("a pointer press on the bar during a save starts no drag", async () => {
    serve(apiDefaultPhases(EVENT));
    moveMock.mockImplementation(() => new Promise(() => {}));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await settle();
    const ingot = screen.getByTestId("when-ribbon-ingot");
    fireEvent.pointerDown(ingot, { pointerId: 3, clientX: 400 });
    fireEvent.pointerMove(ingot, { pointerId: 3, clientX: 480 });
    expect(screen.queryByTestId("when-ribbon-shadow")).toBeNull();
    expect(screen.getByTestId("when-ribbon-ingot").className).not.toContain("is-active");
    fireEvent.pointerUp(ingot, { pointerId: 3, clientX: 480 });
    await settle();
    expect(moveBookingMock).not.toHaveBeenCalled();
  });

  it("a pointer drag of Doors saves as the keyboard does", async () => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    // The strip is 960 px for 24 hours until measured: 10 px is a quarter hour.
    fireEvent.pointerDown(doors, { pointerId: 1, clientX: 200 });
    fireEvent.pointerMove(doors, { pointerId: 1, clientX: 190 });
    fireEvent.pointerUp(doors, { pointerId: 1, clientX: 190 });
    await untilQuiet();
    expect(sentChanges()).toEqual([[ARRIVAL_ID, { startsAt: atEvening(45), durationMinutes: 45, spaceId: ROOM }]]);
    expect(screen.getByText("Phases saved, with Live at 20:00.")).toBeTruthy();
  });

  it("while the phases are read after a booking move, the markers take no move, the typed time still takes every key, Undo is disabled, and the activity line says so", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockImplementation(() => {
      getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(15, 315, "hold")]));
      return Promise.resolve({});
    });
    const read = deferred<Graph>();
    getPhaseGraphMock.mockImplementationOnce(() => read.promise);
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(screen.getByText("Refreshing event times…")).toBeTruthy(); });
    // The time field is never read-only or disabled for work: an Enter there waits for the lock.
    expect(screen.getByTestId("when-ribbon-entry")).toHaveProperty("readOnly", false);
    expect(screen.getByTestId("when-ribbon-entry")).toHaveProperty("disabled", false);
    expect(screen.getByText("Undo")).toHaveProperty("disabled", true);
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
    await act(async () => {
      read.resolve({ event: { id: EVENT, venueId: VENUE }, phases: apiDefaultPhases(EVENT) });
      await read.promise;
    });
    await untilQuiet();
    expect(screen.getByTestId("when-ribbon-entry")).toHaveProperty("readOnly", false);
    expect(screen.getByText("Undo")).toHaveProperty("disabled", false);
  });

  it("a read that does not answer in time lets the markers go, keeps the activity line up, and its late answer is dropped once a newer read has answered", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    const late = deferred<Graph>();
    getPhaseGraphMock.mockImplementationOnce(() => late.promise);
    renderEvening(before);
    await screen.findByTestId("when-ribbon-grip-doors");
    ownClock();
    colleagueMovesBooking(server);
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    // Past the read's bound the markers are let go, and the line still says a read is out.
    await advance(5_500);
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();

    // The next touch reads again; that newer read answers with the moved phases.
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(2); });
    await untilQuiet();
    expect(legend()).toBe(MOVED_LEGEND);

    // The first read answers at last, with the phases from before the move: dropped.
    await act(async () => {
      late.resolve({ event: { id: EVENT, venueId: VENUE }, phases: before });
      await late.promise;
    });
    await settle();
    expect(legend()).toBe(MOVED_LEGEND);
    expect(moveMock).not.toHaveBeenCalled();
  }, 20_000);

  it("undoing a booking move reads the phases again", async () => {
    serve(apiDefaultPhases(EVENT));
    let writes = 0;
    moveBookingMock.mockImplementation(() => {
      writes += 1;
      getCalendarMock.mockResolvedValue(calendarFixture([writes === 1 ? bookingAt(15, 315, "hold") : bookingAt(0, 300, "hold")]));
      return Promise.resolve({});
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    const undo = await screen.findByText("Undo");
    await untilQuiet();
    const reads = getPhaseGraphMock.mock.calls.length;
    fireEvent.click(undo);
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(reads); });
  });

  // --- the phases replaced, or not known --------------------------------------------

  it("a nudge drawn while a read was late dies when that read brings a colleague's change: Enter then writes nothing over it", async () => {
    const before = [...timed({ arrival: [60, 30], breakdown: [240, 60] }), setupPhase(0, 60)];
    const server = serve(before);
    let moves = 0;
    moveMock.mockImplementation((eventId: string, move: EventPhaseMove) => {
      moves += 1;
      return moves === 1 ? Promise.reject(new ApiError(403, "Insufficient permissions", "FORBIDDEN")) : server.move(eventId, move);
    });
    const late = deferred<Graph>();
    getPhaseGraphMock.mockImplementationOnce(() => late.promise);
    renderEvening(before);
    const liveGrip = await screen.findByTestId("when-ribbon-grip-live");
    ownClock();
    fireEvent.keyDown(liveGrip, { key: "ArrowLeft" });
    fireEvent.keyDown(liveGrip, { key: "Enter" });
    await waitFor(() => { expect(alertText()).toBe(NOT_SAVED); });
    // Past the read's bound the markers are free again; the person nudges Doors and does not save yet.
    await advance(5_600);
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 22:30 · Ends 23:30");
    // The read answers now: a colleague has since saved Clear-down a quarter hour earlier.
    const theirs = server.stored().map((phase) => (phase.id === BREAKDOWN_ID ? { ...phase, startsAt: atEvening(225), durationMinutes: 75 } : phase));
    server.set(theirs);
    await act(async () => {
      late.resolve({ event: { id: EVENT, venueId: VENUE }, phases: theirs });
      await late.promise;
    });
    await settle();
    expect(legend()).toBe("Setup 18:30 · Doors 19:30 · Live 20:00 · Clear-down 22:15 · Ends 23:30");
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "Enter" });
    await settle();
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(server.stored().find((phase) => phase.id === BREAKDOWN_ID)).toMatchObject({ startsAt: atEvening(225), durationMinutes: 75 });
  }, 25_000);

  it("after a colleague moves the booking and the read of its phases fails, the activity line stays up and the phases are read again until a read answers", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    let fail = true;
    getPhaseGraphMock.mockImplementation(() => (fail
      ? Promise.reject(network())
      : Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() })));
    renderEvening(before);
    await screen.findByTestId("when-ribbon-grip-doors");
    ownClock();
    colleagueMovesBooking(server);
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    await settle();
    // The markers stand on times the server no longer holds: the line says the times are being read.
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    await advance(PHASE_REREAD_MS + 100);
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();

    fail = false;
    await advance(PHASE_REREAD_MS + 100);
    await untilQuiet();
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(3);
    expect(legend()).toBe(MOVED_LEGEND);
    expect(moveMock).not.toHaveBeenCalled();
  }, 25_000);

  it("a save answered while an older read is still out keeps what was saved when that read answers", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    let moves = 0;
    moveMock.mockImplementation((eventId: string, move: EventPhaseMove) => {
      moves += 1;
      return moves === 1 ? Promise.reject(new ApiError(403, "Insufficient permissions", "FORBIDDEN")) : server.move(eventId, move);
    });
    const late = deferred<Graph>();
    getPhaseGraphMock.mockImplementationOnce(() => late.promise);
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    ownClock();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(alertText()).toBe(NOT_SAVED); });
    await advance(5_600);
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "Enter" });
    await waitFor(() => { expect(screen.getByText("Phases saved, with Live at 20:00.")).toBeTruthy(); });
    const saved = legend();
    expect(saved).toBe("Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 22:30 · Ends 23:30");
    // The older read answers at last, with the phases from before the save: dropped.
    await act(async () => {
      late.resolve({ event: { id: EVENT, venueId: VENUE }, phases: before });
      await late.promise;
    });
    await settle();
    expect(legend()).toBe(saved);
  }, 25_000);

  it("a save that got no answer, its read late: the late answer says the save landed, and the times count as known again", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    moveMock.mockImplementation((_eventId: string, move: EventPhaseMove) => {
      server.write(move);
      return Promise.reject(network());
    });
    const late = deferred<Graph>();
    getPhaseGraphMock.mockImplementationOnce(() => late.promise);
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    ownClock();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    await advance(5_600);
    await act(async () => {
      late.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() });
      await late.promise;
    });
    await settle();
    expect(noticeText()).toBe("Phases saved, with Live at 20:00.");
    // Known again: a nudge moves the marker at once, with no read first.
    const reads = getPhaseGraphMock.mock.calls.length;
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-live"), { key: "ArrowLeft" });
    await settle();
    expect(getPhaseGraphMock.mock.calls.length).toBe(reads);
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 19:45 · Clear-down 22:30 · Ends 23:30");
  }, 25_000);

  it("a save's open question is dropped without a word when a colleague moves the booking: no read after the move tells it, not even one that finds the event gone", async () => {
    const before = [...timed({ arrival: [60, 30], breakdown: [240, 60] }), setupPhase(0, 60)];
    const server = serve(before);
    let answer: "offline" | "gone" = "offline";
    moveMock.mockImplementation((_eventId: string, move: EventPhaseMove) => {
      server.write(move);
      return Promise.reject(network());
    });
    getPhaseGraphMock.mockImplementation(() => Promise.reject(answer === "offline" ? network() : new ApiError(404, "Event not found", "NOT_FOUND")));
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    await settle();
    expect(noticeText()).toBeNull();
    answer = "gone";
    colleagueMovesBooking(server, 60);
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(1); });
    await untilQuiet();
    expect(alertText()).toBeNull();
    expect(noticeText()).toBeNull();
  }, 25_000);

  it("a booking move that landed and was answered with a server error is told from the calendar: moved, with Undo", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(0, 300, "hold")]));
    moveBookingMock.mockImplementation(() => {
      server.set(shifted(server.stored(), 60));
      getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(60, 360, "hold")]));
      return Promise.reject(new ApiError(500, "Internal server error.", "INTERNAL_ERROR"));
    });
    renderEvening(before, bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    await untilQuiet();
    expect(alertText()).toBeNull();
    expect(noticeText()).toContain("Moved to");
    expect(screen.queryByText("Undo")).not.toBeNull();
  }, 25_000);

  it("an unanswered change of the booking's end, with the calendar still showing the old end, is not told as moved", async () => {
    serve(apiDefaultPhases(EVENT));
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(0, 300, "hold")]));
    moveBookingMock.mockImplementation(() => Promise.reject(network()));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    // Alt with an arrow moves the end only; the start stays where it is.
    fireEvent.keyDown(ingot, { key: "ArrowRight", altKey: true });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(alertText()).toBe(MOVE_FAILED); });
    expect(screen.queryByText("Undo")).toBeNull();
  });

  it("the markers' accessible range is the booking's own start and end", async () => {
    const phases = [...timed({ arrival: [60, 60], breakdown: [240, 60] }), setupPhase(30, 30)];
    serve(phases);
    renderEvening(phases, bookingAt(0, 300));
    for (const grip of ["doors", "live", "clear-down"]) {
      const marker = await screen.findByTestId(`when-ribbon-grip-${grip}`);
      expect([marker.getAttribute("aria-valuemin"), marker.getAttribute("aria-valuemax")]).toEqual([String(EVENING), String(EVENING + 300 * MIN)]);
    }
  });

  it("the bar's end held by the pointer when a colleague moves the booking sends nothing when it is let go", async () => {
    // Pulling the end lands where it is let go, with no spring between: the
    // release alone decides what is sent.
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    moveBookingMock.mockResolvedValue({});
    renderEvening(before, bookingAt(0, 300, "hold"));
    const end = await screen.findByTestId("when-ribbon-handle-end");
    fireEvent.pointerDown(end, { pointerId: 5, clientX: 400 });
    fireEvent.pointerMove(end, { pointerId: 5, clientX: 440 });
    server.set(shifted(server.stored(), 120));
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(120, 420, "hold")]));
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toContain("20:30"); });
    await untilQuiet();
    const held = screen.getByTestId("when-ribbon-handle-end");
    fireEvent.pointerMove(held, { pointerId: 5, clientX: 480 });
    fireEvent.pointerUp(held, { pointerId: 5, clientX: 480 });
    await settle();
    expect(moveBookingMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
  });

  it("the question about moving a confirmed booking closes when a colleague's move replaces that booking, and the bar goes back to where it stands", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    moveBookingMock.mockResolvedValue({});
    const read = deferred<Graph>();
    getPhaseGraphMock.mockImplementation(() => read.promise);
    renderEvening(before, bookingAt(0, 300, "ink"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.pointerDown(ingot, { pointerId: 9, clientX: 400 });
    fireEvent.pointerMove(ingot, { pointerId: 9, clientX: 440 });
    fireEvent.pointerUp(ingot, { pointerId: 9, clientX: 440 });
    await screen.findByTestId("when-ribbon-confirm", {}, { timeout: 10_000 });
    // It asks about 19:30 and stands there, 40 px to the hour, with nothing added to its place.
    expect(screen.getByTestId("when-ribbon-ingot").style).toMatchObject({ left: "780px", transform: "" });

    // To 19:45, which is neither where the booking stood nor where the question has the bar.
    colleagueMovesBooking(server, 75);
    await waitFor(() => { expect(bar()).toContain("19:45"); });
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(screen.getByTestId("when-ribbon-ingot").style).toMatchObject({ left: "790px", transform: "" });
    expect(moveBookingMock).not.toHaveBeenCalled();
    await act(async () => {
      read.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() });
      await read.promise;
    });
  }, 25_000);

  // --- a booking write with no answer, told by the calendar ------------------------

  /** Let a few promise turns pass inside one act. */
  async function turns(count = 20): Promise<void> {
    for (let turn = 0; turn < count; turn += 1) await Promise.resolve();
  }

  it.each(["previous", "asked"] as const)("a move with no answer whose calendar read fails: the activity line stays up and the calendar is read every five seconds until a read lands, here with the booking at the time %s", async (later) => {
    serve(apiDefaultPhases(EVENT));
    let calls = 0;
    let mode: "fail" | "previous" | "asked" = "fail";
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")]));
      if (mode === "fail") return Promise.reject(network());
      return Promise.resolve(calendarFixture([mode === "asked" ? bookingAt(15, 315, "hold") : bookingAt(0, 300, "hold")]));
    });
    moveBookingMock.mockImplementation(() => Promise.reject(network()));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    ownClock();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(calls).toBe(2); });
    await settle();
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    expect(noticeText()).toBeNull();
    // Every five seconds, and no sooner, while the reads keep failing.
    for (let step = 0; step < 48; step += 1) await advance(250);
    expect(calls).toBe(4);
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    expect(noticeText()).toBeNull();
    // A read lands at last and tells the move.
    mode = later;
    for (let step = 0; step < 24; step += 1) await advance(250);
    await untilQuiet();
    if (later === "previous") {
      expect(alertText()).toBe(MOVE_FAILED);
      expect(screen.queryByText("Undo")).toBeNull();
    } else {
      expect(noticeText()).toContain("Moved to");
      expect(screen.queryByText("Undo")).not.toBeNull();
    }
  }, 25_000);

  it.each(["just after", "just before"])("a calendar read begun before a move that gets no answer, landing %s the question opens, tells nothing: the read that set out after it does", async (order) => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    const older = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")]));
      if (calls === 2) return older.promise;
      return Promise.resolve(calendarFixture([bookingAt(60, 360, "hold")]));
    });
    let rejectMove: (reason: unknown) => void = () => undefined;
    moveBookingMock.mockImplementation(() => new Promise((_resolve, reject) => { rejectMove = reject; }));
    renderEvening(before, bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(calls).toBe(2); });
    await settle();
    const ingot = screen.getByTestId("when-ribbon-ingot");
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    // The write lands and its answer is lost; the older read answers with the booking where it stood.
    server.set(shifted(server.stored(), 60));
    const olderAnswer = calendarFixture([bookingAt(0, 300, "hold")]);
    await act(async () => {
      if (order === "just after") { rejectMove(network()); await turns(); older.resolve(olderAnswer); await turns(); }
      else { older.resolve(olderAnswer); await turns(); rejectMove(network()); await turns(); }
    });
    expect(alertText()).toBeNull();
    await waitFor(() => { expect(calls).toBeGreaterThanOrEqual(3); });
    await untilQuiet();
    expect(alertText()).toBeNull();
    expect(noticeText()).toContain("Moved to");
    expect(screen.queryByText("Undo")).not.toBeNull();
  }, 25_000);

  it("a second move while the first move's question is open: the first is not told, and the second's notice and Undo stand", async () => {
    serve(apiDefaultPhases(EVENT));
    const slow = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")]));
      if (calls === 2) return slow.promise;
      return Promise.resolve(calendarFixture([bookingAt(30, 330, "hold")]));
    });
    let writes = 0;
    moveBookingMock.mockImplementation(() => { writes += 1; return writes === 1 ? Promise.reject(network()) : Promise.resolve({}); });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(calls).toBe(2); });
    await settle();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(calls).toBeGreaterThanOrEqual(3); });
    await untilQuiet();
    await act(async () => {
      slow.resolve(calendarFixture([bookingAt(15, 315, "hold")]));
      await slow.promise;
    });
    await settle();
    expect(noticeText()).toContain("Moved to");
    expect(screen.queryByText("Undo")).not.toBeNull();
  }, 25_000);

  it("a move with no answer, and a colleague moves the booking somewhere else before the calendar is read: nothing is said of the move", async () => {
    serve(apiDefaultPhases(EVENT));
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return Promise.resolve(calendarFixture([calls === 1 ? bookingAt(0, 300, "hold") : bookingAt(120, 420, "hold")]));
    });
    moveBookingMock.mockImplementation(() => Promise.reject(network()));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(bar()).toContain("20:30"); });
    await untilQuiet();
    expect(noticeText()).toBeNull();
    expect(screen.queryByText("Undo")).toBeNull();
  }, 25_000);

  it("while a move's question is open, the timed read of phases not known after a read that failed waits for it: \"Move it\" stays free and moves the booking, and the phases are read after", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    let mode: "fail" | "ok" = "fail";
    getPhaseGraphMock.mockImplementation(() => (mode === "fail"
      ? Promise.reject(network())
      : Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() })));
    moveBookingMock.mockResolvedValue({});
    renderEvening(before);
    await screen.findByTestId("when-ribbon-grip-doors");
    await settle();
    ownClock();
    colleagueMovesBooking(server);
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    await settle();
    // A confirmed booking: the move asks first.
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    expect(screen.queryByTestId("when-ribbon-confirm")).not.toBeNull();
    mode = "ok";
    // Past the timed read's delay, the question still stands: no read of the
    // phases has taken the one lock from it.
    await advance(PHASE_REREAD_MS + 100);
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Move it")).toHaveProperty("disabled", false);
    fireEvent.click(screen.getByText("Move it"));
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(1); });
  }, 25_000);

  it("phases not read after a colleague's move are not read again while the bar is in the pointer's hand: let go, its drop is sent, and the read follows", async () => {
    // Reduced motion: the bar lands at once rather than over frames.
    const reducedMotion = vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
      matches: query.includes("prefers-reduced-motion"), media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    }));
    try {
      const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
      const server = serve(before);
      let fail = true;
      getPhaseGraphMock.mockImplementation(() => (fail
        ? Promise.reject(network())
        : Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() })));
      moveBookingMock.mockImplementation(() => {
        getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(120, 420, "hold")]));
        return Promise.resolve({});
      });
      getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(0, 300, "hold")]));
      renderEvening(before, bookingAt(0, 300, "hold"));
      await screen.findByTestId("when-ribbon-grip-doors");
      await settle();
      ownClock();
      server.set(shifted(server.stored(), 60));
      getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(60, 360, "hold")]));
      act(() => { live.refetch?.(); });
      await waitFor(() => { expect(bar()).toContain("19:30"); });
      await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
      await settle();
      const ingot = screen.getByTestId("when-ribbon-ingot");
      fireEvent.pointerDown(ingot, { pointerId: 9, clientX: 400 });
      fireEvent.pointerMove(ingot, { pointerId: 9, clientX: 440 });
      // Held past the time of the next read: none sets out.
      fail = false;
      await advance(PHASE_REREAD_MS + 100);
      expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
      fireEvent.pointerUp(screen.getByTestId("when-ribbon-ingot"), { pointerId: 9, clientX: 440 });
      await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
      expect(moveBookingMock.mock.calls[0]?.[1]).toEqual({ startsAt: atEvening(120), endsAt: atEvening(420), seen: seenAt(60, 360) });
      await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(1); });
      await untilQuiet();
      expect(alertText()).toBeNull();
    } finally {
      reducedMotion.mockRestore();
    }
  }, 25_000);

  it("a marker let go while another write holds the lock sends nothing and says the phases could not be saved", async () => {
    serve(apiDefaultPhases(EVENT));
    moveMock.mockImplementation(() => new Promise(() => {}));
    renderEvening(apiDefaultPhases(EVENT));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.pointerDown(doors, { pointerId: 1, clientX: 200 });
    // Meanwhile Clear-down is nudged and saved from the keyboard: its save holds the lock.
    const clearDown = screen.getByTestId("when-ribbon-grip-clear-down");
    fireEvent.keyDown(clearDown, { key: "ArrowLeft" });
    fireEvent.keyDown(clearDown, { key: "Enter" });
    await settle();
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(alertText()).toBeNull();
    fireEvent.pointerMove(screen.getByTestId("when-ribbon-grip-doors"), { pointerId: 1, clientX: 190 });
    fireEvent.pointerUp(screen.getByTestId("when-ribbon-grip-doors"), { pointerId: 1, clientX: 190 });
    await settle();
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(alertText()).toBe(NOT_SAVED);
  });

  it("the bar let go and still settling when another write takes the lock goes back to where the booking stands and says the move was not recorded", async () => {
    serve(apiDefaultPhases(EVENT));
    moveMock.mockImplementation(() => new Promise(() => {}));
    moveBookingMock.mockResolvedValue({});
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.pointerDown(ingot, { pointerId: 9, clientX: 400 });
    fireEvent.pointerMove(ingot, { pointerId: 9, clientX: 440 });
    fireEvent.pointerUp(ingot, { pointerId: 9, clientX: 440 });
    // While its spring settles, Doors is nudged and saved from the keyboard: that save holds the lock.
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    expect(moveMock).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(alertText()).toBe(MOVE_FAILED); }, { timeout: 10_000 });
    expect(moveBookingMock).not.toHaveBeenCalled();
    await waitFor(() => { expect(screen.getByTestId("when-ribbon-ingot").style.transform).toBe(""); }, { timeout: 10_000 });
  }, 25_000);

  it("after a booking move dropped a save's unanswered question, a marker touch whose read fails says nothing of that save", async () => {
    const before = [...timed({ arrival: [60, 30], breakdown: [240, 60] }), setupPhase(0, 60)];
    const server = serve(before);
    moveMock.mockImplementation((_eventId: string, move: EventPhaseMove) => {
      server.write(move);
      return Promise.reject(network());
    });
    getPhaseGraphMock.mockImplementation(() => Promise.reject(network()));
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    await settle();
    expect(alertText()).toBeNull();
    colleagueMovesBooking(server, 60);
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(1); });
    await settle();
    expect(alertText()).toBeNull();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    await settle();
    await settle();
    expect(alertText()).toBeNull();
  }, 25_000);

  it("after a colleague moves the booking, phases that cannot be read are read again every five seconds, no sooner", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    getPhaseGraphMock.mockImplementation(() => Promise.reject(network()));
    renderEvening(before);
    await screen.findByTestId("when-ribbon-grip-doors");
    await settle();
    ownClock();
    colleagueMovesBooking(server);
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    await settle();
    for (let step = 0; step < 48; step += 1) await advance(250);
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(3);
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
  }, 25_000);

  it("after a colleague moves the booking, phases of an event that is gone (404) are not read again on their own, and nothing claims they are being read", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    getPhaseGraphMock.mockImplementation(() => Promise.reject(new ApiError(404, "Event not found", "NOT_FOUND")));
    renderEvening(before);
    await screen.findByTestId("when-ribbon-grip-doors");
    await settle();
    ownClock();
    colleagueMovesBooking(server);
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    await settle();
    for (let step = 0; step < 60; step += 1) await advance(1_000);
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Refreshing event times…")).toBeNull();
  }, 25_000);

  // --- what may tell a move with no answer ---------------------------------------

  it("a move with no answer whose booking is then released: the calendar read after it, with no booking, closes the question, the reads for it stop, nothing is said of the move, and the plan is not said to be not in the Diary yet", async () => {
    serve(apiDefaultPhases(EVENT));
    let calls = 0;
    // Each read answers for the range it asked for, as the server does.
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      calls += 1;
      return Promise.resolve({ ...calendarFixture(calls === 1 ? [bookingAt(0, 300, "hold")] : []), range: { from, to } });
    });
    moveBookingMock.mockImplementation(() => Promise.reject(network()));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    ownClock();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(calls).toBeGreaterThanOrEqual(2); });
    // The plan's booking is not in the calendar: the ribbon says the plan has no booking now, not that it was never booked.
    await waitFor(() => { expect(screen.getByText(/has no booking in the Diary now/u)).toBeTruthy(); });
    expect(screen.queryByText(/isn't in the Diary yet/u)).toBeNull();
    const readsOnceTold = calls;
    for (let step = 0; step < 120; step += 1) await advance(250);
    expect(calls).toBe(readsOnceTold);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Loading event times…")).toBeNull();
  }, 25_000);

  /** Minutes after the evening's start at which a booking starts ten minutes
   *  before the narrow window's end: one quarter-hour move to the right takes
   *  its start past that end. */
  const EDGE = 7 * 24 * 60 - 330 - 10;
  /** The calendar as the server reads it: the bookings that share time with the range asked for. */
  const overlapping = (entries: CalendarResponse["entries"], from: string, to: string): CalendarResponse => ({
    ...calendarFixture(entries.filter((entry) => Date.parse(entry.startsAt) < Date.parse(to) && Date.parse(entry.endsAt) > Date.parse(from))),
    range: { from, to },
  });

  /** How many days a calendar read asked for: the narrow range is 14, the widened one 180. */
  const daysAsked = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / (24 * 60 * MIN));

  it("a move with no answer whose booking then lies outside the narrow range: the first read after it holds no booking, and the widened read tells the move, with its Undo", async () => {
    serve(apiDefaultPhases(EVENT));
    const rangesAsked: number[] = [];
    let movedTo: { readonly startsAt: string; readonly endsAt: string } | null = null;
    // The booking starts just inside the narrow window; the move, which lands
    // with its answer lost, takes its start past the window's end.
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      rangesAsked.push(daysAsked(from, to));
      const stands = { ...bookingAt(EDGE, EDGE + 300, "hold"), ...(movedTo ?? {}) };
      return Promise.resolve(overlapping([stands], from, to));
    });
    moveBookingMock.mockImplementation((_id: string, span: { readonly startsAt: string; readonly endsAt: string }) => {
      movedTo = span;
      return Promise.reject(network());
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(EDGE, EDGE + 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    ownClock();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(noticeText() ?? "").toContain("Moved to"); });
    expect(screen.queryByText("Undo")).not.toBeNull();
    expect(alertText()).toBeNull();
    expect(rangesAsked).toContain(180);
    // Told, the question is closed: no more reads for it.
    const reads = rangesAsked.length;
    for (let step = 0; step < 40; step += 1) await advance(250);
    expect(rangesAsked).toHaveLength(reads);
  }, 25_000);

  it("a move with no answer whose widened read fails: the question stays open, and the widened read after it tells the move, with its Undo", async () => {
    serve(apiDefaultPhases(EVENT));
    let written = false;
    let wideReads = 0;
    let movedTo: { readonly startsAt: string; readonly endsAt: string } | null = null;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      if (written && daysAsked(from, to) > 14) {
        wideReads += 1;
        if (wideReads === 1) return Promise.reject(network());
      }
      const stands = { ...bookingAt(EDGE, EDGE + 300, "hold"), ...(movedTo ?? {}) };
      return Promise.resolve(overlapping([stands], from, to));
    });
    moveBookingMock.mockImplementation((_id: string, span: { readonly startsAt: string; readonly endsAt: string }) => {
      written = true;
      movedTo = span;
      return Promise.reject(network());
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(EDGE, EDGE + 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    ownClock();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(wideReads).toBe(1); });
    await settle();
    expect(noticeText()).toBeNull();
    // The question's own read again, five seconds on, asks for the widened range once more.
    for (let step = 0; step < 24; step += 1) await advance(250);
    await waitFor(() => { expect(noticeText() ?? "").toContain("Moved to"); });
    expect(wideReads).toBe(2);
    expect(screen.queryByText("Undo")).not.toBeNull();
  }, 25_000);

  it("the device's clock set back a minute after the question opens: the next calendar read still tells the move", async () => {
    serve(apiDefaultPhases(EVENT));
    let calls = 0;
    let offline = true;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")]));
      return offline ? Promise.reject(network()) : Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")]));
    });
    moveBookingMock.mockImplementation(() => Promise.reject(network()));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    ownClock();
    const realNow = Date.now.bind(Date);
    let skew = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + skew);
    try {
      fireEvent.keyDown(ingot, { key: "ArrowRight" });
      fireEvent.keyDown(ingot, { key: "Enter" });
      // The question is open, and the first read after it has failed.
      await waitFor(() => { expect(calls).toBe(2); });
      await settle();
      skew = -60_000;
      offline = false;
      for (let step = 0; step < 24; step += 1) await advance(250);
      await waitFor(() => { expect(alertText()).toBe(MOVE_FAILED); });
    } finally {
      clock.mockRestore();
    }
  }, 25_000);

  it("the device's clock set back a minute before the move: the calendar already on screen does not tell it, and nothing is said until a read after it lands", async () => {
    serve(apiDefaultPhases(EVENT));
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : new Promise(() => {});
    });
    moveBookingMock.mockImplementation(() => Promise.reject(network()));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    const realNow = Date.now.bind(Date);
    const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() - 60_000);
    try {
      fireEvent.keyDown(ingot, { key: "ArrowRight" });
      fireEvent.keyDown(ingot, { key: "Enter" });
      await waitFor(() => { expect(calls).toBe(2); });
      await settle();
      await settle();
      expect(alertText()).toBeNull();
      expect(noticeText()).toBeNull();
      expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    } finally {
      clock.mockRestore();
    }
  }, 25_000);

  it("a calendar read that takes seven seconds after a move with no answer is waited for, not cut off and sent again, and its answer tells the move", async () => {
    serve(apiDefaultPhases(EVENT));
    let calls = 0;
    const cutOff: number[] = [];
    getCalendarMock.mockImplementation((_venueId: string, _from: string, _to: string, signal?: AbortSignal) => {
      calls += 1;
      if (calls === 1) return Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")]));
      const call = calls;
      signal?.addEventListener("abort", () => { cutOff.push(call); });
      return new Promise<CalendarResponse>((resolve) => {
        setTimeout(() => { resolve(calendarFixture([bookingAt(15, 315, "hold")])); }, 7_000);
      });
    });
    moveBookingMock.mockImplementation(() => Promise.reject(network()));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    ownClock();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(calls).toBe(2); });
    for (let step = 0; step < 34; step += 1) await advance(250);
    await untilQuiet();
    expect(calls).toBe(2);
    expect(cutOff).toEqual([]);
    expect(noticeText()).toContain("Moved to");
    expect(screen.queryByText("Undo")).not.toBeNull();
  }, 25_000);

  // --- the booking a marker move is planned on ---------------------------------

  it("a marker move names the booking as the bar shows it: as the calendar has it, and where the ribbon's own answered move put it before the calendar has told it", async () => {
    const server = serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockImplementation(() => {
      // As the API does for a whole move: the room's phases go with the booking.
      server.set(shifted(server.stored(), 60));
      return Promise.resolve({});
    });
    const told = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : told.promise;
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await moveAndSave("doors", "ArrowLeft");
    expect((moveMock.mock.calls[0]?.[1] as EventPhaseMove).booking).toEqual({ id: SELF, startsAt: atEvening(0), endsAt: atEvening(300), spaceId: ROOM });
    // The ribbon moves the booking an hour later; the calendar has not told it yet.
    const ingot = screen.getByTestId("when-ribbon-ingot");
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(2); });
    expect((moveMock.mock.calls[1]?.[1] as EventPhaseMove).booking).toEqual({ id: SELF, startsAt: atEvening(60), endsAt: atEvening(360), spaceId: ROOM });
  });

  it("a marker move after a colleague moved the booking in the Diary, before this planner has read it: nothing is written, the answer's phases are shown, the short sentence, and the calendar is read again", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    server.standAt(0, 300);
    renderEvening(before);
    await screen.findByTestId("when-ribbon-grip-doors");
    await settle();
    // Two hours later in the Diary; the default phases have no time, so none move with it.
    server.standAt(120, 420);
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(120, 420)]));
    const calendarReads = getCalendarMock.mock.calls.length;

    await moveAndSave("doors", "ArrowLeft");

    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(server.stored()).toEqual(before);
    expect(alertText()).toBe(NOT_SAVED);
    expect(getCalendarMock.mock.calls.length).toBeGreaterThan(calendarReads);
    expect(bar()).toContain("20:30");
    expect(legend()).toBe("Setup 20:30 · Doors 21:30 · Live 22:00 · Clear-down 00:30 · Ends 01:30");
  });

  it("after a refusal because the booking moved, a calendar read that fails is followed by another until one lands, and the bar goes where the booking is", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    server.standAt(0, 300);
    let calls = 0;
    let offline = false;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      if (offline) return Promise.reject(network());
      return Promise.resolve(calendarFixture([calls === 1 ? bookingAt(0, 300) : bookingAt(120, 420)]));
    });
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await settle();
    // Two hours later in the Diary, and the connection to the calendar drops.
    server.standAt(120, 420);
    offline = true;
    ownClock();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(alertText()).toBe(NOT_SAVED); });
    // Until a read tells where the booking is, the bar takes no move: a
    // confirmed booking's move would ask first, and no question opens either.
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(moveBookingMock).not.toHaveBeenCalled();
    const readsSoFar = calls;
    offline = false;
    for (let step = 0; step < 24; step += 1) await advance(250);
    await waitFor(() => { expect(bar()).toContain("20:30"); });
    expect(calls).toBeGreaterThan(readsSoFar);
  });

  it("a colleague's move read before this planner's own answer: once the read after the answer lands, the bar shows their time, and the \"Moved to\" sentence and its Undo go", async () => {
    serve(apiDefaultPhases(EVENT));
    const answer = deferred<Record<string, never>>();
    moveBookingMock.mockImplementation(() => answer.promise);
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    // A colleague's move to 20:37 is read first: kept underneath while this planner's own move is out.
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(127, 427, "hold")]));
    act(() => { live.refetch?.(); });
    await settle();
    expect(bar()).toContain("18:45");
    await act(async () => { answer.resolve({}); await answer.promise; });
    await untilQuiet();
    expect(screen.queryByText("Undo")).toBeNull();
    expect(noticeText()).toBeNull();
    expect(bar()).toContain("20:37");
  });

  it.each(["move", "Undo"] as const)("a colleague moves the booking to the other room while this planner's own %s is out, and back before the calendar is next read: the phases are read again, and the markers show the saved times", async (which) => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const later = shifted(before, 15);
    const server = serve(before);
    // Where the Diary has the booking: minutes after 18:30, and its room.
    let at = 0;
    let room = ROOM;
    let slow: { readonly promise: Promise<CalendarResponse>; readonly resolve: (value: CalendarResponse) => void } | null = null;
    getCalendarMock.mockImplementation(() => (slow === null ? Promise.resolve(calendarFixture([bookingAt(at, at + 300, "hold", room)])) : slow.promise));
    const answer = deferred<Record<string, never>>();
    let held = false;
    moveBookingMock.mockImplementation(() => (held ? answer.promise : Promise.resolve({})));
    renderEvening(before, bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    if (which === "Undo") {
      // A first move, answered and read: the booking and the room's phases stand a quarter hour later.
      at = 15;
      server.set(later);
      fireEvent.keyDown(ingot, { key: "ArrowRight" });
      fireEvent.keyDown(ingot, { key: "Enter" });
      await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
      await untilQuiet();
      held = true;
      fireEvent.click(screen.getByText("Undo"));
    } else {
      held = true;
      fireEvent.keyDown(ingot, { key: "ArrowRight" });
      fireEvent.keyDown(ingot, { key: "Enter" });
    }
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(which === "Undo" ? 2 : 1); });
    // A colleague moves the booking to the other room, and that is read while this planner's write is out.
    room = OTHER_ROOM;
    act(() => { live.refetch?.(); });
    await settle();
    // The write is answered; the calendar read owed after it is slow on its way.
    const owed = deferred<CalendarResponse>();
    slow = owed;
    await act(async () => { answer.resolve({}); await answer.promise; });
    await settle();
    await settle();
    await settle();
    // Before that read is answered the colleague puts the booking back in this room: it stands where this
    // planner's write left it, and the room's phases stand at the times saved for it there.
    at = which === "Undo" ? 0 : 15;
    room = ROOM;
    server.set(which === "Undo" ? before : later);
    const phaseReads = getPhaseGraphMock.mock.calls.length;
    slow = null;
    await act(async () => { owed.resolve(calendarFixture([bookingAt(at, at + 300, "hold")])); await owed.promise; });
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(phaseReads); });
    await untilQuiet();
    expect(legend()).toBe(which === "Undo"
      ? "Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 22:45 · Ends 23:30"
      : "Setup 18:45 · Doors 19:30 · Live 20:15 · Clear-down 23:00 · Ends 23:45");
  });

  it("a colleague puts the booking back after this planner's own move, with the read between them failed: the read that lands puts the bar back and the phases are read again", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    let offline = false;
    getCalendarMock.mockImplementation(() => (offline ? Promise.reject(network()) : Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")]))));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    ownClock();
    offline = true;
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    await settle();
    await settle();
    const phaseReads = getPhaseGraphMock.mock.calls.length;
    // Put back by a colleague: the next read shows the booking where it stood.
    offline = false;
    for (let step = 0; step < 24; step += 1) await advance(250);
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(phaseReads); });
    expect(bar()).toContain("18:30");
  }, 25_000);

  it("a colleague puts the booking on the bar more than a week off: the bar keeps that booking, held, and the widened read shows where it went", async () => {
    serve(apiDefaultPhases(EVENT));
    let moved = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      const self = moved ? bookingAt(8 * 24 * 60, 8 * 24 * 60 + 300) : bookingAt(0, 300);
      const other = booking(OTHER_BOOKING, EVENING + 60 * MIN, EVENING + 240 * MIN, { eventId: EVENT, spaceId: OTHER_ROOM });
      return Promise.resolve(overlapping([self, other], from, to));
    });
    renderEvening(apiDefaultPhases(EVENT));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    expect(bar()).toMatch(/^Booking b1/u);
    moved = true;
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(getCalendarMock.mock.calls.some((call: unknown[]) => daysAsked(String(call[1]), String(call[2])) > 14)).toBe(true); });
    await untilQuiet();
    expect(bar()).toMatch(/^Booking b1/u);
  });

  it("after an answered confirmation the booking counts as confirmed until the calendar has told it: no second \"Confirm this time\", and a move of the bar asks first", async () => {
    serve(apiDefaultPhases(EVENT));
    transitionBookingMock.mockResolvedValue(confirmedAnswer(EVENING, EVENING + 300 * MIN));
    let calls = 0;
    const told = deferred<CalendarResponse>();
    getCalendarMock.mockImplementation(() => { calls += 1; return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : told.promise; });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(noticeText()).toBe("Confirmed 18:30 – 23:30."); });
    expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    expect(screen.getByTestId("when-ribbon-confirm")).toBeTruthy();
    expect(moveBookingMock).not.toHaveBeenCalled();
    expect(ingot).toBeTruthy();
  });

  it("an answered confirmation owes a calendar read: a read after it that fails is followed by another until one lands", async () => {
    serve(apiDefaultPhases(EVENT));
    transitionBookingMock.mockResolvedValue(confirmedAnswer(EVENING, EVENING + 300 * MIN));
    let calls = 0;
    let offline = false;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      if (offline) return Promise.reject(network());
      return Promise.resolve(calendarFixture([bookingAt(0, 300, calls === 1 ? "hold" : "ink")]));
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    ownClock();
    offline = true;
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(noticeText()).toBe("Confirmed 18:30 – 23:30."); });
    await waitFor(() => { expect(calls).toBe(2); });
    await settle();
    offline = false;
    for (let step = 0; step < 24; step += 1) await advance(250);
    await waitFor(() => { expect(calls).toBeGreaterThan(2); });
    await untilQuiet();
    expect(noticeText()).toBe("Confirmed 18:30 – 23:30.");
  }, 25_000);

  it("two quick moves on a slow calendar: the first move's read lands while the second is out, and the bar stays where the second asked; a third nudge starts from there", async () => {
    serve(apiDefaultPhases(EVENT));
    const second = deferred<Record<string, never>>();
    let writes = 0;
    moveBookingMock.mockImplementation(() => { writes += 1; return writes === 2 ? second.promise : Promise.resolve({}); });
    const firstRead = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")]));
      return calls === 2 ? firstRead.promise : Promise.resolve(calendarFixture([bookingAt(30, 330, "hold")]));
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    // The first move is answered; the calendar read after it is slow.
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(noticeText() ?? "").toContain("Moved to 18:45"); });
    await waitFor(() => { expect(calls).toBe(2); });
    await settle();
    await settle();
    // The second goes out from where the first put the bar.
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
    expect(moveBookingMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(30), endsAt: atEvening(330), seen: seenAt(15, 315) });
    // The first move's read lands now, set out after the first answer: it is kept underneath, and the bar stays.
    await act(async () => { firstRead.resolve(calendarFixture([bookingAt(15, 315, "hold")])); await firstRead.promise; });
    await settle();
    expect(bar()).toContain("19:00");
    await act(async () => { second.resolve({}); await second.promise; });
    await untilQuiet();
    expect(bar()).toContain("19:00");
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(3); });
    expect(moveBookingMock.mock.calls[2]?.[1]).toEqual({ startsAt: atEvening(45), endsAt: atEvening(345), seen: seenAt(30, 330) });
  });

  it("the search goes out to ninety days and comes back with the bar on screen throughout: held while the week's own read is out, read again when that read fails, and its provisional time not offered to confirm meanwhile", async () => {
    serve(apiDefaultPhases(EVENT));
    let startMinutes = 0;
    let back = false;
    let weekFailures = 0;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      if (back && daysAsked(from, to) === 14 && weekFailures === 0) {
        weekFailures += 1;
        return Promise.reject(network());
      }
      return Promise.resolve(overlapping([bookingAt(startMinutes, startMinutes + 300, "hold")], from, to));
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    const firstDay = document.querySelector(".when-ribbon__day")?.textContent;
    // A colleague puts the booking off by eight days: the bar follows it there.
    startMinutes = 8 * 24 * 60;
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(document.querySelector(".when-ribbon__day")?.textContent).not.toBe(firstDay); });
    await untilQuiet();
    // And brings it back to the first day, at 19:30. The week's own read after it fails once.
    ownClock();
    startMinutes = 60;
    back = true;
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(weekFailures).toBe(1); });
    await settle();
    expect(screen.queryByTestId("when-ribbon-ingot")).not.toBeNull();
    expect(screen.queryByText("Loading event times…")).toBeNull();
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    expect(screen.getByTestId<HTMLButtonElement>("when-ribbon-confirm-hold").disabled).toBe(true);
    for (let step = 0; step < 24; step += 1) await advance(250);
    await untilQuiet();
    expect(bar()).toContain("19:30");
    expect(document.querySelector(".when-ribbon__day")?.textContent).toBe(firstDay);
    expect(screen.getByTestId<HTMLButtonElement>("when-ribbon-confirm-hold").disabled).toBe(false);
  }, 25_000);

  it("a move's question asked before the bar was held waits while it is held: \"Move it\" sends nothing until a read shows where the booking is", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    let away = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      // The widened search never answers here.
      if (daysAsked(from, to) > 14) return new Promise<CalendarResponse>(() => undefined);
      return Promise.resolve(overlapping([away ? bookingAt(8 * 24 * 60, 8 * 24 * 60 + 300) : bookingAt(0, 300)], from, to));
    });
    renderEvening(apiDefaultPhases(EVENT));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    // A confirmed booking's move asks first.
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    expect(screen.getByTestId("when-ribbon-confirm")).toBeTruthy();
    // A colleague puts it off past the week: the narrow read no longer holds it, and the bar is held.
    away = true;
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.getByText<HTMLButtonElement>("Move it").disabled).toBe(true); });
    fireEvent.click(screen.getByText("Move it"));
    await settle();
    expect(moveBookingMock).not.toHaveBeenCalled();
  });

  it("an Enter in the time field kept while a write is out is for the day shown: when the booking moves to another day meanwhile, nothing is sent for that day", async () => {
    const server = serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    const saved = deferred<{ phases: readonly EventPhase[] }>();
    moveMock.mockImplementation(() => saved.promise);
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await settle();
    // Doors is saved, and its answer is slow.
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(moveMock).toHaveBeenCalledTimes(1); });
    const field = entry();
    fireEvent.change(field, { target: { value: "13:00-17:00" } });
    fireEvent.submit(field.closest("form") ?? field);
    // Meanwhile a colleague moves the booking to the next day.
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(24 * 60, 24 * 60 + 300, "hold")]));
    act(() => { live.refetch?.(); });
    await settle();
    await act(async () => { saved.resolve({ phases: server.stored() }); await saved.promise; });
    await untilQuiet();
    expect(moveBookingMock).not.toHaveBeenCalled();
    expect((field as HTMLInputElement).value).toBe("13:00-17:00");
  });

  it("a refusal because the booking moved never replaces a move's open question: the read that tells the move says it moved", async () => {
    const server = serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockImplementation(() => {
      // The move lands, and its answer is lost.
      server.standAt(15, 315);
      return Promise.reject(network());
    });
    const told = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : told.promise;
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(calls).toBe(2); });
    await settle();
    // The phases are not known after a move with no answer: a touch of Doors reads them; Doors is then moved and saved,
    // and refused because the booking has moved.
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    await settle();
    await settle();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "Enter" });
    await waitFor(() => { expect(alertText()).toBe(NOT_SAVED); });
    await act(async () => { told.resolve(calendarFixture([bookingAt(15, 315, "hold")])); await told.promise; });
    await waitFor(() => { expect(noticeText() ?? "").toContain("Moved to 18:45"); });
  });

  /** Another event in the same venue. */
  const OTHER_EVENT = "00000000-0000-4000-8000-0000000000e2";
  const DAY = 24 * 60 * MIN;

  /** The ribbon in a planner that can open another event, as following a link to it does. */
  function renderOpening(): (eventId: string) => void {
    let go: (to: string) => void = () => undefined;
    function Opener(): null {
      const navigate = useNavigate();
      go = (to) => { void navigate(to); };
      return null;
    }
    estimatePriceMock.mockResolvedValue({ lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" });
    render(
      <MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}>
        <Opener />
        <WhenRibbon />
      </MemoryRouter>,
    );
    return (eventId) => { go(`/plan?eventId=${eventId}`); };
  }

  it("the bar kept for its booking belongs to its event: the next event opened shows its own booking at once, and nothing is searched wider", async () => {
    serve(apiDefaultPhases(EVENT));
    const asked: number[] = [];
    // The next event's booking is in the plan's room, later the same evening: the bar is a booking of the plan's room.
    const entries = [bookingAt(0, 300), booking(OTHER_BOOKING, EVENING + 360 * MIN, EVENING + 660 * MIN, { eventId: OTHER_EVENT })];
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      asked.push(daysAsked(from, to));
      // A widened search never answers here.
      return daysAsked(from, to) > 14 ? new Promise<CalendarResponse>(() => undefined) : Promise.resolve(overlapping(entries, from, to));
    });
    const open = renderOpening();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    expect(bar()).toMatch(/^Booking b1/u);
    act(() => { open(OTHER_EVENT); });
    await waitFor(() => { expect(bar()).toMatch(/^Booking b2/u); });
    await settle();
    expect(asked).not.toContain(180);
  });

  it("the width of the search belongs to its event: the next event opened is searched over its own week first", async () => {
    serve(apiDefaultPhases(EVENT));
    const asked: number[] = [];
    // This event's booking lies eight days after its date, so its search is widened; the next event's lies in its own week.
    const entries = [
      booking(SELF, EVENING + 8 * DAY, EVENING + 8 * DAY + 300 * MIN, { eventId: EVENT }),
      booking(OTHER_BOOKING, EVENING + 2 * DAY, EVENING + 2 * DAY + 300 * MIN, { eventId: OTHER_EVENT }),
    ];
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      asked.push(daysAsked(from, to));
      return Promise.resolve(overlapping(entries, from, to));
    });
    const open = renderOpening();
    await screen.findByTestId("when-ribbon-ingot");
    await untilQuiet();
    expect(bar()).toMatch(/^Booking b1/u);
    expect(asked).toContain(180);
    asked.length = 0;
    linked.startsAt = new Date(NOON + 2 * DAY).toISOString();
    act(() => { open(OTHER_EVENT); });
    await waitFor(() => { expect(bar()).toMatch(/^Booking b2/u); });
    expect(asked[0]).toBe(14);
  });

  // --- a phase left behind by its booking ---------------------------------------

  /** Another booking of the same event. */
  const OTHER_BOOKING = "00000000-0000-4000-8000-0000000000b2";

  it("a Clear-down left behind when the booking was shortened past it is set again by its own marker: one write, and saved", async () => {
    // Clear-down saved 22:45 to 23:30; the booking's end since pulled in to 22:30.
    const phases = timed({ breakdown: [255, 45] });
    const server = serve(phases);
    renderEvening(phases, bookingAt(0, 240));
    await screen.findByTestId("when-ribbon-grip-clear-down");
    expect(legend()).toBe("Setup 18:30 · Doors 19:30 · Live 20:00 · Clear-down 21:30 · Ends 22:30");

    await moveAndSave("clear-down", "ArrowLeft");

    expect(sentChanges()).toEqual([[BREAKDOWN_ID, { startsAt: atEvening(165), durationMinutes: 75, spaceId: ROOM }]]);
    expect(screen.getByText("Phases saved.")).toBeTruthy();
    expect(server.stored().find((phase) => phase.id === BREAKDOWN_ID)).toMatchObject({ startsAt: atEvening(165), durationMinutes: 75 });
    expect(legend()).toBe("Setup 18:30 · Doors 19:30 · Live 20:00 · Clear-down 21:15 · Ends 22:30");
  });

  it("a Clear-down that another booking of the event in this room holds is that booking's: moving the marker sends nothing", async () => {
    const phases = timed({ breakdown: [255, 45] });
    serve(phases);
    getCalendarMock.mockResolvedValue(calendarFixture([
      bookingAt(0, 240),
      booking(OTHER_BOOKING, EVENING + 240 * MIN, EVENING + 315 * MIN, { eventId: EVENT }),
    ]));
    renderEvening(phases);
    await moveAndSave("clear-down", "ArrowLeft");
    expect(moveMock).not.toHaveBeenCalled();
    expect(alertText()).toBe(NOT_SAVED);
  });

  it("the second day's Doors, when the first day's booking in the room holds the event's arrival: nothing is sent, the short sentence, and Doors stays where it stood", async () => {
    // Doors is the time guests arrive: a move that cannot set the arrival saves nothing, not a Setup on its own.
    const phases = timed({ arrival: [30, 30] });
    serve(phases);
    const secondDay = EVENING + 24 * 60 * MIN;
    getCalendarMock.mockResolvedValue(calendarFixture([
      booking(OTHER_BOOKING, secondDay, secondDay + 300 * MIN, { eventId: EVENT }),
      bookingAt(0, 300),
    ]));
    renderEvening(phases);
    await screen.findByTestId("when-ribbon-grip-doors");
    await settle();
    const before = legend();
    // The bar is on the second day: the first day's arrival is not drawn there.
    expect(before).not.toContain("Doors 19:00");

    await moveAndSave("doors", "ArrowLeft");

    expect(moveMock).not.toHaveBeenCalled();
    expect(alertText()).toBe(NOT_SAVED);
    expect(legend()).toBe(before);
  });

  it("a Clear-down that the server finds held by a booking of the event this planner's calendar does not show: nothing is written, the answer's phases are shown, the short sentence, and nothing more is read", async () => {
    // Clear-down saved 22:45 to 23:30; this booking ends at 22:30. The booking
    // that holds the Clear-down lies outside the calendar this planner read.
    const phases = timed({ breakdown: [255, 45] });
    serve(phases);
    // As the server has them: a colleague has also set the arrival, 19:15 to 20:00.
    const theirs = timed({ arrival: [45, 45], breakdown: [255, 45] });
    moveMock.mockImplementation(() => Promise.reject(new ApiError(409, "Held by another booking", "EVENT_PHASE_OTHER_BOOKING", { phases: theirs })));
    renderEvening(phases, bookingAt(0, 240));
    await screen.findByTestId("when-ribbon-grip-clear-down");
    await settle();
    const calendarReads = getCalendarMock.mock.calls.length;

    await moveAndSave("clear-down", "ArrowLeft");

    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(alertText()).toBe(NOT_SAVED);
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 21:30 · Ends 22:30");
    expect(getCalendarMock.mock.calls.length).toBe(calendarReads);
    expect(getPhaseGraphMock).not.toHaveBeenCalled();
  });

  it("a booking of the event in another room at that hour does not hold the Clear-down: its marker sets it again, one write", async () => {
    const phases = timed({ breakdown: [255, 45] });
    serve(phases);
    getCalendarMock.mockResolvedValue(calendarFixture([
      bookingAt(0, 240),
      booking(OTHER_BOOKING, EVENING + 240 * MIN, EVENING + 315 * MIN, { eventId: EVENT, spaceId: OTHER_ROOM }),
    ]));
    renderEvening(phases);
    await moveAndSave("clear-down", "ArrowLeft");
    expect(sentChanges()).toEqual([[BREAKDOWN_ID, { startsAt: atEvening(165), durationMinutes: 75, spaceId: ROOM }]]);
    expect(screen.getByText("Phases saved.")).toBeTruthy();
  });

  it("a Clear-down with a time and no room, left on the old day when the booking moved four weeks away, is set again by its own marker, in the booking's room", async () => {
    const weeks = 28 * 24 * 60;
    const phases = apiDefaultPhases(EVENT).map((phase) => (phase.id === BREAKDOWN_ID ? { ...phase, startsAt: atEvening(240), durationMinutes: 60 } : phase));
    serve(phases);
    // The booking is found by the widened search, four weeks from the event's date.
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => Promise.resolve({
      ...calendarFixture(Date.parse(to) - Date.parse(from) > 14 * 24 * 60 * MIN ? [bookingAt(weeks, weeks + 300)] : []),
      range: { from, to },
    }));
    renderEvening(phases);
    await moveAndSave("clear-down", "ArrowLeft");
    expect(sentChanges()).toEqual([[BREAKDOWN_ID, { startsAt: atEvening(weeks + 225), durationMinutes: 75, spaceId: ROOM }]]);
    expect(screen.getByText("Phases saved.")).toBeTruthy();
  });

  it("on an event with none of the three phases, a Doors move that would make two sends nothing and says the phases could not be saved", async () => {
    const bare = apiDefaultPhases(EVENT).filter((phase) => phase.id !== ARRIVAL_ID && phase.id !== BREAKDOWN_ID);
    serve(bare);
    renderEvening(bare);
    await moveAndSave("doors", "ArrowLeft");
    expect(moveMock).not.toHaveBeenCalled();
    expect(alertText()).toBe(NOT_SAVED);
  });

  // --- a save with no answer, told by the first read that answers -------------------

  it("a save whose answer is lost, over which a colleague saves before the read: the read shows their phases, and nothing is said of the save", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    moveMock.mockImplementation((_eventId: string, move: EventPhaseMove) => {
      server.write(move);
      // A colleague sets the arrival on top of it, 19:00 to 20:00.
      server.set(server.stored().map((phase) => (phase.id === ARRIVAL_ID ? { ...phase, startsAt: atEvening(30), durationMinutes: 60 } : phase)));
      return Promise.reject(network());
    });
    renderEvening(before);

    await moveAndSave("doors", "ArrowLeft");

    expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
    expect(noticeText()).toBeNull();
    expect(legend()).toBe("Setup 18:30 · Doors 19:00 · Live 20:00 · Clear-down 22:30 · Ends 23:30");
  });

  it("a save whose answer is lost on an event that is gone: the read's 404 closes the question with the short sentence, and the event is not read again on its own", async () => {
    serve(apiDefaultPhases(EVENT));
    moveMock.mockImplementation(() => Promise.reject(network()));
    getPhaseGraphMock.mockImplementation(() => Promise.reject(new ApiError(404, "Event not found", "NOT_FOUND")));
    renderEvening(apiDefaultPhases(EVENT));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    ownClock();
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(alertText()).toBe(NOT_SAVED); });
    for (let step = 0; step < 30; step += 1) await advance(1_000);
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Refreshing event times…")).toBeNull();
  }, 25_000);

  // --- the booking the bar shows, and its Undo ---------------------------------------

  /** The event's second booking: the Saloon, at the hours given. */
  function saloonAt(startMinutes: number, endMinutes: number): CalendarResponse["entries"][number] {
    return booking(OTHER_BOOKING, EVENING + startMinutes * MIN, EVENING + endMinutes * MIN, { eventId: EVENT, kind: "hold", state: "hold", spaceId: OTHER_ROOM });
  }

  it.each(["answered", "with its answer lost"] as const)("two bookings of one event at the same hours in two rooms, the first moved a quarter hour later, %s: told as moved with Undo, the bar stays on that booking, and the next move goes to it", async (answer) => {
    serve(apiDefaultPhases(EVENT));
    let moved = false;
    // The calendar lists by start, then id: once moved, the Saloon's booking comes first.
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture(moved
      ? [saloonAt(0, 300), bookingAt(15, 315, "hold")]
      : [bookingAt(0, 300, "hold"), saloonAt(0, 300)])));
    let writes = 0;
    moveBookingMock.mockImplementation(() => {
      writes += 1;
      moved = true;
      return writes === 1 && answer === "with its answer lost" ? Promise.reject(network()) : Promise.resolve({});
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    expect(bar()).toMatch(/^Booking b1, 18:30/u);
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(noticeText() ?? "").toContain("Moved to"); });
    await untilQuiet();
    expect(alertText()).toBeNull();
    expect(screen.queryByText("Undo")).not.toBeNull();
    expect(bar()).toMatch(/^Booking b1, 18:45/u);
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
    expect(moveBookingMock.mock.calls[1]?.slice(0, 2)).toEqual([SELF, { startsAt: atEvening(30), endsAt: atEvening(330), seen: seenAt(15, 315) }]);
  }, 25_000);

  it("two bookings of one event at the same hours in two rooms, the first moved with no answer and then released: the read that shows only the other room's booking closes the question, the ribbon says the event is booked in another room, and nothing more is said", async () => {
    serve(apiDefaultPhases(EVENT));
    let released = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => Promise.resolve(overlapping(released
      ? [saloonAt(0, 300)]
      : [bookingAt(0, 300, "hold"), saloonAt(0, 300)], from, to)));
    moveBookingMock.mockImplementation(() => {
      released = true;
      return Promise.reject(network());
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(screen.queryByRole("note")?.textContent ?? "").toContain("This event is booked in another room:"); });
    expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
    expect(screen.queryByText("Refreshing event times…")).toBeNull();
    expect(alertText()).toBeNull();
    expect(noticeText()).toBeNull();
    expect(moveBookingMock).toHaveBeenCalledTimes(1);
  }, 25_000);

  it("a second move refused before the calendar has told the first: the bar goes back to where the first move put it", async () => {
    serve(apiDefaultPhases(EVENT));
    let writes = 0;
    moveBookingMock.mockImplementation(() => {
      writes += 1;
      return writes === 1 ? Promise.resolve({}) : Promise.reject(new ApiError(409, "Taken", "INK_SLOT_TAKEN"));
    });
    const slow = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : slow.promise;
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(alertText()).toContain("just confirmed by someone else"); });
    expect(bar()).toMatch(/^Booking b1, 18:45/u);
  });

  it("Undo and its notice go when a colleague moves the booking on", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockImplementation(() => {
      getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(15, 315, "hold")]));
      return Promise.resolve({});
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(screen.getByText("Undo")).toBeTruthy(); });
    await untilQuiet();
    expect(screen.queryByText("Undo")).not.toBeNull();
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(120, 420, "hold")]));
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toContain("20:30"); });
    expect(screen.queryByText("Undo")).toBeNull();
    expect(noticeText()).toBeNull();
  });

  it("two quick moves before the calendar has told the first: Undo goes one move back", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    const slow = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : slow.promise;
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
    expect(moveBookingMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(30), endsAt: atEvening(330), seen: seenAt(15, 315) });
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(3); });
    expect(moveBookingMock.mock.calls[2]?.[1]).toEqual({ startsAt: atEvening(15), endsAt: atEvening(315), seen: seenAt(30, 330) });
  });

  // --- the bar's keys, and the time field's focus ---------------------------------------

  it("the bar claims Left and Right while a question is open and while another write holds the lock: the planner's window listener sees no arrow from it, with or without Shift and Alt", async () => {
    serve(apiDefaultPhases(EVENT));
    moveMock.mockImplementation(() => new Promise(() => {}));
    renderEvening(apiDefaultPhases(EVENT));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    const unclaimed: string[] = [];
    const watch = (event: KeyboardEvent): void => {
      if (event.key.startsWith("Arrow") && !event.defaultPrevented) unclaimed.push(`${event.key}${event.shiftKey ? "+Shift" : ""}${event.altKey ? "+Alt" : ""}`);
    };
    const pressArrows = (): void => {
      for (const key of ["ArrowLeft", "ArrowRight"]) {
        for (const shiftKey of [false, true]) {
          for (const altKey of [false, true]) fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key, code: key, shiftKey, altKey });
        }
      }
    };
    window.addEventListener("keydown", watch);
    try {
      // A confirmed booking: its move asks first.
      fireEvent.keyDown(ingot, { key: "ArrowRight" });
      fireEvent.keyDown(ingot, { key: "Enter" });
      expect(screen.getByTestId("when-ribbon-confirm")).toBeTruthy();
      pressArrows();
      expect(unclaimed).toEqual([]);
      fireEvent.click(screen.getByText("Leave it"));
      // A marker save that stays out holds the lock.
      const doors = screen.getByTestId("when-ribbon-grip-doors");
      fireEvent.keyDown(doors, { key: "ArrowLeft" });
      fireEvent.keyDown(doors, { key: "Enter" });
      await waitFor(() => { expect(screen.getByText("Saving phases…")).toBeTruthy(); });
      pressArrows();
      expect(unclaimed).toEqual([]);
    } finally {
      window.removeEventListener("keydown", watch);
    }
  });

  /** A key pressed on the keyboard, given where a browser gives it: to the
   *  focused element, or to the page's body when that element is disabled
   *  (a disabled field still reads as focused for a moment, while its keys
   *  already go to the body). */
  function pressWhereFocusIs(key: string): void {
    const focused = document.activeElement;
    const target = focused instanceof HTMLElement && !(focused instanceof HTMLInputElement && focused.disabled) ? focused : document.body;
    fireEvent.keyDown(target, { key, code: key });
  }

  it.each(["keys", "the mouse"] as const)("a ribbon control that goes away holding the focus hands it to the bar after a key press, not after a press of %s, and the bar and the markers keep the arrows, Home, End, Page Up and Page Down", async (lastInput) => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    const unclaimed: string[] = [];
    const watch = (event: KeyboardEvent): void => { if (!event.defaultPrevented) unclaimed.push(event.key); };
    // The planner's own keys are bound, as on the page.
    const unbind = registerKeyBindings([{ keys: [{ code: "Backspace" }], run: () => undefined }]);
    window.addEventListener("keydown", watch);
    try {
      for (const key of ["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]) {
        fireEvent.keyDown(ingot, { key });
        fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key });
      }
      expect(unclaimed).toEqual([]);
      // A confirmed booking's move asks first; "Leave it" has the focus when it is pressed, and goes.
      fireEvent.keyDown(ingot, { key: "ArrowRight" });
      fireEvent.keyDown(ingot, { key: "Enter" });
      const leave = screen.getByText("Leave it");
      act(() => { leave.focus(); });
      if (lastInput === "the mouse") fireEvent.pointerDown(leave);
      fireEvent.click(leave);
      await waitFor(() => { expect(screen.queryByText("Leave it")).toBeNull(); });
      if (lastInput === "the mouse") {
        // After a press of the mouse the arrows are the room's again.
        expect(document.activeElement).not.toBe(screen.getByTestId("when-ribbon-ingot"));
        return;
      }
      expect(document.activeElement).toBe(screen.getByTestId("when-ribbon-ingot"));
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowRight" });
      expect(unclaimed).toEqual([]);
    } finally {
      window.removeEventListener("keydown", watch);
      unbind();
    }
  });

  it("taking the bar by hand ends an hour held from the keyboard: Enter after it moves nothing", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.pointerDown(ingot, { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerUp(ingot, { pointerId: 1, clientX: 100, button: 0 });
    await settle();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await settle();
    expect(moveBookingMock).not.toHaveBeenCalled();
  });

  it("a pointer lost without a release cancels its drag: the next plain press of the bar moves nothing", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.pointerDown(ingot, { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(ingot, { pointerId: 1, clientX: 300, button: 0 });
    // The window is switched mid-drag: the pointer is lost with no release.
    fireEvent.lostPointerCapture(ingot, { pointerId: 1 });
    fireEvent.pointerDown(ingot, { pointerId: 1, clientX: 300, button: 0 });
    fireEvent.pointerUp(ingot, { pointerId: 1, clientX: 300, button: 0 });
    // A bar let go lands only when its spring settles, well inside three
    // seconds: a drag kept from before the lost pointer would move it by then.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 3_000); }); });
    expect(moveBookingMock).not.toHaveBeenCalled();
  }, 15_000);

  it("the timed read of phases not known waits while an hour is held from the keyboard, and Enter then moves the booking", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    getPhaseGraphMock.mockImplementation(() => Promise.reject(network()));
    ownClock();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    await settle();
    await settle();
    const reads = getPhaseGraphMock.mock.calls.length;
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    for (let step = 0; step < 28; step += 1) await advance(250);
    expect(getPhaseGraphMock.mock.calls.length).toBe(reads);
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
  }, 25_000);

  it("the time field keeps the focus, never disabled or read-only, through a typed commit and after it, and Backspace there removes no selected piece", async () => {
    serve(apiDefaultPhases(EVENT));
    const answer = deferred<Record<string, never>>();
    moveBookingMock.mockImplementation(() => {
      getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(90, 270, "hold")]));
      return answer.promise;
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    // The planner's own Backspace removes the selected piece, unless a text field has the key.
    let removed = 0;
    const unbind = registerKeyBindings([{ keys: [{ code: "Backspace" }], run: () => { removed += 1; } }]);
    try {
      const field = screen.getByTestId("when-ribbon-entry");
      if (!(field instanceof HTMLInputElement)) throw new Error("the time field is an input");
      field.focus();
      fireEvent.change(field, { target: { value: "20:00-23:00" } });
      fireEvent.submit(field.closest("form") ?? field);
      await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
      // The move is out: the field still takes every key.
      expect(field.disabled).toBe(false);
      expect(field.readOnly).toBe(false);
      expect(document.activeElement).toBe(field);
      pressWhereFocusIs("Backspace");
      expect(removed).toBe(0);
      await act(async () => { answer.resolve({}); await answer.promise; });
      await untilQuiet();
      expect(field.disabled).toBe(false);
      expect(field.readOnly).toBe(false);
      expect(document.activeElement).toBe(field);
      pressWhereFocusIs("Backspace");
      expect(removed).toBe(0);
    } finally {
      unbind();
    }
  });

  it("an Enter in the time field while a write is out is kept and done once the lock is given back; typing on sets it aside", async () => {
    serve(apiDefaultPhases(EVENT));
    const answer = deferred<Record<string, never>>();
    let writes = 0;
    moveBookingMock.mockImplementation(() => { writes += 1; return writes === 1 ? answer.promise : Promise.resolve({}); });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    const field = screen.getByTestId("when-ribbon-entry");
    if (!(field instanceof HTMLInputElement)) throw new Error("the time field is an input");
    // Typed and entered while the bar's move is out: kept, nothing sent yet.
    fireEvent.change(field, { target: { value: "20:00-23:00" } });
    fireEvent.submit(field.closest("form") ?? field);
    expect(moveBookingMock).toHaveBeenCalledTimes(1);
    await act(async () => { answer.resolve({}); await answer.promise; });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
    expect(moveBookingMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(90), endsAt: atEvening(270), seen: seenAt(15, 315) });
  });

  it("an Enter in the time field, then more typing while the write is out: the kept entry is set aside", async () => {
    serve(apiDefaultPhases(EVENT));
    const answer = deferred<Record<string, never>>();
    moveBookingMock.mockImplementation(() => answer.promise);
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    const field = screen.getByTestId("when-ribbon-entry");
    fireEvent.change(field, { target: { value: "20:00-23:00" } });
    fireEvent.submit(field.closest("form") ?? field);
    // Typing on, even back to the same words, sets the kept Enter aside.
    fireEvent.change(field, { target: { value: "20:00-23:0" } });
    fireEvent.change(field, { target: { value: "20:00-23:00" } });
    await act(async () => { answer.resolve({}); await answer.promise; });
    await untilQuiet();
    expect(moveBookingMock).toHaveBeenCalledTimes(1);
    expect((field as HTMLInputElement).value).toBe("20:00-23:00");
  });

  it("an Enter in the time field while a move's question is open puts the typed time in its place", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    renderEvening(apiDefaultPhases(EVENT));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    // A confirmed booking: its move asks first.
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    expect(screen.getByTestId("when-ribbon-confirm")).toBeTruthy();
    const field = screen.getByTestId("when-ribbon-entry");
    fireEvent.change(field, { target: { value: "20:00-01:00" } });
    fireEvent.submit(field.closest("form") ?? field);
    // The question that stands now is the typed time's.
    await waitFor(() => { expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("20:00"); });
    expect(moveBookingMock).not.toHaveBeenCalled();
  });

  // --- what a change of the booking leaves behind -------------------------------------

  it.each(["the move's answer, then the calendar", "the calendar, then the move's answer"] as const)("a marker taken after the bar's own move and let go once %s have come is saved: the move's own read of the phases covers the booking's change", async (order) => {
    const server = serve(apiDefaultPhases(EVENT));
    const moveAnswer = deferred<Record<string, never>>();
    moveBookingMock.mockImplementation(() => moveAnswer.promise);
    const later = deferred<CalendarResponse>();
    let calendarCalls = 0;
    getCalendarMock.mockImplementation(() => {
      calendarCalls += 1;
      return calendarCalls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : later.promise;
    });
    // The first read of the phases answers; a second would stay out.
    let phaseReads = 0;
    getPhaseGraphMock.mockImplementation(() => {
      phaseReads += 1;
      return phaseReads === 1 ? Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() }) : new Promise(() => {});
    });
    const calendarLands = async (): Promise<void> => {
      await act(async () => { later.resolve(calendarFixture([bookingAt(60, 360, "hold")])); await later.promise; });
      await waitFor(() => { expect(bar()).toContain("19:30"); });
    };
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    if (order === "the calendar, then the move's answer") {
      // The Diary's live channel tells the move before its own answer comes.
      act(() => { live.refetch?.(); });
      await calendarLands();
    }
    await act(async () => { moveAnswer.resolve({}); await moveAnswer.promise; });
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    fireEvent.pointerDown(doors, { pointerId: 1, clientX: 200 });
    fireEvent.pointerMove(doors, { pointerId: 1, clientX: 190 });
    if (order === "the move's answer, then the calendar") await calendarLands();
    await settle();
    fireEvent.pointerUp(screen.getByTestId("when-ribbon-grip-doors"), { pointerId: 1, clientX: 190 });
    await waitFor(() => { expect(screen.getByText("Phases saved, with Live at 21:00.")).toBeTruthy(); });
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(phaseReads).toBe(1);
  }, 25_000);

  it("a colleague's change that ends a hold leaves the booking's present times as the spoken line, for the bar's keyboard hold and for its question, and an empty line for a marker's draft", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    renderEvening(before);
    const spoken = (): string => document.querySelector(".when-ribbon__sr")?.textContent ?? "";
    const colleagueMovesTo = async (minutes: number, shown: string): Promise<void> => {
      server.set(shifted(before, minutes));
      getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(minutes, 300 + minutes)]));
      act(() => { live.refetch?.(); });
      await waitFor(() => { expect(bar()).toContain(shown); });
    };
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    expect(spoken()).toBe("Proposed 18:45 – 23:45. Enter commits, Escape cancels.");
    await colleagueMovesTo(60, "19:30");
    expect(spoken()).toBe("19:30 – 00:30");
    await untilQuiet();

    // A confirmed booking: the keyboard's move asks first.
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    expect(screen.getByTestId("when-ribbon-confirm")).toBeTruthy();
    await colleagueMovesTo(120, "20:30");
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(spoken()).toBe("20:30 – 01:30");
    await untilQuiet();

    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    expect(spoken()).toBe("Doors 21:00");
    await colleagueMovesTo(180, "21:30");
    expect(spoken()).toBe("");
  }, 25_000);

  it("a change of the booking while the dropped bar settles stops it there: the bar stands where the booking now is, and nothing is sent", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    moveBookingMock.mockResolvedValue({});
    // The case turns the frames itself, so the spring is still settling however slow the machine.
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    renderEvening(before, bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.pointerDown(ingot, { pointerId: 9, clientX: 400 });
    fireEvent.pointerMove(ingot, { pointerId: 9, clientX: 443 });
    fireEvent.pointerUp(ingot, { pointerId: 9, clientX: 443 });
    act(() => { vi.advanceTimersToNextFrame(); });
    expect(screen.getByTestId("when-ribbon-ingot").style.transform).not.toBe("");
    // While its spring settles, a colleague moves the booking in the Diary.
    server.set(shifted(before, 120));
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(120, 420, "hold")]));
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toContain("20:30"); });
    expect(screen.getByTestId("when-ribbon-ingot").style.transform).toBe("");
    // Past the time the spring would have taken to settle: four seconds of frames.
    act(() => { for (let count = 0; count < 250; count += 1) vi.advanceTimersToNextFrame(); });
    await settle();
    expect(screen.getByTestId("when-ribbon-ingot").style.transform).toBe("");
    expect(moveBookingMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
  }, 25_000);

  // --- what a landed move says, and confirming a time ---------------------------------

  it("a move that lands inside a turnaround guideline says it moved, then the warning, and offers Undo", async () => {
    serve(apiDefaultPhases(EVENT));
    // A confirmed booking 15:30 to 16:30 the same afternoon; the house default is 90 minutes.
    const afternoon = booking(GHOST, EVENING - 180 * MIN, EVENING - 120 * MIN);
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(0, 300), afternoon]));
    moveBookingMock.mockImplementation(() => {
      getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(-45, 255), afternoon]));
      return Promise.resolve({});
    });
    renderEvening(apiDefaultPhases(EVENT));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    for (let step = 0; step < 3; step += 1) fireEvent.keyDown(ingot, { key: "ArrowLeft" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    fireEvent.click(await screen.findByText("Move it"));
    await waitFor(() => { expect(screen.getByText("Undo")).toBeTruthy(); });
    await untilQuiet();
    expect(noticeText()).toMatch(/^Moved to 17:45 – 22:45\. Inside the House default turnaround guideline \(90 minutes\)\./u);
    expect(screen.queryByText("Undo")).not.toBeNull();
  });

  it("\"Confirm this time\" waits while the bar's move is untold, and asks about the time the calendar then tells", async () => {
    serve(apiDefaultPhases(EVENT));
    transitionBookingMock.mockResolvedValue(confirmedAnswer(EVENING + 60 * MIN, EVENING + 360 * MIN));
    const told = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : told.promise;
    });
    moveBookingMock.mockImplementation(() => Promise.reject(network()));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(calls).toBe(2); });
    await waitFor(() => { expect(entry()).toHaveProperty("readOnly", false); });
    expect(screen.getByTestId("when-ribbon-confirm-hold")).toHaveProperty("disabled", true);
    await act(async () => { told.resolve(calendarFixture([bookingAt(60, 360, "hold")])); await told.promise; });
    await waitFor(() => { expect(noticeText() ?? "").toContain("Moved to"); });
    await waitFor(() => { expect(screen.getByTestId("when-ribbon-confirm-hold")).toHaveProperty("disabled", false); });
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    expect(screen.getByTestId("when-ribbon-confirm-time").textContent).toContain("Confirm 19:30 – 00:30 for Booking b1?");
  });

  it("a \"Confirm this time\" question closes when a colleague moves its booking, and nothing is confirmed", async () => {
    serve(apiDefaultPhases(EVENT));
    transitionBookingMock.mockResolvedValue(confirmedAnswer(EVENING, EVENING + 300 * MIN));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    expect(screen.getByTestId("when-ribbon-confirm-time")).toBeTruthy();
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(60, 360, "hold")]));
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.queryByTestId("when-ribbon-confirm-time")).toBeNull(); });
    expect(transitionBookingMock).not.toHaveBeenCalled();
  });

  it.each([["ink", "Confirmed 18:30 – 23:30."], ["hold", "The Diary could not confirm that. The time stays provisional."]] as const)("a confirmation that gets no answer is told by the calendar read after it: the booking there as %s", async (kind, said) => {
    serve(apiDefaultPhases(EVENT));
    transitionBookingMock.mockImplementation(() => Promise.reject(network()));
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return Promise.resolve(calendarFixture([bookingAt(0, 300, calls === 1 ? "hold" : kind)]));
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(calls).toBeGreaterThanOrEqual(2); });
    await waitFor(() => { expect(noticeText()).toBe(said); });
    expect(transitionBookingMock.mock.calls[0]?.[0]).toBe(SELF);
  });

  describe("a confirmation that the venue's rule refuses", () => {
    // What this venue asks for, and a booking whose agreement and deposit are still missing.
    const ASKS: ConfirmRule = { needsAccepted: true, needsSigned: true, needsDeposit: true, allowsException: true };
    const ON_RECORD: ConfirmBasis = {
      accepted: { state: "met", proposalId: "00000000-0000-4000-8000-0000000000d1", version: 2, at: "2026-09-01T12:00:00.000Z" },
      signed: { state: "missing", agreementId: null, version: null, at: null },
      deposit: { state: "missing", requestId: null, stands: null, cameBy: null, amountMinor: null, onRecordMinor: null, currency: null },
    };
    const refusal = (why: string): ApiError => new ApiError(409, why, CONFIRM_RULE_NOT_MET);
    const press = async (): Promise<void> => {
      await screen.findByTestId("when-ribbon-ingot");
      await settle();
      fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
      fireEvent.click(screen.getByText("Confirm it"));
    };

    it("says what is missing and where it can be confirmed with a reason, in the Diary's own words, and is offered again", async () => {
      serve(apiDefaultPhases(EVENT));
      transitionBookingMock.mockImplementation(() => Promise.reject(refusal(refusedByRule(ASKS, { basis: ON_RECORD, unknown: null }))));
      renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
      await press();
      await waitFor(() => {
        expect(alertText()).toBe("Not confirmed: the agreement is not signed and the deposit is not received. "
          + "This venue confirms a booking once its proposal is accepted, its agreement is signed and its deposit is received. "
          + "Open the booking in the Diary to see what is on record, or give a reason to confirm it all the same.");
      });
      await untilQuiet();
      // Read again since, the time is still provisional, and the sentence has not become another.
      act(() => { live.refetch?.(); });
      await untilQuiet();
      expect(alertText()).toContain("the agreement is not signed and the deposit is not received");
      expect(screen.getByTestId("when-ribbon-confirm-hold")).toHaveProperty("disabled", false);
      // Pressed again once everything is on record, it goes through and the refusal goes.
      transitionBookingMock.mockResolvedValue(confirmedAnswer(EVENING, EVENING + 300 * MIN));
      await press();
      await waitFor(() => { expect(noticeText()).toBe("Confirmed 18:30 – 23:30."); });
      expect(transitionBookingMock).toHaveBeenCalledTimes(2);
    });

    it("keeps today's sentence where the server gives no reason in words", async () => {
      serve(apiDefaultPhases(EVENT));
      transitionBookingMock.mockImplementation(() => Promise.reject(refusal(" ")));
      renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
      await press();
      await waitFor(() => { expect(alertText()).toBe("The Diary could not confirm that. The time stays provisional."); });
    });

    it("goes once a colleague has confirmed the booking", async () => {
      serve(apiDefaultPhases(EVENT));
      transitionBookingMock.mockImplementation(() => Promise.reject(refusal(refusedByRule(ASKS, { basis: ON_RECORD, unknown: null }))));
      let kind: "hold" | "ink" = "hold";
      getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([bookingAt(0, 300, kind)])));
      renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
      await press();
      await waitFor(() => { expect(alertText()).toContain("Not confirmed:"); });
      kind = "ink";
      act(() => { live.refetch?.(); });
      await waitFor(() => { expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull(); });
      await untilQuiet();
      expect(alertText()).toBeNull();
    });
  });

  it("a confirmation holds the one lock: while it is out the activity line says so, and the bar's move does not start", async () => {
    serve(apiDefaultPhases(EVENT));
    const answer = deferred<unknown>();
    transitionBookingMock.mockImplementation(() => answer.promise);
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    expect(screen.getByText("Saving event times…")).toBeTruthy();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    expect(moveBookingMock).not.toHaveBeenCalled();
    await act(async () => { answer.resolve(confirmedAnswer(EVENING, EVENING + 300 * MIN)); await answer.promise; });
    await untilQuiet();
  });

  it("confirming right after the bar's own answered move, before the calendar has told it, names the time the Diary's answer holds, not the calendar's older one", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    transitionBookingMock.mockResolvedValue(confirmedAnswer(EVENING + 60 * MIN, EVENING + 360 * MIN));
    const told = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : told.promise;
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(screen.getByTestId("when-ribbon-confirm-hold")).toHaveProperty("disabled", false); });
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    expect(screen.getByTestId("when-ribbon-confirm-time").textContent).toContain("Confirm 19:30 – 00:30 for Booking b1?");
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledWith(SELF, "ink", undefined, undefined, undefined, seenAt(60, 360)); });
    await waitFor(() => { expect(noticeText()).toBe("Confirmed 19:30 – 00:30."); });
  });

  it.each(["answered", "with no answer"] as const)("a confirmation that lands after a colleague moved the booking since this planner's last read names the time it was confirmed at, theirs: %s", async (how) => {
    serve(apiDefaultPhases(EVENT));
    // The colleague's move, not yet read here: the booking now stands an hour later.
    let moved = false;
    transitionBookingMock.mockImplementation(() => (how === "answered"
      ? Promise.resolve(confirmedAnswer(EVENING + 60 * MIN, EVENING + 360 * MIN))
      : Promise.reject(network())));
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([moved ? bookingAt(60, 360, "ink") : bookingAt(0, 300, "hold")])));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    expect(screen.getByTestId("when-ribbon-confirm-time").textContent).toContain("Confirm 18:30 – 23:30 for Booking b1?");
    moved = true;
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(noticeText()).toBe("Confirmed 19:30 – 00:30."); });
    await untilQuiet();
    expect(noticeText()).toBe("Confirmed 19:30 – 00:30.");
    expect(bar()).toContain("19:30");
  });

  it("a confirmation answered without a time it can read says nothing until the calendar read owed after it, which names the time it shows", async () => {
    serve(apiDefaultPhases(EVENT));
    transitionBookingMock.mockResolvedValue({ booking: { id: SELF, kind: "ink", state: "ink" }, promotedToFirst: [] });
    const told = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : told.promise;
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(calls).toBe(2); });
    await settle();
    expect(noticeText()).toBeNull();
    await act(async () => { told.resolve(calendarFixture([bookingAt(0, 300, "ink")])); await told.promise; });
    await waitFor(() => { expect(noticeText()).toBe("Confirmed 18:30 – 23:30."); });
  });

  // --- Doors is stored only at a time a person set ---------------------------------

  const DOORS_FIRST = "Set Doors first. Live ends the guests' arrival, which starts at Doors.";
  /** The line that asks for Doors, when it stands. */
  const doorsLine = (): HTMLElement | null => screen.queryByTestId("when-ribbon-doors");
  const setDoorsAt = (time: string): HTMLElement => screen.getByRole("button", { name: `Set Doors at ${time}` });
  /** The ribbon's polite spoken line. */
  const spokenLine = (): string => document.querySelector(".when-ribbon__sr")?.textContent ?? "";
  /** Live let go a quarter hour earlier than drawn (20:00), from the keys or by the pointer. */
  function liveAQuarterEarlier(how: "keys" | "the pointer"): void {
    const live = screen.getByTestId("when-ribbon-grip-live");
    if (how === "keys") {
      fireEvent.keyDown(live, { key: "ArrowLeft" });
      fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-live"), { key: "Enter" });
      return;
    }
    fireEvent.pointerDown(live, { pointerId: 4, clientX: 300 });
    fireEvent.pointerMove(live, { pointerId: 4, clientX: 290 });
    fireEvent.pointerUp(screen.getByTestId("when-ribbon-grip-live"), { pointerId: 4, clientX: 290 });
  }
  const LIVE_ASKED_LEGEND = "Setup 18:30 · Doors 19:30 · Live 19:45 · Clear-down 22:30 · Ends 23:30";

  it.each(["keys", "the pointer"] as const)("moving only Live where Doors is only drawn sends nothing, and one line says what is missing, with Set Doors at 19:30 and Leave it; the markers keep the Live asked for (%s)", async (how) => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await screen.findByTestId("when-ribbon-grip-live");
    liveAQuarterEarlier(how);
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
    const line = doorsLine();
    expect(line?.getAttribute("role")).toBe("alertdialog");
    expect(line?.getAttribute("aria-label")).toBe(DOORS_FIRST);
    expect(line?.textContent).toBe(`${DOORS_FIRST}Set Doors at 19:30Leave it`);
    expect(setDoorsAt("19:30")).toHaveProperty("disabled", false);
    expect(legend()).toBe(LIVE_ASKED_LEGEND);
    expect(noticeText()).toBeNull();
    // Given once. From the keys the line takes them, on "Leave it", which stores nothing, and its name says it as they go
    // in; opened by the pointer, which leaves the focus be, the live region says it, with its choices.
    expect(document.activeElement === screen.getByRole("button", { name: "Leave it" })).toBe(how === "keys");
    expect(spokenLine()).toBe(how === "keys" ? "" : `${DOORS_FIRST} Set Doors at 19:30, or Leave it.`);
  });

  it.each(["answered", "with its answer lost"] as const)("Set Doors at 19:30 stores one arrival, from Doors as shown to the Live asked for, and the line gives way to Phases saved (%s)", async (how) => {
    const server = serve(apiDefaultPhases(EVENT));
    if (how === "with its answer lost") {
      moveMock.mockImplementation((_eventId: string, body: EventPhaseMove) => { server.write(body); return Promise.reject(network()); });
    }
    renderEvening(server.stored());
    await moveAndSave("live", "ArrowLeft");
    expect(moveMock).not.toHaveBeenCalled();
    fireEvent.click(setDoorsAt("19:30"));
    await untilQuiet();
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(sentChanges()).toEqual([[ARRIVAL_ID, { startsAt: atEvening(60), durationMinutes: 15, spaceId: ROOM }]]);
    expect(sentCreates()).toEqual([]);
    expect(doorsLine()).toBeNull();
    expect(noticeText()).toBe("Phases saved.");
    expect(legend()).toBe(LIVE_ASKED_LEGEND);
  });

  it("an arrival its booking has left behind (saved 18:00 while the booking began at 15:00, its start since moved to 18:30): Live alone sends nothing, the same line asks for Doors, and its control sets the arrival at the Doors shown, in this room", async () => {
    // Setup 15:00 to 18:00 and the arrival 18:00 to 18:30 were saved on the longer booking.
    const phases = [...timed({ arrival: [-30, 30] }), setupPhase(-210, 180)];
    serve(phases);
    renderEvening(phases, bookingAt(0, 270));
    await screen.findByTestId("when-ribbon-grip-live");
    expect(legend()).toBe("Setup 18:30 · Doors 19:30 · Live 20:00 · Clear-down 22:00 · Ends 23:00");
    liveAQuarterEarlier("keys");
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
    expect(doorsLine()?.textContent).toBe(`${DOORS_FIRST}Set Doors at 19:30Leave it`);
    fireEvent.click(setDoorsAt("19:30"));
    await untilQuiet();
    expect(sentChanges()).toEqual([[ARRIVAL_ID, { startsAt: atEvening(60), durationMinutes: 15, spaceId: ROOM }]]);
    expect(noticeText()).toBe("Phases saved.");
    expect(legend()).toBe("Setup 18:30 · Doors 19:30 · Live 19:45 · Clear-down 22:00 · Ends 23:00");
  });

  it.each(["Leave it", "Escape"] as const)("%s puts Live back where it was drawn and sends nothing, and the spoken line empties", async (how) => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await moveAndSave("live", "ArrowLeft");
    expect(doorsLine()).not.toBeNull();
    if (how === "Leave it") fireEvent.click(screen.getByRole("button", { name: "Leave it" }));
    else fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-live"), { key: "Escape", code: "Escape" });
    await settle();
    expect(doorsLine()).toBeNull();
    expect(legend()).toBe(DEFAULT_LEGEND);
    expect(spokenLine()).toBe("");
    expect(moveMock).not.toHaveBeenCalled();
  });

  it.each(["keys", "the pointer"] as const)("moving Doors answers the line: it goes at once, and the save stores that Doors with the Live asked for, asking nothing again (%s)", async (how) => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await moveAndSave("live", "ArrowLeft");
    expect(doorsLine()).not.toBeNull();
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    if (how === "keys") {
      fireEvent.keyDown(doors, { key: "ArrowLeft" });
      expect(doorsLine()).toBeNull();
      expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 19:45 · Clear-down 22:30 · Ends 23:30");
      fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "Enter" });
    } else {
      fireEvent.pointerDown(doors, { pointerId: 5, clientX: 200 });
      fireEvent.pointerMove(doors, { pointerId: 5, clientX: 190 });
      expect(doorsLine()).toBeNull();
      fireEvent.pointerUp(screen.getByTestId("when-ribbon-grip-doors"), { pointerId: 5, clientX: 190 });
    }
    await untilQuiet();
    expect(doorsLine()).toBeNull();
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(sentChanges()).toEqual([[ARRIVAL_ID, { startsAt: atEvening(45), durationMinutes: 30, spaceId: ROOM }]]);
    expect(sentCreates()).toEqual([{ templateKey: null, spaceId: ROOM, name: "Setup", startsAt: atEvening(0), durationMinutes: 45, opsTasksCount: 0, reviewGatesCount: 0 }]);
    expect(noticeText()).toBe("Phases saved.");
  });

  it("with the line open, a time typed for the booking moves it: the line goes with the markers it kept, and no phase is written", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await moveAndSave("live", "ArrowLeft");
    expect(doorsLine()).not.toBeNull();
    fireEvent.change(entry(), { target: { value: "20:00-23:00" } });
    fireEvent.submit(entry().closest("form") ?? entry());
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    expect(doorsLine()).toBeNull();
    expect(spokenLine()).toBe("");
    await untilQuiet();
    expect(doorsLine()).toBeNull();
    expect(moveMock).not.toHaveBeenCalled();
  });

  it("with the line open, a late read that brings a colleague's arrival ends it: their Doors and Live stand, and nothing is written", async () => {
    const before = apiDefaultPhases(EVENT);
    const server = serve(before);
    let saves = 0;
    moveMock.mockImplementation((eventId: string, move: EventPhaseMove) => {
      saves += 1;
      return saves === 1 ? Promise.reject(new ApiError(403, "Insufficient permissions", "FORBIDDEN")) : server.move(eventId, move);
    });
    const late = deferred<Graph>();
    getPhaseGraphMock.mockImplementationOnce(() => late.promise);
    renderEvening(before);
    const clearDown = await screen.findByTestId("when-ribbon-grip-clear-down");
    ownClock();
    // A Clear-down save refused; the read after it is late.
    fireEvent.keyDown(clearDown, { key: "ArrowLeft" });
    fireEvent.keyDown(clearDown, { key: "Enter" });
    await waitFor(() => { expect(alertText()).toBe(NOT_SAVED); });
    // Past the read's bound the markers are free again: Live alone is let go, and the line asks for Doors.
    await advance(5_600);
    liveAQuarterEarlier("keys");
    await settle();
    expect(doorsLine()).not.toBeNull();
    // Asking for Doors clears the refusal's sentence: only the line stands.
    expect(alertText()).toBeNull();
    // The read answers now: a colleague has since saved the arrival, 19:15 to 20:00.
    const theirs = timed({ arrival: [45, 45] });
    server.set(theirs);
    await act(async () => {
      late.resolve({ event: { id: EVENT, venueId: VENUE }, phases: theirs });
      await late.promise;
    });
    await settle();
    expect(doorsLine()).toBeNull();
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 22:30 · Ends 23:30");
    expect(spokenLine()).toBe("");
    expect(saves).toBe(1);
  }, 25_000);

  it.each([
    ["an hour later", 60, 360, ROOM],
    ["the other room", 0, 300, OTHER_ROOM],
    ["the next day", 24 * 60, 24 * 60 + 300, ROOM],
  ] as const)("with the line open, a colleague moves the booking to %s: the line goes with the markers it kept, and nothing is written", async (_where, start, end, room) => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await moveAndSave("live", "ArrowLeft");
    expect(doorsLine()).not.toBeNull();
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(start, end, "ink", room)]));
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(doorsLine()).toBeNull(); });
    expect(spokenLine()).toBe("");
    await untilQuiet();
    expect(doorsLine()).toBeNull();
    expect(moveMock).not.toHaveBeenCalled();
  });

  it("with the line open, its control waits while a confirmation holds the lock, and once the lock is given back it sets Doors and saves the Live asked for", async () => {
    serve(apiDefaultPhases(EVENT));
    const confirmation = deferred<ReturnType<typeof confirmedAnswer>>();
    transitionBookingMock.mockImplementationOnce(() => confirmation.promise);
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await moveAndSave("live", "ArrowLeft");
    expect(setDoorsAt("19:30")).toHaveProperty("disabled", false);
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(setDoorsAt("19:30")).toHaveProperty("disabled", true); });
    expect(screen.getByText("Saving event times…")).toBeTruthy();
    expect(moveMock).not.toHaveBeenCalled();
    await act(async () => {
      confirmation.resolve(confirmedAnswer(EVENING, EVENING + 300 * MIN));
      await confirmation.promise;
    });
    await waitFor(() => { expect(setDoorsAt("19:30")).toHaveProperty("disabled", false); });
    expect(legend()).toBe(LIVE_ASKED_LEGEND);
    fireEvent.click(setDoorsAt("19:30"));
    await untilQuiet();
    expect(sentChanges()).toEqual([[ARRIVAL_ID, { startsAt: atEvening(60), durationMinutes: 15, spaceId: ROOM }]]);
    expect(noticeText()).toBe("Phases saved.");
  });

  it("with the line open, the ribbon closing sends nothing", async () => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await moveAndSave("live", "ArrowLeft");
    expect(doorsLine()).not.toBeNull();
    cleanup();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(moveMock).not.toHaveBeenCalled();
  });

  it("where setting Doors could not be sent whole either (an event with neither its arrival nor its clear-down, both markers moved), nothing is asked: the short sentence", async () => {
    const bare = apiDefaultPhases(EVENT).filter((phase) => phase.templateKey !== "arrival" && phase.templateKey !== "breakdown");
    serve(bare);
    renderEvening(bare);
    const live = await screen.findByTestId("when-ribbon-grip-live");
    fireEvent.keyDown(live, { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-clear-down"), { key: "ArrowLeft" });
    expect(legend()).toBe("Setup 18:30 · Doors 19:30 · Live 19:45 · Clear-down 22:15 · Ends 23:30");
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-clear-down"), { key: "Enter" });
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
    expect(doorsLine()).toBeNull();
    expect(alertText()).toBe(NOT_SAVED);
  });

  it("what must be answered or read stands on a line of its own at the ribbon's top, before its heading, and the foot keeps its own: the line that asks for Doors, the question about moving a confirmed booking, and an error sentence", async () => {
    serve(apiDefaultPhases(EVENT));
    moveMock.mockImplementation(() => Promise.reject(new ApiError(403, "Insufficient permissions", "FORBIDDEN")));
    renderEvening(apiDefaultPhases(EVENT));
    const top = (): Element | null => document.querySelector(".when-ribbon")?.firstElementChild ?? null;
    const say = (): HTMLElement | null => screen.queryByTestId("when-ribbon-say");
    const foot = (): Element | null => document.querySelector(".when-ribbon__foot");
    /** The foot holds no question and no sentence, and keeps the disclosure, the legend and the tick. */
    const footKeepsItsOwn = (): void => {
      expect(foot()?.querySelector("[role=alertdialog], [role=alert], .when-ribbon__notice") ?? null).toBeNull();
      for (const own of [".when-ribbon__disclosure", "[data-testid=when-ribbon-legend]", "[data-testid=when-ribbon-tick]"]) {
        expect(foot()?.querySelector(own) ?? null).not.toBeNull();
      }
    };
    await screen.findByTestId("when-ribbon-legend");
    // With nothing to answer or read, there is no line: the ribbon stands as tall as before.
    expect(say()).toBeNull();
    footKeepsItsOwn();
    await moveAndSave("live", "ArrowLeft");
    expect(doorsLine()).not.toBeNull();
    expect(top()).toBe(say());
    expect(say()?.contains(doorsLine())).toBe(true);
    footKeepsItsOwn();
    fireEvent.click(screen.getByRole("button", { name: "Leave it" }));
    expect(say()).toBeNull();
    // A confirmed booking: the bar's move asks first.
    const ingot = screen.getByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    expect(top()).toBe(say());
    expect(say()?.contains(screen.getByTestId("when-ribbon-confirm"))).toBe(true);
    footKeepsItsOwn();
    fireEvent.click(screen.getByRole("button", { name: "Leave it" }));
    expect(say()).toBeNull();
    // A refused save says so.
    await moveAndSave("clear-down", "ArrowLeft");
    expect(alertText()).toBe(NOT_SAVED);
    expect(top()).toBe(say());
    expect(say()?.contains(screen.getByRole("alert"))).toBe(true);
    footKeepsItsOwn();
  });

  it("with the line open, a time typed that cannot be read shows its hint beside the line", async () => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await moveAndSave("live", "ArrowLeft");
    expect(doorsLine()).not.toBeNull();
    fireEvent.change(entry(), { target: { value: "25:00" } });
    fireEvent.submit(entry().closest("form") ?? entry());
    await settle();
    expect(doorsLine()).not.toBeNull();
    expect(noticeText()).toContain("24 hours");
    expect(moveMock).not.toHaveBeenCalled();
  });

  it("with the line open, a confirmation that does not go through says so beside the line, and the line stays", async () => {
    serve(apiDefaultPhases(EVENT));
    transitionBookingMock.mockImplementationOnce(() => Promise.reject(new ApiError(409, "Changed", "BOOKING_STATE_CHANGED")));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await moveAndSave("live", "ArrowLeft");
    expect(doorsLine()).not.toBeNull();
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(alertText()).toBe("The Diary could not confirm that. The time stays provisional."); });
    expect(doorsLine()).not.toBeNull();
    expect(moveMock).not.toHaveBeenCalled();
  });

  it.each(["Set Doors at 19:30", "Leave it", "Escape on Leave it"] as const)("answered from the keys (%s), the keys go back to Live's marker: the next ArrowLeft moves Live, and the bar stays where it is", async (how) => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    // A provisional booking: a move of the bar would go without a question.
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    // Live moved and let go from its own keys, which stop at the marker: the
    // planner's listener has heard no key since the case began.
    await moveAndSave("live", "ArrowLeft");
    const button = how === "Set Doors at 19:30" ? setDoorsAt("19:30") : screen.getByRole("button", { name: "Leave it" });
    act(() => { button.focus(); });
    // The click Enter gives a button: no press of a pointer counted.
    if (how === "Escape on Leave it") fireEvent.keyDown(button, { key: "Escape", code: "Escape" });
    else fireEvent.click(button, { detail: 0 });
    await untilQuiet();
    expect(doorsLine()).toBeNull();
    const live = screen.getByTestId("when-ribbon-grip-live");
    expect(document.activeElement).toBe(live);
    fireEvent.keyDown(live, { key: "ArrowLeft" });
    expect(legend()).toContain(how === "Set Doors at 19:30" ? "Live 19:30" : "Live 19:45");
    expect(bar()).toContain("18:30 – 23:30");
    expect(moveBookingMock).not.toHaveBeenCalled();
  });

  // --- the line's place after an answer, and a line just opened ---------------------

  /** As WhenRibbon's own: how long a line just opened takes no pointer's press, and at least keeps its place. */
  const LINE_SETTLE_MS = 500;
  const sayLine = (): HTMLElement | null => screen.queryByTestId("when-ribbon-say");
  /** A press of a mouse: the pointer goes down, then a click that counts one press. */
  function pointerPress(element: HTMLElement): void {
    fireEvent.pointerDown(element, { pointerType: "mouse" });
    fireEvent.click(element, { detail: 1 });
  }
  /** The line that asks for Doors, open and stood long enough to be answered with the mouse. */
  async function doorsLineRead(): Promise<void> {
    await moveAndSave("live", "ArrowLeft");
    expect(doorsLine()).not.toBeNull();
    await advance(LINE_SETTLE_MS);
  }

  it.each(["Set Doors at 19:30", "Leave it"] as const)("answered with the pointer (%s), the focus is not taken to Live's marker nor to the bar: the arrows stay the room's", async (how) => {
    ownClock();
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await moveAndSave("live", "ArrowLeft");
    await advance(LINE_SETTLE_MS);
    const button = how === "Set Doors at 19:30" ? setDoorsAt("19:30") : screen.getByRole("button", { name: "Leave it" });
    act(() => { button.focus(); });
    fireEvent.pointerDown(button);
    fireEvent.click(button, { detail: 1 });
    await untilQuiet();
    expect(doorsLine()).toBeNull();
    expect(document.activeElement).not.toBe(screen.getByTestId("when-ribbon-grip-live"));
    expect(document.activeElement).not.toBe(screen.getByTestId("when-ribbon-ingot"));
  });

  it.each([
    ["names no kind of pointer, as a screen reader's press in Firefox does", "", true],
    ["names a mouse", "mouse", false],
  ] as const)("a press that counts one click and %s goes by what it names: the keys go to Live's marker and the line closes at once only for none", async (_what, pointerType, toLive) => {
    ownClock();
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await moveAndSave("live", "ArrowLeft");
    await advance(LINE_SETTLE_MS);
    const button = screen.getByRole("button", { name: "Leave it" });
    act(() => { button.focus(); });
    // A mouse presses before it clicks; a screen reader's press in Firefox comes as the click alone.
    if (pointerType === "mouse") fireEvent.pointerDown(button, { pointerType });
    fireEvent(button, new PointerEvent("click", { bubbles: true, cancelable: true, detail: 1, pointerType }));
    await untilQuiet();
    expect(doorsLine()).toBeNull();
    const live = screen.getByTestId("when-ribbon-grip-live");
    expect(document.activeElement === live).toBe(toLive);
    // The keys close the line's place at once; a mouse's answer keeps it while the pointer is on it.
    expect(sayLine() === null).toBe(toLive);
  });

  it("from the keys the bar's question takes them on \"Move it\", and its name says it: the Enter that opened it and a held key's repeats press nothing, Enter moves the booking, and Escape leaves it with the keys back on the bar", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    renderEvening(apiDefaultPhases(EVENT));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    act(() => { ingot.focus(); });
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    const opening = createEvent.keyDown(ingot, { key: "Enter" });
    fireEvent(ingot, opening);
    const moveIt = screen.getByRole("button", { name: "Move it" });
    // The question has the keys, and is given once, by its name as they go in: the live region says nothing more. The
    // Enter that opened it presses nothing more.
    expect(document.activeElement).toBe(moveIt);
    expect(moveIt.closest("[role=alertdialog]")?.getAttribute("aria-label")).toBe("Move the confirmed booking to 18:45 – 23:45?");
    expect(opening.defaultPrevented).toBe(true);
    expect(spokenLine()).toBe("");
    const repeat = createEvent.keyDown(moveIt, { key: "Enter", repeat: true });
    fireEvent(moveIt, repeat);
    expect(repeat.defaultPrevented).toBe(true);
    expect(moveBookingMock).not.toHaveBeenCalled();
    // Escape answers no: the booking stays where it was, and the keys go back to the bar.
    fireEvent.keyDown(moveIt, { key: "Escape", code: "Escape" });
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("when-ribbon-ingot"));
    expect(bar()).toContain("18:30 – 23:30");
    expect(moveBookingMock).not.toHaveBeenCalled();
    // Asked again: Enter on "Move it" (whose click counts no press of a pointer) moves it.
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move it" }));
    fireEvent.click(screen.getByRole("button", { name: "Move it" }), { detail: 0 });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
  });

  it("from the keys \"Confirm this time\" hands them to \"Not yet\", which stores nothing, in the question that names the time, and Escape answers not yet with the keys back on the bar", async () => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    const confirmTime = screen.getByTestId("when-ribbon-confirm-hold");
    await waitFor(() => { expect(confirmTime).toHaveProperty("disabled", false); });
    act(() => { confirmTime.focus(); });
    fireEvent.click(confirmTime, { detail: 0 });
    // A confirmation has no Undo: the keys land on the answer that stores nothing, and "Confirm it" is one Shift+Tab back.
    const notYet = screen.getByRole("button", { name: "Not yet" });
    expect(document.activeElement).toBe(notYet);
    // Given once, by the question's name as the keys go in: the live region says nothing more.
    expect(notYet.closest("[role=alertdialog]")?.getAttribute("aria-label")?.startsWith("Confirm 18:30 – 23:30 for ")).toBe(true);
    expect(spokenLine()).toBe("");
    fireEvent.keyDown(notYet, { key: "Escape", code: "Escape" });
    expect(screen.queryByTestId("when-ribbon-confirm-time")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("when-ribbon-ingot"));
    expect(transitionBookingMock).not.toHaveBeenCalled();
  });

  it("the line that asks for Doors, opened with the pointer, leaves the planner its keys and its Escape while the keyboard is elsewhere: a planner key runs, Escape puts Live back and leaves the focus be; with the focus on \"Leave it\" the planner's key waits", async () => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await screen.findByTestId("when-ribbon-grip-live");
    let ran = 0;
    const unbind = registerKeyBindings([{ keys: [{ code: "KeyM" }], run: () => { ran += 1; } }]);
    try {
      liveAQuarterEarlier("the pointer");
      await settle();
      expect(doorsLine()).not.toBeNull();
      // The keyboard is on the page, not in the ribbon: the planner's key runs.
      act(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      fireEvent.keyDown(document.body, { key: "m", code: "KeyM" });
      expect(ran).toBe(1);
      // With the focus on "Leave it" the line holds the keyboard: the planner's key waits.
      const leave = screen.getByRole("button", { name: "Leave it" });
      act(() => { leave.focus(); });
      fireEvent.keyDown(leave, { key: "m", code: "KeyM" });
      expect(ran).toBe(1);
      // A press in the room takes the keyboard back to the page: the button loses the focus, and the ribbon lets go of it
      // once that blur has passed, as a browser runs it before any later key. Escape then puts Live back as it did before
      // the line held keys, and the focus stays on the page.
      fireEvent.pointerDown(document.body);
      await act(async () => { leave.blur(); await Promise.resolve(); });
      fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
      expect(doorsLine()).toBeNull();
      expect(legend()).toContain("Live 20:00");
      expect(document.activeElement).toBe(document.body);
    } finally {
      unbind();
    }
  });

  it("a mouse's press on a line's button in its first half second does nothing, and the keys answer at once", async () => {
    ownClock();
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await moveAndSave("live", "ArrowLeft");
    const leave = screen.getByRole("button", { name: "Leave it" });
    pointerPress(leave);
    // The mouse came in the line's first half second: the line stands, and Live is still where it was asked for.
    expect(doorsLine()).not.toBeNull();
    expect(legend()).toContain("Live 19:45");
    fireEvent.click(leave, { detail: 0 });
    expect(doorsLine()).toBeNull();
    expect(sayLine()).toBeNull();
    // The keys' "Leave it" puts Live back where it was drawn.
    expect(legend()).toContain("Live 20:00");
  });

  it("an Undo that opens when the Diary answers takes no mouse's press in its first half second", async () => {
    ownClock();
    serve(apiDefaultPhases(EVENT));
    let writes = 0;
    moveBookingMock.mockImplementation(() => {
      writes += 1;
      getCalendarMock.mockResolvedValue(calendarFixture([writes === 1 ? bookingAt(15, 315, "hold") : bookingAt(0, 300, "hold")]));
      return Promise.resolve({});
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    const undo = await screen.findByText("Undo");
    await waitFor(() => { expect(undo).toHaveProperty("disabled", false); });
    pointerPress(undo);
    await settle();
    expect(moveBookingMock).toHaveBeenCalledTimes(1);
    await untilQuiet();
    await advance(LINE_SETTLE_MS);
    pointerPress(screen.getByText("Undo"));
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
  });

  it("after an answer with the mouse the line keeps its place, empty, while the pointer stays on it, and a press there does nothing", async () => {
    ownClock();
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await doorsLineRead();
    pointerPress(screen.getByRole("button", { name: "Leave it" }));
    expect(doorsLine()).toBeNull();
    const held = screen.getByTestId("when-ribbon-say");
    expect(held.getAttribute("data-held")).toBe("true");
    expect(held.textContent).toBe("");
    pointerPress(held);
    await advance(2_000);
    expect(sayLine()).toBe(held);
    // "Leave it" put Live back where it was drawn, and the press on the empty place moved and sent nothing.
    expect(moveMock).not.toHaveBeenCalled();
    expect(legend()).toContain("Live 20:00");
    // The pointer leaves it, and half a second has long passed: the place goes.
    fireEvent.pointerLeave(held);
    expect(sayLine()).toBeNull();
  });

  it("the line's place goes half a second after the answer once the pointer has left it, not before", async () => {
    ownClock();
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await doorsLineRead();
    pointerPress(screen.getByRole("button", { name: "Leave it" }));
    const held = screen.getByTestId("when-ribbon-say");
    fireEvent.pointerLeave(held);
    expect(sayLine()).toBe(held);
    await advance(LINE_SETTLE_MS);
    expect(sayLine()).toBeNull();
  });

  it("after a tap the line's place goes half a second after the answer: a finger that lifts has already left it", async () => {
    ownClock();
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await doorsLineRead();
    const leave = screen.getByRole("button", { name: "Leave it" });
    const line = screen.getByTestId("when-ribbon-say");
    // A tap, in the order a browser gives it: the finger comes, presses, lifts and is gone, and then the click.
    fireEvent.pointerEnter(leave, { pointerType: "touch" });
    fireEvent.pointerDown(leave, { pointerType: "touch" });
    fireEvent.pointerUp(leave, { pointerType: "touch" });
    fireEvent.pointerLeave(leave, { pointerType: "touch" });
    fireEvent.click(leave, { detail: 1 });
    expect(doorsLine()).toBeNull();
    expect(sayLine()).toBe(line);
    await advance(LINE_SETTLE_MS);
    expect(sayLine()).toBeNull();
  });

  it("a question that opens while the line keeps its place takes that place, still kept, and an answer from the keys then closes it at once", async () => {
    ownClock();
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await doorsLineRead();
    pointerPress(screen.getByRole("button", { name: "Leave it" }));
    const held = screen.getByTestId("when-ribbon-say");
    await moveAndSave("live", "ArrowLeft");
    expect(sayLine()).toBe(held);
    expect(held.contains(doorsLine())).toBe(true);
    expect(held.getAttribute("data-held")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Leave it" }), { detail: 0 });
    expect(sayLine()).toBeNull();
  });

  it("moving only Live where the arrival is saved at Doors says only that the phases were saved", async () => {
    const phases = timed({ arrival: [60, 30] });
    serve(phases);
    renderEvening(phases);
    await moveAndSave("live", "ArrowLeft");
    expect(sentChanges()).toEqual([[ARRIVAL_ID, { startsAt: atEvening(60), durationMinutes: 15, spaceId: ROOM }]]);
    expect(noticeText()).toBe("Phases saved.");
  });

  it("moving only Clear-down names no marker: it writes its own start and the booking's own end", async () => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    await moveAndSave("clear-down", "ArrowLeft");
    expect(sentChanges()).toEqual([[BREAKDOWN_ID, { startsAt: atEvening(225), durationMinutes: 75, spaceId: ROOM }]]);
    expect(noticeText()).toBe("Phases saved.");
  });

  // --- a sentence goes when what it says is no longer so --------------------------

  /** The event's other option, provisional, in the plan's room an hour later
   *  (an option in another room is never on this plan's bar). */
  const otherOption = (): CalendarResponse["entries"][number] =>
    booking(OTHER_BOOKING, EVENING + 60 * MIN, EVENING + 300 * MIN, { eventId: EVENT, kind: "hold", state: "hold", spaceId: ROOM });

  it("\"Confirmed …\" goes once a colleague moves the confirmed booking elsewhere", async () => {
    serve(apiDefaultPhases(EVENT));
    transitionBookingMock.mockResolvedValue(confirmedAnswer(EVENING, EVENING + 300 * MIN));
    let at = 0;
    let kind: "hold" | "ink" = "hold";
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([bookingAt(at, at + 300, kind)])));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    kind = "ink";
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(noticeText()).toBe("Confirmed 18:30 – 23:30."); });
    await untilQuiet();
    expect(noticeText()).toBe("Confirmed 18:30 – 23:30.");
    at = 60;
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    await untilQuiet();
    expect(noticeText()).toBeNull();
  });

  it("\"Confirmed …\" goes once the confirmed booking is called off and the bar shows the event's other, provisional option", async () => {
    serve(apiDefaultPhases(EVENT));
    transitionBookingMock.mockResolvedValue(confirmedAnswer(EVENING, EVENING + 300 * MIN));
    let kind: "hold" | "ink" = "hold";
    let released = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) =>
      Promise.resolve(overlapping([...(released ? [] : [bookingAt(0, 300, kind)]), otherOption()], from, to)));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    expect(bar()).toMatch(/^Booking b1/u);
    kind = "ink";
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(noticeText()).toBe("Confirmed 18:30 – 23:30."); });
    await untilQuiet();
    released = true;
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Booking b2/u); });
    await untilQuiet();
    expect(noticeText()).toBeNull();
  });

  it("\"The time stays provisional\" goes once a colleague confirms that time", async () => {
    serve(apiDefaultPhases(EVENT));
    transitionBookingMock.mockImplementation(() => Promise.reject(network()));
    let kind: "hold" | "ink" = "hold";
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([bookingAt(0, 300, kind)])));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(noticeText()).toBe("The Diary could not confirm that. The time stays provisional."); });
    await untilQuiet();
    kind = "ink";
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull(); });
    await untilQuiet();
    expect(noticeText()).toBeNull();
  });

  it("\"Moved to …\" and its Undo are not said beside the event's other option: the moved booking was called off before the move's answer came", async () => {
    serve(apiDefaultPhases(EVENT));
    const answer = deferred<Record<string, never>>();
    let b1: readonly [number, number] | null = [0, 300];
    moveBookingMock.mockImplementation(() => { b1 = [15, 315]; return answer.promise; });
    // The calendar read owed after the move's answer does not land in this case.
    const owed = deferred<CalendarResponse>();
    let answered = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => (answered
      ? owed.promise
      : Promise.resolve(overlapping([...(b1 === null ? [] : [bookingAt(b1[0], b1[1], "hold")]), otherOption()], from, to))));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    // The move lands; a colleague then calls the booking off, and that is read first.
    b1 = null;
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toMatch(/^Booking b2/u); });
    answered = true;
    await act(async () => { answer.resolve({}); await answer.promise; });
    await settle();
    // While that read is out, the sentence about the booking that left is not said beside the other one.
    expect(screen.getByText("Refreshing event times…")).toBeTruthy();
    expect(screen.queryByText("Undo")).toBeNull();
    expect(noticeText() ?? "").not.toContain("Moved to");
  });

  it("\"The booking keeps its previous time\" goes once a colleague moves the booking", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockRejectedValue(new ApiError(422, "Not a time the Diary takes", "VALIDATION_ERROR"));
    let at = 0;
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([bookingAt(at, at + 300, "hold")])));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(alertText()).toBe(MOVE_FAILED); });
    await untilQuiet();
    expect(alertText()).toBe(MOVE_FAILED);
    at = 60;
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    await untilQuiet();
    expect(alertText()).toBeNull();
  });

  // --- a move that cannot be recorded says the short sentence where the long one is not known --

  it("a bar dropped while it is held for the wider search says the move was not recorded, and nothing is sent", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    let away = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      // The widened search never answers here.
      if (daysAsked(from, to) > 14) return new Promise<CalendarResponse>(() => undefined);
      return Promise.resolve(overlapping([away ? bookingAt(8 * 24 * 60, 8 * 24 * 60 + 300, "hold") : bookingAt(0, 300, "hold")], from, to));
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.pointerDown(ingot, { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(ingot, { pointerId: 1, clientX: 140, button: 0 });
    // A colleague puts the booking off past the week while the bar is in hand.
    away = true;
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.getByText("Refreshing event times…")).toBeTruthy(); });
    await settle();
    fireEvent.pointerUp(screen.getByTestId("when-ribbon-ingot"), { pointerId: 1, clientX: 140, button: 0 });
    await waitFor(() => { expect(alertText()).toBe("The Diary could not record that change."); }, { timeout: 5_000 });
    expect(moveBookingMock).not.toHaveBeenCalled();
  }, 15_000);

  it("a move of an option called off a moment before says it has left the Diary, holds the bar until a read lands, and then says the bar shows the event's other option, with its day and hours", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockRejectedValue(new ApiError(409, "This booking has exited the diary", "BOOKING_NOT_ACTIVE"));
    let calledOff = false;
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) =>
      Promise.resolve(overlapping([...(calledOff ? [] : [bookingAt(0, 300, "hold")]), otherOption()], from, to)));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    // A colleague calls the option off; this planner's calendar has not read that yet.
    calledOff = true;
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(bar()).toMatch(/^Booking b2/u); });
    await untilQuiet();
    expect(alertText()).toBe("The booking you asked to move has left the Diary since you last saw it, so nothing was changed. The ribbon now shows another booking of this event in this room: Wed 16 Sept, 19:30 – 23:30. Check it is the one you mean before you change it.");
    expect(moveBookingMock).toHaveBeenCalledTimes(1);
  });

  it("a move refused after a calendar read has landed since it went out says only that the Diary could not record it, and the bar shows where that read has the booking", async () => {
    serve(apiDefaultPhases(EVENT));
    let refuse: () => void = () => undefined;
    moveBookingMock.mockImplementation(() => new Promise((_resolve, reject) => {
      refuse = () => { reject(new ApiError(422, "Not a time the Diary takes", "VALIDATION_ERROR")); };
    }));
    let at = 0;
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([bookingAt(at, at + 300, "hold")])));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
    // A colleague's move is read while this one is out: kept underneath.
    at = 60;
    act(() => { live.refetch?.(); });
    await settle();
    expect(bar()).toContain("18:45");
    await act(async () => { refuse(); await Promise.resolve(); });
    await waitFor(() => { expect(alertText()).toBe("The Diary could not record that change."); });
    expect(bar()).toContain("19:30");
  });

  // --- a refusal because the booking moved -------------------------------------------

  it("a refusal because the booking moved, while the bar's own move is untold, holds the bar: it sends nothing from the place the Diary refused", async () => {
    const server = serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockImplementation(() => {
      // The move lands, and its answer is lost.
      server.standAt(15, 315);
      return Promise.reject(network());
    });
    const told = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300, "hold")])) : told.promise;
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(calls).toBe(2); });
    await settle();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    await settle();
    await settle();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "Enter" });
    await waitFor(() => { expect(alertText()).toBe(NOT_SAVED); });
    // Until the read tells where the booking is, the bar takes no move.
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("when-ribbon-ingot"), { key: "Enter" });
    await settle();
    expect(moveBookingMock).toHaveBeenCalledTimes(1);
    await act(async () => { told.resolve(calendarFixture([bookingAt(15, 315, "hold")])); await told.promise; });
    await waitFor(() => { expect(noticeText() ?? "").toContain("Moved to 18:45"); });
  });

  it("a refusal because the booking moved, then a colleague putting it back before the calendar is read: the next read reads the phases again, and the markers stand on this place's hours", async () => {
    const before = timed({ arrival: [60, 30], breakdown: [240, 60] });
    const server = serve(before);
    server.standAt(0, 300);
    const told = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(calendarFixture([bookingAt(0, 300)])) : told.promise;
    });
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await settle();
    expect(legend()).toBe(DEFAULT_LEGEND);
    // A colleague moves the booking an hour later, taking its phases along; not read here yet.
    server.set(shifted(server.stored(), 60));
    server.standAt(60, 360);
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await waitFor(() => { expect(alertText()).toBe(NOT_SAVED); });
    expect(legend()).toContain("Doors 20:30");
    // And puts it back before this planner's calendar read lands.
    server.set(shifted(server.stored(), -60));
    server.standAt(0, 300);
    await act(async () => { told.resolve(calendarFixture([bookingAt(0, 300)])); await told.promise; });
    await untilQuiet();
    expect(legend()).toBe(DEFAULT_LEGEND);
  });

  // --- Undo of a time confirmed since -----------------------------------------------

  it("Undo of a provisional time a colleague has confirmed since asks first, with the old time, and sends nothing until it is answered", async () => {
    serve(apiDefaultPhases(EVENT));
    let at = 0;
    let kind: "hold" | "ink" = "hold";
    moveBookingMock.mockImplementation((_id: string, span: { readonly startsAt: string }) => {
      at = (Date.parse(span.startsAt) - EVENING) / MIN;
      return Promise.resolve({});
    });
    getCalendarMock.mockImplementation(() => Promise.resolve(calendarFixture([bookingAt(at, at + 300, kind)])));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(noticeText() ?? "").toContain("Moved to 18:45"); });
    await untilQuiet();
    // A colleague confirms the time.
    kind = "ink";
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull(); });
    await untilQuiet();
    fireEvent.click(screen.getByText("Undo"));
    expect(screen.getByTestId("when-ribbon-confirm").textContent).toContain("Move the confirmed booking to 18:30 – 23:30?");
    await settle();
    expect(moveBookingMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Move it"));
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
    expect(moveBookingMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(0), endsAt: atEvening(300), seen: seenAt(15, 315, "ink") });
  });

  // --- a kept Enter, when the reads land together -------------------------------------

  it("a kept Enter waits for the render in which the booking is the one now standing: when a colleague's move and the phases' read land together, it is not sent over their move; pressed again, the typed time goes from there, and its Undo returns to the colleague's time", async () => {
    serve(apiDefaultPhases(EVENT));
    let standing: readonly [number, number] = [0, 300];
    moveBookingMock.mockImplementation((_id: string, span: { readonly startsAt: string; readonly endsAt: string }) => {
      standing = [(Date.parse(span.startsAt) - EVENING) / MIN, (Date.parse(span.endsAt) - EVENING) / MIN];
      return Promise.resolve({});
    });
    const calendar = deferred<CalendarResponse>();
    let calls = 0;
    getCalendarMock.mockImplementation(() => {
      calls += 1;
      return calls === 2 ? calendar.promise : Promise.resolve(calendarFixture([bookingAt(standing[0], standing[1], "hold")]));
    });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    // The phases read after the bar's own move is slow, and so is the calendar read owed after it.
    const phasesRead = deferred<Graph>();
    getPhaseGraphMock.mockImplementationOnce(() => phasesRead.promise);
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(calls).toBe(2); });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    fireEvent.change(entry(), { target: { value: "20:00-23:00" } });
    fireEvent.submit(entry().closest("form") ?? entry());
    expect(moveBookingMock).toHaveBeenCalledTimes(1);
    // A colleague has put the booking at 19:30: that read and the phases' read land in one go.
    standing = [60, 360];
    await act(async () => {
      calendar.resolve(calendarFixture([bookingAt(60, 360, "hold")]));
      phasesRead.resolve({ event: { id: EVENT, venueId: VENUE }, phases: apiDefaultPhases(EVENT) });
      await Promise.all([calendar.promise, phasesRead.promise]);
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    });
    // Enter was pressed with the bar at 18:45: nothing goes over 19:30, and the ribbon says so.
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    await untilQuiet();
    expect(moveBookingMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("when-ribbon-typed").textContent).toBe("The time you typed was not sent, because the booking has since moved to 19:30 – 00:30. Press Set to send it.");
    expect((entry() as HTMLInputElement).value).toBe("20:00-23:00");
    // Pressed again, with 19:30 on screen, it goes.
    fireEvent.submit(entry().closest("form") ?? entry());
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(2); });
    expect(moveBookingMock.mock.calls[1]?.[1]).toEqual({ startsAt: atEvening(90), endsAt: atEvening(270), seen: seenAt(60, 360) });
    await waitFor(() => { expect(screen.getByText("Undo")).toHaveProperty("disabled", false); });
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(3); });
    expect(moveBookingMock.mock.calls[2]?.[1]).toEqual({ startsAt: atEvening(60), endsAt: atEvening(360), seen: seenAt(90, 270) });
  });

  // --- a mouse release never heard -------------------------------------------------

  it("a mouse that moves on with no button down ends the bar's drag whose release was never heard: the next press of the bar moves nothing", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.pointerDown(ingot, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(ingot, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 300 });
    // The button came up outside the window, and the page heard no release.
    fireEvent.pointerMove(ingot, { pointerId: 1, pointerType: "mouse", buttons: 0, clientX: 320 });
    fireEvent.pointerDown(ingot, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 320, button: 0 });
    fireEvent.pointerUp(ingot, { pointerId: 1, pointerType: "mouse", buttons: 0, clientX: 320, button: 0 });
    // A drop lands only when its spring settles, well inside three seconds.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 3_000); }); });
    expect(moveBookingMock).not.toHaveBeenCalled();
  }, 15_000);

  it("a mouse that moves on with no button down puts a marker back unsaved: the release heard afterwards saves nothing", async () => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    await settle();
    fireEvent.pointerDown(doors, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 200 });
    fireEvent.pointerMove(doors, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 190 });
    fireEvent.pointerMove(screen.getByTestId("when-ribbon-grip-doors"), { pointerId: 1, pointerType: "mouse", buttons: 0, clientX: 190 });
    fireEvent.pointerUp(screen.getByTestId("when-ribbon-grip-doors"), { pointerId: 1, pointerType: "mouse", buttons: 0, clientX: 190 });
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
    expect(legend()).toBe(DEFAULT_LEGEND);
  });

  // --- a tap is not a move ------------------------------------------------------------

  it.each([0, 1, 2, 4, 5] as const)("a touch tap with %s px of travel on a marker off the quarter hour moves it nowhere and writes nothing", async (travel) => {
    // The arrival saved 19:37 to 20:07: Doors and Live stand off the quarter hour.
    const phases = timed({ arrival: [67, 30] });
    serve(phases);
    renderEvening(phases);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    const shown = "Setup 18:30 · Doors 19:37 · Live 20:07 · Clear-down 22:30 · Ends 23:30";
    expect(legend()).toBe(shown);
    fireEvent.pointerDown(doors, { pointerId: 7, pointerType: "touch", clientX: 200 });
    fireEvent.pointerMove(doors, { pointerId: 7, pointerType: "touch", clientX: 200 });
    fireEvent.pointerMove(doors, { pointerId: 7, pointerType: "touch", clientX: 200 + travel });
    expect(legend()).toBe(shown);
    fireEvent.pointerUp(screen.getByTestId("when-ribbon-grip-doors"), { pointerId: 7, pointerType: "touch", clientX: 200 + travel });
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(legend()).toBe(shown);
  });

  it("a touch tap on a marker while a nudge from the keys waits for Enter saves nothing, and the nudge stays as it was", async () => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT));
    const clearDown = await screen.findByTestId("when-ribbon-grip-clear-down");
    fireEvent.keyDown(clearDown, { key: "ArrowLeft" });
    const nudged = "Setup 18:30 · Doors 19:30 · Live 20:00 · Clear-down 22:15 · Ends 23:30";
    expect(legend()).toBe(nudged);
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    fireEvent.pointerDown(doors, { pointerId: 9, pointerType: "touch", clientX: 200 });
    fireEvent.pointerMove(doors, { pointerId: 9, pointerType: "touch", clientX: 201 });
    fireEvent.pointerUp(screen.getByTestId("when-ribbon-grip-doors"), { pointerId: 9, pointerType: "touch", clientX: 201 });
    await settle();
    expect(moveMock).not.toHaveBeenCalled();
    expect(legend()).toBe(nudged);
  });

  it.each([0, 2] as const)("a touch tap with %s px of travel on a booking off the quarter hour moves it nowhere", async (travel) => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    renderEvening(apiDefaultPhases(EVENT), bookingAt(7, 307, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    await settle();
    fireEvent.pointerDown(ingot, { pointerId: 8, pointerType: "touch", clientX: 400 });
    fireEvent.pointerMove(ingot, { pointerId: 8, pointerType: "touch", clientX: 400 });
    fireEvent.pointerMove(ingot, { pointerId: 8, pointerType: "touch", clientX: 400 + travel });
    expect(screen.queryByTestId("when-ribbon-shadow")).toBeNull();
    fireEvent.pointerUp(screen.getByTestId("when-ribbon-ingot"), { pointerId: 8, pointerType: "touch", clientX: 400 + travel });
    // A bar let go lands when its spring settles, well inside three seconds.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 3_000); }); });
    expect(moveBookingMock).not.toHaveBeenCalled();
    expect(bar()).toContain("18:37 – 23:37");
  }, 15_000);

  it("a real drag goes from where it was pressed: Doors pulled 20 px lands half an hour earlier, and the bar follows the pointer from its first pixel", async () => {
    serve(apiDefaultPhases(EVENT));
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.pointerDown(doors, { pointerId: 1, clientX: 200 });
    fireEvent.pointerMove(doors, { pointerId: 1, clientX: 180 });
    expect(legend()).toBe("Setup 18:30 · Doors 19:00 · Live 20:00 · Clear-down 22:30 · Ends 23:30");
    fireEvent.pointerUp(screen.getByTestId("when-ribbon-grip-doors"), { pointerId: 1, clientX: 180 });
    await untilQuiet();
    expect(sentChanges()).toEqual([[ARRIVAL_ID, { startsAt: atEvening(30), durationMinutes: 60, spaceId: ROOM }]]);
    const ingot = screen.getByTestId("when-ribbon-ingot");
    const offsetPx = (): number => Number(/^translateX\((.+)px\)$/u.exec(ingot.style.transform)?.[1] ?? "0");
    fireEvent.pointerDown(ingot, { pointerId: 2, clientX: 400 });
    fireEvent.pointerMove(ingot, { pointerId: 2, clientX: 403 });
    expect(offsetPx()).toBeCloseTo(3, 6);
    expect(screen.queryByTestId("when-ribbon-shadow")).toBeNull();
    fireEvent.pointerMove(ingot, { pointerId: 2, clientX: 406 });
    expect(offsetPx()).toBeCloseTo(6, 6);
    fireEvent.lostPointerCapture(ingot, { pointerId: 2 });
  });
});
