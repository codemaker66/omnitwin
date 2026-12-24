import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { useEffect, type ReactElement } from "react";
import {
  CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
  type CanonicalLayoutSnapshotV0,
  type EventPhaseGraph,
} from "@omnitwin/types";
import type {
  FreezePhaseLayoutSnapshotResponse,
  RoomLayoutTimelineFrame,
  RoomLayoutTimelineKeyframe,
  RoomLayoutTimelineQuery,
  RoomLayoutTimelineResponse,
  RoomLayoutTimelineScope,
} from "../../../../api/room-layout-timeline.js";
import { isLayoutTimelineMutationLocked } from "../../../../lib/layout-timeline-preview-lock.js";
import { ApiError } from "../../../../api/client.js";

vi.mock("../../../../api/room-layout-timeline.js", () => ({
  getRoomLayoutTimeline: vi.fn(),
  freezePhaseLayoutSnapshot: vi.fn(),
}));
vi.mock("../../../../api/events.js", () => ({ getEventPhaseGraph: vi.fn() }));

const timelineApi = vi.mocked(await import("../../../../api/room-layout-timeline.js"));
const eventsApi = vi.mocked(await import("../../../../api/events.js"));
const { CockpitBottom } = await import("../CockpitBottom.js");
const {
  isValidTimelineDeepLinkDate,
  MAX_MOUNTED_TIMELINE_THUMBNAILS,
  shouldMountTimelineThumbnail,
  timelinePhaseDensityClass,
} = await import("../RoomLayoutTimelineDock.js");
const { isRoundTimelineCollision } = await import("../LayoutPlanThumbnail.js");
const { timelineCaptureEndpointReuse } = await import("../../TimelinePreviewFurniture.js");
const { timelineScopedRequestRange } = await import("../../../../lib/room-layout-timeline-ui.js");
const { useCockpitStore } = await import("../../../../stores/cockpit-store.js");
const { useEditorStore } = await import("../../../../stores/editor-store.js");
const { useAuthStore } = await import("../../../../stores/auth-store.js");
const {
  exitLayoutTimelinePreview,
  useLayoutTimelinePreviewStore,
} = await import("../../../../stores/layout-timeline-preview-store.js");
const { useChromePresenceStore } = await import("../../../../stores/chrome-presence-store.js");
const { ChromeSpine } = await import("../ChromeFold.js");
const { crestFocusIsQuiet } = await import("../CrestLabel.js");

const VENUE_ID = CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.venueId;
const SPACE_ID = CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.spaceId;
const EVENT_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_EVENT_ID = "15151515-1515-4515-8516-151515151515";
const ARRIVAL_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const FLIP_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DINNER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PARTY_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const LEADING_ID = "13131313-1313-4313-8313-131313131313";
const TRAILING_ID = "14141414-1414-4414-8414-141414141414";
/** A phase no answer here holds: removed from its event, or another room's. */
const GONE_ID = "16161616-1616-4616-8616-161616161616";
const PHASE_NOT_HERE = "This phase is not in this room's timeline for this day.";
const START = "2026-07-18T16:00:00.000Z";

function snapshotWith(offsetX: number, guests: number): CanonicalLayoutSnapshotV0 {
  return {
    ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
    guestCount: guests,
    eventMetadata: {
      ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.eventMetadata,
      guestCount: guests,
    },
    objects: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.objects.map((object) => ({
      ...object,
      position: { ...object.position, x: object.position.x + offsetX },
    })),
  };
}

function available(
  snapshot: CanonicalLayoutSnapshotV0,
  snapshotId: string,
): RoomLayoutTimelineKeyframe {
  return {
    state: "available",
    snapshotId,
    snapshotStatus: "frozen",
    canonicalSnapshotId: "88888888-8888-4888-8888-888888888888",
    proofDigest: "b".repeat(64),
    frozenBy: "99999999-9999-4999-8999-999999999999",
    supersedesSnapshotId: null,
    createdAt: "2026-07-17T10:00:00.000Z",
    frozenAt: "2026-07-17T10:05:00.000Z",
    objectCount: snapshot.objects.length,
    guestCount: snapshot.guestCount,
    payload: snapshot,
  };
}

function frame(
  id: string,
  phaseName: string,
  startHour: number,
  keyframe: RoomLayoutTimelineKeyframe,
  kind: "phase" | "room_flip" = "phase",
): RoomLayoutTimelineFrame {
  const startsAt = new Date(Date.parse(START) + startHour * 3_600_000);
  const payload = keyframe.state === "available" ? keyframe.payload : null;
  const chairCount = payload?.objects.filter((object) => object.assetDefinition.category === "chair").length ?? 0;
  const tableSeats = payload?.objects
    .filter((object) => object.assetDefinition.category === "table")
    .reduce((sum, object) => sum + (object.assetDefinition.seatCount ?? 0), 0) ?? 0;
  return {
    id,
    kind,
    eventId: EVENT_ID,
    eventName: "Elaine & James",
    eventType: "wedding",
    eventStatus: "in_planning",
    eventGuestCount: 120,
    phaseId: id,
    phaseName,
    templateKey: kind === "room_flip" ? "room-flip" : null,
    sortOrder: startHour,
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 90 * 60_000).toISOString(),
    guestCount: 120,
    opsTasksCount: 0,
    reviewGatesCount: 0,
    densityStatus: "not_checked",
    densityLabel: "Density not checked",
    staffConflictsStatus: "not_checked",
    staffConflictsLabel: "Staff conflicts not checked",
    figures: {
      guests: {
        value: keyframe.state === "available" ? keyframe.payload.guestCount : 120,
        source: keyframe.state === "available" ? "frozen_snapshot" : "phase",
      },
      seatedCapacity: keyframe.state === "available" ? {
        state: "available",
        value: chairCount > 0 ? chairCount : tableSeats,
        source: "frozen_snapshot",
        basis: chairCount > 0 ? "chair_objects" : "table_seat_counts",
      } : {
        state: "unavailable",
        reason: "no_valid_frozen_keyframe",
      },
      staffing: {
        state: "not_checked",
        value: null,
        source: "phase_staff_conflicts",
        staffConflictsStatus: "not_checked",
        staffConflictsLabel: "Staff conflicts not checked",
      },
      revenue: keyframe.state === "available" ? {
        state: "available",
        source: "planning_scenario",
        scenario: {
          id: "34343434-3434-4434-8434-343434343434",
          name: "Wedding planning scenario",
          status: "active",
          scenarioKind: "layout_based",
          currency: "GBP",
          plannedGuestCount: keyframe.payload.guestCount,
          estimatedRevenueMinor: 2_875_000,
          comfortStatus: "not_checked",
          reviewGateCount: 0,
          updatedAt: "2026-07-17T10:00:00.000Z",
        },
        disclosure: "Planning scenario estimate; not a quote or approval.",
      } : {
        state: "unavailable",
        reason: "no_valid_frozen_keyframe",
      },
    },
    keyframe,
  };
}

const arrival = frame(
  ARRIVAL_ID,
  "Guest arrival",
  0,
  available(snapshotWith(0, 100), "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"),
);
const roomFlip = frame(FLIP_ID, "Room flip", 2, {
  state: "missing",
  reason: "room_flip_gap",
  message: "Operational room flip between saved phase layouts.",
}, "room_flip");
const dinner = frame(
  DINNER_ID,
  "Dinner service",
  4,
  available(snapshotWith(2, 120), "ffffffff-ffff-4fff-8fff-ffffffffffff"),
);
const party = frame(
  PARTY_ID,
  "Evening party",
  6,
  available(snapshotWith(4, 150), "12121212-1212-4212-8212-121212121212"),
);

function response(
  frames: readonly RoomLayoutTimelineFrame[],
  scope: RoomLayoutTimelineScope = "day",
  anchorDate = "2026-07-18",
  venueId = VENUE_ID,
  spaceId = SPACE_ID,
): RoomLayoutTimelineResponse {
  const exactRange = timelineScopedRequestRange(scope, anchorDate, "Europe/London");
  if (exactRange === null) throw new Error("Test timeline range is invalid.");
  const { from, to } = exactRange;
  return {
    venueId,
    spaceId,
    timeZone: "Europe/London",
    from,
    to,
    range: { scope, anchorDate, from, to },
    frames: [...frames],
  };
}

function responseForQuery(
  query: RoomLayoutTimelineQuery,
  frames: readonly RoomLayoutTimelineFrame[],
): RoomLayoutTimelineResponse {
  if ("scope" in query) {
    return response(frames, query.scope, query.anchorDate, query.venueId, query.spaceId);
  }
  return {
    ...response(frames, "day", "2026-07-18", query.venueId, query.spaceId),
    from: query.from,
    to: query.to,
    range: { scope: "custom", anchorDate: null, from: query.from, to: query.to },
  };
}

function responseForQueryInZone(
  query: RoomLayoutTimelineQuery,
  frames: readonly RoomLayoutTimelineFrame[],
  timeZone: string,
): RoomLayoutTimelineResponse {
  if (!("scope" in query)) return responseForQuery(query, frames);
  const exactRange = timelineScopedRequestRange(query.scope, query.anchorDate, timeZone);
  if (exactRange === null) throw new Error("Test timeline range is invalid.");
  return {
    ...responseForQuery(query, frames),
    timeZone,
    from: exactRange.from,
    to: exactRange.to,
    range: {
      scope: query.scope,
      anchorDate: query.anchorDate,
      from: exactRange.from,
      to: exactRange.to,
    },
  };
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
} {
  let resolvePromise: ((value: T) => void) | undefined;
  let rejectPromise: ((reason: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject; });
  return {
    promise,
    resolve: (value) => { resolvePromise?.(value); },
    reject: (reason) => { rejectPromise?.(reason); },
  };
}

function freezeResult(phaseId: string): FreezePhaseLayoutSnapshotResponse {
  return {
    outcome: "created",
    eventId: EVENT_ID,
    phaseId,
    configurationId: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.configurationId,
    snapshotId: "45454545-4545-4545-8545-454545454545",
    canonicalSnapshotId: "88888888-8888-4888-8888-888888888888",
    snapshotHash: "a".repeat(64),
    proofDigest: "b".repeat(64),
    frozenBy: "99999999-9999-4999-8999-999999999999",
    status: "frozen",
    coordinateSpace: "real_m_v1",
    objectCount: 1,
    guestCount: 120,
    createdAt: "2026-07-18T12:00:00.000Z",
    frozenAt: "2026-07-18T12:00:00.000Z",
    supersedesSnapshotId: null,
  };
}

function linkedEventGraph(
  startsAt: string,
  phaseIds: readonly string[] = [ARRIVAL_ID, DINNER_ID, PARTY_ID],
): EventPhaseGraph {
  return {
    event: {
      id: EVENT_ID,
      venueId: VENUE_ID,
      createdBy: null,
      name: "Elaine & James",
      eventType: "wedding",
      status: "in_planning",
      startsAt,
      endsAt: null,
      guestCount: 120,
      clientName: null,
      notes: null,
      createdAt: startsAt,
      updatedAt: startsAt,
    },
    phases: phaseIds.map((phaseId, index) => ({
      id: phaseId,
      eventId: EVENT_ID,
      spaceId: SPACE_ID,
      templateKey: "arrival",
      name: phaseId === DINNER_ID ? "Dinner service" : phaseId === PARTY_ID ? "Evening party" : "Guest arrival",
      sortOrder: index,
      startsAt,
      durationMinutes: 90,
      guestCount: 120,
      opsTasksCount: 0,
      reviewGatesCount: 0,
      densityStatus: "not_checked",
      densityLabel: "Density not checked",
      staffConflictsStatus: "not_checked",
      staffConflictsLabel: "Staff conflicts not checked",
      notes: null,
      createdAt: startsAt,
      updatedAt: startsAt,
    })),
    scenarios: [],
    layoutVariants: [],
    configurationLinks: [],
    phaseLayoutSnapshots: [],
  };
}

function BackButton(): ReactElement {
  const navigate = useNavigate();
  return <button type="button" onClick={() => { void navigate(-1); }}>Back</button>;
}

function ClearTimelineDateButton(): ReactElement {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <button
      type="button"
      onClick={() => {
        const next = new URLSearchParams(location.search);
        next.delete("timelineDate");
        void navigate(`${location.pathname}?${next.toString()}`);
      }}
    >
      Clear timeline date
    </button>
  );
}

// The browser's zone is the machine's unless pinned. A case about a browser in
// a given zone pins it, so it reads the same on any machine (restored after
// each test).
function pinBrowserTimeZone(timeZone: string): void {
  const browserOptions = new Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ ...browserOptions, timeZone });
}

function LocationSearch(): ReactElement {
  return <output data-testid="location-search">{useLocation().search}</output>;
}

function renderBottom(
  // Most cases exercise a historical preview session. Ordinary planner entry
  // is tested separately with no phase request below.
  url = `/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`,
  history?: readonly string[],
) {
  const entries = history ?? [url];
  return render(
    <MemoryRouter initialEntries={[...entries]} initialIndex={entries.length - 1}>
      <CockpitBottom />
      {history === undefined ? null : <><BackButton /><ClearTimelineDateButton /><LocationSearch /></>}
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useLayoutTimelinePreviewStore.getState().clear();
  useCockpitStore.getState().reset();
  useEditorStore.setState({
    venueId: VENUE_ID,
    spaceId: SPACE_ID,
    configId: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.configurationId,
    isDirty: false,
    isPublicPreview: false,
  });
  useAuthStore.getState().setUser({ id: "initial-staff", email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE_ID, name: "Staff" });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ venueId: null, spaceId: null, configId: null });
  useAuthStore.getState().logout();
});

