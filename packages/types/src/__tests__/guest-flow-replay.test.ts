import { describe, expect, it } from "vitest";
import {
  CreateGuestFlowReplayScenarioSchema,
  GuestFlowReplayPersistenceResultSchema,
  GuestFlowReplayArtifactSchema,
  buildGuestFlowNavmeshV0,
  findGuestFlowRouteV0,
  runGuestFlowReplayV0,
  type GuestFlowReplayInput,
} from "../guest-flow-replay.js";

const INPUT: GuestFlowReplayInput = {
  scenarioType: "guest_arrival",
  layout: {
    configurationId: "00000000-0000-4000-8000-000000004001",
    snapshotHash: "c".repeat(64),
    placedObjectCount: 18,
  },
  roomPolygon: [
    { x: 0, y: 0 },
    { x: 22, y: 0 },
    { x: 22, y: 12 },
    { x: 0, y: 12 },
  ],
  obstacles: [{
    id: "table-cluster",
    label: "Table cluster",
    polygon: [
      { x: 9, y: 4.5 },
      { x: 13, y: 4.5 },
      { x: 13, y: 7.5 },
      { x: 9, y: 7.5 },
    ],
  }],
  entrances: [{
    id: "west-door",
    label: "West door",
    point: { x: 1, y: 6 },
    widthM: 1.6,
  }],
  exits: [{
    id: "east-door",
    label: "East door",
    point: { x: 21, y: 6 },
    widthM: 1.6,
  }],
  destinations: [{
    id: "dinner-tables",
    label: "Dinner tables",
    point: { x: 19, y: 6 },
    weight: 1,
  }],
  staffLanes: [{
    id: "service-lane",
    label: "Service lane",
    line: [{ x: 6, y: 2 }, { x: 18, y: 2 }],
  }],
  phase: {
    phaseId: "00000000-0000-4000-8000-000000004002",
    label: "Arrival",
    durationMinutes: 30,
  },
  assumptions: [{
    key: "arrival_window",
    label: "Arrival window",
    value: "30 minutes",
    source: "planner input",
  }],
  agentCount: 40,
  seed: 1234,
};

