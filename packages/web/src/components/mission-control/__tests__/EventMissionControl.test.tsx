import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  EventMissionAcknowledgement,
  EventMissionBoard,
  EventMissionEvent,
  EventMissionIncident,
  EventMissionPhase,
  EventMissionPresence,
  EventMissionReplay,
  EventMissionTask,
  EventMissionTimeline,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { EventMissionControl, acknowledgementSummary } from "../EventMissionControl.js";

const mocks = vi.hoisted(() => ({
  acknowledge: vi.fn(),
  createIncident: vi.fn(),
  getMission: vi.fn(),
  getReplay: vi.fn(),
  getTimeline: vi.fn(),
  heartbeat: vi.fn(),
  startMission: vi.fn(),
  transitionPhase: vi.fn(),
  transitionStatus: vi.fn(),
  transitionTask: vi.fn(),
  updateIncident: vi.fn(),
  deletePresence: vi.fn(),
  getVenue: vi.fn(),
}));

vi.mock("../../../api/event-mission-control.js", () => ({
  acknowledgeEventMissionEvent: mocks.acknowledge,
  createEventMissionIncident: mocks.createIncident,
  getEventMission: mocks.getMission,
  getEventMissionReplay: mocks.getReplay,
  getEventMissionTimeline: mocks.getTimeline,
  heartbeatEventMissionPresence: mocks.heartbeat,
  startEventMission: mocks.startMission,
  transitionEventMissionPhase: mocks.transitionPhase,
  transitionEventMissionStatus: mocks.transitionStatus,
  transitionEventMissionTask: mocks.transitionTask,
  updateEventMissionIncident: mocks.updateIncident,
}));

vi.mock("../../../api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../api/client.js")>();
  return { ...actual, api: { ...actual.api, delete: mocks.deletePresence } };
});

vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));

const EVENT_ID = "00000000-0000-4000-8000-000000000101";
const VENUE_ID = "00000000-0000-4000-8000-000000000102";
const PACK_ID = "00000000-0000-4000-8000-000000000103";
const MISSION_ID = "00000000-0000-4000-8000-000000000104";
const PHASE_ID = "00000000-0000-4000-8000-000000000105";
const MISSION_PHASE_ID = "00000000-0000-4000-8000-000000000106";
const TASK_ID = "00000000-0000-4000-8000-000000000107";
const OPS_TASK_ID = "00000000-0000-4000-8000-000000000108";
const CONFIG_ID = "00000000-0000-4000-8000-000000000109";
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000000110";
const USER_ID = "00000000-0000-4000-8000-000000000111";
const NOW = "2026-07-10T09:00:00.000Z";

