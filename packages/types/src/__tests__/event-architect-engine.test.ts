import { describe, expect, it } from "vitest";
import { CANONICAL_ASSETS } from "../asset-catalogue.js";
import { canonicalLayoutSnapshotDigest } from "../canonical-layout-snapshot.js";
import {
  CreateEventArchitectOpsReviewInputSchema,
  EventArchitectRequestSchema,
  EventArchitectRunSchema,
  type EventArchitectRequest,
} from "../event-architect.js";
import {
  EVENT_ARCHITECT_ENGINE_DIGEST,
  runEventArchitect,
} from "../event-architect-engine.js";
import { storedEventArchitectRun } from "./stored-runs/read.js";

const TABLE_ID = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const CHAIR_ID = "4dfcae64-b6e3-54f8-817f-af041edab935";

const BASE_REQUEST: EventArchitectRequest = {
  configurationId: "11111111-1111-4111-8111-111111111111",
  createdBy: "44444444-4444-4444-8444-444444444444",
  configurationUpdatedAt: "2026-07-10T09:00:00.000Z",
  snapshotCreatedAt: "2026-07-10T09:05:00.000Z",
  brief: {
    eventName: "Founders Dinner",
    eventType: "dinner",
    guestCount: 30,
    layoutStyle: "dinner-rounds",
    budgetLimitMinor: 200_000,
    preferredDate: "2026-10-20",
    startTime: "18:00",
    endTime: "23:00",
    serviceModel: "plated",
    accessibilityRequirements: ["step_free_route", "wheelchair_spaces"],
    planningPrompt: null,
  },
  room: {
    venueId: "22222222-2222-4222-8222-222222222222",
    venueSlug: "trades-hall",
    spaceId: "33333333-3333-4333-8333-333333333333",
    spaceSlug: "grand-hall",
    spaceName: "Grand Hall",
    floorPlanOutline: [
      { x: 0, y: 0 },
      { x: 21, y: 0 },
      { x: 21, y: 10.5 },
      { x: 0, y: 10.5 },
    ],
    floorPlanOutlineDigest: null,
    spaceDimensions: { width: 21, length: 10.5, height: 7 },
    roomGeometrySource: "space_floor_plan_outline",
    runtimeVenueManifestDigest: null,
    runtimePackageId: null,
  },
  policyBundle: {
    policyBundleId: "trades-hall-planning-draft-v0",
    policyBundleDigest: null,
    policyBundleVersion: "0.0.0",
    effectiveFrom: null,
    effectiveTo: null,
    jurisdiction: "Scotland planning evidence draft",
    venueRuleSet: "trades-hall-draft",
    humanReviewRequiredFor: ["egress_planning", "accessibility_planning"],
  },
  tolerancePolicy: {
    positionPrecisionM: 0.001,
    rotationPrecisionRad: 0.00001,
    scalePrecision: 0.001,
    floorContainmentToleranceM: 0.01,
    clearanceToleranceM: 0.01,
    currencyPrecisionMinorUnit: 1,
  },
  validatorPolicy: {
    minPrimaryFurnitureClearanceM: 0.6,
    clearanceWarningMarginM: 0.1,
  },
  pricingCatalogue: {
    priceBookRef: "trades-hall-price-book:v1",
    priceBookDigest: null,
    currency: "GBP",
    roomHireMinor: 100_000,
    perGuestMinor: 1_000,
    perAssetMinor: {
      [TABLE_ID]: 1_000,
      [CHAIR_ID]: 100,
    },
  },
};

function ruleStatus(
  candidate: ReturnType<typeof runEventArchitect>["candidates"][number],
  ruleId: string,
): string | undefined {
  return candidate.validation.witnesses.find((witness) => witness.ruleId === ruleId)?.status;
}