describe("Guest Flow Replay v0", () => {
  it("builds a deterministic navmesh approximation with cells, adjacency, and triangles", () => {
    const first = buildGuestFlowNavmeshV0({
      roomPolygon: INPUT.roomPolygon,
      obstacles: INPUT.obstacles,
      blockedZones: [],
      agentRadiusM: 0.35,
      cellSizeM: 1.25,
    });
    const second = buildGuestFlowNavmeshV0({
      roomPolygon: INPUT.roomPolygon,
      obstacles: INPUT.obstacles,
      blockedZones: [],
      agentRadiusM: 0.35,
      cellSizeM: 1.25,
    });

    expect(first.navmeshHash).toBe(second.navmeshHash);
    expect(first.algorithm).toBe("grid_navmesh_fallback_v0");
    expect(first.walkableCellCount).toBeGreaterThan(0);
    expect(first.blockedCellCount).toBeGreaterThan(0);
    expect(first.adjacency.length).toBeGreaterThan(0);
    expect(first.triangles.length).toBe(first.walkableCellCount * 2);
    expect(first.limitations.join(" ")).toMatch(/not full constructive solid geometry/i);
    expect(first.limitations.join(" ")).toMatch(/expanded footprint polygons/i);
  });

  it("finds a route through navcells and keeps route endpoints", () => {
    const navmesh = buildGuestFlowNavmeshV0({
      roomPolygon: INPUT.roomPolygon,
      obstacles: INPUT.obstacles,
      blockedZones: [],
      agentRadiusM: 0.35,
      cellSizeM: 1.25,
    });
    const route = findGuestFlowRouteV0(navmesh, INPUT.entrances[0]?.point ?? { x: 0, y: 0 }, INPUT.destinations[0]?.point ?? { x: 0, y: 0 });

    expect(route.length).toBeGreaterThan(2);
    expect(route[0]).toEqual(INPUT.entrances[0]?.point);
    expect(route[route.length - 1]).toEqual(INPUT.destinations[0]?.point);
  });

  it("is deterministic for the same seed", () => {
    const first = runGuestFlowReplayV0(INPUT);
    const second = runGuestFlowReplayV0(INPUT);

    expect(first.artifactHash).toBe(second.artifactHash);
    expect(first.trajectories[0]?.points).toEqual(second.trajectories[0]?.points);
  });

  it("changes output when the seed changes", () => {
    const first = runGuestFlowReplayV0(INPUT);
    const second = runGuestFlowReplayV0({ ...INPUT, seed: 5678 });

    expect(first.artifactHash).not.toBe(second.artifactHash);
  });

  it("produces density and route conflict output", () => {
    const replay = runGuestFlowReplayV0(INPUT);

    expect(replay.densityHeatmap.cells.length).toBeGreaterThan(0);
    expect(replay.metrics.maxDensity).toBeGreaterThan(0);
    expect(replay.routeConflicts.length).toBeGreaterThan(0);
    expect(replay.metrics.routeConflictCount).toBe(replay.routeConflicts.length);
    expect(replay.navmesh.walkableCellCount).toBeGreaterThan(0);
    expect(replay.metrics.navmeshWalkableCellCount).toBe(replay.navmesh.walkableCellCount);
    expect(replay.metrics.averageWalkingSpeedMps).toBeGreaterThan(0.7);
  });

  it("labels the artifact as simulated planning support", () => {
    const replay = runGuestFlowReplayV0(INPUT);

    expect(GuestFlowReplayArtifactSchema.safeParse(replay).success).toBe(true);
    expect(replay.disclosureLabel).toBe("Simulated guest flow - planning support");
    expect(JSON.stringify(replay)).not.toMatch(/certified safe|legally compliant|approved for occupancy/iu);
  });

  it("keeps queue zones and staff lanes explicit", () => {
    const replay = runGuestFlowReplayV0(INPUT);

    expect(replay.queueZones[0]?.destinationId).toBe("dinner-tables");
    expect(replay.queueZones[0]?.peakAgents).toBeGreaterThan(0);
    expect(replay.queueZones[0]?.estimatedWaitSeconds).toBeGreaterThanOrEqual(0);
    expect(replay.queueZones[0]?.serviceRatePerMinute).toBe(24);
    expect(replay.metrics.queueZoneCount).toBe(replay.queueZones.length);
    expect(replay.metrics.maxQueueWaitSeconds).toBeGreaterThanOrEqual(0);
    expect(replay.staffLanes[0]?.id).toBe("service-lane");
  });

  it("refuses a floor too large to work out before it starts, and says why", () => {
    const millimetres = [{ x: 0, y: 0 }, { x: 30_000, y: 0 }, { x: 30_000, y: 20_000 }, { x: 0, y: 20_000 }];
    const words = "A floor of 30,000 m by 20,000 m is larger than guest flow can work out (about 100 m by 100 m). Check that the outline is in metres.";
    expect(() => runGuestFlowReplayV0({ ...INPUT, roomPolygon: millimetres })).toThrow(words);
    const refused = CreateGuestFlowReplayScenarioSchema.safeParse({ name: "Arrival", input: { ...INPUT, roomPolygon: millimetres } });
    expect(refused.error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([["input.roomPolygon", words]]);
    const large = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
    expect(CreateGuestFlowReplayScenarioSchema.safeParse({ name: "Arrival", input: { ...INPUT, roomPolygon: large } }).success).toBe(true);
  });

  it.each([
    ["a floor too long, however narrow", { roomPolygon: [{ x: 0, y: 0 }, { x: 2_000, y: 0 }, { x: 2_000, y: 1 }, { x: 0, y: 1 }] }, "input.roomPolygon",
      "A floor of 2,000 m by 1 m is larger than guest flow can work out (about 100 m by 100 m). Check that the outline is in metres."],
    ["a destination far outside the room", { destinations: [{ id: "bar", label: "Bar", point: { x: 2_000, y: 6 }, weight: 1 }] }, "input.destinations.0.point",
      "Bar is more than 100 m outside the room, too far for guest flow to work out. Check that its place is in metres."],
    ["a door far outside the room", { entrances: [{ id: "door", label: "West door", point: { x: 1, y: -2_000 }, widthM: 1.6 }] }, "input.entrances.0.point",
      "West door is more than 100 m outside the room, too far for guest flow to work out. Check that its place is in metres."],
    ["a door wider than any room", { entrances: [{ id: "door", label: "West door", point: { x: 1, y: 6 }, widthM: 1_600 }] }, "input.entrances.0.widthM",
      "West door is more than 100 m wide, too wide for guest flow to work out. Check that its width is in metres."],
    ["a phase longer than a week", { phase: { ...INPUT.phase, durationMinutes: 7 * 24 * 60 + 1 } }, "input.phase.durationMinutes",
      "A phase of more than 7 days is too long for guest flow to work out. Check that its length is in minutes."],
  ])("refuses %s before anybody walks, and says why", (_what, change, where, words) => {
    const input: GuestFlowReplayInput = { ...INPUT, agentCount: 1, ...change };
    expect(() => runGuestFlowReplayV0(input)).toThrow(words);
    const refused = CreateGuestFlowReplayScenarioSchema.safeParse({ name: "Arrival", input });
    expect(refused.error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([[where, words]]);
  });

  it("still takes a door and a destination outside the outline, a wide opening and a week's phase", () => {
    const input: GuestFlowReplayInput = {
      ...INPUT,
      agentCount: 2,
      entrances: [{ id: "gate", label: "Gate", point: { x: -100, y: 6 }, widthM: 100 }],
      destinations: [{ id: "marquee", label: "Marquee", point: { x: 122, y: 6 }, weight: 1 }],
      phase: { ...INPUT.phase, durationMinutes: 7 * 24 * 60 },
    };
    expect(CreateGuestFlowReplayScenarioSchema.safeParse({ name: "Arrival", input }).success).toBe(true);
    expect(runGuestFlowReplayV0(input).trajectories).toHaveLength(2);
  });

  it("takes a destination with the longest name and id it accepts", () => {
    const replay = runGuestFlowReplayV0({
      ...INPUT,
      destinations: [{ id: "d".repeat(120), label: "L".repeat(160), point: { x: 19, y: 6 }, weight: 1 }],
    });
    expect(replay.queueZones).toHaveLength(1);
    expect(replay.queueZones[0]?.destinationId).toBe("d".repeat(120));
    expect(replay.queueZones[0]?.label).toMatch(/^L{40,}… queue zone$/u);
  });
});

/** An empty 10 m by 10 m room, one door on the left and one place to go on the right. */
const EMPTY_ROOM: GuestFlowReplayInput = {
  ...INPUT,
  roomPolygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
  obstacles: [],
  entrances: [{ id: "door", label: "West door", point: { x: 1, y: 5 }, widthM: 1 }],
  destinations: [{ id: "bar", label: "Bar", point: { x: 9, y: 5 }, weight: 1 }],
  staffLanes: [],
  phase: { phaseId: null, label: "Arrival", durationMinutes: 10 },
  agentCount: 2,
};

function wall(x: number, fromY: number, toY: number): GuestFlowReplayInput["obstacles"][number] {
  return {
    id: "wall", label: "Screen",
    polygon: [{ x: x - 0.5, y: fromY }, { x: x + 0.5, y: fromY }, { x: x + 0.5, y: toY }, { x: x - 0.5, y: toY }],
  };
}

function kinds(replay: ReturnType<typeof runGuestFlowReplayV0>): readonly string[] {
  return replay.routeConflicts.map((conflict) => conflict.conflictType);
}

describe("Guest Flow Replay v0: the figures mean what they are called", () => {
  it("draws nobody through the furniture when there is no way round, and says so", () => {
    const replay = runGuestFlowReplayV0({ ...EMPTY_ROOM, obstacles: [wall(5, -1, 11)], agentCount: 20 });

    expect(replay.trajectories).toEqual([]);
    expect(replay.metrics).toMatchObject({ agentCount: 0, averageTravelDistanceM: 0, averageTravelTimeSeconds: 0, maxDensity: 0 });
    expect(replay.queueZones).toEqual([]);
    expect(replay.routeConflicts).toMatchObject([{
      id: "no-route-1", severity: "review", point: { x: 9, y: 5 },
      message: "No walking route was found from West door to Bar for 20 guests, so they are left out.",
    }]);
    expect(replay.routeConflicts[0]?.involvedAgentIds).toHaveLength(20);
    expect(GuestFlowReplayArtifactSchema.safeParse(replay).success).toBe(true);
  });

  it("finds the way between tables that stand a metre and a half apart", () => {
    const tables = [3.4, 7, 10.5, 14, 17.6].flatMap((x) => [3.2, 7.3].map((y) => ({
      id: `table-${String(x)}-${String(y)}`, label: "Round table",
      polygon: Array.from({ length: 8 }, (_, i) => ({ x: x + 0.915 * Math.cos((i * Math.PI) / 4), y: y + 0.915 * Math.sin((i * Math.PI) / 4) })),
    })));
    const replay = runGuestFlowReplayV0({
      ...EMPTY_ROOM,
      roomPolygon: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }],
      obstacles: tables,
      destinations: [{ id: "seats", label: "Table seating", point: { x: 10.5, y: 5.25 }, weight: 1 }],
      agentCount: 40,
    });
    expect(replay.metrics.agentCount).toBe(40);
  });

  it("calls a route a detour only when it goes round something", () => {
    expect(kinds(runGuestFlowReplayV0({ ...EMPTY_ROOM, obstacles: [wall(5, 3, 7)] }))).toContain("obstacle_avoidance");
    expect(kinds(runGuestFlowReplayV0({ ...EMPTY_ROOM, obstacles: [wall(5, 0, 2)] }))).not.toContain("obstacle_avoidance");
    // The bar itself, two metres deep, stands where the guests are going.
    const bar = EMPTY_ROOM.destinations[0]?.point ?? { x: 9, y: 5 };
    const counter = { id: "bar-counter", label: "Bar counter", polygon: [
      { x: bar.x - 1, y: bar.y - 1 }, { x: bar.x + 1, y: bar.y - 1 }, { x: bar.x + 1, y: bar.y + 1 }, { x: bar.x - 1, y: bar.y + 1 }] };
    expect(kinds(runGuestFlowReplayV0({ ...EMPTY_ROOM, obstacles: [counter] }))).not.toContain("obstacle_avoidance");
  });

  it("counts density as people in one place at one moment", () => {
    // Seven guests over ten minutes: each is there before the next comes in.
    const apart = runGuestFlowReplayV0({ ...EMPTY_ROOM, agentCount: 7 });
    expect(apart.densityHeatmap.maxDensity).toBe(Number((1 / 2.25).toFixed(3)));
    expect(kinds(apart)).toEqual([]);
    // Two hundred in one minute stand close together.
    const together = runGuestFlowReplayV0({ ...EMPTY_ROOM, agentCount: 200, phase: { ...EMPTY_ROOM.phase, durationMinutes: 1 } });
    expect(together.densityHeatmap.maxDensity).toBeGreaterThan(1);
    expect(together.densityHeatmap.maxDensity).toBeLessThan(200 / 2.25);
  });

  it("flags two guests as crossing only while both are walking", () => {
    expect(kinds(runGuestFlowReplayV0(EMPTY_ROOM))).toEqual([]);
    const crowd = runGuestFlowReplayV0({ ...EMPTY_ROOM, agentCount: 200, phase: { ...EMPTY_ROOM.phase, durationMinutes: 1 } });
    expect(kinds(crowd)).toContain("route_crossing");
  });

  it("sees a guest cross a staff lane between two turns of the route", () => {
    const replay = runGuestFlowReplayV0({
      ...EMPTY_ROOM, agentCount: 1,
      staffLanes: [{ id: "service", label: "Service lane", line: [{ x: 6.2, y: 0 }, { x: 6.2, y: 10 }] }],
    });
    const overlap = replay.routeConflicts.find((conflict) => conflict.conflictType === "staff_lane_overlap");
    expect(overlap?.point.x).toBeCloseTo(6.2, 1);
    expect(kinds(runGuestFlowReplayV0({
      ...EMPTY_ROOM, agentCount: 1,
      staffLanes: [{ id: "far", label: "Far lane", line: [{ x: 0, y: 9.8 }, { x: 10, y: 9.8 }] }],
    }))).not.toContain("staff_lane_overlap");
  });

  it("gives an average walk without the time before a guest set off or stood in a queue", () => {
    const one = runGuestFlowReplayV0({ ...EMPTY_ROOM, agentCount: 1 });
    const many = runGuestFlowReplayV0({ ...EMPTY_ROOM, agentCount: 100, phase: { ...EMPTY_ROOM.phase, durationMinutes: 1 } });
    const longest = 9 / 0.75;
    expect(one.metrics.averageTravelTimeSeconds).toBeLessThanOrEqual(longest + 1);
    expect(many.metrics.averageTravelTimeSeconds).toBeLessThanOrEqual(longest + 1);
  });

  it("makes a queue out of who arrives when, not out of how many came in all", () => {
    // A bar serves ten a minute. Eleven guests over ten minutes never meet there.
    const calm = runGuestFlowReplayV0({ ...EMPTY_ROOM, agentCount: 11 });
    expect(calm.queueZones[0]).toMatchObject({ estimatedAgents: 11, peakAgents: 1, estimatedWaitSeconds: 0, serviceRatePerMinute: 10 });
    // Sixty in one minute: fifty are still waiting when the last comes, five minutes' work.
    const rush = runGuestFlowReplayV0({ ...EMPTY_ROOM, agentCount: 60, phase: { ...EMPTY_ROOM.phase, durationMinutes: 1 } });
    expect(rush.queueZones[0]?.peakAgents).toBeGreaterThan(44);
    expect(rush.queueZones[0]?.peakAgents).toBeLessThan(56);
    expect(rush.queueZones[0]?.estimatedWaitSeconds).toBeGreaterThan(270);
    expect(rush.queueZones[0]?.estimatedWaitSeconds).toBeLessThan(330);
    expect(rush.metrics.maxQueueWaitSeconds).toBe(rush.queueZones[0]?.estimatedWaitSeconds);
  });

  it("spreads the guests over the whole arrival window that was chosen", () => {
    const lastStart = (durationMinutes: number): number | undefined => runGuestFlowReplayV0({
      ...EMPTY_ROOM, agentCount: 11, phase: { ...EMPTY_ROOM.phase, durationMinutes },
    }).trajectories.at(-1)?.points[0]?.t;
    expect(lastStart(10)).toBe(600);
    expect(lastStart(30)).toBe(1800);
  });
});