const HALL = { id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", timezone: "Europe/London" };

const phase: EventMissionPhase = {
  id: MISSION_PHASE_ID,
  missionId: MISSION_ID,
  eventId: EVENT_ID,
  phaseId: PHASE_ID,
  name: "Guest arrival",
  sortOrder: 0,
  status: "pending",
  revision: 1,
  actualStartedAt: null,
  actualEndedAt: null,
  updatedBy: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const task: EventMissionTask = {
  id: TASK_ID,
  missionId: MISSION_ID,
  eventId: EVENT_ID,
  handoffPackId: PACK_ID,
  opsTaskId: OPS_TASK_ID,
  phaseId: PHASE_ID,
  kind: "setup",
  title: "Place reception desk",
  detail: "Use the frozen-snapshot reception anchor.",
  status: "todo",
  revision: 1,
  assignedTo: null,
  assigneeLabel: null,
  spatialAnchors: [{
    coordinateSpace: "real_m_v1",
    configurationId: CONFIG_ID,
    snapshotId: SNAPSHOT_ID,
    objectId: null,
    xM: 3.2,
    zM: 4.1,
    floorLabel: "Ground floor",
    label: "Reception point",
    source: "frozen_snapshot",
  }],
  actualStartedAt: null,
  actualEndedAt: null,
  updatedBy: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const board: EventMissionBoard = {
  mission: {
    id: MISSION_ID,
    eventId: EVENT_ID,
    venueId: VENUE_ID,
    handoffPackId: PACK_ID,
    sourceSnapshotHash: "a".repeat(64),
    status: "live",
    baselineHash: "b".repeat(64),
    lastSequence: 1,
    createdBy: USER_ID,
    startedAt: NOW,
    completedAt: null,
    cancelledAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  },
  phases: [phase],
  tasks: [task],
  incidents: [],
  acknowledgements: [],
  presence: [],
  latestSequence: 1,
};

const timeline: EventMissionTimeline = {
  missionId: MISSION_ID,
  events: [],
  latestSequence: 1,
  hasMore: false,
};

const missionStartedEvent: EventMissionEvent = {
  id: "00000000-0000-4000-8000-000000000113",
  missionId: MISSION_ID,
  eventId: EVENT_ID,
  venueId: VENUE_ID,
  sequence: 1,
  kind: "mission_started",
  entityType: "mission",
  entityId: MISSION_ID,
  entityRevision: null,
  actorUserId: USER_ID,
  actorRole: "staff",
  actorLabel: "Duty manager",
  actorKey: `user:${USER_ID}`,
  idempotencyKey: "mission:start:test",
  requiresAcknowledgement: false,
  payload: { kind: "mission_started", baselineHash: "b".repeat(64) },
  occurredAt: NOW,
  createdAt: NOW,
};

/** An event on the record at `sequence`, carrying `payload`. */
function recorded(sequence: number, payload: EventMissionEvent["payload"], requiresAcknowledgement = false): EventMissionEvent {
  return {
    ...missionStartedEvent,
    id: `00000000-0000-4000-8000-${String(900 + sequence).padStart(12, "0")}`,
    sequence,
    kind: payload.kind,
    idempotencyKey: `test-event:${String(sequence)}`,
    requiresAcknowledgement,
    payload,
  };
}

/** A blocked task at sequence 2, then twelve newer events that ask
 *  nothing of anyone: more than the history shows. */
const BLOCKED = recorded(2, {
  kind: "task_status_changed",
  fromStatus: "in_progress",
  task: { ...task, status: "blocked", revision: 2 },
  note: "Lift out of service.",
}, true);
const BUSY_EVENING = [
  missionStartedEvent,
  BLOCKED,
  ...Array.from({ length: 12 }, (_, index) => recorded(3 + index, {
    kind: "phase_status_changed",
    fromStatus: "pending",
    phase: { ...phase, revision: 2 + index },
    note: null,
  })),
];

const urgent: EventMissionIncident = {
  id: "00000000-0000-4000-8000-000000000120",
  missionId: MISSION_ID,
  eventId: EVENT_ID,
  phaseId: null,
  missionTaskId: null,
  title: "Fire door propped open",
  detail: "North stair, beside the cloakroom.",
  status: "open",
  severity: "urgent",
  spatialAnchor: null,
  assignedTo: null,
  reportedBy: USER_ID,
  revision: 1,
  resolvedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
};

function acknowledgementOf(event: EventMissionEvent): EventMissionAcknowledgement {
  return {
    id: "00000000-0000-4000-8000-000000000130",
    missionId: MISSION_ID,
    eventId: EVENT_ID,
    acknowledgedEventId: event.id,
    acknowledgedBy: USER_ID,
    acknowledgedByRole: "staff",
    note: null,
    createdAt: NOW,
  };
}

function phaseAt(sortOrder: number, name: string, status: EventMissionPhase["status"]): EventMissionPhase {
  return {
    ...phase,
    id: `00000000-0000-4000-8000-${String(300 + sortOrder).padStart(12, "0")}`,
    phaseId: `00000000-0000-4000-8000-${String(400 + sortOrder).padStart(12, "0")}`,
    name,
    sortOrder,
    status,
  };
}

/** Resolves when the test says so, to hold a write in flight. */
function held<T>(): { readonly promise: Promise<T>; readonly release: (value: T) => void } {
  let release: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => { release = resolve; });
  return { promise, release };
}

const presence: EventMissionPresence = {
  missionId: MISSION_ID,
  sessionId: "00000000-0000-4000-8000-000000000112",
  userId: USER_ID,
  displayName: "Duty manager",
  role: "staff",
  activePhaseId: null,
  activeTaskId: null,
  view: "board",
  lastSeenAt: NOW,
};

/** Halfway through the dinner, fourteen events in: one still waits for an
 *  acknowledgement, one incident is open and one is settled. */
const dinner: EventMissionBoard = {
  ...board,
  phases: [phaseAt(0, "Drinks", "completed"), phaseAt(1, "Dinner", "active"), phaseAt(2, "Speeches", "pending")],
  incidents: [urgent, { ...urgent, id: "00000000-0000-4000-8000-000000000121", title: "Spill by the bar", status: "resolved", resolvedAt: NOW }],
  latestSequence: BUSY_EVENING.length,
};
/** The same evening between two phases: Dinner is next, and nothing is live. */
const beforeDinner: EventMissionBoard = {
  ...dinner,
  phases: [phaseAt(0, "Drinks", "completed"), phaseAt(1, "Dinner", "pending"), phaseAt(2, "Speeches", "pending")],
};

/** How the evening stood at `sequence`, told by the name of its one phase. */
function replayAt(sequence: number): EventMissionReplay {
  return {
    missionId: MISSION_ID,
    baselineHash: board.mission.baselineHash,
    throughSequence: sequence,
    state: {
      missionId: MISSION_ID, eventId: EVENT_ID, venueId: VENUE_ID, missionStatus: "live", currentPhaseId: null,
      phases: [phaseAt(0, `Drinks as at #${String(sequence)}`, "active")], tasks: [task], incidents: [],
      acknowledgedEventIds: [], lastSequence: sequence,
    },
  };
}

interface AskedPoint {
  readonly sequence: number | undefined;
  readonly signal: AbortSignal | undefined;
  readonly land: () => Promise<void>;
  readonly fail: () => Promise<void>;
}

/** Every point of the history the page asks for, each left open until the
 *  test lands it or lets it fail. */
function holdReplays(): readonly AskedPoint[] {
  const asked: AskedPoint[] = [];
  mocks.getReplay.mockImplementation((_mission: string, sequence?: number, signal?: AbortSignal) => new Promise<EventMissionReplay>((resolve, reject) => {
    const settle = async (settled: () => void): Promise<void> => { await act(async () => { settled(); await Promise.resolve(); }); };
    asked.push({
      sequence,
      signal,
      land: () => settle(() => { resolve(replayAt(sequence ?? 0)); }),
      fail: () => settle(() => { reject(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")); }),
    });
  }));
  return asked;
}

/** Opens Mission Control on `evening`, with its own tasks and incident form. */
async function openEvening(evening: EventMissionBoard = dinner): Promise<void> {
  // A new board at every read, as the server sends it.
  mocks.getMission.mockImplementation(() => Promise.resolve({ ...evening }));
  mocks.getTimeline.mockImplementation((_mission: string, after: number) => Promise.resolve({
    ...timeline, events: BUSY_EVENING.filter((event) => event.sequence > after), latestSequence: evening.latestSequence,
  }));
  render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);
  expect(await within(await screen.findByRole("region", { name: "History" })).findByText("#14")).toBeTruthy();
}

function slideTo(sequence: number): void {
  fireEvent.change(screen.getByRole("slider"), { target: { value: String(sequence) } });
}

/** The words of the chip in the page's header. */
const chip = (): string | undefined => document.querySelector(".mission-live-state")?.textContent?.trim();

/** What a press can change in the evening itself. */
const LIVE_ACTIONS = ["Go live", "Complete", "Skip", "Finish the day", "Resolve", "Reopen", "Start", "Done", "Block", "Log incident"] as const;
const liveActions = (): readonly string[] => LIVE_ACTIONS.filter((name) => screen.queryAllByRole("button", { name }).length > 0);

/** Presses once while the slider's own event is still being answered: the
 *  move has been made, and the page has not been drawn again. */
function PressWithTheMove(props: { readonly press: { current: (() => void) | null }; readonly children: ReactElement }): ReactElement {
  return (
    <div onChange={() => {
      const press = props.press.current;
      props.press.current = null;
      press?.();
    }}>
      {props.children}
    </div>
  );
}

/** The figure over "timeline cursor", and the newest line of the History. */
const figure = (): string | null | undefined => screen.getByText("timeline cursor").previousElementSibling?.textContent;
const newest = (): string | null | undefined =>
  within(screen.getByRole("region", { name: "History" })).queryAllByText(/^#\d+$/u)[0]?.textContent;

/** The device's clock and the page's ticks are the test's. The 180 ms before
 *  a point is asked for stay real. */
function fakeClock(): void {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(Date.parse("2026-10-10T17:20:00.000Z"));
}
/** Lets `ms` of the faked clock go by, and then whatever it set off. */
async function later(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
}

/** Longer than the page waits before it asks for a point, in real time. */
async function pastTheWait(): Promise<void> {
  await act(async () => { await new Promise((done) => { setTimeout(done, 260); }); });
}

interface AskedBoard {
  readonly signal: AbortSignal | undefined;
  readonly land: () => Promise<void>;
  readonly fail: () => Promise<void>;
}

/** Every further read of the board, left open until the test lands it or lets
 *  it fail. One that the page gives up ends there, as a real one does. */
function holdBoards(): readonly AskedBoard[] {
  const asked: AskedBoard[] = [];
  mocks.getMission.mockImplementation((_event: string, signal?: AbortSignal) => new Promise<EventMissionBoard>((resolve, reject) => {
    signal?.addEventListener("abort", () => { reject(new DOMException("The read was given up.", "AbortError")); });
    const settle = async (settled: () => void): Promise<void> => {
      await act(async () => {
        settled();
        await new Promise((done) => { setTimeout(done, 0); });
      });
    };
    asked.push({
      signal,
      land: () => settle(() => { resolve({ ...dinner }); }),
      fail: () => settle(() => { reject(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")); }),
    });
  }));
  return asked;
}

describe("EventMissionControl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getTimeline.mockResolvedValue(timeline);
    mocks.heartbeat.mockResolvedValue(presence);
    mocks.deletePresence.mockResolvedValue(undefined);
    mocks.getVenue.mockResolvedValue(HALL);
  });

  afterEach(() => {
    cleanup();
  });

  it("starts a mission only from an explicit frozen handoff", async () => {
    mocks.getMission.mockRejectedValueOnce(new ApiError(404, "Mission not found", "NOT_FOUND"));
    mocks.startMission.mockResolvedValue(board);

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);

    const start = await screen.findByRole("button", { name: "Start the running order" });
    const launch = screen.getByRole("region", { name: "Start the day" });
    expect(within(launch).getByText("Opens the event’s live running order. The layout and its approval stay as they are.")).toBeTruthy();
    fireEvent.click(start);

    await screen.findByRole("heading", { name: "Live · nothing started yet" });
    expect(screen.getByRole("region", { name: "Live running order" })).toBeTruthy();
    expect(mocks.startMission).toHaveBeenCalledWith(EVENT_ID, expect.objectContaining({ handoffPackId: PACK_ID }));
    expect(screen.getByText(/Planning references in metres, not survey marks/i)).toBeTruthy();
  });

  it("says that the handoff comes first where there is none, and starts nothing", async () => {
    mocks.getMission.mockRejectedValueOnce(new ApiError(404, "Mission not found", "NOT_FOUND"));
    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={null} />);
    const first = await screen.findByRole<HTMLButtonElement>("button", { name: "Needs the handoff first" });
    expect(first.disabled).toBe(true);
  });

  it("calls itself by the venue's words in every state: starting, live, finished, called off and not read", async () => {
    const said: string[] = [];
    const states: readonly (() => void)[] = [
      () => { mocks.getMission.mockReturnValue(new Promise(() => undefined)); },
      () => { mocks.getMission.mockRejectedValue(new ApiError(503, "Service unavailable", "UNAVAILABLE")); },
      () => { mocks.getMission.mockRejectedValue(new ApiError(404, "Mission not found", "NOT_FOUND")); },
      ...(["live", "completed", "cancelled"] as const).map((status) => () => {
        mocks.getMission.mockResolvedValue({ ...board, mission: { ...board.mission, status } });
        mocks.getTimeline.mockResolvedValue({ ...timeline, events: [missionStartedEvent] });
      }),
    ];
    for (const set of states) {
      set();
      const { container, unmount } = render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
      const finish = screen.queryByRole("button", { name: "Finish the day" });
      if (finish !== null) fireEvent.click(finish);
      const labels = [...container.querySelectorAll("[aria-label]")].map((element) => element.getAttribute("aria-label") ?? "");
      said.push([container.textContent, ...labels].join(" "));
      unmount();
    }
    expect(said).toHaveLength(6);
    expect(said[0]).toContain("Loading the live running order…");
    expect(said[1]).toContain("The live running order could not be loaded");
    expect(said[2]).toContain("Start the day");
    expect(said[3]).toContain("Running order started");
    expect(said[3]).toContain("Finish the day?After this nothing in the running order can be changed. Its history is kept and can be replayed.");
    expect(said[4]).toContain("Finished · history kept");
    expect(said[5]).toContain("Cancelled · history kept");
    for (const words of said) expect(words).not.toMatch(/mission/iu);
  });

  it("sends revision-checked phase transitions and renders spatial anchors", async () => {
    const activePhase: EventMissionPhase = {
      ...phase,
      status: "active",
      revision: 2,
      actualStartedAt: NOW,
    };
    mocks.getMission.mockResolvedValue(board);
    mocks.transitionPhase.mockResolvedValue(activePhase);

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);

    expect(await screen.findByRole("slider")).toHaveProperty("value", "1");
    fireEvent.click(await screen.findByRole("button", { name: /go live/i }));

    await waitFor(() => {
      expect(mocks.transitionPhase).toHaveBeenCalledWith(
        MISSION_ID,
        MISSION_PHASE_ID,
        expect.objectContaining({ expectedRevision: 1, status: "active" }),
      );
    });
    expect(screen.getByText("Reception point")).toBeTruthy();
    expect(screen.getByRole("img", { name: /1 operational task anchors/i })).toBeTruthy();
  });

  it("deduplicates an overlapping event page during a live refresh", async () => {
    const activePhase: EventMissionPhase = {
      ...phase,
      status: "active",
      revision: 2,
      actualStartedAt: NOW,
    };
    mocks.getMission.mockResolvedValue(board);
    mocks.getTimeline.mockResolvedValue({ ...timeline, events: [missionStartedEvent] });
    mocks.transitionPhase.mockResolvedValue(activePhase);

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);

    fireEvent.click(await screen.findByRole("button", { name: /go live/i }));
    await waitFor(() => { expect(mocks.getTimeline).toHaveBeenCalledTimes(2); });
    expect(screen.getAllByText("Running order started")).toHaveLength(1);
  });

  describe("while its reads stop coming back", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
      vi.setSystemTime(Date.parse("2026-10-10T17:20:00.000Z"));
    });
    afterEach(() => { vi.useRealTimers(); });

    async function open(): Promise<void> {
      mocks.getMission.mockResolvedValue(board);
      render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);
      expect(await screen.findByText("Live now")).toBeTruthy();
    }
    const pass = async (ms: number): Promise<void> => {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
    };
    const behind = (): string => screen.getAllByRole("status").map((node) => node.textContent).join(" ");

    it("stops saying Live now when a read fails, says from when the page is, and says it again once a read comes back", async () => {
      await open();
      expect(behind()).not.toContain("could not be read again");
      mocks.getMission.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
      await pass(5_000);
      expect(screen.queryByText("Live now")).toBeNull();
      expect(screen.getByText(/^As at \d\d:20:00$/u).closest("[data-live]")?.getAttribute("data-live")).toBe("false");
      expect(behind()).toMatch(/The live running order could not be read again, so this is how it stood at \d\d:20:00\. It keeps trying\./u);
      // The board as last read stays, and its words do not change at every failed try.
      expect(screen.getByText("Reception point")).toBeTruthy();
      await pass(10_000);
      expect(behind()).toMatch(/how it stood at \d\d:20:00\./u);

      mocks.getMission.mockResolvedValue(board);
      await pass(5_000);
      expect(screen.getByText("Live now")).toBeTruthy();
      expect(behind()).not.toContain("could not be read again");
    });

    it("gives up a read that is never answered, says so and asks again", async () => {
      await open();
      const signals: AbortSignal[] = [];
      mocks.getMission.mockImplementation((_event: string, signal?: AbortSignal) => {
        if (signal !== undefined) signals.push(signal);
        return new Promise(() => undefined);
      });
      await pass(15_000);
      expect(signals).toHaveLength(1);
      expect(screen.getByText("Live now")).toBeTruthy();
      await pass(5_000);
      expect(signals).toHaveLength(2);
      expect(signals[0]?.aborted).toBe(true);
      expect(screen.queryByText("Live now")).toBeNull();
      mocks.getMission.mockResolvedValue(board);
      await pass(30_000);
      expect(screen.getByText("Live now")).toBeTruthy();
    });

    it("waits longer after each read it gave up, so that a line on which every read is slow still lands one", async () => {
      await open();
      const asked: { readonly signal: AbortSignal | undefined; readonly answer: (value: typeof board) => void }[] = [];
      mocks.getMission.mockImplementation((_event: string, signal?: AbortSignal) => new Promise<typeof board>((resolve) => { asked.push({ signal, answer: resolve }); }));
      // Asked after five seconds, and given up fifteen later.
      await pass(20_000);
      expect(asked.map((one) => one.signal?.aborted)).toEqual([true, false]);
      expect(screen.queryByText("Live now")).toBeNull();
      // The second takes twenty as well, and is waited for.
      await pass(20_000);
      expect(asked.map((one) => one.signal?.aborted)).toEqual([true, false]);
      await act(async () => { asked[1]?.answer(board); await Promise.resolve(); });
      await pass(0);
      expect(screen.getByText("Live now")).toBeTruthy();
      // Once one has landed, fifteen seconds are enough to say so again.
      await pass(20_000);
      expect(asked.map((one) => one.signal?.aborted)).toEqual([true, false, true, false]);
      expect(screen.queryByText("Live now")).toBeNull();
    });
  });

  it("requires confirmation before making the mission terminal", async () => {
    const completedMission = {
      ...board.mission,
      status: "completed",
      completedAt: NOW,
      lastSequence: 2,
    } as const;
    mocks.getMission.mockResolvedValueOnce(board).mockResolvedValue({
      ...board,
      mission: completedMission,
      latestSequence: 2,
    });
    mocks.transitionStatus.mockResolvedValue(completedMission);
    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);

    fireEvent.click(await screen.findByRole("button", { name: "Finish the day" }));
    expect(mocks.transitionStatus).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Finish the day" }));

    await waitFor(() => {
      expect(mocks.transitionStatus).toHaveBeenCalledWith(
        MISSION_ID,
        expect.objectContaining({ status: "completed" }),
      );
    });
    expect(await screen.findByRole("heading", { name: "Finished · history kept" })).toBeTruthy();
  });

  // --- Decision 7: the event-day board owns tasks and incidents ------------
  //
  // The scope is the TASK GRID and the INCIDENT FORM, and nothing else. An
  // earlier reading of this also took the phase rail's controls, which left a
  // live mission that could be finished but never advanced — and nothing else
  // in the product transitions a mission phase.

  it("keeps the phase rail live when the ops board owns tasks and incidents", async () => {
    mocks.getMission.mockResolvedValue(board);

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} ownsExecutionControls={false} />);

    // The phase rail still acts.
    expect(await screen.findByRole("button", { name: /go live/i })).toBeTruthy();
    // The two surfaces decision 7 hands over are gone.
    expect(screen.queryByRole("button", { name: /log incident/i })).toBeNull();
    expect(screen.queryByLabelText("Incident title")).toBeNull();
    // And the counter for a grid that is not here, and cannot move, is gone.
    expect(screen.queryByText("tasks complete")).toBeNull();
    // The reader is told where to log instead.
    expect(screen.getByText("New issues are logged on the event-day board.")).toBeTruthy();
  });

  it("keeps its own task grid and incident form when mounted standalone", async () => {
    mocks.getMission.mockResolvedValue(board);

    // No `ownsExecutionControls` — the default the docblock claims.
    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);

    expect(await screen.findByRole("button", { name: /go live/i })).toBeTruthy();
    expect(screen.getByLabelText("Incident title")).toBeTruthy();
    expect(screen.getByText("tasks complete")).toBeTruthy();
  });

  // --- Roadmap N4: acknowledgements, phases and incidents that tell the truth

  it("lists every event still waiting, even twelve events back, and acknowledges it in place", async () => {
    mocks.getMission.mockResolvedValue({ ...board, latestSequence: 14 });
    mocks.getTimeline.mockResolvedValue({ ...timeline, events: BUSY_EVENING, latestSequence: 14 });
    const write = held<EventMissionAcknowledgement>();
    mocks.acknowledge.mockReturnValue(write.promise);

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} ownsExecutionControls={false} />);

    const waiting = await screen.findByRole("region", { name: "Waiting for acknowledgement" });
    expect(within(waiting).getByText("Task blocked: Place reception desk")).toBeTruthy();
    expect(within(waiting).getByText("Lift out of service.")).toBeTruthy();
    // The history shows the latest ten, which no longer include it, and
    // offers nothing to press.
    const history = screen.getByRole("region", { name: "History" });
    expect(within(history).queryByText("#2")).toBeNull();
    expect(within(history).queryByRole("button", { name: "Acknowledge" })).toBeNull();

    fireEvent.click(within(waiting).getByRole("button", { name: "Acknowledge" }));
    const working = within(waiting).getByRole("button", { name: /Acknowledging…/u });
    expect(working.getAttribute("aria-busy")).toBe("true");
    // Waiting, not gone: it keeps focus while the others hold back.
    expect(working.getAttribute("aria-disabled")).toBe("true");
    expect(working).toHaveProperty("disabled", false);
    expect(mocks.acknowledge).toHaveBeenCalledWith(MISSION_ID, expect.objectContaining({ eventId: BLOCKED.id }));

    write.release(acknowledgementOf(BLOCKED));
    // It leaves, and a refresh that does not yet carry it cannot bring it back.
    await waitFor(() => { expect(screen.queryByRole("region", { name: "Waiting for acknowledgement" })).toBeNull(); });
    await waitFor(() => { expect(mocks.getMission).toHaveBeenCalledTimes(2); });
    expect(screen.queryByRole("region", { name: "Waiting for acknowledgement" })).toBeNull();
    expect(screen.getAllByRole("status").map((region) => region.textContent)).toEqual([""]);
  });

  it("keeps a failed acknowledgement beside its event, and takes a conflict as already acknowledged", async () => {
    mocks.getMission.mockResolvedValue({ ...board, latestSequence: 14 });
    mocks.getTimeline.mockResolvedValue({ ...timeline, events: BUSY_EVENING, latestSequence: 14 });
    mocks.acknowledge
      .mockRejectedValueOnce(new ApiError(503, "Service unavailable", "UNAVAILABLE"))
      .mockRejectedValueOnce(new ApiError(409, "Mission command conflicts with current state", "MISSION_CONFLICT"));

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} ownsExecutionControls={false} />);

    const waiting = await screen.findByRole("region", { name: "Waiting for acknowledgement" });
    fireEvent.click(within(waiting).getByRole("button", { name: "Acknowledge" }));
    const failure = await within(waiting).findByRole("alert");
    expect(failure.textContent).toBe("Not acknowledged. Check the connection and try again.");
    expect(within(waiting).getByText("Task blocked: Place reception desk")).toBeTruthy();

    // Already acknowledged on another device: done, so it leaves.
    fireEvent.click(await within(waiting).findByRole("button", { name: "Acknowledge" }));
    await waitFor(() => { expect(screen.queryByRole("region", { name: "Waiting for acknowledgement" })).toBeNull(); });
  });

  it("offers Go live only on the next phase once nothing is live, and Skip only after asking", async () => {
    const running = [phaseAt(0, "Arrival", "completed"), phaseAt(1, "Dinner", "active"), phaseAt(2, "Speeches", "pending"), phaseAt(3, "Dancing", "pending")];
    mocks.getMission.mockResolvedValue({ ...board, phases: running });
    const skipped: EventMissionPhase = { ...phaseAt(2, "Speeches", "skipped"), revision: 2 };
    mocks.transitionPhase.mockResolvedValue(skipped);

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} ownsExecutionControls={false} />);

    const rail = await screen.findByRole("region", { name: "Phases" });
    // Dinner is live, so nothing else may go live.
    expect(within(rail).queryByRole("button", { name: "Go live" })).toBeNull();
    expect(within(rail).getByRole("button", { name: "Complete" })).toBeTruthy();
    expect(Array.from(rail.querySelectorAll("li"), (item) => item.querySelector("span")?.textContent))
      .toEqual(["Done", "Now", "Next", "Later"]);

    // Skipping asks first, and names the phase.
    fireEvent.click(within(rail).getByRole("button", { name: "Skip" }));
    expect(mocks.transitionPhase).not.toHaveBeenCalled();
    expect(within(rail).getByText("Skip Speeches?")).toBeTruthy();
    fireEvent.click(within(rail).getByRole("button", { name: "Skip Speeches" }));
    await waitFor(() => {
      expect(mocks.transitionPhase).toHaveBeenCalledWith(MISSION_ID, running[2]?.id, expect.objectContaining({ status: "skipped", expectedRevision: 1 }));
    });
  });

  it("offers Go live on the next phase alone when none is live", async () => {
    mocks.getMission.mockResolvedValue({
      ...board,
      phases: [phaseAt(0, "Arrival", "completed"), phaseAt(1, "Dinner", "pending"), phaseAt(2, "Speeches", "pending")],
    });

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} ownsExecutionControls={false} />);

    const rail = await screen.findByRole("region", { name: "Phases" });
    const goLive = within(rail).getAllByRole("button", { name: "Go live" });
    expect(goLive).toHaveLength(1);
    expect(goLive[0]?.closest("li")?.textContent).toContain("Dinner");
  });

  it("says beside the phases why one did not move, and announces no success", async () => {
    mocks.getMission.mockResolvedValue(board);
    mocks.transitionPhase
      .mockRejectedValueOnce(new ApiError(409, "Mission state changed in another session", "REVISION_CONFLICT"))
      .mockRejectedValueOnce(new ApiError(503, "Service unavailable", "UNAVAILABLE"))
      .mockResolvedValueOnce({ ...phase, status: "active", revision: 2, actualStartedAt: NOW });

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} ownsExecutionControls={false} />);

    const rail = await screen.findByRole("region", { name: "Phases" });
    fireEvent.click(within(rail).getByRole("button", { name: "Go live" }));
    expect((await within(rail).findByRole("alert")).textContent)
      .toBe("Guest arrival was not changed: another device changed the running order first. The phases now show the latest.");

    fireEvent.click(await within(rail).findByRole("button", { name: "Go live" }));
    await waitFor(() => {
      expect(within(rail).getByRole("alert").textContent).toBe("Guest arrival was not changed. Check the connection and try again.");
    });

    fireEvent.click(await within(rail).findByRole("button", { name: "Go live" }));
    await waitFor(() => { expect(within(rail).queryByRole("alert")).toBeNull(); });
    expect(screen.queryByText(/is now/u)).toBeNull();
    expect(screen.getAllByRole("status").map((region) => region.textContent)).toEqual([""]);
  });

  it("resolves an incident in place, seals the list when none is open, and can reopen it", async () => {
    mocks.getMission.mockResolvedValue({ ...board, incidents: [urgent] });
    const write = held<EventMissionIncident>();
    mocks.updateIncident.mockReturnValue(write.promise);

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} ownsExecutionControls={false} />);

    const incidents = await screen.findByRole("region", { name: "Incident channel" });
    expect(within(incidents).queryByText("No open incidents.")).toBeNull();
    expect(within(incidents).getByText("Urgent")).toBeTruthy();
    expect(within(incidents).getByText("Open")).toBeTruthy();
    fireEvent.click(within(incidents).getByRole("button", { name: "Resolve" }));
    expect(within(incidents).getByRole("button", { name: /Resolving…/u }).getAttribute("aria-busy")).toBe("true");
    expect(mocks.updateIncident).toHaveBeenCalledWith(MISSION_ID, urgent.id, expect.objectContaining({ status: "resolved", expectedRevision: 1 }));

    const resolved: EventMissionIncident = { ...urgent, status: "resolved", revision: 2, resolvedAt: NOW };
    mocks.getMission.mockResolvedValue({ ...board, incidents: [resolved] });
    write.release(resolved);

    expect(await within(incidents).findByText("No open incidents.")).toBeTruthy();
    const settled = within(incidents).getByRole("list", { name: "Resolved and closed incidents" });
    expect(within(settled).getByText("Resolved")).toBeTruthy();
    expect(within(settled).getByRole("button", { name: "Reopen" })).toBeTruthy();
    expect(screen.getByText("open incidents").previousElementSibling?.textContent).toBe("0");
  });

  it("keeps a failed resolve beside its incident, in words that fit the failure", async () => {
    mocks.getMission.mockResolvedValue({ ...board, incidents: [urgent] });
    mocks.updateIncident
      .mockRejectedValueOnce(new ApiError(503, "Service unavailable", "UNAVAILABLE"))
      .mockRejectedValueOnce(new ApiError(409, "Mission state changed in another session", "REVISION_CONFLICT"))
      .mockRejectedValueOnce(new ApiError(409, "Mission command conflicts with current state", "MISSION_CONFLICT"));

    render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} ownsExecutionControls={false} />);

    const incidents = await screen.findByRole("region", { name: "Incident channel" });
    const expected = [
      "Not saved. Check the connection and try again.",
      "Not changed: another device changed this incident first. It now shows the latest.",
      "The running order has closed, so this incident can no longer change.",
    ];
    for (const words of expected) {
      fireEvent.click(await within(incidents).findByRole("button", { name: "Resolve" }));
      await waitFor(() => { expect(within(incidents).getByRole("alert").textContent).toBe(words); });
    }
    expect(within(incidents).getByText("Fire door propped open")).toBeTruthy();
  });

  it("names what each waiting event says happened", () => {
    const cancelled = recorded(5, {
      kind: "mission_status_changed",
      fromStatus: "live",
      mission: { ...board.mission, status: "cancelled", cancelledAt: NOW },
      reason: "Fire alarm evacuation.",
    }, true);
    expect(acknowledgementSummary(cancelled)).toEqual({ title: "Running order cancelled", detail: "Fire alarm evacuation." });
    expect(acknowledgementSummary(recorded(6, { kind: "incident_created", incident: urgent }, true)))
      .toEqual({ title: "Urgent incident: Fire door propped open", detail: "North stair, beside the cloakroom." });
    expect(acknowledgementSummary(recorded(7, {
      kind: "incident_updated",
      fromStatus: "open",
      incident: { ...urgent, status: "resolved", revision: 2, resolvedAt: NOW },
    }, true)).title).toBe("Urgent incident resolved: Fire door propped open");
    expect(acknowledgementSummary(BLOCKED)).toEqual({ title: "Task blocked: Place reception desk", detail: "Lift out of service." });
  });

  describe("on the venue's clock", () => {
    const AT = "2026-10-10T17:20:00.000Z";
    const anEveningAt = (occurredAt: string): void => {
      mocks.getMission.mockResolvedValue({ ...board, latestSequence: 2, presence: [{ ...presence, lastSeenAt: occurredAt }] });
      mocks.getTimeline.mockResolvedValue({
        ...timeline, latestSequence: 2, events: [{ ...missionStartedEvent, occurredAt }, { ...BLOCKED, occurredAt }],
      });
    };

    it("prints times on the venue's clock", async () => {
      mocks.getVenue.mockResolvedValue({ ...HALL, timezone: "Asia/Tokyo" });
      anEveningAt(AT);
      render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);

      const history = await screen.findByRole("region", { name: "History" });
      expect(await within(history).findAllByText("Duty manager · 02:20:00")).toHaveLength(2);
      expect(within(screen.getByRole("region", { name: "Waiting for acknowledgement" })).getByText("Duty manager · 02:20:00")).toBeTruthy();
      expect(within(screen.getByRole("region", { name: "Team presence" })).getByText("02:20:00")).toBeTruthy();
      expect(mocks.getVenue).toHaveBeenCalledWith(VENUE_ID);
    });

    it("keeps the page when the venue's zone is no zone", async () => {
      mocks.getVenue.mockResolvedValue({ ...HALL, timezone: "Not/AZone" });
      anEveningAt(AT);
      render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);

      const history = await screen.findByRole("region", { name: "History" });
      // The zone has been read, and the page stands on London's time.
      await waitFor(() => { expect(mocks.getVenue).toHaveBeenCalled(); });
      await act(async () => { await Promise.resolve(); });
      expect(await within(history).findAllByText("Duty manager · 18:20:00")).toHaveLength(2);
      expect(screen.getByText("Live now")).toBeTruthy();
    });
  });

  describe("while someone looks back", () => {
    afterEach(() => { vi.useRealTimers(); });

    it.each([
      ["a phase is live", dinner, ["Complete", "Skip", "Finish the day", "Resolve", "Reopen", "Start", "Done", "Block", "Log incident"]],
      ["the next phase waits", beforeDinner, ["Go live", "Skip", "Finish the day", "Resolve", "Reopen", "Start", "Done", "Block", "Log incident"]],
    ] as const)("offers nothing live from the first move back, when %s", async (_when, evening, offered) => {
      const asked = holdReplays();
      await openEvening(evening);
      expect(liveActions()).toEqual(offered);

      slideTo(5);
      expect(liveActions()).toEqual([]);
      expect(screen.queryByText("Live now")).toBeNull();
      expect(document.querySelector(".mission-live-state")?.getAttribute("data-live")).toBe("false");
      expect(mocks.heartbeat).toHaveBeenLastCalledWith(MISSION_ID, expect.objectContaining({ view: "replay" }));

      await waitFor(() => { expect(asked).toHaveLength(1); });
      await asked[0]?.fail();
      expect(await within(screen.getByRole("region", { name: "History" })).findByRole("alert")).toBeTruthy();
      expect(liveActions()).toEqual([]);
      expect(screen.queryByText("Live now")).toBeNull();
    });

    it.each([
      ["Finish the day", "Finish the day?"],
      ["Skip", "Skip Dinner?"],
    ])("closes an open question when the page looks back: %s", async (press, question) => {
      holdReplays();
      await openEvening(beforeDinner);
      fireEvent.click(screen.getByRole("button", { name: press }));
      expect(screen.getByText(question)).toBeTruthy();

      slideTo(5);
      expect(screen.queryByText(question)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Return to live" }));
      expect(screen.getByRole("button", { name: press })).toBeTruthy();
      expect(screen.queryByText(question)).toBeNull();
    });

    it.each([
      ["Complete", mocks.transitionPhase],
      ["Finish the day", mocks.transitionStatus],
      ["Done", mocks.transitionTask],
      ["Resolve", mocks.updateIncident],
      ["Log incident", mocks.createIncident],
    ])("sends nothing for a press in the same moment: %s", async (name, write) => {
      holdReplays();
      write.mockReturnValue(new Promise(() => undefined));
      mocks.getMission.mockResolvedValue(dinner);
      const press: { current: (() => void) | null } = { current: null };
      render(<PressWithTheMove press={press}><EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} /></PressWithTheMove>);
      fireEvent.click(await screen.findByRole("button", { name: "Finish the day" }));
      fireEvent.change(screen.getByLabelText("Incident title"), { target: { value: "Glass on the dance floor" } });
      fireEvent.change(screen.getByLabelText("Incident detail"), { target: { value: "By the band." } });

      // "Finish the day" opens the question and answers it: the answer is the last of the two.
      const button = screen.getAllByRole<HTMLButtonElement>("button", { name }).at(-1);
      if (button === undefined) throw new Error(`No button ${name}`);
      let pressed = false;
      press.current = () => {
        pressed = button.isConnected;
        button.click();
      };
      act(() => { slideTo(1); });
      expect(pressed).toBe(true);
      expect(write).not.toHaveBeenCalled();
    });

    it("says what went wrong with a press of now beside now alone", async () => {
      const older = replayAt(5);
      mocks.getReplay.mockResolvedValue({ ...older, state: { ...older.state, incidents: [urgent] } });
      mocks.transitionPhase.mockRejectedValueOnce(new ApiError(409, "Mission state changed in another session", "REVISION_CONFLICT"));
      mocks.updateIncident.mockRejectedValueOnce(new ApiError(409, "Mission state changed in another session", "REVISION_CONFLICT"));
      await openEvening();
      fireEvent.click(screen.getByRole("button", { name: "Complete" }));
      expect(await screen.findByText(/The phases now show the latest\.$/u)).toBeTruthy();
      await waitFor(() => { expect(screen.getByRole("button", { name: "Resolve" }).getAttribute("aria-disabled")).toBe("false"); });
      fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
      expect(await screen.findByText(/It now shows the latest\.$/u)).toBeTruthy();

      slideTo(5);
      expect(await screen.findByText("Drinks as at #5")).toBeTruthy();
      expect(screen.getByText("Fire door propped open")).toBeTruthy();
      expect(screen.queryAllByText(/the latest\.$/u)).toHaveLength(0);
      fireEvent.click(screen.getByRole("button", { name: "Return to live" }));
      expect(screen.getAllByText(/the latest\.$/u)).toHaveLength(2);
    });

    it("asks about the end anew after a look back, without what went wrong before", async () => {
      holdReplays();
      mocks.transitionStatus.mockRejectedValueOnce(new ApiError(503, "Service unavailable", "UNAVAILABLE"));
      await openEvening();
      fireEvent.click(screen.getByRole("button", { name: "Finish the day" }));
      fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Finish the day" }));
      expect(await screen.findByText(/^The running order is still live\./u)).toBeTruthy();

      slideTo(5);
      fireEvent.click(screen.getByRole("button", { name: "Return to live" }));
      fireEvent.click(screen.getByRole("button", { name: "Finish the day" }));
      expect(screen.getByText("Finish the day?")).toBeTruthy();
      expect(screen.queryByText(/^The running order is still live\./u)).toBeNull();
    });

    it.each([
      ["the button", (): void => { fireEvent.click(screen.getByRole("button", { name: "Return to live" })); }],
      ["the slider", (): void => { slideTo(14); }],
    ])("returns to the newest there is with %s, also when the page has not drawn it yet", async (_what, goBack) => {
      fakeClock();
      holdReplays();
      await openEvening();
      slideTo(5);
      const next = held<EventMissionBoard>();
      mocks.getMission.mockReturnValue(next.promise);
      await later(5_000);
      await act(async () => {
        next.release({ ...dinner, latestSequence: 15 });
        await next.promise;
        for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
        // The read has landed, and the page still ends at the number before.
        expect(screen.getByRole("slider").getAttribute("max")).toBe("14");
        goBack();
      });
      expect(screen.getByText("Live now")).toBeTruthy();
      expect(screen.getByRole("slider")).toHaveProperty("value", "15");
      expect(screen.queryByRole("button", { name: /^Return to/u })).toBeNull();
    });

    it("says Now of the live evening alone, and names an older moment", async () => {
      const asked = holdReplays();
      await openEvening();
      const words = (): readonly (string | undefined)[] => Array.from(
        screen.getByRole("region", { name: "Phases" }).querySelectorAll("li"), (item) => item.querySelector("span")?.textContent ?? undefined);
      expect(words()).toEqual(["Done", "Now", "Next"]);

      // Until #5 has come the page still shows the latest, and says so.
      slideTo(5);
      expect(chip()).toBe("Showing the latest");
      expect(words()).toEqual(["Done", "Now", "Next"]);
      await waitFor(() => { expect(asked).toHaveLength(1); });
      await asked[0]?.land();
      expect(await screen.findByText("Drinks as at #5")).toBeTruthy();
      expect(words()).toEqual(["At #5"]);
      expect(screen.getByRole("heading", { name: "Now · Dinner" })).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Return to live" }));
      expect(words()).toEqual(["Done", "Now", "Next"]);
    });

    it("acknowledges while looking back", async () => {
      mocks.getReplay.mockResolvedValue(replayAt(5));
      mocks.acknowledge.mockResolvedValue(acknowledgementOf(BLOCKED));
      await openEvening();
      slideTo(5);
      expect(await screen.findByText("Drinks as at #5")).toBeTruthy();

      const waiting = screen.getByRole("region", { name: "Waiting for acknowledgement" });
      fireEvent.click(within(waiting).getByRole("button", { name: "Acknowledge" }));
      expect(mocks.acknowledge).toHaveBeenCalledWith(MISSION_ID, expect.objectContaining({ eventId: BLOCKED.id }));
      await waitFor(() => { expect(screen.queryByRole("region", { name: "Waiting for acknowledgement" })).toBeNull(); });
      expect(screen.getByText("Drinks as at #5")).toBeTruthy();
      expect(chip()).toBe("Replay · #5");
    });

    it("keeps a half-written incident", async () => {
      mocks.getReplay.mockResolvedValue(replayAt(5));
      await openEvening();
      fireEvent.change(screen.getByLabelText("Incident title"), { target: { value: "Glass on the dance floor" } });
      fireEvent.change(screen.getByLabelText("Incident detail"), { target: { value: "By the band." } });

      slideTo(5);
      expect(await screen.findByText("Drinks as at #5")).toBeTruthy();
      expect(screen.queryByLabelText("Incident title")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Return to live" }));
      expect(await screen.findByLabelText("Incident title")).toHaveProperty("value", "Glass on the dance floor");
      expect(screen.getByLabelText("Incident detail")).toHaveProperty("value", "By the band.");
    });

    it("returns to live, with the focus on History", async () => {
      holdReplays();
      await openEvening();
      expect(screen.queryByRole("button", { name: /^Return to/u })).toBeNull();
      slideTo(5);
      const back = screen.getByRole("button", { name: "Return to live" });
      back.focus();
      fireEvent.click(back);
      expect(screen.getByText("Live now")).toBeTruthy();
      expect(screen.getByRole("slider")).toHaveProperty("value", "14");
      expect(screen.queryByRole("button", { name: /^Return to/u })).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "History" }));
    });

    it("returns to the end of a finished mission, and offers no return where it is already", async () => {
      holdReplays();
      await openEvening({ ...dinner, mission: { ...dinner.mission, status: "completed", completedAt: NOW } });
      expect(chip()).toBe("Complete");
      expect(screen.queryByRole("button", { name: /^Return to/u })).toBeNull();
      slideTo(5);
      const back = screen.getByRole("button", { name: "Return to the end" });
      back.focus();
      fireEvent.click(back);
      expect(chip()).toBe("Complete");
      expect(screen.queryByRole("button", { name: /^Return to/u })).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "History" }));
    });

    it("lets the old replay go when another mission is live", async () => {
      fakeClock();
      mocks.getReplay.mockResolvedValue(replayAt(5));
      await openEvening();
      slideTo(5);
      expect(await screen.findByText("Drinks as at #5")).toBeTruthy();

      const other = "00000000-0000-4000-8000-000000000204";
      const history = held<EventMissionTimeline>();
      mocks.getTimeline.mockReturnValue(history.promise);
      mocks.getMission.mockImplementation(() => Promise.resolve({
        ...board, mission: { ...board.mission, id: other }, phases: [{ ...phaseAt(0, "Ceilidh", "active"), missionId: other }], latestSequence: 6,
      }));
      await later(5_000);
      expect(screen.getByText("Live now")).toBeTruthy();
      expect(screen.getByRole("heading", { name: "Now · Ceilidh" })).toBeTruthy();
      expect(screen.queryByText("Drinks as at #5")).toBeNull();
      expect(screen.getByRole("slider")).toHaveProperty("value", "6");
      expect(figure()).toBe("#6");
      // Nothing of the evening before stands under it while its own history is read.
      expect(newest()).toBeUndefined();
      expect(screen.queryByRole("region", { name: "Waiting for acknowledgement" })).toBeNull();

      history.release({ missionId: other, events: [{ ...missionStartedEvent, missionId: other }], latestSequence: 6, hasMore: false });
      await later(0);
      expect(newest()).toBe("#1");
    });

    it("does not carry the question about one mission over to another", async () => {
      fakeClock();
      mocks.transitionStatus.mockRejectedValueOnce(new ApiError(503, "Service unavailable", "UNAVAILABLE"));
      await openEvening();
      fireEvent.click(screen.getByRole("button", { name: "Finish the day" }));
      fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Finish the day" }));
      expect(await screen.findByText(/^The running order is still live\./u)).toBeTruthy();
      expect(screen.getByText("Finish the day?")).toBeTruthy();
      mocks.getMission.mockImplementation(() => Promise.resolve({
        ...board, mission: { ...board.mission, id: "00000000-0000-4000-8000-000000000204" },
      }));
      await later(5_000);
      expect(screen.queryByText("Finish the day?")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Finish the day" }));
      expect(screen.getByText("Finish the day?")).toBeTruthy();
      expect(screen.queryByText(/^The running order is still live\./u)).toBeNull();
    });
  });

  describe("the number in the history", () => {
    afterEach(() => { vi.useRealTimers(); });

    it("reads a point once however often the board is read", async () => {
      fakeClock();
      const asked = holdReplays();
      await openEvening();
      slideTo(5);
      await pastTheWait();
      expect(asked.map((one) => one.sequence)).toEqual([5]);

      const reads = mocks.getMission.mock.calls.length;
      for (let poll = 1; poll <= 3; poll += 1) {
        await later(5_000);
        await pastTheWait();
        expect(mocks.getMission).toHaveBeenCalledTimes(reads + poll);
      }
      expect(asked).toHaveLength(1);
      expect(asked[0]?.signal?.aborted).toBe(false);

      await asked[0]?.land();
      expect(screen.getByText("Drinks as at #5")).toBeTruthy();
      await later(5_000);
      await pastTheWait();
      expect(asked).toHaveLength(1);
      expect(screen.getByText("Drinks as at #5")).toBeTruthy();
    });

    it("never puts a new number over an old state", async () => {
      const asked = holdReplays();
      await openEvening();
      const history = screen.getByRole("region", { name: "History" });
      const onThePage = (): unknown => ({
        chip: chip(), figure: figure(), newest: newest(), phase: screen.getByText(/^Drinks as at/u).textContent,
      });
      const first = { chip: "Replay · #1", figure: "#1", newest: "#1", phase: "Drinks as at #1" };

      expect(screen.getByText("Fire door propped open")).toBeTruthy();
      slideTo(1);
      await waitFor(() => { expect(asked).toHaveLength(1); });
      await asked[0]?.land();
      expect(onThePage()).toEqual(first);
      // Nor what is open now over a moment when it had not happened yet.
      expect(screen.queryByText("Fire door propped open")).toBeNull();

      slideTo(2);
      const line = within(history).getByRole("status");
      expect(line.textContent).toBe("Opening #2…");
      // Below the button, which stays where the finger is.
      expect(screen.getByRole("button", { name: "Return to live" }).compareDocumentPosition(line)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(screen.getByLabelText("Replay through sequence 2")).toHaveProperty("value", "2");
      expect(onThePage()).toEqual(first);
      await waitFor(() => { expect(asked).toHaveLength(2); });
      expect(onThePage()).toEqual(first);

      await asked[1]?.fail();
      expect(within(history).getByRole("alert").textContent).toBe("#2 did not load, so this is still #1.");
      expect(within(history).queryByRole("status")).toBeNull();
      expect(onThePage()).toEqual(first);

      const again = within(history).getByRole("button", { name: "Try again" });
      again.focus();
      fireEvent.click(again);
      expect(within(history).queryByRole("alert")).toBeNull();
      expect(within(history).getByRole("status").textContent).toBe("Opening #2…");
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "History" }));
      await waitFor(() => { expect(asked).toHaveLength(3); });
      expect(asked[2]?.sequence).toBe(2);
      await asked[2]?.land();
      expect(onThePage()).toEqual({ chip: "Replay · #2", figure: "#2", newest: "#2", phase: "Drinks as at #2" });
      expect(within(history).queryByRole("status")).toBeNull();
    });

    it("says that it still shows the latest when the first point does not load", async () => {
      const asked = holdReplays();
      await openEvening();
      const history = screen.getByRole("region", { name: "History" });
      slideTo(5);
      expect([chip(), figure(), newest()]).toEqual(["Showing the latest", "#14", "#14"]);
      await waitFor(() => { expect(asked).toHaveLength(1); });
      await asked[0]?.fail();
      expect(within(history).getByRole("alert").textContent).toBe("#5 did not load, so this is still the latest.");
      expect([chip(), figure(), newest()]).toEqual(["Showing the latest", "#14", "#14"]);
    });

    it("lets a failure go with the next move, and with the return", async () => {
      const asked = holdReplays();
      await openEvening();
      const history = screen.getByRole("region", { name: "History" });
      const failNext = async (sequence: number, count: number): Promise<void> => {
        slideTo(sequence);
        // Before any answer: what is said is about this point, not the last one.
        expect(within(history).queryByRole("alert")).toBeNull();
        expect(within(history).getByRole("status").textContent).toBe(`Opening #${String(sequence)}…`);
        await waitFor(() => { expect(asked).toHaveLength(count); });
        await asked[count - 1]?.fail();
        expect(within(history).getByRole("alert").textContent).toContain(`#${String(sequence)} did not load`);
      };
      await failNext(5, 1);
      await failNext(6, 2);
      fireEvent.click(within(history).getByRole("button", { name: "Return to live" }));
      expect(within(history).queryByRole("alert")).toBeNull();
      await failNext(6, 3);
    });

    it("asks for the point where the slider rests, and for none that it passes", async () => {
      const asked = holdReplays();
      await openEvening();
      for (const passed of [12, 9, 5]) {
        slideTo(passed);
        await act(async () => { await new Promise((done) => { setTimeout(done, 5); }); });
      }
      expect(asked).toHaveLength(0);
      await pastTheWait();
      expect(asked.map((one) => one.sequence)).toEqual([5]);
    });

    it("asks nothing for the point that is already on the page", async () => {
      const asked = holdReplays();
      await openEvening();
      slideTo(5);
      await waitFor(() => { expect(asked).toHaveLength(1); });
      await asked[0]?.land();
      slideTo(7);
      slideTo(5);
      expect(screen.queryByText(/^Opening/u)).toBeNull();
      await pastTheWait();
      expect(asked).toHaveLength(1);
      expect(chip()).toBe("Replay · #5");

      // Back at the end it is let go: the next look back starts from the latest.
      fireEvent.click(screen.getByRole("button", { name: "Return to live" }));
      slideTo(7);
      expect([chip(), figure()]).toEqual(["Showing the latest", "#14"]);
    });

    it("drops an answer that comes after the slider has moved on", async () => {
      const asked = holdReplays();
      await openEvening();
      slideTo(5);
      await waitFor(() => { expect(asked).toHaveLength(1); });
      slideTo(7);
      expect(asked[0]?.signal?.aborted).toBe(true);
      await asked[0]?.land();
      expect(chip()).toBe("Showing the latest");
      await waitFor(() => { expect(asked).toHaveLength(2); });
      await asked[1]?.land();
      expect(chip()).toBe("Replay · #7");
    });
  });

  describe("when nobody looks, and when the evening is over", () => {
    let visibility: DocumentVisibilityState = "visible";
    let seen: { readonly mockRestore: () => void } | null = null;
    beforeEach(() => {
      fakeClock();
      visibility = "visible";
      seen = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    });
    afterEach(() => {
      seen?.mockRestore();
      vi.useRealTimers();
    });

    /** The tab is left, or looked at again. No time passes with it. */
    const turn = async (to: DocumentVisibilityState): Promise<void> => {
      visibility = to;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await new Promise((done) => { setTimeout(done, 0); });
      });
    };
    const reads = (): number => mocks.getMission.mock.calls.length;
    const heartbeats = (): number => mocks.heartbeat.mock.calls.length;
    const sentence = (): string => document.querySelector(".mission-behind")?.textContent ?? "";

    it("asks nothing while hidden, and at once when it is seen", async () => {
      await openEvening();
      const before = [reads(), heartbeats()] as const;
      await turn("hidden");
      await later(60_000);
      expect([reads(), heartbeats()]).toEqual(before);

      await turn("visible");
      expect([reads(), heartbeats()]).toEqual([before[0] + 1, before[1] + 1]);
      // And it goes on from there.
      await later(5_000);
      expect(reads()).toBe(before[0] + 2);
    });

    it("says from when the page is until the first read after a long absence lands", async () => {
      await openEvening();
      await turn("hidden");
      await later(600_000);
      const asked = holdBoards();
      await turn("visible");
      expect(asked).toHaveLength(1);
      expect(chip()).toBe("As at 18:20:00");
      expect(document.querySelector(".mission-live-state")?.getAttribute("data-live")).toBe("false");
      expect(sentence()).toBe("");
      await later(10_000);
      expect([chip(), sentence()]).toEqual(["As at 18:20:00", ""]);

      await asked[0]?.land();
      expect([chip(), sentence()]).toEqual(["Live now", ""]);
    });

    it.each([
      ["fails", async (asked: readonly AskedBoard[]): Promise<void> => { await asked[0]?.fail(); }],
      ["is not answered within fifteen seconds", async (): Promise<void> => { await later(20_000); }],
    ])("says that it could not be read again when the first read after a long absence %s", async (_how, goWrong) => {
      await openEvening();
      await turn("hidden");
      await later(600_000);
      const asked = holdBoards();
      await turn("visible");
      expect(sentence()).toBe("");
      await goWrong(asked);
      expect(chip()).toBe("As at 18:20:00");
      expect(sentence()).toBe("The live running order could not be read again, so this is how it stood at 18:20:00. It keeps trying.");
    });

    it("says it on the venue's clock", async () => {
      mocks.getVenue.mockResolvedValue({ ...HALL, timezone: "Asia/Tokyo" });
      await openEvening();
      await turn("hidden");
      await later(600_000);
      holdBoards();
      await turn("visible");
      expect(chip()).toBe("As at 02:20:00");
    });

    it("goes on saying Live now after a short absence", async () => {
      await openEvening();
      await turn("hidden");
      await later(12_000);
      const asked = holdBoards();
      await turn("visible");
      expect(asked).toHaveLength(1);
      expect([chip(), sentence()]).toEqual(["Live now", ""]);
      await asked[0]?.land();
      expect([chip(), sentence()]).toEqual(["Live now", ""]);
    });

    it("counts the start of a mission as a reading", async () => {
      mocks.getMission.mockRejectedValue(new ApiError(404, "Mission not found", "NOT_FOUND"));
      mocks.startMission.mockResolvedValue(board);
      render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);
      const start = await screen.findByRole("button", { name: /start the running order/iu });
      await later(600_000);
      fireEvent.click(start);
      expect(await screen.findByText("Live now")).toBeTruthy();
      await turn("hidden");
      await later(4_000);
      holdBoards();
      await turn("visible");
      expect(chip()).toBe("Live now");
    });

    it("gives up a read that was under way when the page was hidden", async () => {
      await openEvening();
      const asked = holdBoards();
      await later(5_000);
      expect(asked).toHaveLength(1);
      await turn("hidden");
      await later(600_000);
      expect(asked).toHaveLength(1);
      await turn("visible");
      expect(asked.map((one) => one.signal?.aborted)).toEqual([true, false]);
      expect([chip(), sentence()]).toEqual(["As at 18:20:00", ""]);
      await asked[1]?.land();
      expect(chip()).toBe("Live now");
    });

    it("asks again for a point of the history that was on its way when the page was hidden", async () => {
      const asked = holdReplays();
      await openEvening();
      slideTo(5);
      await pastTheWait();
      expect(asked).toHaveLength(1);
      await turn("hidden");
      await later(600_000);
      await turn("visible");
      await pastTheWait();
      expect(asked.map((one) => [one.sequence, one.signal?.aborted])).toEqual([[5, true], [5, false]]);
      await asked[1]?.land();
      expect(chip()).toBe("Replay · #5");

      // One that is on the page is not asked for again.
      await turn("hidden");
      await turn("visible");
      await pastTheWait();
      expect(asked).toHaveLength(2);
    });

    it("says nothing of a read that died while the page was hidden", async () => {
      await openEvening();
      const asked = holdBoards();
      await later(5_000);
      await turn("hidden");
      await asked[0]?.fail();
      await turn("visible");
      expect(asked).toHaveLength(2);
      expect([chip(), sentence()]).toEqual(["Live now", ""]);
    });

    it("gives up the read after a write too, and lets its failure say nothing", async () => {
      await openEvening();
      const asked = holdBoards();
      mocks.acknowledge.mockResolvedValue(acknowledgementOf(BLOCKED));
      fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
      await later(0);
      expect(asked).toHaveLength(1);
      await turn("hidden");
      await later(4_000);
      await turn("visible");
      expect(asked.map((one) => one.signal?.aborted)).toEqual([true, false]);
      expect([chip(), sentence()]).toEqual(["Live now", ""]);
    });

    it("asks nothing for a write that lands while the page is hidden", async () => {
      await openEvening();
      const write = held<EventMissionAcknowledgement>();
      mocks.acknowledge.mockReturnValue(write.promise);
      fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
      await turn("hidden");
      const before = reads();
      write.release(acknowledgementOf(BLOCKED));
      await later(0);
      expect(screen.queryByRole("region", { name: "Waiting for acknowledgement" })).toBeNull();
      expect(reads()).toBe(before);
      await turn("visible");
      expect(reads()).toBe(before + 1);
    });

    it("has its first patience back when it is seen again", async () => {
      await openEvening();
      const asked = holdBoards();
      // The first is given up after fifteen seconds; the second may take thirty.
      await later(20_000);
      expect(asked.map((one) => one.signal?.aborted)).toEqual([true, false]);
      await turn("hidden");
      await later(60_000);
      await turn("visible");
      expect(asked.map((one) => one.signal?.aborted)).toEqual([true, true, false]);
      await later(20_000);
      expect(asked.map((one) => one.signal?.aborted)).toEqual([true, true, true, false]);
    });

    it("asks once a minute after the end, and sends no heartbeat", async () => {
      await openEvening();
      const ended = { ...dinner.mission, status: "completed", completedAt: NOW } as const;
      const ending = recorded(15, { kind: "mission_status_changed", fromStatus: "live", mission: ended, reason: null });
      mocks.getMission.mockImplementation(() => Promise.resolve({ ...dinner, mission: ended, latestSequence: 15 }));
      // The last lines of the history come after the board that says it is over.
      const last = held<EventMissionTimeline>();
      const signals: AbortSignal[] = [];
      mocks.getTimeline.mockImplementation((_mission: string, _after: number, _limit: number, signal: AbortSignal) => new Promise<EventMissionTimeline>((resolve, reject) => {
        signals.push(signal);
        signal.addEventListener("abort", () => { reject(new DOMException("The read was given up.", "AbortError")); });
        void last.promise.then(resolve);
      }));
      await later(5_000);
      expect(chip()).toBe("Complete");
      expect(signals.map((signal) => signal.aborted)).toEqual([false]);
      last.release({ ...timeline, events: [ending], latestSequence: 15 });
      await later(0);
      expect(newest()).toBe("#15");
      // The operator leaves the presence list as somebody who closes the page does.
      expect(mocks.deletePresence).toHaveBeenCalledTimes(1);
      expect(mocks.deletePresence).toHaveBeenCalledWith(expect.stringContaining(`/event-missions/${MISSION_ID}/presence/`));

      const [read, beaten] = [reads(), heartbeats()];
      await later(55_000);
      expect(reads()).toBe(read);
      await later(5_000);
      expect(reads()).toBe(read + 1);
      expect(sentence()).toBe("");

      // A read that fails is asked again as in the evening itself.
      mocks.getMission.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
      await later(60_000);
      expect(reads()).toBe(read + 2);
      expect(sentence()).toContain("It keeps trying.");
      await later(5_000);
      expect(reads()).toBe(read + 3);
      mocks.getMission.mockImplementation(() => Promise.resolve({ ...dinner, mission: ended, latestSequence: 15 }));
      await later(5_000);
      expect(reads()).toBe(read + 4);
      expect(sentence()).toBe("");
      await later(55_000);
      expect(reads()).toBe(read + 4);

      // Seen again it is read at once, and still sends no heartbeat.
      await turn("hidden");
      await turn("visible");
      expect(reads()).toBe(read + 5);
      expect(heartbeats()).toBe(beaten);
    });

    it("rests in the same way when the event was called off", async () => {
      await openEvening({ ...dinner, mission: { ...dinner.mission, status: "cancelled", cancelledAt: NOW } });
      expect(chip()).toBe("Cancelled");
      const read = reads();
      await later(55_000);
      expect(reads()).toBe(read);
      await later(5_000);
      expect(reads()).toBe(read + 1);
      expect(heartbeats()).toBe(0);
    });

    it("asks again after five seconds when the history of a finished mission did not load with it", async () => {
      const ended: EventMissionBoard = { ...dinner, mission: { ...dinner.mission, status: "completed", completedAt: NOW } };
      mocks.getMission.mockImplementation(() => Promise.resolve({ ...ended }));
      mocks.getTimeline.mockRejectedValueOnce(new ApiError(503, "Service unavailable", "UNAVAILABLE"));
      render(<EventMissionControl eventId={EVENT_ID} handoffPackId={PACK_ID} />);
      expect(await screen.findByText("The live running order could not be loaded")).toBeTruthy();
      await later(5_000);
      expect(chip()).toBe("Complete");
    });
  });
});