describe("CockpitBottom room layout timeline", () => {
  it.each(["checking", "signed out", "unknown role"])("does not request the internal timeline while %s", (state) => {
    if (state === "checking") useAuthStore.getState().setLoading(true);
    else if (state === "signed out") useAuthStore.getState().logout();
    else useAuthStore.getState().setUser({ id: "unknown", role: "caterer", platformRole: "none", venueId: VENUE_ID, name: "Unknown", email: "unknown@example.test" });
    renderBottom();
    expect(timelineApi.getRoomLayoutTimeline).not.toHaveBeenCalled();
    expect(eventsApi.getEventPhaseGraph).not.toHaveBeenCalled();
    expect(screen.queryByText("Opening the room's timeline…")).toBeNull();
  });

  // With no date in the URL the dock opens on the venue's operational day,
  // which starts at 04:00 in the venue's zone. A browser in UTC first anchors
  // in its own zone, so from 03:00 to 04:00 UTC in British summer time it
  // opens on the day before and then moves to the venue's day: the phases
  // arrive one fetch later. The clock is pinned on both sides of that hour.
  it.each([
    "2026-09-27T02:30:00.000Z",
    "2026-09-27T03:30:00.000Z",
  ])("keeps an ordinary room planner editable when frozen history loads (at %s)", async (now) => {
    pinBrowserTimeZone("UTC");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(now));
    try {
      useCockpitStore.getState().selectPhase("saved-plan-phase");
      const savedObjects = useEditorStore.getState().objects;
      const savedConfigId = useEditorStore.getState().configId;
      timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
        Promise.resolve(responseForQuery(query, [arrival, roomFlip, dinner])),
      );
      renderBottom("/plan/cfg-1?space=grand-hall");

      await screen.findByRole("slider", { name: /scrub room layout/i });
      const arrivalCards = await screen.findAllByRole("button", { name: /Guest arrival.*Frozen layout/i });
      expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
      expect(isLayoutTimelineMutationLocked()).toBe(false);
      expect(useEditorStore.getState().objects).toBe(savedObjects);
      expect(useEditorStore.getState().configId).toBe(savedConfigId);
      expect(useCockpitStore.getState().selectedPhaseId).toBe("saved-plan-phase");
      expect(screen.queryByRole("button", { name: "Exit preview" })).toBeNull();

      // The timeline remains usable: a deliberate historical selection locks
      // editing before displaying any frozen furniture.
      fireEvent.click(arrivalCards[0] ?? document.body);
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(ARRIVAL_ID);
      expect(isLayoutTimelineMutationLocked()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never shows the browser's day while the venue's day is on its way", async () => {
    // 03:30 UTC is 04:30 in Glasgow: the browser's operational day is the 26th,
    // the venue's the 27th. The browser's answers at once; the venue's never
    // does here, so anything shown is the wrong day's.
    pinBrowserTimeZone("UTC");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-27T03:30:00.000Z"));
    const shownPhases: string[] = [];
    const collect = (records: readonly MutationRecord[]): void => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          const text = node.textContent ?? "";
          if (/Guest arrival|Dinner service/u.test(text)) shownPhases.push(text);
        }
      }
    };
    const observer = new MutationObserver(collect);
    try {
      timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
        "anchorDate" in query && query.anchorDate === "2026-09-27"
          ? new Promise<never>(() => undefined)
          : Promise.resolve(responseForQuery(query, [arrival, roomFlip, dinner])),
      );
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      renderBottom("/plan/cfg-1?space=grand-hall");

      await waitFor(() => { expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(2); });
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => "anchorDate" in query ? query.anchorDate : null))
        .toEqual(["2026-09-26", "2026-09-27"]);
      expect(screen.getByText("Opening the room's timeline…")).toBeDefined();
      collect(observer.takeRecords());
      expect(shownPhases).toEqual([]);
    } finally {
      observer.disconnect();
      vi.useRealTimers();
    }
  });

  it.each(["UTC", "America/New_York"])("settles once on a linked event's day in the venue's zone (browser in %s)", async (browserZone) => {
    // The event's first phase is at 03:30 UTC on the 27th: 04:30 in Glasgow,
    // the venue's 27th, and the 26th for a browser in UTC or New York. Here
    // today's answer names the venue's zone before the event arrives, and the
    // dock moves once to the venue's day. It never goes back to the browser's
    // zone while that day loads, which asked again and again for the two days
    // in turn.
    pinBrowserTimeZone(browserZone);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-20T15:00:00.000Z"));
    const asked = (): (string | null)[] => timelineApi.getRoomLayoutTimeline.mock.calls
      .map(([query]) => "anchorDate" in query ? query.anchorDate : null);
    try {
      eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph("2026-09-27T03:30:00.000Z", [ARRIVAL_ID, DINNER_ID]));
      timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
        Promise.resolve(responseForQuery(query, [arrival, roomFlip, dinner])),
      );
      renderBottom(`/plan/cfg-1?space=grand-hall&eventId=${EVENT_ID}`);
      await waitFor(() => { expect(asked()).toContain("2026-09-27"); });
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      expect(asked().at(-1)).toBe("2026-09-27");
      expect(asked().filter((day) => day === "2026-09-27")).toHaveLength(1);
      expect(asked().length).toBeLessThanOrEqual(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps its day past the venue's 04:00 after its date is cleared, and never waits on nothing", async () => {
    // A date cleared from the address takes the dock to today, read in the
    // venue's zone. Left open past the venue's 04:00 it keeps that day, as any
    // open dock does: it must not read as loading when nothing is on its way.
    pinBrowserTimeZone("UTC");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-27T12:00:00.000Z"));
    try {
      timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
        Promise.resolve(responseForQuery(query, [arrival, roomFlip, dinner])),
      );
      renderBottom("/plan/cfg-1?space=grand-hall", ["/plan/cfg-1?space=grand-hall"]);
      await screen.findByRole("slider", { name: /scrub room layout/i });
      await waitFor(() => { expect(screen.getByTestId("location-search").textContent).toContain("timelineDate=2026-09-27"); });
      fireEvent.click(screen.getByRole("button", { name: "Clear timeline date" }));
      await new Promise((resolve) => { setTimeout(resolve, 100); });
      const fetched = timelineApi.getRoomLayoutTimeline.mock.calls.length;

      // 03:30 UTC on the 28th is 04:30 in Glasgow: the venue's day has moved on.
      vi.setSystemTime(new Date("2026-09-28T03:30:00.000Z"));
      act(() => { useEditorStore.setState({ isDirty: true }); });
      await new Promise((resolve) => { setTimeout(resolve, 100); });

      expect(screen.queryByText("Opening the room's timeline…")).toBeNull();
      expect(screen.getByRole("slider", { name: /scrub room layout/i })).toBeDefined();
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.length).toBe(fetched);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an explicitly requested historical phase locked", async () => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    renderBottom(`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${DINNER_ID}`);

    await screen.findByRole("slider", { name: /scrub room layout/i });
    expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(DINNER_ID);
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    const savedObjects = useEditorStore.getState().objects;
    useEditorStore.getState().addObject("blocked-during-history", 0, 0, 0);
    expect(useEditorStore.getState().objects).toBe(savedObjects);
  });

  it.each([false, true])("preserves the new configuration's phase when switching context (preview=%s)", async (historical) => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    function ChangeConfiguration(): ReactElement {
      const navigate = useNavigate();
      return <button type="button" onClick={() => {
        useCockpitStore.getState().selectPhase("new-context-phase");
        useEditorStore.setState({ configId: "new-configuration" });
        void navigate(`/plan/new-configuration?timelineScope=day&timelineDate=2026-07-18${historical ? `&timelinePhaseId=${DINNER_ID}` : ""}`);
      }}>Open another configuration</button>;
    }
    render(
      <MemoryRouter initialEntries={[`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`]}>
        <CockpitBottom />
        <ChangeConfiguration />
      </MemoryRouter>,
    );
    await screen.findByRole("button", { name: "Exit preview" });
    fireEvent.click(screen.getByRole("button", { name: "Open another configuration" }));

    if (historical) {
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(DINNER_ID);
      expect(isLayoutTimelineMutationLocked()).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    }
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
    expect(isLayoutTimelineMutationLocked()).toBe(false);
    expect(useCockpitStore.getState().selectedPhaseId).toBe("new-context-phase");
  });

  it("compacts short phase blocks while retaining the full accessible label", async () => {
    expect(timelinePhaseDensityClass(3.99)).toBe(" is-micro");
    expect(timelinePhaseDensityClass(4)).toBe(" is-compact");
    expect(timelinePhaseDensityClass(20, 2)).toBe(" is-compact");
    expect(timelinePhaseDensityClass(10)).toBe("");

    const shortRoomFlip = {
      ...roomFlip,
      endsAt: new Date(Date.parse(roomFlip.startsAt) + 5 * 60_000).toISOString(),
    };
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, shortRoomFlip, dinner]));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });
    const roomFlipBlock = document.querySelector<HTMLElement>(
      '.layout-phase[aria-label*="Elaine & James, Room flip,"]',
    );
    if (roomFlipBlock === null) throw new Error("Expected a compact Room flip phase block");
    expect(roomFlipBlock.matches(".is-compact, .is-micro")).toBe(true);
    expect(roomFlipBlock.getAttribute("title")).toContain("Elaine & James · Room flip");
  });

  it("renders both canonical cylinder and legacy circle collision witnesses as round", () => {
    expect(isRoundTimelineCollision("cylinder")).toBe(true);
    expect(isRoundTimelineCollision("circle")).toBe(true);
    expect(isRoundTimelineCollision("box")).toBe(false);
  });

  it("leaves the Guests figure off where it is the event's count and nobody has stated one, and says a stated one", async () => {
    // An event holds 0 until someone gives a count: 0 is not a count of guests.
    // Two phases with no frozen layout and no count of their own: the figure is the event's.
    const unsaved: RoomLayoutTimelineKeyframe = { state: "missing", reason: "no_snapshot", message: "No saved layout for this phase." };
    const eventCount = (count: number): RoomLayoutTimelineFrame[] => [frame(ARRIVAL_ID, "Guest arrival", 0, unsaved), frame(PARTY_ID, "Evening party", 6, unsaved)]
      .map((phase) => ({ ...phase, eventGuestCount: count, guestCount: null, figures: { ...phase.figures, guests: { value: count, source: "event" } } }));
    const figure = (label: string): Element | null => document.querySelector(`.layout-metric[aria-label^="${label}:"]`);
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response(eventCount(0)));
    renderBottom("/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18");
    await screen.findByRole("slider", { name: /scrub room layout/i });
    expect(figure("Seated capacity")).not.toBeNull();
    expect(figure("Guests")).toBeNull();
    cleanup();
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response(eventCount(1)));
    renderBottom("/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18");
    await screen.findByRole("slider", { name: /scrub room layout/i });
    expect(figure("Guests")?.getAttribute("aria-label")).toBe("Guests: 1");
    expect(figure("Guests")?.getAttribute("title")).toBe("Source: event.");
  });

  it("keeps a phase's own guest count of 0, and a frozen layout's, as the figure, with its source", async () => {
    // A phase's or a frozen layout's own count is what is planned or laid out: 0 there is a fact.
    const figure = (label: string): Element | null => document.querySelector(`.layout-metric[aria-label^="${label}:"]`);
    const unsaved: RoomLayoutTimelineKeyframe = { state: "missing", reason: "no_snapshot", message: "No saved layout for this phase." };
    const phaseOwn = [frame(ARRIVAL_ID, "Guest arrival", 0, unsaved), frame(PARTY_ID, "Evening party", 6, unsaved)]
      .map((phase) => ({ ...phase, eventGuestCount: 0, guestCount: 0, figures: { ...phase.figures, guests: { value: 0, source: "phase" as const } } }));
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response(phaseOwn));
    renderBottom("/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18");
    await screen.findByRole("slider", { name: /scrub room layout/i });
    expect(figure("Guests")?.getAttribute("aria-label")).toBe("Guests: 0");
    expect(figure("Guests")?.getAttribute("title")).toBe("Source: phase.");
    cleanup();
    const frozen = [
      frame(ARRIVAL_ID, "Guest arrival", 0, available(snapshotWith(0, 0), "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee")),
      frame(PARTY_ID, "Evening party", 6, available(snapshotWith(4, 0), "12121212-1212-4212-8212-121212121212")),
    ].map((phase) => ({ ...phase, eventGuestCount: 0 }));
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response(frozen));
    renderBottom("/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18");
    await screen.findByRole("slider", { name: /scrub room layout/i });
    expect(figure("Guests")?.getAttribute("aria-label")).toBe("Guests: 0");
    expect(figure("Guests")?.getAttribute("title")).toBe("Source: frozen snapshot.");
  });

  it("shows an honest scoped empty state and retries a failed read", async () => {
    timelineApi.getRoomLayoutTimeline
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(response([]));
    // An ordinary open: a link's phase on an empty day is said as not found (below).
    renderBottom("/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18");

    expect(await screen.findByText("Room timeline unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No room phases this day")).toBeTruthy();
    expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(2);
  });

  it("preserves the one-phase hide rule", async () => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival]));
    // An ordinary open: a link that names the one phase opens it (below).
    renderBottom("/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18");
    await waitFor(() => { expect(screen.queryByTestId("cockpit-bottom")).toBeNull(); });
  });

  it("keeps a one-phase superseding freeze reachable while hiding timeline controls", async () => {
    useAuthStore.getState().setUser({
      id: "staff-user",
      email: "staff@venue.test",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
      name: "Venue Staff",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival]));
    timelineApi.freezePhaseLayoutSnapshot.mockResolvedValue(freezeResult(ARRIVAL_ID));
    eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START, [ARRIVAL_ID]));
    renderBottom(`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18`);

    const freeze = await screen.findByRole("button", { name: "Freeze current saved plan" });
    expect(screen.queryByRole("slider", { name: /scrub room layout/i })).toBeNull();
    fireEvent.click(freeze);
    await waitFor(() => {
      expect(timelineApi.freezePhaseLayoutSnapshot).toHaveBeenCalledWith(
        { eventId: EVENT_ID, phaseId: ARRIVAL_ID },
        { configurationId: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.configurationId },
      );
    });
  });

  // A freeze is read back into the timeline at once, and that read takes the
  // day's phases away until it lands. The freeze, its word and the keyboard
  // on it stay meanwhile, through a read that fails as well.
  it.each([
    ["lands", (): RoomLayoutTimelineResponse => response([frame(ARRIVAL_ID, "Guest arrival", 0, available(snapshotWith(0, 100), "45454545-4545-4545-8545-454545454545"))])],
    ["fails", (): Error => new ApiError(503, "The service is unavailable.", "SERVICE_UNAVAILABLE")],
  ] as const)("keeps the freeze, its word and the keyboard on it while the timeline is read back, a read that %s", async (ending, readBack) => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValueOnce(response([arrival]));
    const reading = deferred<RoomLayoutTimelineResponse>();
    timelineApi.getRoomLayoutTimeline.mockReturnValueOnce(reading.promise);
    timelineApi.freezePhaseLayoutSnapshot.mockResolvedValue(freezeResult(ARRIVAL_ID));
    eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START, [ARRIVAL_ID]));
    renderBottom(`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18`);

    const freeze = await screen.findByRole("button", { name: "Freeze current saved plan" });
    freeze.focus();
    fireEvent.click(freeze);
    expect(await screen.findByText("Frozen layout saved.")).toBeTruthy();
    await waitFor(() => { expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(2); });
    await waitFor(() => {
      expect(screen.getByTestId("cockpit-bottom").querySelector(".layout-compact-state")?.textContent).toBe("Opening the room's timeline…");
    });
    const held = (takesAPress: boolean): void => {
      expect(freeze.isConnected).toBe(true);
      expect(document.activeElement).toBe(freeze);
      expect(freeze.hasAttribute("disabled")).toBe(false);
      expect(freeze.getAttribute("aria-disabled")).toBe(takesAPress ? null : "true");
      expect(screen.getByText("Frozen layout saved.")).toBeTruthy();
    };
    held(false);
    fireEvent.click(freeze);

    const answer = readBack();
    await act(async () => {
      if (answer instanceof Error) reading.reject(answer);
      else reading.resolve(answer);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("cockpit-bottom").querySelector(".layout-compact-state")?.textContent).not.toBe("Opening the room's timeline…");
    });
    // Once the read has landed the freeze can be pressed again; after one that failed, not before a read that lands.
    held(ending === "lands");
    expect(timelineApi.freezePhaseLayoutSnapshot).toHaveBeenCalledTimes(1);
  });

  it("allows an authorized invalid phase to be recovered by freezing the saved plan", async () => {
    const invalid = frame(PARTY_ID, "Evening party", 6, {
      state: "invalid",
      snapshotId: "12121212-1212-4212-8212-121212121212",
      snapshotStatus: "frozen",
      createdAt: "2026-07-17T10:00:00.000Z",
      frozenAt: "2026-07-17T10:05:00.000Z",
      reason: "payload_schema_invalid",
      message: "The previous frozen payload is invalid.",
    });
    useAuthStore.getState().setUser({
      id: "staff-user",
      email: "staff@venue.test",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
      name: "Venue Staff",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, invalid]));
    timelineApi.freezePhaseLayoutSnapshot.mockResolvedValue(freezeResult(PARTY_ID));
    eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START));
    renderBottom(`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18`);
    const invalidCard = (await screen.findAllByRole(
      "button",
      { name: /evening party.*saved layout invalid/i },
    )).at(-1);
    expect(invalidCard).toBeDefined();
    if (invalidCard === undefined) return;
    fireEvent.click(invalidCard);
    expect(screen.queryByRole("button", { name: "Freeze current saved plan" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    fireEvent.click(screen.getByRole("button", { name: "Freeze current saved plan" }));

    await waitFor(() => {
      expect(timelineApi.freezePhaseLayoutSnapshot).toHaveBeenCalledWith(
        { eventId: EVENT_ID, phaseId: PARTY_ID },
        { configurationId: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.configurationId },
      );
    });
  });

  it("uses the scoped API contract, settles the initial viewer, and syncs truthful figures", async () => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, roomFlip, dinner]));
    renderBottom();

    await screen.findByRole("slider", { name: /scrub room layout/i });
    expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledWith({
      venueId: VENUE_ID,
      spaceId: SPACE_ID,
      scope: "day",
      anchorDate: "2026-07-18",
    }, expect.any(AbortSignal));
    expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(ARRIVAL_ID);
    expect(screen.getByLabelText("Guests: 100")).toBeTruthy();
    expect(screen.getByLabelText("Seated capacity: 1")).toBeTruthy();
    expect(screen.getByLabelText("Staffing: Not recorded")).toBeTruthy();
    expect(screen.getByLabelText("Revenue: £28,750").getAttribute("aria-description"))
      .toBe("Planning scenario estimate; not a quote or approval.");
    expect(screen.getAllByRole("button", { name: /room flip.*room flip gap/i })
      .every((button) => !button.hasAttribute("disabled"))).toBe(true);

    const slider = screen.getByRole("slider", { name: /scrub room layout/i });
    fireEvent.change(slider, { target: { value: String(Date.parse("2026-07-18T18:45:00.000Z")) } });
    expect(useLayoutTimelinePreviewStore.getState().transition?.progress).toBe(0.5);
    expect(useCockpitStore.getState().selectedPhaseId).toBe(DINNER_ID);
    expect(screen.getByLabelText("Guests: 120")).toBeTruthy();
  });

  it("keeps non-frozen snapshots visible but unavailable", async () => {
    const draftInvalid = frame(PARTY_ID, "Evening party", 6, {
      state: "invalid",
      snapshotId: "12121212-1212-4212-8212-121212121212",
      snapshotStatus: "draft",
      createdAt: "2026-07-17T10:00:00.000Z",
      frozenAt: null,
      reason: "snapshot_status_invalid",
      message: "Only a frozen phase snapshot can be previewed.",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, draftInvalid]));
    renderBottom();

    const unavailable = await screen.findAllByRole("button", { name: /evening party.*saved layout invalid/i });
    expect(unavailable.every((button) => !button.hasAttribute("disabled"))).toBe(true);
    const unavailableButton = unavailable.at(-1);
    expect(unavailableButton).toBeDefined();
    if (unavailableButton === undefined) return;
    fireEvent.click(unavailableButton);
    expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(PARTY_ID);
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("unavailable");
    expect(useLayoutTimelinePreviewStore.getState().unavailableMessage).toBe("This phase's layout has not been frozen.");
  });

  it("offers freeze for a linked phase on a clean private saved configuration", async () => {
    const missing = frame(PARTY_ID, "Evening party", 6, {
      state: "missing",
      reason: "no_snapshot",
      message: "No frozen party layout.",
    });
    useAuthStore.getState().setUser({
      id: "staff-user",
      email: "staff@venue.test",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
      name: "Venue Staff",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, roomFlip, missing]));
    eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START));
    renderBottom(`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`);

    await screen.findByRole("button", { name: "Exit preview" });
    expect(screen.queryByRole("button", { name: "Freeze current saved plan" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(await screen.findByRole("button", { name: "Freeze current saved plan" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /room flip.*room flip gap/i })).toHaveLength(2);
  });

  it("hides freeze for dirty, unsaved, and public configurations", async () => {
    const missing = frame(PARTY_ID, "Evening party", 6, {
      state: "missing",
      reason: "no_snapshot",
      message: "No frozen party layout.",
    });
    useAuthStore.getState().setUser({
      id: "staff-user",
      email: "staff@venue.test",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
      name: "Venue Staff",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, missing]));
    eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START));

    useEditorStore.setState({ isDirty: true });
    const linkedUrl = `/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18`;
    const dirty = renderBottom(linkedUrl);
    await screen.findByRole("slider", { name: /scrub room layout/i });
    expect(screen.queryByRole("button", { name: "Freeze current saved plan" })).toBeNull();
    dirty.unmount();

    useLayoutTimelinePreviewStore.getState().clear();
    useEditorStore.setState({ isDirty: false, configId: null });
    const unsaved = renderBottom(linkedUrl);
    await screen.findByRole("slider", { name: /scrub room layout/i });
    expect(screen.queryByRole("button", { name: "Freeze current saved plan" })).toBeNull();
    unsaved.unmount();

    useLayoutTimelinePreviewStore.getState().clear();
    useEditorStore.setState({
      configId: CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.configurationId,
      isPublicPreview: true,
    });
    renderBottom(linkedUrl);
    await screen.findByRole("slider", { name: /scrub room layout/i });
    expect(screen.queryByRole("button", { name: "Freeze current saved plan" })).toBeNull();
  });

  it("hydrates a deep link to an unavailable phase without substituting another layout", async () => {
    const invalid = frame(PARTY_ID, "Evening party", 6, {
      state: "invalid",
      snapshotId: "12121212-1212-4212-8212-121212121212",
      snapshotStatus: "draft",
      createdAt: "2026-07-17T10:00:00.000Z",
      frozenAt: null,
      reason: "snapshot_status_invalid",
      message: "Only a frozen phase snapshot can be previewed.",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, invalid]));
    renderBottom(`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${PARTY_ID}`);

    await screen.findByRole("slider", { name: /scrub room layout/i });
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().mode).toBe("unavailable");
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(PARTY_ID);
    });
    expect(useCockpitStore.getState().selectedPhaseId).toBe(PARTY_ID);
  });

  // A link names one phase. Opening another in its place, or the live room,
  // showed someone setting the room a layout under the wrong name.
  it.each([
    ["removed from a day of several phases", [arrival, dinner]],
    ["of another room, on a day of one phase", [arrival]],
    ["on a day with no phases", []],
  ] as const)("says a linked phase %s is not in this room's timeline, and shows no other layout", async (_label, frames) => {
    useCockpitStore.getState().selectPhase("phase-before-preview");
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response(frames));
    renderBottom(undefined, [`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${GONE_ID}`]);

    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().unavailableMessage).toBe(PHASE_NOT_HERE);
    });
    const preview = useLayoutTimelinePreviewStore.getState();
    expect(preview.mode).toBe("unavailable");
    expect(preview.isLoading).toBe(false);
    expect(preview.activeFrame).toBeNull();
    expect(preview.activeVenueRuntime).toBeNull();
    expect(preview.currentItems).toEqual([]);
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    expect(useCockpitStore.getState().selectedPhaseId).toBeNull();
    // The address still names what it asked for, so opening it again says the same.
    expect(screen.getByTestId("location-search").textContent).toContain(`timelinePhaseId=${GONE_ID}`);

    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
    expect(isLayoutTimelineMutationLocked()).toBe(false);
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-before-preview");
    await waitFor(() => {
      expect(screen.getByTestId("location-search").textContent).not.toContain("timelinePhaseId");
    });
  });

  it("opens a linked phase that is the only one on its day, with its way out", async () => {
    useCockpitStore.getState().selectPhase("phase-before-preview");
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival]));
    renderBottom(undefined, [`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`]);

    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(ARRIVAL_ID);
    });
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("keyframe");
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    expect(useCockpitStore.getState().selectedPhaseId).toBe(ARRIVAL_ID);
    expect(within(screen.getByTestId("cockpit-bottom")).getByText("Guest arrival · Frozen layout")).toBeTruthy();
    expect(screen.getByTestId("location-search").textContent).toContain(`timelinePhaseId=${ARRIVAL_ID}`);

    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(isLayoutTimelineMutationLocked()).toBe(false);
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-before-preview");
    await waitFor(() => { expect(screen.queryByTestId("cockpit-bottom")).toBeNull(); });
  });

  it("says so when the address moves to a phase this day does not hold, keeping no earlier phase on screen", async () => {
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
      Promise.resolve(responseForQuery(query, [arrival, dinner])),
    );
    renderBottom(undefined, [
      `/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${GONE_ID}`,
      `/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${DINNER_ID}`,
    ]);
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(DINNER_ID);
    });

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().unavailableMessage).toBe(PHASE_NOT_HERE);
    });
    expect(useLayoutTimelinePreviewStore.getState().activeFrame).toBeNull();
    expect(useLayoutTimelinePreviewStore.getState().currentItems).toEqual([]);
    expect(useCockpitStore.getState().selectedPhaseId).toBeNull();
    expect(screen.getByTestId("location-search").textContent).toContain(`timelinePhaseId=${GONE_ID}`);
  });

  it("holds a linked phase's stage empty and locked while its timeline opens, never the live plan", async () => {
    const day = deferred<RoomLayoutTimelineResponse>();
    timelineApi.getRoomLayoutTimeline.mockReturnValue(day.promise);
    renderBottom(`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${DINNER_ID}`);

    await waitFor(() => { expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalled(); });
    const opening = useLayoutTimelinePreviewStore.getState();
    expect(opening.mode).toBe("unavailable");
    expect(opening.isLoading).toBe(true);
    expect(opening.unavailableMessage).toBe("Opening the room's timeline…");
    expect(opening.currentItems).toEqual([]);
    expect(isLayoutTimelineMutationLocked()).toBe(true);

    act(() => { day.resolve(response([arrival, dinner])); });
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(DINNER_ID);
    });
    expect(useLayoutTimelinePreviewStore.getState().isLoading).toBe(false);
  });

  it.each([
    ["fails", new Error("offline"), "The requested room timeline could not be loaded."],
    ["asks for a fresh sign-in", new ApiError(401, "Sign in again.", "UNAUTHORIZED"), "Sign in to view the room schedule."],
  ] as const)("stops working and says it when a linked phase's timeline read %s", async (_label, failure, said) => {
    timelineApi.getRoomLayoutTimeline.mockRejectedValue(failure);
    renderBottom(`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${DINNER_ID}`);

    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().isLoading).toBe(false);
      expect(useLayoutTimelinePreviewStore.getState().unavailableMessage).toBe(said);
    });
    expect(useLayoutTimelinePreviewStore.getState().currentItems).toEqual([]);
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(isLayoutTimelineMutationLocked()).toBe(false);
  });

  it("ends the preview from outside the timeline exactly as its own Exit preview does", async () => {
    useCockpitStore.getState().selectPhase("phase-before-preview");
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    renderBottom(undefined, [`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`]);
    await screen.findByRole("slider", { name: /scrub room layout/i });
    fireEvent.click(screen.getByRole("button", { name: /play full timeline/i }));
    expect(screen.getByRole("button", { name: /pause timeline/i })).toBeTruthy();

    // The editing-paused panel's button and its Escape come this way.
    act(() => { exitLayoutTimelinePreview(); });
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
    expect(isLayoutTimelineMutationLocked()).toBe(false);
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-before-preview");
    expect(screen.queryByRole("button", { name: /pause timeline/i })).toBeNull();
    await waitFor(() => {
      expect(screen.getByTestId("location-search").textContent).not.toContain("timelinePhaseId");
    });
  });

  // What the timeline's bar says beside a link's empty stage: it never names a
  // phase the stage is not showing, it points to the way on, and leaving the
  // preview gives back the timeline a plain open of the day would show.
  describe("beside a link to a phase the range does not hold", () => {
    const notThere = `/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${GONE_ID}`;
    const linkedNotThere = `/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${GONE_ID}`;
    const bar = (): { readonly title: string; readonly detail: string } => {
      const line = screen.getByTestId("cockpit-bottom").querySelector(".layout-compact-state");
      if (line === null) throw new Error("the bar shows its one line");
      return { title: line.querySelector("strong")?.textContent ?? "", detail: line.querySelector("span")?.textContent ?? "" };
    };
    const renderFolded = (url: string): void => {
      render(
        <MemoryRouter initialEntries={[url]}>
          <CockpitBottom initiallyCollapsed />
          <LocationSearch />
        </MemoryRouter>,
      );
    };
    const notHereSaid = async (message = PHASE_NOT_HERE): Promise<void> => {
      await waitFor(() => {
        expect(useLayoutTimelinePreviewStore.getState().unavailableMessage).toBe(message);
      });
    };

    it("names no other phase over the empty stage on a day of one phase", async () => {
      timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival]));
      renderBottom(undefined, [notThere]);
      await notHereSaid();
      expect(bar()).toEqual({ title: "Phase not found on this day", detail: "Exit the preview to edit your layout." });
      expect(screen.getByTestId("cockpit-bottom").textContent).not.toContain("Guest arrival");
    });

    it("points a folded timeline at the day's phases, and opening it keeps the word", async () => {
      timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
      renderFolded(notThere);
      await notHereSaid();
      expect(bar()).toEqual({ title: "Phase not found on this day", detail: "Open the timeline to choose one of this day's phases." });

      fireEvent.click(screen.getByRole("button", { name: "Expand room timeline" }));
      const preview = useLayoutTimelinePreviewStore.getState();
      expect(preview.unavailableMessage).toBe(PHASE_NOT_HERE);
      expect(preview.activeFrame).toBeNull();
      expect(preview.currentItems).toEqual([]);
      expect(screen.getByTestId("cockpit-bottom").querySelector('.layout-phase[aria-pressed="true"]')).toBeNull();
    });

    it("says the week when the link asks for a week", async () => {
      timelineApi.getRoomLayoutTimeline.mockImplementation((query) => Promise.resolve(responseForQuery(query, [arrival, dinner])));
      renderFolded(`/plan/cfg-1?timelineScope=week&timelineDate=2026-07-13&timelinePhaseId=${GONE_ID}`);
      await notHereSaid("This phase is not in this room's timeline for this week.");
      expect(bar()).toEqual({ title: "Phase not found in this week", detail: "Open the timeline to choose one of this week's phases." });
    });

    it("names the phase once the address moves to one the day holds", async () => {
      timelineApi.getRoomLayoutTimeline.mockImplementation((query) => Promise.resolve(responseForQuery(query, [arrival])));
      renderBottom(undefined, [`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`, notThere]);
      await notHereSaid();
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      await waitFor(() => {
        expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(ARRIVAL_ID);
      });
      expect(bar()).toEqual({ title: "Guest arrival · Frozen layout", detail: "One phase in this range · interactive timeline hidden." });
    });

    it.each([
      ["of one phase", [arrival], [ARRIVAL_ID]],
      ["of several phases", [arrival, dinner], [ARRIVAL_ID, DINNER_ID]],
    ] as const)("still offers to freeze the plan after Exit preview, on a linked day %s", async (_label, frames, phaseIds) => {
      useAuthStore.getState().setUser({ id: "staff-user", email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE_ID, name: "Venue Staff" });
      timelineApi.getRoomLayoutTimeline.mockResolvedValue(response(frames));
      eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START, phaseIds));
      renderBottom(undefined, [linkedNotThere]);
      await notHereSaid();
      expect(screen.queryByRole("button", { name: "Freeze current saved plan" })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
      expect(await screen.findByRole("button", { name: "Freeze current saved plan" })).toBeTruthy();
      expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
      await waitFor(() => {
        expect(screen.getByTestId("location-search").textContent).not.toContain("timelinePhaseId");
      });
    });

    it("still offers to freeze the plan when the address drops the phase, as Exit preview does", async () => {
      useAuthStore.getState().setUser({ id: "staff-user", email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE_ID, name: "Venue Staff" });
      timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival]));
      eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START, [ARRIVAL_ID]));
      renderBottom(undefined, [`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18`, linkedNotThere]);
      await notHereSaid();

      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("button", { name: "Freeze current saved plan" })).toBeTruthy();
      expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
      expect(screen.getByTestId("location-search").textContent).not.toContain("timelinePhaseId");
    });
  });

  it("lets the stage alone say the wait while a link's timeline opens", async () => {
    const day = deferred<RoomLayoutTimelineResponse>();
    timelineApi.getRoomLayoutTimeline.mockReturnValue(day.promise);
    renderBottom(`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${DINNER_ID}`);
    await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().isLoading).toBe(true); });

    const line = screen.getByTestId("cockpit-bottom").querySelector(".layout-compact-state");
    expect(line?.textContent).toBe("Opening the room's timeline…");
    expect(line?.getAttribute("role")).toBeNull();
    expect(line?.querySelector("[data-activity-indicator]")).toBeNull();
    expect(screen.queryAllByRole("status")).toEqual([]);

    act(() => { day.resolve(response([arrival, dinner])); });
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(DINNER_ID);
    });
  });

  // While a preview holds the stage, the stage's caption says what is shown,
  // what is missing or what went wrong; the bar shows the same news without
  // saying it a second time. With no preview, the bar speaks again: a status,
  // as a failure the stage has already said is no new news.
  it.each([
    ["a phase shown", (): Promise<RoomLayoutTimelineResponse> => Promise.resolve(response([arrival, dinner])), DINNER_ID, "status"],
    ["a phase the day does not hold", (): Promise<RoomLayoutTimelineResponse> => Promise.resolve(response([arrival, dinner])), GONE_ID, "status"],
    ["a read refused for a sign-in", (): Promise<RoomLayoutTimelineResponse> => Promise.reject(new ApiError(401, "Sign in again.", "UNAUTHORIZED")), DINNER_ID, "status"],
    ["a read that fails", (): Promise<RoomLayoutTimelineResponse> => Promise.reject(new ApiError(503, "The service is unavailable.", "SERVICE_UNAVAILABLE")), DINNER_ID, "status"],
  ] as const)("leaves the news of %s to the stage while a preview holds it", async (_label, answer, phaseId, roleAfterExit) => {
    timelineApi.getRoomLayoutTimeline.mockImplementation(answer);
    render(
      <MemoryRouter initialEntries={[`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${phaseId}`]}>
        <CockpitBottom initiallyCollapsed />
      </MemoryRouter>,
    );
    await waitFor(() => {
      const preview = useLayoutTimelinePreviewStore.getState();
      expect(preview.mode).not.toBe("inactive");
      expect(preview.isLoading).toBe(false);
    });
    const line = (): Element | null => screen.getByTestId("cockpit-bottom").querySelector(".layout-compact-state");
    expect(line()?.textContent).not.toBe("");
    expect(line()?.getAttribute("role")).toBeNull();
    expect(screen.queryAllByRole("status")).toEqual([]);
    expect(screen.queryAllByRole("alert")).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(line()?.getAttribute("role")).toBe(roleAfterExit);
    expect(screen.queryAllByRole("alert")).toEqual([]);
  });

  // An alert, then focus moving to the timeline that holds it, would say the
  // stage's failure twice. A failure nothing has said yet is still an alert.
  it("says a failure the stage has said as a status once the bar speaks, and a new failure as an alert", async () => {
    timelineApi.getRoomLayoutTimeline.mockRejectedValue(new ApiError(503, "The service is unavailable.", "SERVICE_UNAVAILABLE"));
    renderBottom(`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${DINNER_ID}`);
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().unavailableMessage).toBe("The requested room timeline could not be loaded.");
    });
    const line = (): Element | null => screen.getByTestId("cockpit-bottom").querySelector(".layout-compact-state");
    const exit = screen.getByRole("button", { name: "Exit preview" });
    exit.focus();
    fireEvent.click(exit);
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByTestId("cockpit-bottom")); });
    expect(line()?.getAttribute("role")).toBe("status");
    expect(line()?.textContent).toContain("The schedule could not be loaded.");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => { expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(line()?.getAttribute("role")).toBe("alert"); });
    expect(line()?.textContent).toContain("The schedule could not be loaded.");
  });

  it("says the same words with its own working motion when it opens with no preview", async () => {
    const day = deferred<RoomLayoutTimelineResponse>();
    timelineApi.getRoomLayoutTimeline.mockReturnValue(day.promise);
    renderBottom("/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18");
    await waitFor(() => { expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalled(); });

    const line = screen.getByRole("status");
    expect(line.classList.contains("layout-compact-state")).toBe(true);
    expect(line.textContent).toBe("Opening the room's timeline…");
    expect(line.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
  });

  it("asks for a sign-in on the stage, and never says the paused layout is open to edit", async () => {
    timelineApi.getRoomLayoutTimeline.mockRejectedValue(new ApiError(401, "Sign in again.", "UNAUTHORIZED"));
    renderBottom(`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${DINNER_ID}`);

    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().unavailableMessage).toBe("Sign in to view the room schedule.");
    });
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    const line = screen.getByTestId("cockpit-bottom").querySelector(".layout-compact-state");
    expect(line?.querySelector("strong")?.textContent).toBe("Sign in to view the room schedule");
    expect(line?.querySelector("span")?.textContent).toBe("Your layout is unchanged.");

    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(line?.querySelector("span")?.textContent).toBe("Your current layout is available to edit.");
  });

  // A way out that goes with the preview takes focus with it; focus then
  // lands on the timeline, never on nothing. Focus elsewhere stays put.
  it("gives focus to the timeline when the way out that held it goes", async () => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    render(
      <MemoryRouter initialEntries={[`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`]}>
        <CockpitBottom />
        <aside className="cockpit-preview-lock">
          <button type="button" onClick={() => { exitLayoutTimelinePreview(); }}>Panel exit</button>
        </aside>
        <input aria-label="Elsewhere" />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(ARRIVAL_ID);
    });
    const dock = screen.getByTestId("cockpit-bottom");

    const panelExit = screen.getByRole("button", { name: "Panel exit" });
    panelExit.focus();
    fireEvent.click(panelExit);
    await waitFor(() => { expect(document.activeElement).toBe(dock); });

    const dinnerChip = screen.getAllByRole("button", { name: /Dinner service.*Frozen layout/i }).at(-1);
    if (dinnerChip === undefined) throw new Error("the day shows its dinner");
    fireEvent.click(dinnerChip);
    await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().mode).not.toBe("inactive"); });
    const barExit = screen.getByRole("button", { name: "Exit preview" });
    barExit.focus();
    fireEvent.click(barExit);
    await waitFor(() => { expect(document.activeElement).toBe(dock); });

    fireEvent.click(dinnerChip);
    await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().mode).not.toBe("inactive"); });
    const elsewhere = screen.getByLabelText("Elsewhere");
    elsewhere.focus();
    act(() => { exitLayoutTimelinePreview(); });
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(document.activeElement).toBe(elsewhere);
  });

  // Where that focus goes is read from the chrome's own state. A bar folded
  // away is hidden only after its fold's delay, and this test page lets hidden
  // things take focus, so what is drawn is no guide; the lane's frames follow
  // a real browser's focus.
  describe("where focus goes when the timeline's bar is hidden or gone", () => {
    const crestFocusQuiet: boolean[] = [];
    afterEach(() => {
      crestFocusQuiet.length = 0;
      const chrome = useChromePresenceStore.getState();
      chrome.resetCleared();
      chrome.unfold("bottom");
      chrome.unfold("left");
    });
    const renderWithChrome = (frames: readonly RoomLayoutTimelineFrame[]): void => {
      timelineApi.getRoomLayoutTimeline.mockResolvedValue(response(frames));
      render(
        <MemoryRouter initialEntries={[`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`]}>
          <button type="button" data-planner-crest="" onFocus={() => { crestFocusQuiet.push(crestFocusIsQuiet()); }}>Crest</button>
          <ChromeSpine unit="left" />
          <CockpitBottom />
          <ChromeSpine unit="bottom" />
          <aside className="cockpit-preview-lock">
            <button type="button" onClick={() => { exitLayoutTimelinePreview(); }}>Panel exit</button>
          </aside>
        </MemoryRouter>,
      );
    };
    const arrivalShown = async (): Promise<void> => {
      await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(ARRIVAL_ID); });
    };
    const leaveBy = async (name: string): Promise<void> => {
      const exit = screen.getByRole("button", { name });
      exit.focus();
      fireEvent.click(exit);
      await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive"); });
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    };

    it("gives the crest focus, quietly, on a screen whose tools are hidden", async () => {
      renderWithChrome([arrival, dinner]);
      await arrivalShown();
      act(() => { useChromePresenceStore.getState().toggleCleared(); });

      await leaveBy("Panel exit");
      expect(document.activeElement?.hasAttribute("data-planner-crest")).toBe(true);
      expect(crestFocusQuiet).toEqual([true]);
    });

    it("gives the bottom bar's spine focus when that bar is folded away, from either way out", async () => {
      renderWithChrome([arrival, dinner]);
      await arrivalShown();
      act(() => { useChromePresenceStore.getState().fold("bottom"); });

      await leaveBy("Panel exit");
      expect(document.activeElement?.id).toBe("chrome-spine-bottom");

      const dinnerChip = screen.getAllByRole("button", { name: /Dinner service.*Frozen layout/i }).at(-1);
      if (dinnerChip === undefined) throw new Error("the day shows its dinner");
      fireEvent.click(dinnerChip);
      await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().mode).not.toBe("inactive"); });
      await leaveBy("Exit preview");
      expect(document.activeElement?.id).toBe("chrome-spine-bottom");
    });

    it("gives the crest focus, quietly, when no timeline is left to show", async () => {
      renderWithChrome([arrival]);
      await arrivalShown();

      await leaveBy("Panel exit");
      expect(screen.queryByTestId("cockpit-bottom")).toBeNull();
      expect(document.activeElement?.hasAttribute("data-planner-crest")).toBe(true);
      expect(crestFocusQuiet).toEqual([true]);
    });

    it("gives the left spine focus when no timeline is left and the crest is folded away with its dock", async () => {
      renderWithChrome([arrival]);
      await arrivalShown();
      act(() => { useChromePresenceStore.getState().fold("left"); });

      await leaveBy("Panel exit");
      expect(screen.queryByTestId("cockpit-bottom")).toBeNull();
      expect(document.activeElement?.id).toBe("chrome-spine-left");
    });

    // A phone or tablet draws no crest, no spines and no panel: its way out
    // is the bar's own, and its way back the top bar (a stand-in here, with
    // the real one's test id; the lane's frames take the real one).
    it("gives a phone's top bar focus when no timeline is left, a phone having no crest", async () => {
      timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival]));
      render(
        <MemoryRouter initialEntries={[`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`]}>
          <div data-testid="mobile-planner-topbar">
            <button type="button" disabled>Exit preview to view 2D</button>
            <button type="button">3D</button>
          </div>
          <CockpitBottom />
        </MemoryRouter>,
      );
      await arrivalShown();
      act(() => { useChromePresenceStore.getState().fold("left"); });

      await leaveBy("Exit preview");
      expect(screen.queryByTestId("cockpit-bottom")).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "3D" }));
    });
  });

  // The reasons and messages as the timeline route sends them
  // (packages/api/src/services/room-layout-timeline.ts).
  it.each([
    ["a room flip", { state: "missing", reason: "room_flip_gap", message: "Room flip is a transition gap, not a saved layout." }, "This is the room's turnaround between phases."],
    ["no frozen layout", { state: "missing", reason: "no_snapshot", message: "No saved layout for this phase." }, "No layout has been frozen for this phase."],
    ["a layout never frozen", {
      state: "invalid", snapshotId: "17171717-1717-4717-8717-171717171717", snapshotStatus: "draft", createdAt: "2026-07-17T10:00:00.000Z", frozenAt: null,
      reason: "snapshot_not_frozen", message: "Saved layout is mutable and cannot drive a room preview.",
    }, "This phase's layout has not been frozen."],
    ["a layout in a state the timeline does not know", {
      state: "invalid", snapshotId: "17171717-1717-4717-8717-171717171717", snapshotStatus: null, createdAt: "2026-07-17T10:00:00.000Z", frozenAt: null,
      reason: "snapshot_status_invalid", message: "Saved layout has an unsupported lifecycle status.",
    }, "This phase's layout has not been frozen."],
    ["a frozen layout that fails its checks", {
      state: "invalid", snapshotId: "17171717-1717-4717-8717-171717171717", snapshotStatus: "frozen", createdAt: "2026-07-17T10:00:00.000Z", frozenAt: "2026-07-17T10:05:00.000Z",
      reason: "proof_lineage_mismatch", message: "Frozen layout proof does not verify against its canonical snapshot.",
    }, "This phase's frozen layout did not pass its checks."],
  ] as const)("says why %s shows nothing in the planner's own words, never the timeline's", async (_label, keyframe, words) => {
    const shown = frame(FLIP_ID, keyframe.reason === "room_flip_gap" ? "Room flip" : "Speeches", 2, keyframe, keyframe.reason === "room_flip_gap" ? "room_flip" : "phase");
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, shown, dinner]));
    renderBottom(`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${FLIP_ID}`);
    await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(FLIP_ID); });

    expect(useLayoutTimelinePreviewStore.getState().unavailableMessage).toBe(words);
    const card = screen.getByTestId("cockpit-bottom").querySelector('.layout-filmstrip__card[aria-pressed="true"]');
    expect(card?.textContent).toContain(words);
    expect(document.body.textContent).not.toContain(keyframe.message);
  });

  it("names no phase over a room flip a link names, on a day of one phase", async () => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, roomFlip]));
    renderBottom(`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${FLIP_ID}`);
    await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(FLIP_ID); });
    expect(useLayoutTimelinePreviewStore.getState().currentItems).toEqual([]);

    const line = screen.getByTestId("cockpit-bottom").querySelector(".layout-compact-state");
    expect(line?.querySelector("strong")?.textContent).toBe("One phase in this range");
    expect(line?.querySelector("span")?.textContent).toBe("The interactive timeline appears when a second phase is scheduled.");
    expect(screen.getByTestId("cockpit-bottom").textContent).not.toContain("Guest arrival");
  });

  // A day the timeline cannot engage (no phases, one, or a read that fails)
  // and back: the day read again opens as any day moved to in a preview does,
  // with its first phase, and is never left saying it is opening.
  it.each([
    ["no phases", "a shown phase", DINNER_ID],
    ["one phase", "a shown phase", DINNER_ID],
    ["a failed read", "a shown phase", DINNER_ID],
    ["no phases", "a phase the day does not hold", GONE_ID],
  ] as const)("opens the day again after Next to a day of %s and Previous back, from %s", async (next, _from, linkedPhaseId) => {
    const NEXT_DAY = "2026-07-19";
    const nextDayParty = frame(PARTY_ID, "Evening party", 24, available(snapshotWith(4, 150), "12121212-1212-4212-8212-121212121212"));
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) => {
      if (!("anchorDate" in query) || query.anchorDate !== NEXT_DAY) return Promise.resolve(responseForQuery(query, [arrival, dinner]));
      if (next === "a failed read") return Promise.reject(new ApiError(503, "The service is unavailable.", "SERVICE_UNAVAILABLE"));
      return Promise.resolve(responseForQuery(query, next === "one phase" ? [nextDayParty] : []));
    });
    renderBottom(`/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${linkedPhaseId}`);
    await waitFor(() => {
      const preview = useLayoutTimelinePreviewStore.getState();
      expect(preview.activeFrame?.phaseId ?? preview.missingPhaseId).toBe(linkedPhaseId);
    });

    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => { expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().isLoading).toBe(false); });

    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => { expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(ARRIVAL_ID); });
    const preview = useLayoutTimelinePreviewStore.getState();
    expect(preview.isLoading).toBe(false);
    expect(preview.mode).toBe("keyframe");
    expect(preview.unavailableMessage).toBeNull();
  });

  it("restores the exact phase selected before preview on exit, collapse, and unmount", async () => {
    useCockpitStore.getState().selectPhase("phase-selected-before-preview");
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    const rendered = renderBottom();

    await screen.findByRole("slider", { name: /scrub room layout/i });
    expect(useCockpitStore.getState().selectedPhaseId).toBe(ARRIVAL_ID);
    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-selected-before-preview");

    const arrivalButton = screen.getAllByRole("button", { name: /Guest arrival.*Frozen layout/i }).at(-1);
    expect(arrivalButton).toBeDefined();
    if (arrivalButton === undefined) return;
    fireEvent.click(arrivalButton);
    expect(useCockpitStore.getState().selectedPhaseId).toBe(ARRIVAL_ID);
    fireEvent.click(screen.getByRole("button", { name: "Collapse room timeline" }));
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-selected-before-preview");

    fireEvent.click(screen.getByRole("button", { name: "Expand room timeline" }));
    expect(useCockpitStore.getState().selectedPhaseId).toBe(ARRIVAL_ID);
    rendered.unmount();
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-selected-before-preview");
  });

  it("starts an all-unavailable range in a locked, furniture-empty preview session", async () => {
    const missing = frame(ARRIVAL_ID, "Guest arrival", 0, {
      state: "missing",
      reason: "no_snapshot",
      message: "No frozen arrival layout.",
    });
    const invalid = frame(DINNER_ID, "Dinner service", 4, {
      state: "invalid",
      snapshotId: "abababab-abab-4bab-8bab-abababababab",
      snapshotStatus: "draft",
      createdAt: "2026-07-17T10:00:00.000Z",
      frozenAt: null,
      reason: "snapshot_status_invalid",
      message: "Dinner is not frozen.",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([missing, invalid]));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });

    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("unavailable");
    expect(useLayoutTimelinePreviewStore.getState().currentItems).toEqual([]);
    const before = useEditorStore.getState().objects;
    useEditorStore.getState().addObject("blocked-during-preview", 0, 0, 0);
    expect(useEditorStore.getState().objects).toBe(before);
  });

  it("shows an unavailable locked interval instead of bridging through an invalid phase", async () => {
    const invalid = frame(PARTY_ID, "Speeches", 2, {
      state: "invalid",
      snapshotId: "abababab-abab-4bab-8bab-abababababab",
      snapshotStatus: "frozen",
      createdAt: "2026-07-17T10:00:00.000Z",
      frozenAt: "2026-07-17T10:05:00.000Z",
      reason: "payload_schema_invalid",
      message: "The speeches layout is invalid.",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, invalid, dinner]));
    renderBottom();
    const slider = await screen.findByRole("slider", { name: /scrub room layout/i });
    fireEvent.change(slider, { target: { value: String(Date.parse("2026-07-18T18:30:00.000Z")) } });

    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("unavailable");
    expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(PARTY_ID);
    expect(useLayoutTimelinePreviewStore.getState().transition).toBeNull();
    expect(screen.getByLabelText("Guests: 120")).toBeTruthy();
    expect(screen.getByLabelText("Seated capacity: Unavailable")).toBeTruthy();
    const staffing = screen.getByLabelText("Staffing: Not recorded");
    expect(staffing.getAttribute("aria-description")).toContain("No staffing headcount is asserted");
    expect(screen.queryByLabelText(/Staffing: \d/u)).toBeNull();
    expect(screen.getByLabelText("Revenue: Unavailable")).toBeTruthy();
  });

  it("uses a static replace when a direct keyframe click skips a real unavailable phase", async () => {
    const invalid = frame(PARTY_ID, "Speeches", 2, {
      state: "invalid",
      snapshotId: "abababab-abab-4bab-8bab-abababababab",
      snapshotStatus: "frozen",
      createdAt: "2026-07-17T10:00:00.000Z",
      frozenAt: "2026-07-17T10:05:00.000Z",
      reason: "payload_schema_invalid",
      message: "The speeches layout is invalid.",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, invalid, dinner]));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.click(screen.getAllByRole(
      "button",
      { name: /Dinner service.*Frozen layout/i },
    )[0] ?? document.body);

    expect(useLayoutTimelinePreviewStore.getState().transition?.mode).toBe("cross-event-replace");
    expect(useLayoutTimelinePreviewStore.getState().transition?.itemTransitionPlan).toBeNull();
  });

  it("keeps an active room flip blank and locked when a blocker follows it", async () => {
    const earlierFlip = frame(FLIP_ID, "Room flip", 2, {
      state: "missing",
      reason: "room_flip_gap",
      message: "Operational room flip.",
    }, "room_flip");
    const invalidAfter = frame(PARTY_ID, "Inspection", 4, {
      state: "missing",
      reason: "no_snapshot",
      message: "No frozen inspection layout.",
    });
    const laterDinner = frame(
      DINNER_ID,
      "Dinner service",
      6,
      available(snapshotWith(2, 120), "ffffffff-ffff-4fff-8fff-ffffffffffff"),
    );
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([
      arrival,
      earlierFlip,
      invalidAfter,
      laterDinner,
    ]));
    renderBottom();
    const slider = await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.change(slider, {
      target: { value: String(Date.parse("2026-07-18T18:45:00.000Z")) },
    });

    expect(useLayoutTimelinePreviewStore.getState()).toMatchObject({
      mode: "unavailable",
      activeFrame: { phaseId: FLIP_ID },
      activeVenueRuntime: null,
      currentItems: [],
      captureItems: [],
      transition: null,
    });
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    expect(useCockpitStore.getState().selectedPhaseId).toBe(FLIP_ID);
  });

  it("keeps spatial morph for a direct click across only a canonical room-flip gap", async () => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, roomFlip, dinner]));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.click(screen.getAllByRole(
      "button",
      { name: /Dinner service.*Frozen layout/i },
    )[0] ?? document.body);

    expect(useLayoutTimelinePreviewStore.getState().transition?.mode).toBe("same-event-morph");
    expect(useLayoutTimelinePreviewStore.getState().transition?.itemTransitionPlan).not.toBeNull();
  });

  it("keeps real forward and reverse selections on the same cached physical endpoints", async () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextRequest = 0;
    let now = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
      nextRequest += 1;
      callbacks.set(nextRequest, callback);
      return nextRequest;
    });
    vi.stubGlobal("cancelAnimationFrame", (_request: number): void => undefined);
    vi.spyOn(performance, "now").mockImplementation(() => now);
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, roomFlip, dinner]));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.click(screen.getAllByRole(
      "button",
      { name: /Dinner service.*Frozen layout/i },
    )[0] ?? document.body);
    const forwardPlan = useLayoutTimelinePreviewStore.getState().transition?.itemTransitionPlan;
    if (forwardPlan === null || forwardPlan === undefined) {
      throw new Error("Expected a forward spatial transition plan");
    }
    const forwardRequest = nextRequest;
    now = 1_000;
    act(() => { callbacks.get(forwardRequest)?.(now); });

    fireEvent.click(screen.getAllByRole(
      "button",
      { name: /Guest arrival.*Frozen layout/i },
    )[0] ?? document.body);
    const reversePlan = useLayoutTimelinePreviewStore.getState().transition?.itemTransitionPlan;
    if (reversePlan === null || reversePlan === undefined) {
      throw new Error("Expected a reverse spatial transition plan");
    }

    expect(reversePlan.fromItems).toBe(forwardPlan.toItems);
    expect(reversePlan.toItems).toBe(forwardPlan.fromItems);
    const retained = timelineCaptureEndpointReuse(null, forwardPlan);
    const reused = timelineCaptureEndpointReuse(retained, reversePlan);
    expect(reused.physicalPlan).toBe(forwardPlan);
    expect(reused.activeFromUsesPhysicalTo).toBe(true);
    expect(reused.targetEndpoint).toBe("from");
  });

  it("does not spatially interpolate an active room flip across an earlier blocker", async () => {
    const invalid = frame(PARTY_ID, "Speeches", 2, {
      state: "invalid",
      snapshotId: "abababab-abab-4bab-8bab-abababababab",
      snapshotStatus: "frozen",
      createdAt: "2026-07-17T10:00:00.000Z",
      frozenAt: "2026-07-17T10:05:00.000Z",
      reason: "payload_schema_invalid",
      message: "The speeches layout is invalid.",
    });
    const laterFlip = frame(FLIP_ID, "Room flip", 4, {
      state: "missing",
      reason: "room_flip_gap",
      message: "Operational room flip.",
    }, "room_flip");
    const laterDinner = frame(
      DINNER_ID,
      "Dinner service",
      6,
      available(snapshotWith(2, 120), "ffffffff-ffff-4fff-8fff-ffffffffffff"),
    );
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([
      arrival,
      invalid,
      laterFlip,
      laterDinner,
    ]));
    renderBottom();
    const slider = await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.change(slider, {
      target: { value: String(Date.parse("2026-07-18T20:45:00.000Z")) },
    });

    expect(useLayoutTimelinePreviewStore.getState()).toMatchObject({
      mode: "unavailable",
      activeFrame: { phaseId: FLIP_ID },
      activeVenueRuntime: null,
      currentItems: [],
      captureItems: [],
      transition: null,
    });
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    expect(useCockpitStore.getState().selectedPhaseId).toBe(FLIP_ID);
  });

  it("keeps slider, selection, figures, and preview state coherent in an overlap", async () => {
    const overlappingInvalidBase = frame(PARTY_ID, "Overlap inspection", 0.5, {
      state: "invalid",
      snapshotId: "abababab-abab-4bab-8bab-abababababab",
      snapshotStatus: "frozen",
      createdAt: "2026-07-17T10:00:00.000Z",
      frozenAt: "2026-07-17T10:05:00.000Z",
      reason: "payload_schema_invalid",
      message: "The overlapping inspection layout is invalid.",
    });
    const overlappingInvalid: RoomLayoutTimelineFrame = {
      ...overlappingInvalidBase,
      guestCount: 91,
      figures: {
        ...overlappingInvalidBase.figures,
        guests: { value: 91, source: "phase" },
      },
    };
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, overlappingInvalid]));
    renderBottom();
    const slider = await screen.findByRole("slider", { name: /scrub room layout/i });
    fireEvent.change(slider, { target: { value: String(Date.parse("2026-07-18T16:45:00.000Z")) } });

    expect(slider.getAttribute("aria-valuetext"))
      .toMatch(/17:45 · Elaine & James · Overlap inspection · Saved layout invalid/u);
    const overlappingCards = screen.getAllByRole(
      "button",
      { name: /Overlap inspection.*Saved layout invalid/i },
    );
    expect(overlappingCards.every((card) => card.getAttribute("aria-pressed") === "true")).toBe(true);
    expect(screen.getByLabelText("Guests: 91")).toBeTruthy();
    expect(useCockpitStore.getState().selectedPhaseId).toBe(PARTY_ID);
    expect(useLayoutTimelinePreviewStore.getState()).toMatchObject({
      mode: "unavailable",
      activeFrame: { phaseId: PARTY_ID },
      unavailableMessage: "This phase's frozen layout did not pass its checks.",
      currentItems: [],
    });
  });

  it("uses identity-free empty previews before and after the room schedule, with navigation recovery", async () => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    renderBottom(undefined, [
      `/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`,
    ]);
    const slider = await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.change(slider, { target: { value: String(Date.parse("2026-07-18T15:30:00.000Z")) } });
    expect(slider.getAttribute("aria-valuetext")).toMatch(/16:30 · Schedule gap before Guest arrival/u);
    expect(useLayoutTimelinePreviewStore.getState()).toMatchObject({
      mode: "schedule-gap",
      activeFrame: null,
      currentItems: [],
    });
    expect(useCockpitStore.getState().selectedPhaseId).toBeNull();
    expect(screen.getByLabelText("Guests: —")).toBeTruthy();
    expect(screen.getByLabelText("Seated capacity: Unavailable")).toBeTruthy();
    expect(screen.getByLabelText("Staffing: —")).toBeTruthy();
    expect(screen.getByLabelText("Revenue: Unavailable")).toBeTruthy();
    expect(document.querySelectorAll('.layout-filmstrip__card[aria-pressed="true"]')).toHaveLength(0);
    await waitFor(() => {
      expect(screen.getByTestId("location-search").textContent).not.toContain("timelinePhaseId");
    });

    fireEvent.click(screen.getByRole("button", { name: "Next saved layout" }));
    await waitFor(() => { expect(useCockpitStore.getState().selectedPhaseId).toBe(ARRIVAL_ID); });

    fireEvent.change(slider, { target: { value: String(Date.parse("2026-07-18T22:00:00.000Z")) } });
    expect(slider.getAttribute("aria-valuetext")).toMatch(/23:00 · Schedule gap after Dinner service/u);
    expect(useLayoutTimelinePreviewStore.getState().activeFrame).toBeNull();
    expect(useCockpitStore.getState().selectedPhaseId).toBeNull();
    expect(screen.getByLabelText("Guests: —")).toBeTruthy();
    expect(document.querySelectorAll('.layout-filmstrip__card[aria-pressed="true"]')).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Previous saved layout" }));
    await waitFor(() => { expect(useCockpitStore.getState().selectedPhaseId).toBe(DINNER_ID); });
  });

  it("restores a locked empty schedule-gap preview after collapse and expand", async () => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    renderBottom();
    const slider = await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.change(slider, { target: { value: String(Date.parse("2026-07-18T15:30:00.000Z")) } });
    expect(useLayoutTimelinePreviewStore.getState()).toMatchObject({
      mode: "schedule-gap",
      activeFrame: null,
      currentItems: [],
    });
    expect(isLayoutTimelineMutationLocked()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Collapse room timeline" }));
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
    expect(isLayoutTimelineMutationLocked()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Expand room timeline" }));
    expect(useLayoutTimelinePreviewStore.getState()).toMatchObject({
      mode: "schedule-gap",
      activeFrame: null,
      unavailableMessage: "No room phase is scheduled yet.",
      currentItems: [],
    });
    expect(useCockpitStore.getState().selectedPhaseId).toBeNull();
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    expect(screen.getByLabelText("Guests: —")).toBeTruthy();
  });

  it("preserves preview identity continuously when the same dock crosses desktop and mobile shells", async () => {
    useCockpitStore.getState().selectPhase("phase-before-preview");
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));

    function Surface({ name }: { readonly name: "desktop" | "mobile" }): ReactElement {
      return <div data-surface={name}><CockpitBottom /></div>;
    }

    const rendered = render(
      <MemoryRouter initialEntries={["/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18"]}>
        <Surface name="desktop" />
      </MemoryRouter>,
    );
    await screen.findByRole("slider", { name: /scrub room layout/i });
    const dinnerCard = screen.getAllByRole("button", { name: /Dinner service.*Frozen layout/i }).at(-1);
    expect(dinnerCard).toBeDefined();
    if (dinnerCard === undefined) return;
    fireEvent.click(dinnerCard);
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(DINNER_ID);
    });
    expect(useCockpitStore.getState().selectedPhaseId).toBe(DINNER_ID);
    expect(isLayoutTimelineMutationLocked()).toBe(true);

    rendered.rerender(
      <MemoryRouter initialEntries={["/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18"]}>
        <Surface name="mobile" />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState()).toMatchObject({
        mode: "keyframe",
        activeFrame: { phaseId: DINNER_ID },
      });
    });
    expect(useCockpitStore.getState().selectedPhaseId).toBe(DINNER_ID);
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
    expect(isLayoutTimelineMutationLocked()).toBe(false);
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-before-preview");

    rendered.rerender(
      <MemoryRouter initialEntries={["/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18"]}>
        <Surface name="desktop" />
      </MemoryRouter>,
    );
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
    expect(isLayoutTimelineMutationLocked()).toBe(false);
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-before-preview");
    expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(1);
  });

  it("keeps an explicitly collapsed timeline inactive across a shell breakpoint", async () => {
    useCockpitStore.getState().selectPhase("phase-before-preview");
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));

    function Surface({ mobile }: { readonly mobile: boolean }): ReactElement {
      return <div className={mobile ? "is-mobile" : "is-desktop"}><CockpitBottom /></div>;
    }

    const rendered = render(
      <MemoryRouter initialEntries={["/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18"]}>
        <Surface mobile={false} />
      </MemoryRouter>,
    );
    await screen.findByRole("slider", { name: /scrub room layout/i });
    fireEvent.click(screen.getByRole("button", { name: "Collapse room timeline" }));
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
    expect(isLayoutTimelineMutationLocked()).toBe(false);

    rendered.rerender(
      <MemoryRouter initialEntries={["/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18"]}>
        <Surface mobile />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Expand room timeline" })).toBeTruthy();
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
    expect(isLayoutTimelineMutationLocked()).toBe(false);
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-before-preview");
  });

  it("returns to a long active phase after a nested later phase ends", async () => {
    const longArrival: RoomLayoutTimelineFrame = {
      ...arrival,
      endsAt: "2026-07-18T22:00:00.000Z",
    };
    const shortDinner = frame(
      DINNER_ID,
      "Short dinner",
      1,
      available(snapshotWith(2, 120), "ffffffff-ffff-4fff-8fff-ffffffffffff"),
    );
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([longArrival, shortDinner]));
    renderBottom();
    const slider = await screen.findByRole("slider", { name: /scrub room layout/i });
    fireEvent.change(slider, { target: { value: String(Date.parse("2026-07-18T19:00:00.000Z")) } });

    expect(slider.getAttribute("aria-valuetext"))
      .toMatch(/20:00 · Elaine & James · Guest arrival · Frozen layout/u);
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("keyframe");
    expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(ARRIVAL_ID);
    expect(useCockpitStore.getState().selectedPhaseId).toBe(ARRIVAL_ID);
    expect(screen.getByLabelText("Guests: 100")).toBeTruthy();
  });

  it("renders restricted revenue as authorization-only copy without leaking commercial fields", async () => {
    const restrictedArrival: RoomLayoutTimelineFrame = {
      ...arrival,
      figures: {
        ...arrival.figures,
        revenue: {
          state: "restricted",
          reason: "insufficient_commercial_access",
        },
      },
    };
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([restrictedArrival, dinner]));
    renderBottom();

    const revenue = await screen.findByLabelText("Revenue: Restricted");
    expect(revenue.getAttribute("aria-description"))
      .toBe("Commercial access is required to view this planning estimate.");
    expect(document.body.textContent).not.toContain("Wedding planning scenario");
    expect(document.body.textContent).not.toContain("GBP");
    expect(document.body.textContent).not.toContain("£28,750");
  });

  it("selects the exact leading and trailing unavailable phases instead of an adjacent keyframe", async () => {
    const leading = frame(LEADING_ID, "Early setup", -2, {
      state: "missing",
      reason: "no_snapshot",
      message: "No frozen early setup layout.",
    });
    const trailing = frame(TRAILING_ID, "Late breakdown", 8, {
      state: "missing",
      reason: "no_snapshot",
      message: "No frozen late breakdown layout.",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([leading, arrival, dinner, trailing]));
    renderBottom();
    const slider = await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.change(slider, { target: { value: String(Date.parse("2026-07-18T14:30:00.000Z")) } });
    expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(LEADING_ID);
    expect(useCockpitStore.getState().selectedPhaseId).toBe(LEADING_ID);
    expect(useLayoutTimelinePreviewStore.getState().unavailableMessage).toBe("No layout has been frozen for this phase.");

    fireEvent.change(slider, { target: { value: String(Date.parse("2026-07-19T00:30:00.000Z")) } });
    expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(TRAILING_ID);
    expect(useCockpitStore.getState().selectedPhaseId).toBe(TRAILING_ID);
    expect(useLayoutTimelinePreviewStore.getState().unavailableMessage).toBe("No layout has been frozen for this phase.");
  });

  it("keeps the preview empty and mutation-locked while Day to Week reloads", async () => {
    const week = deferred<RoomLayoutTimelineResponse>();
    timelineApi.getRoomLayoutTimeline.mockImplementation(async (query) => {
      if ("scope" in query && query.scope === "week") return week.promise;
      return responseForQuery(query, [arrival, dinner]);
    });
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("unavailable");
    expect(useLayoutTimelinePreviewStore.getState().activeFrame).toBeNull();
    expect(useLayoutTimelinePreviewStore.getState().currentItems).toEqual([]);
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    expect(screen.getByRole("button", { name: "Exit preview" })).toBeTruthy();
    const before = useEditorStore.getState().objects;
    useEditorStore.getState().addObject("blocked-during-range-load", 0, 0, 0);
    expect(useEditorStore.getState().objects).toBe(before);

    act(() => {
      week.resolve(response([arrival, dinner], "week", "2026-07-18"));
    });
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().mode).toBe("keyframe");
    });
  });

  it("masks the prior room synchronously during a same-date venue and space switch", async () => {
    const next = deferred<RoomLayoutTimelineResponse>();
    const nextVenueId = "33333333-3333-4333-8333-333333333333";
    const nextSpaceId = "44444444-4444-4444-8444-444444444444";
    timelineApi.getRoomLayoutTimeline
      .mockResolvedValueOnce(response([arrival, dinner]))
      .mockImplementationOnce(() => next.promise);
    renderBottom();
    await screen.findByLabelText("Revenue: £28,750");
    expect(screen.getAllByText("Elaine & James").length).toBeGreaterThan(0);

    act(() => {
      useEditorStore.setState({ venueId: nextVenueId, spaceId: nextSpaceId });
    });
    expect(screen.queryByLabelText("Revenue: £28,750")).toBeNull();
    expect(screen.queryByText("Elaine & James")).toBeNull();
    expect(screen.getByText("Opening the room's timeline…")).toBeTruthy();

    act(() => {
      next.resolve(response([], "day", "2026-07-18", nextVenueId, nextSpaceId));
    });
    // The link still names the first room's phase, which the new room does not hold.
    await screen.findByText("Phase not found on this day");
  });

  it.each([
    ["logout", null],
    ["planner role downgrade", {
      id: "admin-user",
      email: "admin@venue.test",
      role: "planner",
      platformRole: "none" as const,
      venueId: VENUE_ID,
      name: "Venue Planner",
    }],
  ] as const)("masks commercial and event data synchronously on %s", async (_label, nextUser) => {
    useAuthStore.getState().setUser({
      id: "admin-user",
      email: "admin@venue.test",
      role: "admin",
      platformRole: "none",
      venueId: VENUE_ID,
      name: "Venue Admin",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValueOnce(response([arrival, dinner]));
    renderBottom();
    await screen.findByLabelText("Revenue: £28,750");
    expect(screen.getAllByText("Elaine & James").length).toBeGreaterThan(0);

    act(() => {
      useAuthStore.getState().setUser(nextUser);
    });
    expect(screen.queryByLabelText("Revenue: £28,750")).toBeNull();
    expect(screen.queryByText("Elaine & James")).toBeNull();
    if (nextUser === null) {
      // Signed out with no event link: nothing to act on, so no card at all.
      expect(screen.queryByLabelText("Your event schedule")).toBeNull();
      expect(screen.queryByText("No event linked to this layout")).toBeNull();
    } else {
      const clientSchedule = screen.getByLabelText("Your event schedule");
      expect(clientSchedule.getAttribute("data-schedule-state")).toBe("none");
      expect(within(clientSchedule).getByText("No event linked to this layout")).toBeTruthy();
      expect(within(clientSchedule).getByText("You can keep working on your room plan.")).toBeTruthy();
    }
    expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(1);
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("inactive");
  });

  describe("the client schedule card for people outside the venue floor", () => {
    const EVENT_LINK = "/plan/cfg-1?eventId=11111111-1111-4111-8111-111111111111";

    it("shows a signed-out visitor no 'No event linked' card on an ordinary plan", () => {
      useAuthStore.getState().logout();
      renderBottom("/plan/cfg-1");
      expect(screen.queryByLabelText("Your event schedule")).toBeNull();
      expect(screen.queryByText("No event linked to this layout")).toBeNull();
      expect(document.querySelector(".cockpit-bottom")).toBeNull();
      expect(timelineApi.getRoomLayoutTimeline).not.toHaveBeenCalled();
    });

    it("shows nothing while the sign-in check runs, so a visitor never sees it flash", () => {
      useAuthStore.getState().setLoading(true);
      renderBottom("/plan/cfg-1");
      expect(screen.queryByLabelText("Your event schedule")).toBeNull();
    });

    it("shows the card once the check finds a signed-in client", () => {
      useAuthStore.getState().setLoading(true);
      renderBottom("/plan/cfg-1");
      expect(screen.queryByLabelText("Your event schedule")).toBeNull();
      act(() => {
        useAuthStore.getState().setUser({ id: "client-1", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "Client" });
      });
      const card = screen.getByLabelText("Your event schedule");
      expect(within(card).getByText("No event linked to this layout")).toBeTruthy();
    });

    it("keeps the card for a signed-in account outside the floor, such as sales", () => {
      useAuthStore.getState().setUser({ id: "sales-1", email: "sales@example.test", role: "sales", platformRole: "none", venueId: VENUE_ID, name: "Sales" });
      renderBottom("/plan/cfg-1");
      const card = screen.getByLabelText("Your event schedule");
      expect(card.getAttribute("data-schedule-state")).toBe("none");
      expect(within(card).getByText("No event linked to this layout")).toBeTruthy();
    });

    it("keeps the card for a signed-out visitor who came by an event link, with the way to sign in", () => {
      useAuthStore.getState().logout();
      renderBottom(EVENT_LINK);
      const card = screen.getByLabelText("Your event schedule");
      expect(card.getAttribute("data-schedule-state")).toBe("sign-in-required");
      expect(within(card).getByText("Sign in to view your schedule")).toBeTruthy();
      expect(timelineApi.getRoomLayoutTimeline).not.toHaveBeenCalled();
    });

    it("treats a blank event link as no link", () => {
      useAuthStore.getState().logout();
      renderBottom("/plan/cfg-1?eventId=%20");
      expect(screen.queryByLabelText("Your event schedule")).toBeNull();
    });

    it("hides the card when a signed-in client signs out", () => {
      useAuthStore.getState().setUser({ id: "client-1", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "Client" });
      renderBottom("/plan/cfg-1");
      expect(screen.getByLabelText("Your event schedule")).toBeTruthy();
      act(() => { useAuthStore.getState().logout(); });
      expect(screen.queryByLabelText("Your event schedule")).toBeNull();
    });
  });

  it("starts the internal read only after an anonymous user signs in with authority", async () => {
    useAuthStore.getState().logout();
    timelineApi.getRoomLayoutTimeline.mockResolvedValueOnce(response([arrival, dinner]));
    renderBottom();
    expect(timelineApi.getRoomLayoutTimeline).not.toHaveBeenCalled();
    expect(screen.queryByText("Room timeline unavailable")).toBeNull();

    act(() => {
      useAuthStore.getState().setUser({
        id: "admin-user",
        email: "admin@venue.test",
        role: "admin",
        platformRole: "none",
        venueId: VENUE_ID,
        name: "Venue Admin",
      });
    });

    expect(await screen.findByLabelText("Revenue: £28,750")).toBeTruthy();
    expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(1);
  });

  it("hides freeze when the active frame belongs to another event", async () => {
    const charityParty: RoomLayoutTimelineFrame = {
      ...party,
      eventId: SECOND_EVENT_ID,
      eventName: "Charity Gala",
    };
    useAuthStore.getState().setUser({
      id: "staff-user",
      email: "staff@venue.test",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
      name: "Venue Staff",
    });
    eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START));
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, charityParty]));
    renderBottom(`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`);

    await screen.findByRole("button", { name: "Exit preview" });
    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(await screen.findByRole("button", { name: "Freeze current saved plan" })).toBeTruthy();
    const charityCard = (await screen.findAllByRole(
      "button",
      { name: /Charity Gala.*Evening party.*Frozen layout/i },
    )).at(-1);
    expect(charityCard).toBeDefined();
    if (charityCard === undefined) return;
    fireEvent.click(charityCard);
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Freeze current saved plan" })).toBeNull();
    });
  });

  it("hides freeze when the linked phase belongs to another space", async () => {
    const wrongSpaceId = "45454545-4545-4545-8545-454545454545";
    const graph = linkedEventGraph(START, [ARRIVAL_ID, DINNER_ID]);
    useAuthStore.getState().setUser({
      id: "staff-user",
      email: "staff@venue.test",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
      name: "Venue Staff",
    });
    eventsApi.getEventPhaseGraph.mockResolvedValue({
      ...graph,
      phases: graph.phases.map((phase) => (
        phase.id === ARRIVAL_ID ? { ...phase, spaceId: wrongSpaceId } : phase
      )),
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    renderBottom(`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`);

    await screen.findByRole("button", { name: "Exit preview" });
    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(screen.queryByRole("button", { name: "Freeze current saved plan" })).toBeNull();
  });

  it("re-enables superseding freeze when the saved configuration identity changes", async () => {
    const nextConfigurationId = "56565656-5656-4656-8656-565656565656";
    useAuthStore.getState().setUser({
      id: "staff-user",
      email: "staff@venue.test",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
      name: "Venue Staff",
    });
    eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START));
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    const pendingFreeze = deferred<FreezePhaseLayoutSnapshotResponse>();
    timelineApi.freezePhaseLayoutSnapshot.mockImplementationOnce(() => pendingFreeze.promise);
    renderBottom(`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`);

    await screen.findByRole("button", { name: "Exit preview" });
    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    const firstFreeze = await screen.findByRole("button", { name: "Freeze current saved plan" });
    fireEvent.click(firstFreeze);
    // Working, it takes no press (it keeps the keyboard, so it is not switched off).
    await waitFor(() => { expect(firstFreeze.getAttribute("aria-disabled")).toBe("true"); });

    act(() => {
      useEditorStore.setState({ configId: nextConfigurationId });
    });
    const nextFreeze = screen.getByRole("button", { name: "Freeze current saved plan" });
    expect(nextFreeze).not.toBe(firstFreeze);
    expect(nextFreeze.hasAttribute("disabled")).toBe(false);
    expect(nextFreeze.getAttribute("aria-disabled")).toBeNull();
  });

  it("keeps Exit available through a range error and restores the pre-preview phase", async () => {
    useCockpitStore.getState().selectPhase("phase-before-preview");
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) => {
      if ("scope" in query && query.scope === "week") return Promise.reject(new Error("offline"));
      return Promise.resolve(responseForQuery(query, [arrival, dinner]));
    });
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    await screen.findByText("Room timeline unavailable");
    expect(useLayoutTimelinePreviewStore.getState().isLoading).toBe(false);
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(isLayoutTimelineMutationLocked()).toBe(false);
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-before-preview");
  });

  it("keeps Exit available when the new range has one phase, then restores and hides the dock", async () => {
    useCockpitStore.getState().selectPhase("phase-before-preview");
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) => {
      if ("scope" in query && query.scope === "week") return Promise.resolve(responseForQuery(query, [arrival]));
      return Promise.resolve(responseForQuery(query, [arrival, dinner]));
    });
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().unavailableMessage)
        .toBe("Only one room phase is scheduled in this range.");
    });
    expect(useLayoutTimelinePreviewStore.getState().isLoading).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(isLayoutTimelineMutationLocked()).toBe(false);
    expect(useCockpitStore.getState().selectedPhaseId).toBe("phase-before-preview");
    await waitFor(() => { expect(screen.queryByTestId("cockpit-bottom")).toBeNull(); });
  });

  // The stage is empty there; naming the range's one phase with its state
  // read as that phase's layout being empty.
  it("names no phase over the empty stage when a preview moves to a range of one phase", async () => {
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) => {
      if ("scope" in query && query.scope === "week") return Promise.resolve(responseForQuery(query, [arrival]));
      return Promise.resolve(responseForQuery(query, [arrival, dinner]));
    });
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().unavailableMessage)
        .toBe("Only one room phase is scheduled in this range.");
    });
    const line = screen.getByTestId("cockpit-bottom").querySelector(".layout-compact-state");
    expect(line?.querySelector("strong")?.textContent).toBe("One phase in this range");
    expect(line?.textContent).not.toContain("Guest arrival");
  });

  it("ends range activity when an active preview resolves to an empty schedule", async () => {
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) => Promise.resolve(
      responseForQuery(query, "scope" in query && query.scope === "week" ? [] : [arrival, dinner]),
    ));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().unavailableMessage)
        .toBe("No room phases are scheduled in this range.");
    });
    expect(useLayoutTimelinePreviewStore.getState().isLoading).toBe(false);
    expect(isLayoutTimelineMutationLocked()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
    expect(isLayoutTimelineMutationLocked()).toBe(false);
  });

  it("does not let Space on a focused control also toggle playback", async () => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });
    const week = screen.getByRole("button", { name: "Week" });
    week.focus();
    fireEvent.keyDown(week, { key: " ", code: "Space" });
    fireEvent.keyUp(week, { key: " ", code: "Space" });
    expect(screen.queryByRole("button", { name: /pause timeline/i })).toBeNull();

    const dock = screen.getByTestId("cockpit-bottom");
    fireEvent.pointerDown(dock);
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    expect(screen.getByRole("button", { name: /pause timeline/i })).toBeTruthy();
  });

  it("plays on a tap of Space, not on a hold, nor when the window lets the key go", async () => {
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner]));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });
    fireEvent.pointerDown(screen.getByTestId("cockpit-bottom"));
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);

    const held = fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(held).toBe(false);
    expect(fireEvent.keyDown(window, { key: " ", code: "Space", repeat: true })).toBe(false);
    now.mockReturnValue(1_500);
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    expect(screen.queryByRole("button", { name: /pause timeline/i })).toBeNull();

    now.mockReturnValue(2_000);
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event("blur")); });
    focus.mockRestore();
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    expect(screen.queryByRole("button", { name: /pause timeline/i })).toBeNull();

    fireEvent.keyDown(window, { key: " ", code: "Space" });
    now.mockReturnValue(2_200);
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    expect(screen.getByRole("button", { name: /pause timeline/i })).toBeTruthy();
  });

  it("keeps playback honest across leading, invalid, and trailing intervals", async () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextRequest = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
      nextRequest += 1;
      callbacks.set(nextRequest, callback);
      return nextRequest;
    });
    vi.stubGlobal("cancelAnimationFrame", (_request: number): void => undefined);
    vi.spyOn(performance, "now").mockReturnValue(0);
    const invalid = frame(PARTY_ID, "Speeches", 2, {
      state: "invalid",
      snapshotId: "abababab-abab-4bab-8bab-abababababab",
      snapshotStatus: "frozen",
      createdAt: "2026-07-17T10:00:00.000Z",
      frozenAt: "2026-07-17T10:05:00.000Z",
      reason: "payload_schema_invalid",
      message: "The speeches layout is invalid.",
    });
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, invalid, dinner]));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });
    fireEvent.click(screen.getByRole("button", { name: /play full timeline/i }));

    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("schedule-gap");
    act(() => { callbacks.get(nextRequest)?.(5_000); });
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("keyframe");
    expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(ARRIVAL_ID);
    act(() => { callbacks.get(nextRequest)?.(9_375); });
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("unavailable");
    expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(PARTY_ID);
    act(() => { callbacks.get(nextRequest)?.(17_500); });
    expect(useLayoutTimelinePreviewStore.getState().mode).toBe("schedule-gap");
    expect(useLayoutTimelinePreviewStore.getState().currentItems).toEqual([]);
  });

  it("starts an interrupted morph from the rendered items and ignores the stale RAF", async () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextRequest = 0;
    let now = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
      nextRequest += 1;
      callbacks.set(nextRequest, callback);
      return nextRequest;
    });
    vi.stubGlobal("cancelAnimationFrame", (_request: number): void => undefined);
    vi.spyOn(performance, "now").mockImplementation(() => now);
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner, party]));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });

    fireEvent.click(screen.getAllByRole("button", { name: /dinner service.*frozen layout/i })[0] ?? document.body);
    const firstRequest = nextRequest;
    now = 240;
    act(() => { callbacks.get(firstRequest)?.(now); });
    const renderedBeforeInterrupt = useLayoutTimelinePreviewStore.getState().currentItems;

    fireEvent.click(screen.getAllByRole("button", { name: /evening party.*frozen layout/i })[0] ?? document.body);
    expect(useLayoutTimelinePreviewStore.getState().transition?.fromItems).toBe(renderedBeforeInterrupt);
    const secondRequest = nextRequest;
    expect(useLayoutTimelinePreviewStore.getState().transition?.toFrame.phaseId).toBe(PARTY_ID);
    act(() => { callbacks.get(firstRequest)?.(900); });
    expect(useLayoutTimelinePreviewStore.getState().transition?.toFrame.phaseId).toBe(PARTY_ID);
    now = 920;
    act(() => { callbacks.get(secondRequest)?.(now); });
    expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(PARTY_ID);
  });

  it("hydrates scope, date, and phase again when browser history changes", async () => {
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
      Promise.resolve(responseForQuery(query, [arrival, dinner])),
    );
    renderBottom(undefined, [
      `/plan/cfg-1?timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`,
      `/plan/cfg-1?timelineScope=day&timelineDate=2026-07-19&timelinePhaseId=${DINNER_ID}`,
    ]);

    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(DINNER_ID);
    });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => {
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.some(([query]) =>
        "scope" in query && query.anchorDate === "2026-07-18",
      )).toBe(true);
    });
    await waitFor(() => {
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(ARRIVAL_ID);
    });
  });

  it("does not let linked-event auto-anchor overwrite an explicit persisted date", async () => {
    eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph("2026-06-14T16:00:00.000Z"));
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([]));
    renderBottom(`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18`);

    await waitFor(() => {
      expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalled();
    });
    expect(timelineApi.getRoomLayoutTimeline.mock.calls.every(([query]) =>
      "scope" in query && query.anchorDate === "2026-07-18",
    )).toBe(true);
  });

  it("recomputes an automatic venue-local anchor when an explicit date is removed from the URL", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-07-18T12:00:00.000Z"));
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
      Promise.resolve(responseForQuery(query, [])),
    );
    renderBottom(undefined, ["/plan/cfg-1?timelineScope=day&timelineDate=2026-06-01"]);

    await waitFor(() => {
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => query))
        .toContainEqual(expect.objectContaining({ anchorDate: "2026-06-01" }));
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear timeline date" }));
    await waitFor(() => {
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => query))
        .toContainEqual(expect.objectContaining({ anchorDate: "2026-07-18" }));
    });
  });

  it("reconciles an automatic anchor again after the selected room changes", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-07-18T04:30:00.000Z"));
    const nextVenueId = "56565656-5656-4656-8656-565656565656";
    const nextSpaceId = "67676767-6767-4676-8676-676767676767";
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) => Promise.resolve(
      responseForQueryInZone(
        query,
        [],
        query.venueId === nextVenueId ? "America/Los_Angeles" : "Europe/London",
      ),
    ));
    renderBottom("/plan/cfg-1?timelineScope=day");

    await waitFor(() => {
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => query))
        .toContainEqual(expect.objectContaining({
          venueId: VENUE_ID,
          spaceId: SPACE_ID,
          anchorDate: "2026-07-18",
        }));
    });
    act(() => {
      useEditorStore.setState({ venueId: nextVenueId, spaceId: nextSpaceId });
    });
    await waitFor(() => {
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => query))
        .toContainEqual(expect.objectContaining({
          venueId: nextVenueId,
          spaceId: nextSpaceId,
          anchorDate: "2026-07-17",
        }));
    });
  });

  it("rejects impossible deep-link calendar dates without rolling them forward", async () => {
    expect(isValidTimelineDeepLinkDate("2028-02-29")).toBe(true);
    expect(isValidTimelineDeepLinkDate("2026-02-29")).toBe(false);
    expect(isValidTimelineDeepLinkDate("2026-04-31")).toBe(false);
    // Noon UTC is the 18th for a browser in UTC; in Honolulu it is still the
    // 17th, so the browser's zone is pinned.
    pinBrowserTimeZone("UTC");
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-07-18T12:00:00.000Z"));
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
      Promise.resolve(responseForQuery(query, [])),
    );
    renderBottom("/plan/cfg-1?timelineScope=day&timelineDate=2026-02-30");

    await waitFor(() => { expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalled(); });
    expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => query))
      .not.toContainEqual(expect.objectContaining({ anchorDate: "2026-02-30" }));
    expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => query))
      .toContainEqual(expect.objectContaining({ anchorDate: "2026-07-18" }));
  });

  it("uses civil Monday for an early-Monday Week load and scope switch", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-07-20T00:30:00.000Z"));
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
      Promise.resolve(responseForQuery(query, [arrival, dinner])),
    );
    const first = renderBottom("/plan/cfg-1?timelineScope=week");
    await waitFor(() => {
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => query))
        .toContainEqual(expect.objectContaining({ scope: "week", anchorDate: "2026-07-20" }));
    });
    first.unmount();
    vi.clearAllMocks();
    useLayoutTimelinePreviewStore.getState().clear();
    useCockpitStore.getState().reset();
    useEditorStore.setState({ venueId: VENUE_ID, spaceId: SPACE_ID });
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
      Promise.resolve(responseForQuery(query, [arrival, dinner])),
    );

    renderBottom("/plan/cfg-1?timelineScope=day");
    await waitFor(() => {
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => query))
        .toContainEqual(expect.objectContaining({ scope: "day", anchorDate: "2026-07-19" }));
    });
    await screen.findByRole("slider", { name: /scrub room layout/i });
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    await waitFor(() => {
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => query))
        .toContainEqual(expect.objectContaining({ scope: "week", anchorDate: "2026-07-20" }));
    });
  });

  it("never persists the previous date when a linked-event anchor changes and its new range fails", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-07-18T12:00:00.000Z"));
    const event = deferred<EventPhaseGraph>();
    const searches: string[] = [];
    eventsApi.getEventPhaseGraph.mockReturnValue(event.promise);
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) => {
      if ("scope" in query && query.anchorDate === "2026-06-14") {
        return Promise.reject(new Error("Event range offline"));
      }
      return Promise.resolve(responseForQuery(query, [arrival, dinner]));
    });
    function ObserveSearch(): ReactElement {
      const { search } = useLocation();
      useEffect(() => {
        searches.push(search);
      }, [search]);
      return <output data-testid="location-search">{search}</output>;
    }
    render(
      <MemoryRouter initialEntries={[`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day`]}>
        <CockpitBottom />
        <ObserveSearch />
      </MemoryRouter>,
    );
    await screen.findByRole("slider", { name: /scrub room layout/i });
    act(() => {
      event.resolve(linkedEventGraph("2026-06-14T16:00:00.000Z"));
    });
    await screen.findByText("Room timeline unavailable");

    expect(timelineApi.getRoomLayoutTimeline.mock.calls.at(-1)?.[0])
      .toMatchObject({ scope: "day", anchorDate: "2026-06-14" });
    expect(searches.some((search) => new URLSearchParams(search).get("timelineDate") === "2026-07-18"))
      .toBe(false);
    expect(screen.getByTestId("location-search").textContent).not.toContain("timelineDate=2026-07-18");
  });

  it.each(["UTC", "Europe/London"])("preserves an explicit date reached through history while changing linked-event scope (browser %s)", async (browserZone) => {
    const browserOptions = new Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...browserOptions, timeZone: browserZone,
    });
    eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph("2026-06-14T16:00:00.000Z"));
    timelineApi.getRoomLayoutTimeline.mockImplementation((query) =>
      Promise.resolve(responseForQuery(query, [arrival, dinner])),
    );
    renderBottom(undefined, [
      `/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${ARRIVAL_ID}`,
      `/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=week`,
    ]);

    await screen.findByRole("slider", { name: /scrub room layout/i });
    await waitFor(() => {
      expect(screen.getByTestId("location-search").textContent).toContain("timelineDate=2026-06-14");
    });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => {
      expect(screen.getByTestId("location-search").textContent).toContain("timelineScope=day");
    });
    await waitFor(() => {
      expect(timelineApi.getRoomLayoutTimeline.mock.calls.map(([query]) => query))
        .toContainEqual(expect.objectContaining({ scope: "day", anchorDate: "2026-07-18" }));
    });
    const lastQuery = timelineApi.getRoomLayoutTimeline.mock.calls.at(-1)?.[0];
    expect(lastQuery).toMatchObject({ scope: "day", anchorDate: "2026-07-18" });
  });

  it("bounds mounted canonical previews while every frame card remains navigable", async () => {
    const frames = Array.from({ length: 20 }, (_, index) => frame(
      `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      `Phase ${String(index + 1)}`,
      index,
      available(
        snapshotWith(index, 100 + index),
        `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      ),
    ));
    timelineApi.getRoomLayoutTimeline.mockResolvedValue(response(frames));
    renderBottom();
    await screen.findByRole("slider", { name: /scrub room layout/i });

    expect(document.querySelectorAll(".layout-filmstrip__card")).toHaveLength(20);
    expect(screen.getAllByRole("img", { name: /canonical plan preview/i }).length)
      .toBeLessThanOrEqual(MAX_MOUNTED_TIMELINE_THUMBNAILS);
    expect(Array.from({ length: 20 }, (_, index) => shouldMountTimelineThumbnail(index, 10))
      .filter(Boolean)).toHaveLength(MAX_MOUNTED_TIMELINE_THUMBNAILS);
  });

  // The freeze writes what the hallkeeper sets out from, so its answer is for
  // the phase it was pressed on: the bar stays there once the timeline is read
  // back, and an answer that comes after the action has gone is said all the
  // same, naming its phase.
  describe("a freeze and what comes of it on a day of several phases", () => {
    const FREEZE = "Freeze current saved plan";
    const SAVED = "Frozen layout saved.";
    const NOT_CONFIRMED = "The freeze was not confirmed. Reload the planner to see whether it was saved.";
    const partyFrozen = frame(PARTY_ID, "Evening party", 6, available(snapshotWith(5, 150), "45454545-4545-4545-8545-454545454545"));

    /** The phase the bar is on: the one its next freeze is for. */
    const phaseOnBar = (): string | null =>
      screen.getByTestId("cockpit-bottom").querySelector('.layout-phase[aria-pressed="true"] .layout-phase__name')?.textContent ?? null;
    const phase = (name: string): HTMLElement => {
      const found = [...document.querySelectorAll<HTMLElement>(".layout-phase")].find((one) => one.querySelector(".layout-phase__name")?.textContent === name);
      if (found === undefined) throw new Error(`no ${name} on the bar`);
      return found;
    };
    const frozenFor = (): readonly string[] => timelineApi.freezePhaseLayoutSnapshot.mock.calls.map(([params]) => params.phaseId);

    /** The day opened on the evening party by a link, and its preview left: the bar is on the party. */
    async function onTheParty(frames: readonly RoomLayoutTimelineFrame[] = [arrival, dinner, party]): Promise<HTMLElement> {
      timelineApi.getRoomLayoutTimeline.mockResolvedValueOnce(response(frames));
      eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START, [ARRIVAL_ID, DINNER_ID, PARTY_ID, LEADING_ID]));
      renderBottom(`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18&timelinePhaseId=${PARTY_ID}`);
      // The way out is there from the first moment. Taken while the phase is still opening, it leads back to the day's first.
      const exit = await screen.findByRole("button", { name: "Exit preview" });
      await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().mode).toBe("keyframe"); });
      fireEvent.click(exit);
      const freeze = await screen.findByRole("button", { name: FREEZE });
      expect(phaseOnBar()).toBe("Evening party");
      return freeze;
    }

    beforeEach(() => {
      // Moves between phases settle in one step, so no case waits on a spring.
      vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(() => false),
      }));
      useEditorStore.setState({ configRevision: 7 });
    });
    afterEach(() => { useEditorStore.setState({ configRevision: null, isDirty: false }); });

    it.each([
      ["the same phases", [arrival, dinner, partyFrozen]],
      ["a phase a colleague added before it", [frame(LEADING_ID, "Drinks", -1, available(snapshotWith(1, 90), "17171717-1717-4717-8717-171717171717")), arrival, dinner, partyFrozen]],
    ] as const)("stays on the phase it froze once the timeline is read back with %s, so a second press is for that phase", async (_label, readBack) => {
      const reading = deferred<RoomLayoutTimelineResponse>();
      const freeze = await onTheParty();
      timelineApi.getRoomLayoutTimeline.mockReturnValue(reading.promise);
      timelineApi.freezePhaseLayoutSnapshot.mockResolvedValueOnce(freezeResult(PARTY_ID));
      freeze.focus();
      fireEvent.click(freeze);
      expect(await screen.findByText(SAVED)).toBeTruthy();
      await waitFor(() => { expect(phaseOnBar()).toBeNull(); });

      await act(async () => { reading.resolve(response(readBack)); await Promise.resolve(); });
      await waitFor(() => { expect(phaseOnBar()).not.toBeNull(); });
      expect(phaseOnBar()).toBe("Evening party");
      expect(freeze.isConnected).toBe(true);
      expect(document.activeElement).toBe(freeze);
      expect(screen.getByText(SAVED)).toBeTruthy();

      // The server holds it already, and says so.
      timelineApi.freezePhaseLayoutSnapshot.mockResolvedValueOnce({ ...freezeResult(PARTY_ID), outcome: "already_current" });
      fireEvent.click(screen.getByRole("button", { name: FREEZE }));
      expect(await screen.findByText("This frozen layout is already current.")).toBeTruthy();
      expect(frozenFor()).toEqual([PARTY_ID, PARTY_ID]);
    });

    it("can be pressed again for a plan a colleague has changed since, and claims nothing for it before", async () => {
      const freeze = await onTheParty();
      timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner, partyFrozen]));
      timelineApi.freezePhaseLayoutSnapshot.mockResolvedValue(freezeResult(PARTY_ID));
      fireEvent.click(freeze);
      expect(await screen.findByText(SAVED)).toBeTruthy();
      await waitFor(() => { expect(timelineApi.getRoomLayoutTimeline).toHaveBeenCalledTimes(2); });
      await waitFor(() => { expect(phaseOnBar()).toBe("Evening party"); });

      // Their save reaches this planner, which had nothing unsaved of its own.
      act(() => { useEditorStore.setState({ configRevision: 8 }); });
      expect(screen.queryByText(SAVED)).toBeNull();
      const again = screen.getByRole("button", { name: FREEZE });
      expect(again.getAttribute("aria-disabled")).toBeNull();
      fireEvent.click(again);
      expect(await screen.findByText(SAVED)).toBeTruthy();
      expect(frozenFor()).toEqual([PARTY_ID, PARTY_ID]);
    });

    it("answers a press after a lost answer with what the server holds", async () => {
      const freeze = await onTheParty();
      timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner, partyFrozen]));
      timelineApi.freezePhaseLayoutSnapshot.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      fireEvent.click(freeze);
      expect((await screen.findByRole("alert")).textContent).toBe(NOT_CONFIRMED);
      expect(freeze.getAttribute("aria-disabled")).toBeNull();

      timelineApi.freezePhaseLayoutSnapshot.mockResolvedValueOnce({ ...freezeResult(PARTY_ID), outcome: "already_current" });
      fireEvent.click(freeze);
      expect(await screen.findByText("This frozen layout is already current.")).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(frozenFor()).toEqual([PARTY_ID, PARTY_ID]);
    });

    it.each([
      ["while the stage is still moving to it", "moving"],
      ["in the moment the stage shows it, before the bar is drawn on it", "as it is shown"],
      ["once the bar is on it too", "shown"],
    ] as const)("says a freeze saved after another phase was opened, %s, and leaves that phase on the stage", async (_label, when) => {
      const answer = deferred<FreezePhaseLayoutSnapshotResponse>();
      const reading = deferred<RoomLayoutTimelineResponse>();
      const freeze = await onTheParty();
      timelineApi.getRoomLayoutTimeline.mockReturnValue(reading.promise);
      timelineApi.freezePhaseLayoutSnapshot.mockReturnValueOnce(answer.promise);
      fireEvent.click(freeze);
      await waitFor(() => { expect(frozenFor()).toEqual([PARTY_ID]); });
      if (when === "as it is shown") {
        const stop = useLayoutTimelinePreviewStore.subscribe((stage) => {
          if (stage.mode === "keyframe" && stage.activeFrame?.phaseId === DINNER_ID) answer.resolve(freezeResult(PARTY_ID));
        });
        onTestFinished(() => { stop(); });
      }
      fireEvent.click(phase("Dinner service"));
      expect(useLayoutTimelinePreviewStore.getState().mode).toBe("transition");
      if (when === "shown") {
        await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().mode).toBe("keyframe"); });
        await waitFor(() => { expect(phaseOnBar()).toBe("Dinner service"); });
      }
      if (when !== "as it is shown") await act(async () => { answer.resolve(freezeResult(PARTY_ID)); await answer.promise; });
      expect((await screen.findByText(`Evening party: ${SAVED}`)).closest("p")?.getAttribute("role")).toBe("status");

      // The timeline is read back: its phases go, and come again.
      await waitFor(() => { expect(phaseOnBar()).toBeNull(); });
      await act(async () => { reading.resolve(response([arrival, dinner, partyFrozen])); await reading.promise; });
      await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().mode).toBe("keyframe"); });
      expect(useLayoutTimelinePreviewStore.getState().activeFrame?.phaseId).toBe(DINNER_ID);
    });

    it("lets the line of a freeze that was saved go by itself, and keeps the line of one that was not", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const saved = deferred<FreezePhaseLayoutSnapshotResponse>();
        const freeze = await onTheParty();
        timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival, dinner, partyFrozen]));
        timelineApi.freezePhaseLayoutSnapshot.mockReturnValueOnce(saved.promise);
        fireEvent.click(freeze);
        await waitFor(() => { expect(frozenFor()).toEqual([PARTY_ID]); });
        fireEvent.click(phase("Dinner service"));
        await act(async () => { saved.resolve(freezeResult(PARTY_ID)); await saved.promise; });
        expect(await screen.findByText(`Evening party: ${SAVED}`)).toBeTruthy();
        await act(async () => { await vi.advanceTimersByTimeAsync(8_100); });
        expect(screen.queryByText(`Evening party: ${SAVED}`)).toBeNull();

        const lost = deferred<FreezePhaseLayoutSnapshotResponse>();
        timelineApi.freezePhaseLayoutSnapshot.mockReturnValueOnce(lost.promise);
        fireEvent.click(await screen.findByRole("button", { name: "Exit preview" }));
        fireEvent.click(await screen.findByRole("button", { name: FREEZE }));
        await waitFor(() => { expect(frozenFor()).toEqual([PARTY_ID, DINNER_ID]); });
        fireEvent.click(phase("Evening party"));
        await act(async () => { lost.reject(new TypeError("Failed to fetch")); await Promise.resolve(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
        expect(screen.getByRole("alert").textContent).toBe(`Dinner service: ${NOT_CONFIRMED}`);
      } finally {
        vi.useRealTimers();
      }
    });

    it("says a freeze that was not confirmed after another phase was opened, until the next freeze is pressed", async () => {
      const answer = deferred<FreezePhaseLayoutSnapshotResponse>();
      const freeze = await onTheParty();
      timelineApi.freezePhaseLayoutSnapshot.mockReturnValueOnce(answer.promise);
      fireEvent.click(freeze);
      await waitFor(() => { expect(frozenFor()).toEqual([PARTY_ID]); });
      fireEvent.click(phase("Dinner service"));
      await waitFor(() => { expect(useLayoutTimelinePreviewStore.getState().mode).toBe("keyframe"); });

      await act(async () => { answer.reject(new TypeError("Failed to fetch")); await Promise.resolve(); });
      const said = `Evening party: ${NOT_CONFIRMED}`;
      expect((await screen.findByRole("alert")).textContent).toBe(said);
      fireEvent.click(screen.getByRole("button", { name: "Exit preview" }));
      expect(screen.getByRole("alert").textContent).toBe(said);

      timelineApi.freezePhaseLayoutSnapshot.mockReturnValueOnce(new Promise(() => undefined));
      fireEvent.click(await screen.findByRole("button", { name: FREEZE }));
      await waitFor(() => { expect(screen.queryByRole("alert")).toBeNull(); });
    });

    it("says it on another day too, and keeps it to the plan it was for", async () => {
      const answer = deferred<FreezePhaseLayoutSnapshotResponse>();
      const freeze = await onTheParty();
      timelineApi.getRoomLayoutTimeline.mockImplementation((query) => Promise.resolve(responseForQuery(query, [])));
      timelineApi.freezePhaseLayoutSnapshot.mockReturnValueOnce(answer.promise);
      fireEvent.click(freeze);
      await waitFor(() => { expect(frozenFor()).toEqual([PARTY_ID]); });
      fireEvent.click(screen.getByRole("button", { name: "Next day" }));
      await waitFor(() => { expect(screen.queryByRole("button", { name: /freez/iu })).toBeNull(); });

      await act(async () => { answer.reject(new ApiError(409, "Changed.", "CONFIGURATION_CHANGED_DURING_FREEZE")); await Promise.resolve(); });
      expect((await screen.findByRole("alert")).textContent)
        .toBe("Evening party: The layout changed while it was being frozen, so nothing was frozen. Try again.");
      act(() => { useEditorStore.setState({ configId: "56565656-5656-4656-8656-565656565656" }); });
      expect(screen.queryByText(/^Evening party:/u)).toBeNull();
    });

    it("sends nothing once another phase is open, and says that nothing was frozen", async () => {
      const freeze = await onTheParty();
      // Both in one breath: the preview opens before the freeze is sent.
      fireEvent.click(freeze);
      fireEvent.click(phase("Dinner service"));
      expect((await screen.findByRole("alert")).textContent)
        .toBe("Evening party: A preview opened before the freeze was sent, so nothing was frozen. Exit the preview and freeze again.");
      expect(timelineApi.freezePhaseLayoutSnapshot).not.toHaveBeenCalled();
    });

    it("says how a freeze ended on a day of one phase whose plan changed meanwhile, when the bar has gone", async () => {
      const answer = deferred<FreezePhaseLayoutSnapshotResponse>();
      timelineApi.getRoomLayoutTimeline.mockResolvedValue(response([arrival]));
      eventsApi.getEventPhaseGraph.mockResolvedValue(linkedEventGraph(START, [ARRIVAL_ID]));
      timelineApi.freezePhaseLayoutSnapshot.mockReturnValueOnce(answer.promise);
      renderBottom(`/plan/cfg-1?eventId=${EVENT_ID}&timelineScope=day&timelineDate=2026-07-18`);
      fireEvent.click(await screen.findByRole("button", { name: FREEZE }));
      await waitFor(() => { expect(frozenFor()).toEqual([ARRIVAL_ID]); });
      act(() => { useEditorStore.setState({ isDirty: true }); });
      expect(screen.queryByTestId("cockpit-bottom")).toBeNull();

      await act(async () => { answer.reject(new ApiError(503, "The service is unavailable.", "SERVICE_UNAVAILABLE")); await Promise.resolve(); });
      expect((await screen.findByRole("alert")).textContent).toBe(`Guest arrival: ${NOT_CONFIRMED}`);
    });

    // Two more style sheets have a say in a phone's bar: these hold this one to them.
    describe("on a phone", () => {
      const sheet = (path: string): string => readFileSync(resolve(import.meta.dirname, path), "utf8").replace(/\r\n/gu, "\n");
      const rule = (css: string, selector: string): string => {
        const start = css.indexOf(`\n${selector} {`);
        expect(start, selector).toBeGreaterThan(-1);
        return css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
      };
      const px = (words: string, property: string): number => Number(new RegExp(`${property}: (\\d+)px`, "u").exec(words)?.[1]);

      it("keeps the bar, as wide as the screen, on the screen", () => {
        const bar = rule(sheet("../CockpitBottom.css"), ".cockpit-shell.is-mobile > .cockpit-bottom");
        expect(bar).toContain("width: 100vw;");
        // The cockpit's cards stand 10px in from the edge: with that margin too, the bar ends 10px past the screen.
        expect(sheet("../PlannerCockpit.css")).toContain("\n.cockpit-bottom { margin: var(--cockpit-inset); }");
        expect(bar).toContain("margin-inline: 0;");
      });

      it("gives the line room of its own when the bar is folded, and takes none from the phase", () => {
        const folded = ".cockpit-shell.is-mobile:has(> .cockpit-bottom.is-collapsed";
        const resting = px(rule(sheet("../../MobilePlannerChrome.css"), `${folded})`), "--cockpit-bottom-height");
        const saying = px(rule(sheet("../CockpitBottom.css"), `${folded} > .layout-freeze-news:not(.is-quiet))`), "--cockpit-bottom-height");
        const line = /font: 500 (\d+)px\/([\d.]+) /u.exec(rule(sheet("../CockpitBottom.css"), ".layout-freeze-news"));
        const twoLines = 2 * Number(line?.[1]) * Number(line?.[2]);
        expect(twoLines).toBeGreaterThan(0);
        expect(saying).toBeGreaterThanOrEqual(resting + twoLines + 4);
      });
    });
  });
});