describe("Guest Flow Replay v0: what is stored", () => {
  it("validates persisted replay API contracts", () => {
    const artifact = runGuestFlowReplayV0(INPUT);
    const createdAt = "2026-06-12T12:00:00.000Z";
    const scenario = {
      id: "00000000-0000-4000-8000-000000006001",
      eventId: null,
      phaseId: INPUT.phase.phaseId,
      configurationId: INPUT.layout.configurationId,
      name: "Arrival replay",
      scenarioType: artifact.scenarioType,
      status: "ready",
      seed: artifact.seed,
      assumptions: artifact.assumptions,
      inputPayload: INPUT,
      createdBy: null,
      createdAt,
      updatedAt: createdAt,
    };
    const navmeshVersion = {
      id: "00000000-0000-4000-8000-000000006002",
      eventId: null,
      phaseId: INPUT.phase.phaseId,
      configurationId: INPUT.layout.configurationId,
      scenarioId: scenario.id,
      navmeshHash: artifact.navmesh.navmeshHash,
      inputHash: artifact.inputHash,
      algorithm: artifact.navmesh.algorithm,
      cellSizeM: artifact.navmesh.cellSizeM,
      agentRadiusM: artifact.navmesh.agentRadiusM,
      walkableCellCount: artifact.navmesh.walkableCellCount,
      blockedCellCount: artifact.navmesh.blockedCellCount,
      payload: artifact.navmesh,
      limitations: artifact.navmesh.limitations,
      createdBy: null,
      createdAt,
    };
    const replay = {
      id: "00000000-0000-4000-8000-000000006003",
      scenarioId: scenario.id,
      navmeshVersionId: navmeshVersion.id,
      eventId: null,
      phaseId: INPUT.phase.phaseId,
      configurationId: INPUT.layout.configurationId,
      scenarioType: artifact.scenarioType,
      status: artifact.evidenceStatus,
      simulatorSource: artifact.simulatorSource,
      seed: artifact.seed,
      inputHash: artifact.inputHash,
      artifactHash: artifact.artifactHash,
      snapshotHash: INPUT.layout.snapshotHash,
      assumptions: artifact.assumptions,
      inputPayload: INPUT,
      metrics: artifact.metrics,
      disclosureLabel: artifact.disclosureLabel,
      createdBy: null,
      createdAt,
    };

    expect(CreateGuestFlowReplayScenarioSchema.parse({ name: "Arrival replay", input: INPUT }).name).toBe("Arrival replay");
    expect(() => CreateGuestFlowReplayScenarioSchema.parse({ name: "", input: INPUT })).toThrow();
    expect(GuestFlowReplayPersistenceResultSchema.parse({
      created: true,
      scenario,
      navmeshVersion,
      replay,
      artifact,
    }).artifact.artifactHash).toBe(artifact.artifactHash);
  });
});
