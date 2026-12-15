import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Profiler } from "react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse, EventPhase, EventPhaseMove } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { WhenRibbon } from "../WhenRibbon.js";
import { COMMAND_ACK_TIMEOUT_MS } from "../../../../pages/diary/lib/live-protocol.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { apiDefaultPhases, apiEventPhase, defaultPhaseId } from "./event-phase-fixtures.js";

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
  /** The linked event's phases, as the planner read them on opening. */
  linked: { phases: [] as readonly EventPhase[] },
  /** What the Diary's live channel calls when someone changes a booking. */
  live: { refetch: null as (() => void) | null },
}));

vi.mock("../../../../api/events.js", () => ({
  moveEventPhases: moveMock,
  getEventPhaseGraph: getPhaseGraphMock,
}));

vi.mock("../../../../api/diary.js", () => ({
  getCalendar: getCalendarMock,
  moveBooking: moveBookingMock,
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
        startsAt: new Date(NOON).toISOString(),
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

function seedUser(role: string, platformRole: "none" | "admin" = "none"): void {
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000ff",
    email: "user@tradeshall.co.uk",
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
  // Every event the product makes carries the eight default phases, untimed;
  // none has no phases at all.
  linked.phases = apiDefaultPhases(EVENT);
  moveMock.mockReset();
  getPhaseGraphMock.mockReset();
  getPhaseGraphMock.mockImplementation(() => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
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
    expect(moveBookingMock.mock.calls[0]?.[1]).toEqual({ startsAt: new Date(NOON + 15 * MIN).toISOString(), endsAt: new Date(NOON + 135 * MIN).toISOString() });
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

  it.each(["success", "failure"] as const)("keeps refresh activity visible with a loaded day until %s", async (outcome) => {
    const loaded = calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
    ]);
    let resolveRefresh: ((value: CalendarResponse) => void) | undefined;
    let rejectRefresh: ((reason: Error) => void) | undefined;
    const refresh = new Promise<CalendarResponse>((resolve, reject) => {
      resolveRefresh = resolve;
      rejectRefresh = reject;
    });
    getCalendarMock.mockResolvedValueOnce(loaded).mockReturnValueOnce(refresh);
    moveBookingMock.mockResolvedValue({});
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });

    const activity = await screen.findByText("Refreshing event times…");
    expect(activity.closest('[role="status"]')?.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(screen.getByTestId("when-ribbon-ingot")).toBe(ingot);

    await act(() => {
      if (outcome === "success") resolveRefresh?.(loaded);
      else rejectRefresh?.(new Error("Calendar unavailable"));
      return Promise.resolve();
    });
    expect(screen.queryByText("Refreshing event times…")).toBeNull();
    expect(screen.getByTestId("when-ribbon-ingot")).toBeTruthy();
  });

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
      }, { restTimeoutMs: 10_000 });
    });
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
  });

  it("goal 19 S6: the office confirms a provisional time from the ribbon, after the question", async () => {
    getCalendarMock.mockResolvedValue(calendarFixture([
      booking(SELF, NOON, NOON + 120 * MIN, { eventId: EVENT, kind: "hold", state: "hold" }),
    ]));
    transitionBookingMock.mockResolvedValue({ booking: {}, promotedToFirst: [] });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    fireEvent.click(screen.getByTestId("when-ribbon-confirm-hold"));
    const question = screen.getByTestId("when-ribbon-confirm-time");
    expect(question.textContent).toContain("Confirm 13:00 – 15:00 for Booking b1?");
    expect(transitionBookingMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Confirm it"));
    await waitFor(() => { expect(transitionBookingMock).toHaveBeenCalledWith(SELF, "ink"); });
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
    return { stored: () => stored, set: (next) => { stored = [...next]; }, move, write };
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

  it("moving Doors saves the arrival and the Setup it makes in one request, and asks for no second phase of a kind; the legend then shows what was saved", async () => {
    const server = serve(apiDefaultPhases(EVENT));
    renderEvening(server.stored());
    await screen.findByTestId("when-ribbon-grip-doors");
    expect(legend()).toBe(DEFAULT_LEGEND);

    await moveAndSave("doors", "ArrowLeft");

    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(moveMock.mock.calls[0]?.[0]).toBe(EVENT);
    expect(moveMock.mock.calls[0]?.[1]).toEqual({
      changes: [{ phaseId: ARRIVAL_ID, before: { startsAt: null, durationMinutes: 30, spaceId: null }, write: { startsAt: atEvening(45), durationMinutes: 45, spaceId: ROOM } }],
      create: { templateKey: null, spaceId: ROOM, name: "Setup", startsAt: atEvening(0), durationMinutes: 45, opsTasksCount: 0, reviewGatesCount: 0 },
    });
    expect(server.stored().filter((phase) => phase.templateKey !== null)).toHaveLength(8);
    expect(await screen.findByText("Phases saved.")).toBeTruthy();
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
    expect(await screen.findByText("Phases saved.")).toBeTruthy();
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
    // The arrival is placed in another room: the Live marker stands for nothing this booking may write.
    const phases = apiDefaultPhases(EVENT).map((phase) =>
      (phase.templateKey === "arrival" ? { ...phase, spaceId: OTHER_ROOM, startsAt: atEvening(60), durationMinutes: 30 } : phase));
    serve(phases);
    renderEvening(phases);
    await moveAndSave("live", "ArrowLeft");
    expect(moveMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(NOT_SAVED);
    expect(legend()).toBe(DEFAULT_LEGEND);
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
    expect(screen.getByText("Phases saved.")).toBeTruthy();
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

  it("the connection goes after the save landed and the read fails too: the short sentence; the markers take no move until a read answers, which says it was saved; the same nudge again makes no second Setup", async () => {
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
    getPhaseGraphMock.mockImplementation(() => (offline
      ? Promise.reject(network())
      : Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() })));
    renderEvening(before);

    await moveAndSave("doors", "ArrowLeft");
    expect(screen.getByRole("alert").textContent).toBe(NOT_SAVED);
    expect(server.stored().filter((phase) => phase.name === "Setup")).toHaveLength(1);

    // Still offline: a touch reads, fails, and moves nothing.
    const doors = screen.getByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    fireEvent.keyDown(doors, { key: "Enter" });
    await untilQuiet();
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toBe(NOT_SAVED);

    // Back online: the next touch reads the event, which holds what was asked.
    offline = false;
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    await untilQuiet();
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Phases saved.")).toBeTruthy();
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 20:00 · Clear-down 22:30 · Ends 23:30");

    // The same nudge again changes the Setup it made rather than making another.
    await moveAndSave("doors", "ArrowLeft");
    expect(screen.getByText("Phases saved.")).toBeTruthy();
    expect(sentCreates()).toHaveLength(1);
    expect(server.stored().filter((phase) => phase.name === "Setup").map((phase) => [phase.startsAt, phase.durationMinutes, phase.spaceId])).toEqual([
      [atEvening(0), 30, ROOM],
    ]);
  });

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
    expect(entry()).toHaveProperty("disabled", false);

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
    expect(entry()).toHaveProperty("disabled", false);
    expect(noticeText()).toBeNull();

    // A marker touch reads the phases (the move may have taken them with it) and moves nothing.
    const reads = getPhaseGraphMock.mock.calls.length;
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "ArrowLeft" });
    await waitFor(() => { expect(getPhaseGraphMock.mock.calls.length).toBeGreaterThan(reads); });
    await waitFor(() => { expect(entry()).toHaveProperty("disabled", false); });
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

  it("a marker nudged and not saved dies when the booking goes to another room", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    serve(before);
    renderEvening(before);
    const doors = await screen.findByTestId("when-ribbon-grip-doors");
    fireEvent.keyDown(doors, { key: "ArrowLeft" });
    expect(legend()).toBe("Setup 18:30 · Doors 19:00 · Live 20:00 · Clear-down 22:45 · Ends 23:30");
    getCalendarMock.mockResolvedValue(calendarFixture([bookingAt(0, 300, "ink", OTHER_ROOM)]));
    act(() => { live.refetch?.(); });
    // In the other room the phases saved here are this room's to leave alone: the markers stand on the defaults.
    await waitFor(() => { expect(legend()).toBe(DEFAULT_LEGEND); });
    await untilQuiet();
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-doors"), { key: "Enter" });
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
    expect(screen.getByText("Phases saved.")).toBeTruthy();
  });

  it("while the phases are read after a booking move, the markers take no move, the typed time and Undo are disabled, and the activity line says so", async () => {
    serve(apiDefaultPhases(EVENT));
    moveBookingMock.mockResolvedValue({});
    const read = deferred<Graph>();
    getPhaseGraphMock.mockImplementationOnce(() => read.promise);
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(screen.getByText("Refreshing event times…")).toBeTruthy(); });
    expect(screen.getByTestId("when-ribbon-entry")).toHaveProperty("disabled", true);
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
    expect(screen.getByTestId("when-ribbon-entry")).toHaveProperty("disabled", false);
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
    moveBookingMock.mockResolvedValue({});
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
    await waitFor(() => { expect(screen.getByText("Phases saved.")).toBeTruthy(); });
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
    expect(noticeText()).toBe("Phases saved.");
    // Known again: a nudge moves the marker at once, with no read first.
    const reads = getPhaseGraphMock.mock.calls.length;
    fireEvent.keyDown(screen.getByTestId("when-ribbon-grip-live"), { key: "ArrowLeft" });
    await settle();
    expect(getPhaseGraphMock.mock.calls.length).toBe(reads);
    expect(legend()).toBe("Setup 18:30 · Doors 19:15 · Live 19:45 · Clear-down 22:30 · Ends 23:30");
  }, 25_000);

  it("a booking move that drops a save's unanswered question takes the sentence about that save with it", async () => {
    const before = [...timed({ arrival: [60, 30], breakdown: [240, 60] }), setupPhase(0, 60)];
    const server = serve(before);
    let offline = true;
    moveMock.mockImplementation((_eventId: string, move: EventPhaseMove) => {
      server.write(move);
      return Promise.reject(network());
    });
    getPhaseGraphMock.mockImplementation(() => (offline
      ? Promise.reject(network())
      : Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() })));
    renderEvening(before);
    await moveAndSave("doors", "ArrowLeft");
    expect(alertText()).toBe(NOT_SAVED);
    offline = false;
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
    expect(screen.getByTestId("when-ribbon-ingot").style.transform).not.toBe("");

    colleagueMovesBooking(server, 60);
    await waitFor(() => { expect(bar()).toContain("19:30"); });
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(screen.getByTestId("when-ribbon-ingot").style.transform).toBe("");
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

  it("\"Move it\" takes no press while the phases are read again after a read that failed, and the question stays open until it can be answered", async () => {
    const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
    const server = serve(before);
    let mode: "fail" | "slow" | "ok" = "fail";
    const slow = deferred<Graph>();
    getPhaseGraphMock.mockImplementation(() => (mode === "fail"
      ? Promise.reject(network())
      : mode === "slow" ? slow.promise : Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() })));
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
    const yes = (): HTMLElement => screen.getByText("Move it");
    expect(screen.queryByTestId("when-ribbon-confirm")).not.toBeNull();
    mode = "slow";
    await advance(PHASE_REREAD_MS + 100);
    expect(getPhaseGraphMock).toHaveBeenCalledTimes(2);
    fireEvent.click(yes());
    await settle();
    expect(screen.queryByTestId("when-ribbon-confirm")).not.toBeNull();
    expect(moveBookingMock).not.toHaveBeenCalled();
    mode = "ok";
    await act(async () => {
      slow.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() });
      await slow.promise;
    });
    await settle();
    fireEvent.click(yes());
    await waitFor(() => { expect(moveBookingMock).toHaveBeenCalledTimes(1); });
  }, 25_000);

  it("the bar let go with the pointer while the phases are read again goes back to where the booking stands, and nothing is sent", async () => {
    // Reduced motion: the bar lands, and goes back, at once rather than over frames.
    const reducedMotion = vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
      matches: query.includes("prefers-reduced-motion"), media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    }));
    try {
      const before = timed({ arrival: [45, 45], breakdown: [255, 45] });
      const server = serve(before);
      let mode: "fail" | "slow" = "fail";
      const slow = deferred<Graph>();
      getPhaseGraphMock.mockImplementation(() => (mode === "fail" ? Promise.reject(network()) : slow.promise));
      moveBookingMock.mockResolvedValue({});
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
      // The phases are read again while the bar is held.
      mode = "slow";
      await advance(PHASE_REREAD_MS + 100);
      expect(getPhaseGraphMock).toHaveBeenCalledTimes(2);
      fireEvent.pointerUp(screen.getByTestId("when-ribbon-ingot"), { pointerId: 9, clientX: 440 });
      await settle();
      expect(moveBookingMock).not.toHaveBeenCalled();
      expect(screen.getByTestId("when-ribbon-ingot").style.transform).toBe("");
      await act(async () => {
        slow.resolve({ event: { id: EVENT, venueId: VENUE }, phases: server.stored() });
        await slow.promise;
      });
    } finally {
      reducedMotion.mockRestore();
    }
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
    await moveAndSave("doors", "ArrowLeft");
    expect(alertText()).toBe(NOT_SAVED);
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

  it("a move with no answer whose booking is then released: the calendar read after it, with no booking, closes the question, the reads for it stop, and nothing is said of the move", async () => {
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
    // The plan's booking is not in the calendar: the ribbon says what it says for a plan with no booking.
    await waitFor(() => { expect(screen.getByText(/isn't in the Diary yet/u)).toBeTruthy(); });
    const readsOnceTold = calls;
    for (let step = 0; step < 120; step += 1) await advance(250);
    expect(calls).toBe(readsOnceTold);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Loading event times…")).toBeNull();
  }, 25_000);

  /** How many days a calendar read asked for: the narrow range is 14, the widened one 180. */
  const daysAsked = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / (24 * 60 * MIN));

  it("a move with no answer whose booking then lies outside the narrow range: the first read after it holds no booking, and the widened read tells the move, with its Undo", async () => {
    serve(apiDefaultPhases(EVENT));
    let written = false;
    const rangesAsked: number[] = [];
    // Each read answers for the range it asked for. Once the write has landed,
    // only the widened range holds the booking, at the time asked.
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      const days = daysAsked(from, to);
      rangesAsked.push(days);
      const entries = !written ? [bookingAt(0, 300, "hold")] : days > 14 ? [bookingAt(15, 315, "hold")] : [];
      return Promise.resolve({ ...calendarFixture(entries), range: { from, to } });
    });
    moveBookingMock.mockImplementation(() => { written = true; return Promise.reject(network()); });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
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
    getCalendarMock.mockImplementation((_venueId: string, from: string, to: string) => {
      const days = daysAsked(from, to);
      if (written && days > 14) {
        wideReads += 1;
        if (wideReads === 1) return Promise.reject(network());
      }
      const entries = !written ? [bookingAt(0, 300, "hold")] : days > 14 ? [bookingAt(15, 315, "hold")] : [];
      return Promise.resolve({ ...calendarFixture(entries), range: { from, to } });
    });
    moveBookingMock.mockImplementation(() => { written = true; return Promise.reject(network()); });
    renderEvening(apiDefaultPhases(EVENT), bookingAt(0, 300, "hold"));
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
});