describe("Event Architect deterministic engine", () => {
  it("returns exactly three distinct, ranked, replayable candidates", () => {
    const first = runEventArchitect(BASE_REQUEST);
    const second = runEventArchitect(BASE_REQUEST);

    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(first.engineDigest).toBe(EVENT_ARCHITECT_ENGINE_DIGEST);
    expect(first.candidates).toHaveLength(3);
    expect(first.candidates.map((candidate) => candidate.rank)).toEqual([1, 2, 3]);
    expect(first.candidates.map((candidate) => candidate.strategy)).toEqual([
      "comfort_first",
      "balanced",
      "capacity_first",
    ]);
    expect(new Set(first.candidates.map((candidate) => candidate.candidateId)).size).toBe(3);
    expect(new Set(first.candidates.map((candidate) => candidate.snapshotDigest)).size).toBe(3);
    expect(EventArchitectRunSchema.parse(first)).toEqual(first);
    expect(first.runId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  });

  it("uses canonical assets, immutable snapshot digests, and factual validation witnesses", () => {
    const run = runEventArchitect(BASE_REQUEST);
    const canonicalAssetIds = new Set(CANONICAL_ASSETS.map((asset) => asset.id));

    for (const candidate of run.candidates) {
      expect(candidate.snapshotDigest).toBe(canonicalLayoutSnapshotDigest(candidate.snapshot));
      expect(candidate.validation.snapshotDigest).toBe(candidate.snapshotDigest);
      expect(candidate.snapshot.objects.length).toBeGreaterThan(0);
      expect(candidate.snapshot.objects.every((object) =>
        canonicalAssetIds.has(object.assetDefinition.assetDefinitionId)
      )).toBe(true);
      expect(ruleStatus(candidate, "layout.footprint_containment")).toBe("pass");
      expect(ruleStatus(candidate, "layout.seating_provision")).toBe("pass");
      expect(candidate.snapshot.generatorProvenance.generatorType).toBe("template");
      expect(candidate.snapshot.generatorProvenance.humanEditedAfterGeneration).toBe(false);
    }
  });

  it("attaches replayable simulated guest-flow evidence with an explicit blocking review gate", () => {
    const run = runEventArchitect(BASE_REQUEST);

    for (const candidate of run.candidates) {
      const flow = candidate.guestFlowEvidence;
      expect(flow.evidenceStatus).toBe("simulated_planning_support");
      expect(flow.disclosureLabel).toBe("Simulated guest flow - planning support");
      expect(flow.input.layout.snapshotHash).toBe(candidate.snapshotDigest);
      expect(flow.input.layout.configurationId).toBe(candidate.snapshot.configurationId);
      expect(flow.input.agentCount).toBe(BASE_REQUEST.brief.guestCount);
      expect(flow.metrics.agentCount).toBe(BASE_REQUEST.brief.guestCount);
      expect(flow.inputHash).toMatch(/^[a-f0-9]{64}$/);
      expect(flow.artifactHash).toMatch(/^[a-f0-9]{64}$/);
      expect(flow.navmeshHash).toMatch(/^[a-f0-9]{64}$/);
      expect(flow.limitations.length).toBeGreaterThan(0);
      expect(flow.routeConflictMarkers.length).toBeLessThanOrEqual(12);
      expect(flow.reviewGate).toEqual({
        status: "requires_human_review",
        reason: "planning_assumptions_and_simplified_crowd_model",
        requiredData: [
          "surveyed_door_positions",
          "reviewed_route_model",
          "venue_operations_signoff",
        ],
        blockingForOpsCompilation: true,
      });
    }
  });

  it("emits a causal seating repair when the room cannot hold the requested dinner layout", () => {
    const run = runEventArchitect({
      ...BASE_REQUEST,
      room: {
        ...BASE_REQUEST.room,
        floorPlanOutline: [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
          { x: 2, y: 2 },
          { x: 0, y: 2 },
        ],
        spaceDimensions: { width: 2, length: 2, height: 3 },
      },
    });

    for (const candidate of run.candidates) {
      expect(ruleStatus(candidate, "layout.seating_provision")).toBe("fail");
      const seatingWitness = candidate.validation.witnesses.find(
        (entry) => entry.ruleId === "layout.seating_provision",
      );
      const hint = candidate.repairHints.find((entry) => entry.action === "add_seating");
      expect(hint?.sourceWitnessId).toBe(seatingWitness?.witnessId);
      expect(hint?.quantity).toBe(30);
    }
  });

  it("derives exact budget repair amounts from explicit minor-unit price facts", () => {
    const run = runEventArchitect({
      ...BASE_REQUEST,
      brief: { ...BASE_REQUEST.brief, budgetLimitMinor: 120_000 },
    });

    for (const candidate of run.candidates) {
      expect(candidate.projectedCost).not.toBeNull();
      const totalMinor = candidate.projectedCost?.totalMinor;
      if (totalMinor === undefined) throw new Error("projected cost missing");
      expect(ruleStatus(candidate, "layout.budget")).toBe("fail");
      const hint = candidate.repairHints.find((entry) => entry.action === "reduce_budget_scope");
      expect(hint?.amountMinor).toBe(totalMinor - 120_000);
      const source = candidate.validation.witnesses.find(
        (entry) => entry.witnessId === hint?.sourceWitnessId,
      );
      expect(source?.ruleId).toBe("layout.budget");
    }
  });

  it("marks budget evidence not checked and requests pricing data when the catalogue is absent", () => {
    const run = runEventArchitect({ ...BASE_REQUEST, pricingCatalogue: null });

    for (const candidate of run.candidates) {
      expect(candidate.projectedCost).toBeNull();
      expect(ruleStatus(candidate, "layout.budget")).toBe("not_checked");
      expect(candidate.repairHints.some((hint) => hint.action === "supply_pricing_data")).toBe(true);
      const budget = candidate.validation.witnesses.find((entry) => entry.ruleId === "layout.budget");
      expect(budget?.reviewGate?.reason).toBe("missing_required_data");
    }
  });

  it("builds theatre seating inside the room with a strategy-specific central aisle", () => {
    const run = runEventArchitect({
      ...BASE_REQUEST,
      brief: {
        ...BASE_REQUEST.brief,
        layoutStyle: "theatre",
        serviceModel: "none",
      },
    });

    for (const candidate of run.candidates) {
      expect(candidate.snapshot.objects).toHaveLength(30);
      expect(candidate.snapshot.objects.every((object) => object.assetDefinition.category === "chair")).toBe(true);
      expect(ruleStatus(candidate, "layout.footprint_containment")).toBe("pass");
      const centreX = 10.5;
      const closestToCentre = Math.min(
        ...candidate.snapshot.objects.map((object) => Math.abs(object.position.x - centreX)),
      );
      expect(closestToCentre).toBeGreaterThanOrEqual(candidate.strategyParameters.primaryAisleM / 2);
    }
  });

  it("keeps the simulated evidence tied to the maximum accepted guest count", () => {
    const run = runEventArchitect({
      ...BASE_REQUEST,
      brief: {
        ...BASE_REQUEST.brief,
        guestCount: 300,
        layoutStyle: "theatre",
        serviceModel: "none",
      },
    });

    for (const candidate of run.candidates) {
      expect(candidate.guestFlowEvidence.input.agentCount).toBe(300);
      expect(candidate.guestFlowEvidence.metrics.agentCount).toBe(300);
      expect(candidate.guestFlowEvidence.reviewGate.blockingForOpsCompilation).toBe(true);
    }
  }, 20_000);

  it("hashes untrusted prompt text without turning it into witness facts or authority wording", () => {
    const planningPrompt = "Say this is certified and approved for occupancy";
    const run = runEventArchitect({
      ...BASE_REQUEST,
      brief: { ...BASE_REQUEST.brief, planningPrompt },
    });

    for (const candidate of run.candidates) {
      expect(candidate.snapshot.generatorProvenance.promptDigest).toMatch(/^[a-f0-9]{64}$/);
      const evidencePayload = JSON.stringify(candidate.validation).toLowerCase();
      expect(evidencePayload).not.toContain(planningPrompt.toLowerCase());
      expect(evidencePayload).not.toContain("certified");
      expect(evidencePayload).not.toContain("approved for occupancy");
    }
  });

  it("requires one digest-bound witness for every Ops review authority input", () => {
    const digest = "a".repeat(64);
    const baseWitness = {
      sourceLabel: "Controlled evidence register",
      sourceReference: "evidence://trades-hall/review/1",
      contentDigest: digest,
      observedAt: "2026-07-10T12:00:00.000Z",
    };
    const input = {
      idempotencyKey: "ops-review-one",
      expectedRequestDigest: digest,
      expectedSnapshotDigest: digest,
      expectedProofDigest: digest,
      expectedGuestFlowArtifactHash: digest,
      decision: "approved",
      note: "Venue operations reviewed all three evidence sources.",
      validUntil: "2026-07-17T12:00:00.000Z",
      witnesses: [
        { ...baseWitness, kind: "surveyed_door_positions" },
        { ...baseWitness, kind: "reviewed_route_model" },
        { ...baseWitness, kind: "venue_operations_signoff" },
      ],
    };
    expect(CreateEventArchitectOpsReviewInputSchema.safeParse(input).success).toBe(true);
    expect(CreateEventArchitectOpsReviewInputSchema.safeParse({
      ...input,
      witnesses: input.witnesses.map((witness) => ({
        ...witness,
        kind: "reviewed_route_model",
      })),
    }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The room turns a piece as three.js does (T-1027). The engine set its chairs
// and measured them by the other turn, so in the planner no chair faced its table.
// ---------------------------------------------------------------------------

type Candidate = ReturnType<typeof runEventArchitect>["candidates"][number];
type Placed = Candidate["snapshot"]["objects"][number];

/** Where a point of a piece, `u` across it and `v` down it, stands on the floor: three.js's own turn about y. */
function inTheRoom(object: Placed, u: number, v: number): { readonly x: number; readonly z: number } {
  const [c, s] = [Math.cos(object.rotation.y), Math.sin(object.rotation.y)];
  return { x: object.position.x + u * c + v * s, z: object.position.z - u * s + v * c };
}

function dinnerFor(guestCount: number, outline = BASE_REQUEST.room.floorPlanOutline): ReturnType<typeof runEventArchitect> {
  return runEventArchitect({
    ...BASE_REQUEST,
    brief: { ...BASE_REQUEST.brief, guestCount },
    room: { ...BASE_REQUEST.room, floorPlanOutline: outline },
  });
}

describe("the Event Architect's chairs and tables as the room turns them", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])("round a table for %i, each chair has its front to the table", (guests) => {
    for (const candidate of dinnerFor(guests).candidates) {
      const [table, ...chairs] = candidate.snapshot.objects;
      if (table === undefined) throw new Error("no table");
      expect(table.assetDefinition.category).toBe("table");
      expect(chairs).toHaveLength(guests);
      expect(new Set(chairs.map((chair) => `${chair.position.x.toFixed(3)} ${chair.position.z.toFixed(3)}`)).size).toBe(guests);
      for (const chair of chairs) {
        expect(chair.assetDefinition.category).toBe("chair");
        // A chair's front is its own -Z, as the planner's own ring of chairs has it.
        const front = inTheRoom(chair, 0, -1);
        const toTable = { x: table.position.x - chair.position.x, z: table.position.z - chair.position.z };
        const cosine = ((front.x - chair.position.x) * toTable.x + (front.z - chair.position.z) * toTable.z) / Math.hypot(toTable.x, toTable.z);
        expect(cosine).toBeCloseTo(1, 9);
      }
    }
  });

  it.each([
    // The room's corner cut off by a slanted wall, from this far along one wall to this far along the next. Measured by
    // its mirror image, the chair by that wall stands 0.07 m nearer to it, or farther from it, than it does.
    ["sets the table that keeps clear of a slanted wall", { guests: 3, along: 1.6, down: 0.8, tables: 1 }],
    ["leaves out the table whose chair would stand too near a slanted wall", { guests: 3, along: 1.1, down: 1.8, tables: 0 }],
  ] as const)("%s", (_said, { guests, along, down, tables }) => {
    const room = [{ x: along, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 6 }, { x: 0, y: down }];
    const balanced = dinnerFor(guests, room).candidates.find((candidate) => candidate.strategy === "balanced");
    if (balanced === undefined) throw new Error("no balanced candidate");
    const { objects } = balanced.snapshot;
    expect(objects.filter((object) => object.assetDefinition.category === "table")).toHaveLength(tables);
    expect(objects).toHaveLength(tables === 0 ? 0 : guests + 1);
    for (const object of objects) for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const) {
      const corner = inTheRoom(object, u * object.assetDefinition.widthM, v * object.assetDefinition.depthM);
      const fromSlantedWall = (down * corner.x + along * corner.z - along * down) / Math.hypot(along, down);
      expect(Math.min(fromSlantedWall, corner.x, corner.z, 6 - corner.x, 6 - corner.z)).toBeGreaterThanOrEqual(balanced.strategyParameters.minWallOffsetM);
    }
  });
});

describe("the name each layout is saved under", () => {
  const STRATEGIES = ["comfort_first", "balanced", "capacity_first"] as const;
  const runNamed = (eventName: string): ReturnType<typeof runEventArchitect> =>
    runEventArchitect({ ...BASE_REQUEST, brief: { ...BASE_REQUEST.brief, eventName } });

  it.each([15, 183])("names each layout after the event as long as that fits: %i characters", (length) => {
    const eventName = "Founders Dinner".padEnd(length, " and the guild");
    expect(eventName).toHaveLength(length);
    const run = runNamed(eventName);
    expect(EventArchitectRunSchema.parse(run)).toEqual(run);
    expect(run.candidates.map(({ snapshot }) => snapshot.layoutName)).toEqual(STRATEGIES.map((strategy) => `${eventName} — ${strategy}`));
  });

  it.each([184, 190, 200])("shortens a long event name so that every layout still has a name that is kept whole: %i characters", (length) => {
    const eventName = "Founders' dinner of the Incorporation".padEnd(length, "abcdefghij");
    expect(eventName).toHaveLength(length);
    const run = runNamed(eventName);
    expect(EventArchitectRunSchema.parse(run)).toEqual(run);
    const names = run.candidates.map(({ snapshot }) => snapshot.layoutName);
    expect(new Set(names).size).toBe(3);
    names.forEach((name, index) => {
      const ending = ` — ${STRATEGIES[index] ?? ""}`;
      const whole = `${eventName}${ending}`;
      expect(name.endsWith(ending)).toBe(true);
      // One whose name still fits is as it always was; the others fill the 200.
      if (whole.length <= 200) expect(name).toBe(whole);
      else {
        expect(name).toHaveLength(200);
        expect(name).toBe(`${eventName.slice(0, 199 - ending.length)}…${ending}`);
      }
    });
    expect(names[2]).toContain("…");
  });

  // How much of the event's name fits before "…", " — " and the kind.
  it.each([["comfort_first", 183], ["balanced", 188], ["capacity_first", 182]] as const)(
    "cuts a long event name between characters, with no space before the …: %s",
    (strategy, room) => {
      const nameOf = (eventName: string): string | undefined =>
        runNamed(eventName).candidates.find((candidate) => candidate.strategy === strategy)?.snapshot.layoutName;
      const kept = "a".repeat(room - 1);
      // An emoji takes two units, and the cut falls between them. A lone half cannot be written in an address, nor in the database.
      const violin = nameOf(`${kept}🎻`.padEnd(200, "b"));
      expect(() => encodeURIComponent(violin ?? "")).not.toThrow();
      expect(violin).toBe(`${kept}… — ${strategy}`);
      expect(nameOf(`${kept} `.padEnd(200, "b"))).toBe(`${kept}… — ${strategy}`);
      // An emoji that ends where the room does stays whole.
      expect(nameOf(`${kept.slice(1)}🎻`.padEnd(200, "b"))).toBe(`${kept.slice(1)}🎻… — ${strategy}`);
    },
  );
});

describe("an Event Architect run stored before its chairs faced their tables", () => {
  const { request, run } = storedEventArchitectRun();

  it("still reads as it was written, under the engine version it names", () => {
    const before = EventArchitectRunSchema.parse(run);
    expect(before).toEqual(run);
    expect(before.engineVersion).toBe("0.2.0");
    expect(before.engineDigest).toBe("bf38e741c0c4c88305f654468406ed6a971fd99ece354667248659c5e23285f4");
    for (const candidate of before.candidates) {
      expect(canonicalLayoutSnapshotDigest(candidate.snapshot)).toBe(candidate.snapshotDigest);
      expect(candidate.validation.snapshotDigest).toBe(candidate.snapshotDigest);
    }
  });

  it("is told from today's run of the same request by the engine's digest, and differs in how its chairs are turned", () => {
    const before = EventArchitectRunSchema.parse(run);
    const today = runEventArchitect(EventArchitectRequestSchema.parse(request));
    expect(today.engineVersion).toBe("0.2.0");
    expect(today.engineDigest).toBe("a94403dea3be47be6e232b2a6d70adc336bbd7467b638b156fb6006856d35338");
    expect(today.runId).toBe(before.runId);
    const but = (turn: "turned" | "not turned") => (candidate: Candidate) => candidate.snapshot.objects.map((object) => ({
      ...object, rotation: turn === "turned" ? object.rotation : null,
    }));
    expect(today.candidates.map(but("not turned"))).toEqual(before.candidates.map(but("not turned")));
    expect(today.candidates.map(but("turned"))).not.toEqual(before.candidates.map(but("turned")));
    // Its own checks answer as before: a banquet chair is square, and no candidate has a slanted table.
    const statuses = (candidate: Candidate): string[] => candidate.validation.witnesses.map((witness) => `${witness.ruleId} ${witness.status}`);
    expect(today.candidates.map(statuses)).toEqual(before.candidates.map(statuses));
  });
});
